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
assert.equal(z.quoteZone(saved10, "b-b").kind, "none", "bairro sem valor nao aparece pro cliente");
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

// Endereço no pedido: pior caso cabe em 300
const worst = z.zoneLocation("r".repeat(z.MAX_STREET), "n".repeat(z.MAX_HOUSE_NUMBER), "b".repeat(z.MAX_OUTSIDE_NAME), true);
assert.ok(worst.length <= 300 && worst.endsWith("(fora da lista)"), String(worst.length));
assert.equal(z.zoneLocation("r".repeat(400), "1", "Centro", false).length, 300);
assert.equal(z.zoneLocation("Rua 1", "10", "Centro", false), "Rua 1, nº 10 - Centro");

// Centavos: toda entrada com 3 casas até o teto arredonda com o meio pra cima
for (let k = 0; k <= z.MAX_ZONE_PRICE * 1000; k++) assert.equal(z.roundCents(Number((k / 1000).toFixed(3))), Math.floor((k + 5) / 10) / 100, String(k));
assert.ok(Number.isNaN(z.roundCents(Number("abc"))));

console.log("deliveryZones: tudo certo");
