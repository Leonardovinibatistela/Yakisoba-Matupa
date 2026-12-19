// Teste da regra de taxa por bairro. Rodar: node scripts/deliveryZones.test.mjs
import assert from "node:assert/strict";
import { build } from "esbuild";

const bundle = await build({ entryPoints: [new URL("../src/deliveryZones.ts", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1").replace(/%20/g, " ")], bundle: true, format: "esm", write: false });
const z = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);

const zone = (id, name, price, extra = {}) => ({ id, name, price, ...extra });
const table = [
  zone("b-centro", "Centro", 7),
  zone("b-flores", "Jardim das Flores", 10, { aliases: ["jd das flores"] }),
  zone("b-uniao", "União", 9, { aliases: ["bairro uniao"] }),
  zone("b-zh1", "ZH1", 12, { aliases: ["zh 1"] }),
  zone("b-ind", "Setor Industrial", 15, { aliases: ["indistrial", "zona industrial"] }),
  zone("b-oculto", "Aeroporto", 20, { hidden: true }),
  zone("b-sem", "Hilton", null),
];
const config = { v: 1, enabled: true, outsideMode: "block", outsideFee: null, zones: table };

// Ler o texto guardado
assert.deepEqual(z.parseZones(z.serializeZones(config)), config);
for (const bad of [undefined, null, 5, "", "{", "null", "[]", '{"v":1}', '{"v":2,"zones":[]}', "x".repeat(z.MAX_ZONES_TEXT + 1)]) assert.equal(z.parseZones(bad), null, String(bad).slice(0, 20));
const dirty = z.parseZones(JSON.stringify({ v: 1, enabled: "sim", outsideMode: "?", outsideFee: 500, zones: [null, zone("centro", "Sem prefixo", 1), zone("b-a", "A", -1), zone("b-b", "B", 101), zone("b-c", "C", "7"), zone("b-d", "  ", 1), zone("b-e", "E", 7.005), zone("b-e", "Repetido", 1)] }));
assert.deepEqual(dirty, { v: 1, enabled: false, outsideMode: "block", outsideFee: null, zones: [zone("b-e", "E", 7.01)] });

// Busca
const offered = z.offeredZones(config);
assert.deepEqual(offered.map((item) => item.id), ["b-centro", "b-flores", "b-uniao", "b-zh1", "b-ind"]);
const ids = (query) => z.searchZones(offered, query).map((item) => item.id);
assert.deepEqual(ids("jd das fl"), ["b-flores"]);
assert.deepEqual(ids("JD.DAS FLORES"), ["b-flores"]);
assert.deepEqual(ids("flores"), ["b-flores"]);
assert.deepEqual(ids("uniao"), ["b-uniao"]);
assert.deepEqual(ids("zh 1"), ["b-zh1"]);
assert.deepEqual(ids("zh1"), ["b-zh1"]);
assert.deepEqual(ids("indistrial"), ["b-ind"]);
assert.deepEqual(ids("aeroporto"), [], "oculto não aparece");
assert.deepEqual(ids("hilton"), [], "sem preço não aparece");
assert.equal(ids("").length, 5);
assert.equal(z.findExactZone(offered, " jd das flores ").id, "b-flores");
assert.equal(z.findExactZone(offered, "Uniao").id, "b-uniao");
assert.equal(z.findExactZone(offered, "Cent"), undefined);
assert.equal(z.findExactZone(offered, ""), undefined);

// Cotação
assert.equal(z.quoteZone(config, "b-flores").fee, 10);
assert.equal(z.quoteZone(config, null).kind, "none");
for (const gone of ["b-removido", "b-oculto", "b-sem"]) assert.equal(z.quoteZone(config, gone).kind, "none", gone);
assert.equal(z.quoteZone(config, z.OUTSIDE_PICK).kind, "blocked");
assert.equal(z.quoteZone({ ...config, outsideMode: "fee" }, z.OUTSIDE_PICK).kind, "blocked", "fee sem valor age como block");
assert.deepEqual(z.quoteZone({ ...config, outsideMode: "fee", outsideFee: 18 }, z.OUTSIDE_PICK), { kind: "outside", fee: 18 });
assert.equal(z.quoteZone({ ...config, outsideFee: 18 }, z.OUTSIDE_PICK).kind, "blocked", "block ignora o valor");

// Padrão de quem nunca configurou: desligado, e bairro fora da lista paga R$ 7 (igual à taxa fixa de hoje)
assert.equal(z.EMPTY_ZONES.enabled, false);
assert.equal(z.zonesActive(z.EMPTY_ZONES, false), false);
assert.equal(z.EMPTY_ZONES.outsideMode, "fee");
assert.equal(z.EMPTY_ZONES.outsideFee, 7);
assert.deepEqual(z.quoteZone(z.EMPTY_ZONES, z.OUTSIDE_PICK), { kind: "outside", fee: 7 });
// ...e com um bairro cadastrado, só ele cobra o valor dele; o resto continua em R$ 7
const onlyFar = { ...z.EMPTY_ZONES, enabled: true, zones: [zone("b-longe", "Bairro Distante", 15)] };
assert.equal(z.quoteZone(onlyFar, "b-longe").fee, 15);
assert.deepEqual(z.quoteZone(onlyFar, z.OUTSIDE_PICK), { kind: "outside", fee: 7 });
// Quem já salvou "cobrar valor padrão" com outro valor (ex.: R$ 10) continua com o dele; o R$ 7 novo só vale pra quem nunca salvou
const saved10 = z.parseZones(JSON.stringify({ v: 1, enabled: true, outsideMode: "fee", outsideFee: 10, zones: [zone("b-a", "A", 12), zone("b-b", "B", null)] }));
assert.deepEqual(z.quoteZone(saved10, z.OUTSIDE_PICK), { kind: "outside", fee: 10 });
assert.equal(z.quoteZone(saved10, "b-a").fee, 12);
assert.deepEqual(z.quoteZone(saved10, "b-b").fee, 10, "bairro cadastrado sem valor paga o valor padrão (R$ 10 de quem salvou)");
// O cliente vê TODOS os bairros. Sem valor cadastrado = paga o valor padrão; cadastrado com valor = paga o valor dele.
const full = z.offeredZones(onlyFar);
const byName = (name) => full.find((item) => item.name === name);
assert.equal(full.length, 16, "15 sugeridos + o Bairro Distante");
assert.equal(byName("Bairro Distante").price, 15, "cadastrado cobra o valor dele");
assert.equal(byName("Alto dos Lagos").price, 7, "sugerido sem valor cobra o padrão");
assert.equal(byName("Centro").price, 7);
assert.deepEqual(full.map((item) => item.name), [...full.map((item) => item.name)].sort((a, b) => a.localeCompare(b, "pt-BR")), "em ordem alfabética");
assert.deepEqual(z.offeredZones(onlyFar), full, "o id dos sugeridos não muda de uma leitura pra outra");
assert.deepEqual(z.quoteZone(onlyFar, byName("Alto dos Lagos").id), { kind: "zone", zone: byName("Alto dos Lagos"), fee: 7 });
assert.equal(z.searchZones(full, "alto dos").map((item) => item.name)[0], "Alto dos Lagos");
assert.equal(z.findExactZone(full, "altos dos lagos").name, "Alto dos Lagos", "apelido dos sugeridos funciona");
// Quem a loja cadastrou com valor troca o sugerido de mesmo nome (não repete) e mostra o valor dela
const priceCentro = { ...onlyFar, zones: [zone("b-centro", "Centro", 9), ...onlyFar.zones] };
assert.equal(z.offeredZones(priceCentro).filter((item) => item.name === "Centro").length, 1);
assert.equal(z.offeredZones(priceCentro).find((item) => item.name === "Centro").price, 9);
// Ocultar tira o bairro da lista do cliente (e do sugerido também)
const hideAlto = { ...onlyFar, zones: [...onlyFar.zones, zone("b-alto", "Alto dos Lagos", null, { hidden: true })] };
assert.equal(z.offeredZones(hideAlto).some((item) => item.name === "Alto dos Lagos"), false);
// Bairro adicionado na loja sem valor também aparece, pelo valor padrão
const semValor = { ...onlyFar, zones: [...onlyFar.zones, zone("b-novo", "Bairro Novo", null)] };
assert.equal(z.offeredZones(semValor).find((item) => item.id === "b-novo").price, 7);
// Loja que NÃO entrega pelo site em bairro sem valor: só os cadastrados com valor aparecem, como antes
const blockMode = { ...onlyFar, outsideMode: "block", outsideFee: null };
assert.deepEqual(z.offeredZones(blockMode).map((item) => item.name), ["Bairro Distante"]);
assert.equal(z.defaultFee(blockMode), null);
assert.equal(z.defaultFee(onlyFar), 7);
assert.equal(z.defaultFee({ ...onlyFar, outsideFee: null }), null, "modo valor padrão sem valor age como não entregar");
assert.deepEqual(z.offeredZones({ ...onlyFar, outsideFee: null }).map((item) => item.name), ["Bairro Distante"]);
// Pra ligar continua precisando de um bairro COM valor (a lista cheia não conta)
assert.equal(z.zonesActive({ ...z.EMPTY_ZONES, enabled: true }, false), false);
assert.match(z.checkZones({ ...z.EMPTY_ZONES, enabled: true }), /Pra ligar/);
assert.equal(z.pricedZones(onlyFar).length, 1);
// Tabela já salva é lida como foi salva: o padrão novo não mexe nela
assert.deepEqual(z.parseZones(z.serializeZones(config)), config);
assert.equal(z.parseZones('{"v":1,"zones":[]}').outsideMode, "block");

// Ativo / inativo
assert.equal(z.zonesActive(config, false), true);
assert.equal(z.zonesActive({ ...config, enabled: false }, false), false);
assert.equal(z.zonesActive({ ...config, enabled: false }, true), true);
assert.equal(z.zonesActive(null, true), false);
assert.equal(z.zonesActive({ ...config, zones: [zone("b-sem", "Hilton", null)] }, true), false);

// Chave ?bairros
const memory = new Map();
const storage = { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value), removeItem: (key) => memory.delete(key) };
assert.equal(z.zonesTestEnabled("", storage), false);
assert.equal(z.zonesTestEnabled("?bairros=1", storage), true);
assert.equal(z.zonesTestEnabled("", storage), true, "lembra no aparelho");
assert.equal(z.zonesTestEnabled("?bairros=0", storage), false);
assert.equal(z.zonesTestEnabled("", storage), false);
const broken = { getItem: () => { throw new Error(); }, setItem: () => { throw new Error(); }, removeItem: () => { throw new Error(); } };
assert.equal(z.zonesTestEnabled("?bairros=1", broken), true);
assert.equal(z.zonesTestEnabled("", broken), false);
assert.equal(z.zonesTestEnabled("", null), false);

// Validação e duplicados
assert.equal(z.checkZones(config), null);
const withZone = (extra) => ({ ...config, zones: [...table, extra] });
assert.match(z.checkZones(withZone(zone("b-x", "uniao", 1))), /repetido/);
assert.match(z.checkZones(withZone(zone("b-x", "Jd. das Flores", 1))), /repetido/);
assert.match(z.checkZones(withZone(zone("b-x", "Outro", 1, { aliases: ["aeroporto"] }))), /repetido/, "inclusive com os ocultos");
assert.match(z.checkZones(withZone(zone("b-x", "  ", 1))), /sem nome/);
assert.match(z.checkZones(withZone(zone("b-x", "Novo", NaN))), /0 a 100/);
assert.match(z.checkZones(withZone(zone("b-x", "Novo", 101))), /0 a 100/);
assert.match(z.checkZones({ ...config, outsideMode: "fee", outsideFee: -1 }), /fora da lista/);
assert.match(z.checkZones({ ...config, outsideMode: "fee", outsideFee: NaN }), /fora da lista/);
for (const hiddenField of [150, -1, NaN]) {
  const blocked = { ...config, outsideMode: "block", outsideFee: hiddenField };
  assert.equal(z.checkZones(blocked), null, "campo escondido não trava o salvar");
  assert.equal(z.parseZones(z.serializeZones(blocked)).outsideFee, null, "e o valor ruim não fica valendo");
}
assert.match(z.checkZones({ ...config, zones: [zone("b-sem", "Hilton", null)] }), /Pra ligar/);
assert.equal(z.checkZones({ ...config, enabled: false, zones: [] }), null);

// Sugeridos
const suggested = z.addSuggestedZones([]);
assert.equal(suggested.length, 15);
assert.ok(suggested.every((item) => item.price === null), "nenhum preço inventado");
assert.equal(z.checkZones({ ...config, enabled: false, zones: suggested }), null);
assert.deepEqual(z.parseZones(z.serializeZones({ ...config, zones: suggested })).zones, suggested);
assert.equal(z.addSuggestedZones(suggested).length, 15, "não repete");
assert.equal(z.addSuggestedZones([zone("b-x", "Bairro União", 1)]).length, 15, "quem já está como apelido não entra de novo");

// Painel: o campo "Bairro" sugere a MESMA lista que o cliente vê, sem repetir o que já está em outra linha
const names = (list) => list.map((item) => item.name);
const all = z.zoneNameSuggestions([], "");
assert.equal(all.length, 15);
assert.equal(all[0].name, "Aeroporto");
assert.deepEqual(names(all), [...names(all)].sort((a, b) => a.localeCompare(b, "pt-BR")), "alfabética, como pro cliente");
assert.deepEqual(names(all), names(z.offeredZones({ v: 1, enabled: true, outsideMode: "fee", outsideFee: 7, zones: [] })), "mesmos bairros e mesma ordem que o cliente");
assert.deepEqual(names(z.zoneNameSuggestions([], "cidade a")), ["Cidade Alta"]);
assert.deepEqual(names(z.zoneNameSuggestions([], "CIDADE")), ["Cidade Alta"], "sem maiúscula nem acento");
assert.deepEqual(names(z.zoneNameSuggestions([], "zh")), ["ZH1", "ZH3"]);
assert.deepEqual(names(z.zoneNameSuggestions([], "jd flores")), ["Jardim das Flores"], "apelido também acha");
assert.deepEqual(names(z.zoneNameSuggestions([], "uniao")), ["União"]);
assert.deepEqual(z.zoneNameSuggestions([], "bairro que não existe"), []);
const taken = [zone("b-x", "Cidade Alta", 8), zone("b-y", "Jd das Flores", null)];
assert.deepEqual(z.zoneNameSuggestions(taken, "cidade"), [], "quem já está em outra linha não é sugerido de novo");
assert.ok(!names(z.zoneNameSuggestions(taken, "")).includes("Jardim das Flores"), "nem quando a outra linha escreveu de outro jeito");
assert.equal(z.zoneNameSuggestions(taken, "").length, 13);
assert.equal(z.findExactZone(taken, "cidade  alta")?.id, "b-x", "o que já está em outra linha é reconhecido");
assert.equal(z.findExactZone(taken, "Cidade Nova"), undefined);
// A linha que o dono está editando não conta como "outra linha": o nome que ela já tem continua aparecendo
assert.deepEqual(names(z.zoneNameSuggestions([zone("b-y", "Jd das Flores", null)], "cidade")), ["Cidade Alta"]);
assert.deepEqual(names(z.zoneNameSuggestions([], "Cidade Alta")), ["Cidade Alta"]);

// Painel: ids fixos (o cliente guarda só o id do bairro que escolheu)
const allSuggestions = z.zoneNameSuggestions([], "");
assert.ok(allSuggestions.every((item) => item.id.endsWith("-0000")), "id fixo");
assert.deepEqual(allSuggestions.map((item) => item.id), z.offeredZones({ v: 1, enabled: true, outsideMode: "fee", outsideFee: 7, zones: [] }).map((item) => item.id), "mesmo id que o cliente enxerga");
assert.ok(!names(z.zoneNameSuggestions([zone("b-h", "Hilton", null, { hidden: true })], "")).includes("Hilton"), "linha oculta continua ocupando o nome");
assert.ok(!names(z.zoneNameSuggestions([zone("b-i", "Industrial", null, { aliases: ["indistrial", "zona industrial"] })], "")).includes("Setor Industrial"), "apelido de outra linha esconde a sugestão (igual ao cliente)");
assert.equal(z.findExactZone([zone("b-f", "Jardim das Flores", 10)], "Jd. das  Flores")?.id, "b-f", "jd vale jardim");
const cfgWith = (zones) => ({ v: 1, enabled: true, outsideMode: "fee", outsideFee: 7, zones });

// Sem "Outros nomes": apelido só vem da lista de sempre (código). O que estiver guardado no banco é ignorado.
// Caso real: alguém escreveu vários bairros em "Outros nomes" do Alto dos Lagos e eles sumiram da lista do cliente (pagavam R$ 7 como Alto dos Lagos).
const storedBad = JSON.stringify({ v: 1, enabled: true, outsideMode: "fee", outsideFee: 7, zones: [
  { id: "b-alto-lagos-0000", name: "Alto dos Lagos", price: 7, aliases: ["BOM FUTURO", "CENTRO", "CIDADE ALTA", "JARDIM DAS FLORES", "UNIÃO", "ZC1"] },
  { id: "b-peixoto-de-azevedo-ab12", name: "Peixoto de Azevedo", price: 35, aliases: ["peixoto"], pinned: false },
] });
const healed = z.parseZones(storedBad);
assert.deepEqual(healed.zones[0].aliases, ["altos dos lagos"], "só o apelido da lista de sempre; os guardados no banco saem");
assert.equal(healed.zones[1].aliases, undefined, "bairro fora da lista de sempre fica sem apelido");
const healedOffer = z.offeredZones(healed);
for (const wanted of ["Centro", "Cidade Alta", "Bom Futuro", "União", "Jardim das Flores", "ZC1", "Alto dos Lagos", "Peixoto de Azevedo"]) assert.ok(names(healedOffer).includes(wanted), `${wanted} volta pra lista do cliente`);
assert.equal(healedOffer.length, 16, "15 da lista de sempre + Peixoto, ninguém some nem repete");
assert.deepEqual(names(z.searchZones(healedOffer, "Cidade Alta")), ["Cidade Alta"], "digitar Cidade Alta acha Cidade Alta (não o Alto dos Lagos)");
assert.equal(z.findExactZone(healedOffer, "zc1")?.name, "ZC1");
assert.equal(healedOffer.find((item) => item.name === "Cidade Alta").price, 7, "sem valor: paga o padrão");
assert.equal(healedOffer.find((item) => item.name === "Alto dos Lagos").price, 7);
// Depois da loja cadastrar ZC1 e Cidade Alta, cada um cobra o seu
const healedWithPrices = z.parseZones(JSON.stringify({ ...JSON.parse(storedBad), zones: [...JSON.parse(storedBad).zones, { id: "b-zc1-0000", name: "ZC1", price: 15 }, { id: "b-cidade-alta-0000", name: "Cidade Alta", price: 8 }] }));
assert.equal(z.offeredZones(healedWithPrices).find((item) => item.name === "ZC1").price, 15);
assert.equal(z.offeredZones(healedWithPrices).find((item) => item.name === "Cidade Alta").price, 8);
assert.equal(z.offeredZones(healedWithPrices).find((item) => item.name === "Alto dos Lagos").price, 7);
assert.equal(z.checkZones(healedWithPrices), null);
// Cadastrado da lista de sempre continua achado pelo apelido dele (vem do código)
const zcRow = z.parseZones(JSON.stringify({ v: 1, enabled: true, outsideMode: "fee", outsideFee: 7, zones: [{ id: "b-zc1-0000", name: "ZC1", price: 15 }] })).zones[0];
assert.deepEqual(zcRow.aliases, ["zc 01", "ZC1-003"]);
assert.equal(z.findExactZone([zcRow], "zc 01")?.id, "b-zc1-0000");
assert.deepEqual(z.parseZones(JSON.stringify({ v: 1, enabled: true, outsideMode: "fee", outsideFee: 7, zones: [{ id: "b-flores", name: "Jd das Flores", price: 10 }] })).zones[0].aliases, ["jd das flores"], "mesmo escrito de outro jeito");
// O que vai pro banco nunca leva apelido
assert.ok(!z.serializeZones(config).includes("aliases"), "salvar não grava apelidos");
assert.ok(!z.serializeZones({ ...config, zones: suggested }).includes("aliases"));
assert.equal(z.checkZones({ ...config, zones: [zone("b-x", "A", 1, { aliases: ["x".repeat(z.MAX_ZONE_NAME + 1)] })] }), null, "apelido não é mais conferido (ninguém escreve)");

// Nome repetido contra os apelidos da lista de sempre: o painel monta as linhas SEM apelidos, mas o cliente enxerga com eles. A conferência tem que ver igual (senão o cliente cairia na linha errada).
const asPanel = (...rows) => rows.map(([id, name, price]) => ({ id, name, price })); // como o painel monta
assert.match(z.checkZones(cfgWith(asPanel(["b-1", "Alto dos Lagos", 7], ["b-2", "Altos dos Lagos", 12]))), /repetido/, "Altos dos Lagos ao lado de Alto dos Lagos");
assert.match(z.checkZones(cfgWith(asPanel(["b-1", "Setor Industrial", 8], ["b-2", "Zona Industrial", 10]))), /repetido/, "Zona Industrial ao lado de Setor Industrial");
assert.match(z.checkZones(cfgWith(asPanel(["b-1", "ZC1", 15], ["b-2", "zc 01", 9]))), /repetido/, "zc 01 ao lado de ZC1");
assert.equal(z.checkZones(cfgWith(asPanel(["b-1", "Alto dos Lagos", 7], ["b-2", "Cidade Alta", 8], ["b-3", "ZC1", 15]))), null, "bairros diferentes continuam passando");
assert.equal(z.findExactZone(asPanel(["b-1", "Alto dos Lagos", 7]), "altos dos lagos")?.id, "b-1", "o aviso do painel (já está em outra linha) enxerga o apelido do código");
assert.deepEqual(names(z.zoneNameSuggestions(asPanel(["b-1", "Alto dos Lagos", 7]), "altos")), [], "e não sugere de novo o mesmo bairro");
// Marca antiga guardada no banco não reordena nada
assert.equal(names(z.offeredZones(z.parseZones(JSON.stringify({ v: 1, enabled: true, outsideMode: "fee", outsideFee: 7, zones: [{ id: "b-centro-0000", name: "Centro", price: 7, pinned: true }] }))))[0], "Aeroporto", "pinned antigo no banco é ignorado");

// Cidade vizinha (Peixoto de Azevedo): SEMPRE primeiro na lista do cliente, sem a loja fazer nada; o resto segue em ordem alfabética
const withPeixoto = cfgWith([zone("b-peixoto", "Peixoto de Azevedo", 35), zone("b-zc1", "ZC1", 15)]);
const peixotoNames = names(z.offeredZones(withPeixoto));
assert.equal(peixotoNames[0], "Peixoto de Azevedo", "vem primeiro");
assert.equal(z.offeredZones(withPeixoto)[0].price, 35, "e cobra o valor dela");
assert.deepEqual(peixotoNames.slice(1), [...peixotoNames.slice(1)].sort((a, b) => a.localeCompare(b, "pt-BR")), "o resto continua alfabético");
assert.equal(peixotoNames.length, new Set(peixotoNames).size, "ninguém repetido");
assert.equal(names(z.offeredZones(cfgWith([zone("b-centro", "Centro", 7)])))[0], "Aeroporto", "sem Peixoto cadastrado: tudo alfabético");
assert.equal(names(z.offeredZones(cfgWith([zone("b-p", "Peixoto", 35)])))[0], "Peixoto", "escrito só Peixoto também vem primeiro");
assert.match(names(z.offeredZones(cfgWith([zone("b-p", "  PEIXOTO  de azevedo ", 35)])))[0], /peixoto/i, "maiúscula e espaço não atrapalham");
assert.equal(names(z.offeredZones(z.parseZones(JSON.stringify({ v: 1, enabled: true, outsideMode: "fee", outsideFee: 7, zones: [{ id: "b-p", name: "Peixoto de Azevedo", price: 35, pinned: false }] }))))[0], "Peixoto de Azevedo", "marca antiga guardada no banco não desfaz");
assert.equal(z.parseZones(z.serializeZones(withPeixoto)).zones[0].pinned, undefined, "não guarda marca nenhuma");
for (const yes of ["Peixoto de Azevedo", "peixoto", "  PEIXOTO ", "Peixoto - MT"]) assert.equal(z.isNeighborCity({ name: yes }), true, yes);
for (const no of ["Centro", "Bairro Peixoto", "Peixotinho", "", "Alto dos Lagos"]) assert.equal(z.isNeighborCity({ name: no }), false, no);
assert.equal(z.checkZones(withPeixoto), null);
const blockPeixoto = { v: 1, enabled: true, outsideMode: "block", outsideFee: null, zones: [zone("b-z", "Z Distante", 20), zone("b-peixoto", "Peixoto de Azevedo", 35), zone("b-y", "Y Longe", 18)] };
assert.deepEqual(names(z.offeredZones(blockPeixoto)), ["Peixoto de Azevedo", "Z Distante", "Y Longe"], "sem valor padrão: Peixoto primeiro, os outros na mesma ordem");
assert.ok(!names(z.offeredZones(cfgWith([zone("b-peixoto", "Peixoto de Azevedo", 35, { hidden: true })]))).includes("Peixoto de Azevedo"), "oculta não aparece");
assert.deepEqual(z.quoteZone(withPeixoto, "b-peixoto"), { kind: "zone", zone: z.offeredZones(withPeixoto)[0], fee: 35 });

// Endereço no pedido: pior caso cabe em 300
const worst = z.zoneLocation("r".repeat(z.MAX_STREET), "n".repeat(z.MAX_HOUSE_NUMBER), "b".repeat(z.MAX_OUTSIDE_NAME), true);
assert.ok(worst.length <= 300 && worst.endsWith("(fora da lista)"), String(worst.length));
assert.equal(z.zoneLocation("r".repeat(400), "1", "Centro", false).length, 300);
assert.equal(z.zoneLocation("Rua 1", "10", "Centro", false), "Rua 1, nº 10 - Centro");

// Centavos: toda entrada com 3 casas até o teto arredonda com o meio pra cima
for (let k = 0; k <= z.MAX_ZONE_PRICE * 1000; k++) assert.equal(z.roundCents(Number((k / 1000).toFixed(3))), Math.floor((k + 5) / 10) / 100, String(k));
assert.ok(Number.isNaN(z.roundCents(Number("abc"))));

console.log("deliveryZones: tudo certo");
