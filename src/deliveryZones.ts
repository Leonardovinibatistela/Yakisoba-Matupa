// Taxa de entrega por bairro. Só regra — nada de Firebase nem de tela aqui, pra dar pra testar sozinho.
// O dono cadastra os bairros e os valores no painel (aba Entregas); o cliente escolhe o bairro e a taxa aparece sozinha.
// A tabela fica num documento de leitura pública: só nomes de bairro e preços, nunca dado de cliente.

export type Zone = { id: string; name: string; /** null = sem valor: paga o valor padrão (se a loja não entrega pelo site, nem aparece pro cliente). */ price: number | null; /** Só quem vem da lista de sempre tem apelidos (o código define). A loja não escreve apelidos: apelido de um bairro esconderia o outro do cliente. */ aliases?: string[]; hidden?: boolean };
export type OfferedZone = Zone & { price: number };
export type ZonesConfig = { v: 1; enabled: boolean; /** Bairro sem valor ou fora da lista: não entregar pelo site, ou cobrar outsideFee (o valor padrão). */ outsideMode: "block" | "fee"; outsideFee: number | null; zones: Zone[] };

/** Quem nunca configurou: desligado, e (quando ligar) bairro fora da lista paga R$ 7 (a mesma taxa fixa de sempre). Só os bairros cadastrados com valor cobram o valor deles. O dono muda no painel. */
export const EMPTY_ZONES: ZonesConfig = { v: 1, enabled: false, outsideMode: "fee", outsideFee: 7, zones: [] };
/** Escolha "Meu bairro não está na lista" (os ids de bairro começam com "b-", nunca colidem). */
export const OUTSIDE_PICK = "fora";

export const MAX_ZONES = 200;
export const MAX_ZONE_NAME = 40;
export const MAX_OUTSIDE_NAME = 60;
export const MAX_ZONE_PRICE = 100; // mesmo teto de deliveryFee nas regras do Firestore
export const MAX_ZONES_TEXT = 20000;
export const MAX_STREET = 150;
export const MAX_HOUSE_NUMBER = 20;
const ID_FORMAT = /^b-[a-z0-9-]{1,48}$/;

/** Centavos com o meio pra cima: sem a folga, 2,675 viraria 2,67 (267,4999… no computador). */
export const roundCents = (value: number): number => Math.round(value * 100 + 1e-7) / 100;
const isPrice = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_ZONE_PRICE;
export const normalizeZoneName = (name: string): string => name.trim().replace(/\s+/g, " ");

/** Pra comparar o que foi digitado: sem acento nem maiúscula, pontuação vira espaço e "jd" vale "jardim". */
export const foldZone = (text: string): string =>
  text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\bjd\b/g, "jardim");
/** Sem espaços também: "zh 1" é o mesmo que "ZH1". */
const tight = (text: string): string => foldZone(text).replace(/ /g, "");
/** Os nomes pelos quais um bairro é achado: o nome e os apelidos da lista de sempre (vêm do código, pelo nome; a loja não escreve apelidos). Vale igual pro cliente e pro painel, pra não aceitar no painel o que o cliente confundiria. */
const labelsOf = (zone: Pick<Zone, "name" | "aliases">): string[] => [zone.name, ...(zone.aliases ?? builtInAliases(zone.name))];

/** Cidade vizinha (Peixoto de Azevedo): vem SEMPRE em primeiro na lista do cliente e é oferecida quando o que ele digitou não acha nenhum bairro. Fica no código, a loja não precisa (nem consegue) mexer. */
export const isNeighborCity = (zone: Pick<Zone, "name">): boolean => /^peixoto\b/.test(foldZone(zone.name));

/** Bairros que a loja cadastrou COM valor (visíveis). Pra ligar a taxa por bairro é preciso ter pelo menos um. */
export const pricedZones = (config: ZonesConfig): OfferedZone[] => config.zones.filter((zone): zone is OfferedZone => !zone.hidden && zone.price !== null);

/** Valor padrão de quem mora em bairro sem valor. null = a loja escolheu não entregar pelo site nesses bairros. */
export const defaultFee = (config: ZonesConfig): number | null => (config.outsideMode === "fee" ? config.outsideFee : null);

/**
 * A lista que o cliente vê.
 * Cobrando o valor padrão: TODOS os bairros (os sugeridos de sempre + os que a loja cadastrou), em ordem alfabética, pra todo mundo achar o seu.
 * A cidade vizinha (Peixoto de Azevedo) vem sempre antes dos outros.
 * O bairro cadastrado com valor cobra o valor dele; todo o resto cobra o valor padrão. "Ocultar" tira o bairro da lista.
 * Sem valor padrão (não entrega pelo site): só os bairros cadastrados com valor.
 */
export function offeredZones(config: ZonesConfig): OfferedZone[] {
  const fee = defaultFee(config);
  if (fee === null) return [...pricedZones(config)].sort((a, b) => Number(isNeighborCity(b)) - Number(isNeighborCity(a))); // estável: só a cidade vizinha sobe
  // random fixo: o id dos sugeridos tem que ser o mesmo em toda leitura (a escolha do cliente guarda só o id).
  return addSuggestedZones(config.zones, () => 0)
    .filter((zone) => !zone.hidden)
    .map((zone) => ({ ...zone, price: zone.price ?? fee }))
    .sort((a, b) => Number(isNeighborCity(b)) - Number(isNeighborCity(a)) || a.name.localeCompare(b.name, "pt-BR")); // a cidade vizinha vem primeiro
}

/** Vale pro visitante? Ligado (ou em modo de teste) e com pelo menos um bairro com valor. Senão o site segue como antes. */
export const zonesActive = (config: ZonesConfig | null, testMode: boolean): config is ZonesConfig => config !== null && (config.enabled || testMode) && pricedZones(config).length > 0;

/** Sugestões enquanto digita: cada palavra digitada é começo de palavra do nome ou de um apelido. */
export function searchZones<T extends Zone>(zones: T[], query: string): T[] {
  const folded = foldZone(query);
  if (!folded) return zones;
  const words = folded.split(" ");
  return zones.filter((zone) => labelsOf(zone).some((label) => {
    const parts = foldZone(label).split(" ");
    return words.every((word) => parts.some((part) => part.startsWith(word))) || tight(label).startsWith(tight(query));
  }));
}

/** O texto digitado é exatamente um bairro (ou apelido)? */
export function findExactZone<T extends Zone>(zones: T[], text: string): T | undefined {
  const wanted = tight(text);
  return wanted ? zones.find((zone) => labelsOf(zone).some((label) => tight(label) === wanted)) : undefined;
}

export type ZoneQuote = { kind: "none" } | { kind: "zone"; zone: OfferedZone; fee: number } | { kind: "outside"; fee: number } | { kind: "blocked" };

/** A taxa da escolha, lida da tabela atual. "none" com um id = o bairro saiu da lista depois de escolhido. */
export function quoteZone(config: ZonesConfig, pick: string | null): ZoneQuote {
  if (pick === OUTSIDE_PICK) return config.outsideMode === "fee" && config.outsideFee !== null ? { kind: "outside", fee: config.outsideFee } : { kind: "blocked" };
  const zone = offeredZones(config).find((candidate) => candidate.id === pick);
  return zone ? { kind: "zone", zone, fee: zone.price } : { kind: "none" };
}

/** Endereço gravado no pedido (as regras aceitam até 300 caracteres). */
export const zoneLocation = (street: string, houseNumber: string, neighborhood: string, outside: boolean): string =>
  `${street}, nº ${houseNumber} - ${neighborhood}${outside ? " (fora da lista)" : ""}`.slice(0, 300);

/** O que vai pro banco: sem apelidos (eles vêm do código, não de quem usa o painel). */
export const serializeZones = (config: ZonesConfig): string => JSON.stringify({ ...config, zones: config.zones.map(({ aliases: _aliases, ...zone }) => zone) });

/** Lê o texto guardado. null = nada salvo ou texto estragado (o site segue como antes). Item estragado é ignorado. Apelidos guardados no banco são ignorados (valem só os da lista de sempre). */
export function parseZones(raw: unknown): ZonesConfig | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_ZONES_TEXT) return null;
  let data: Record<string, unknown>;
  try { data = JSON.parse(raw) as Record<string, unknown>; } catch { return null; }
  if (!data || typeof data !== "object" || data.v !== 1 || !Array.isArray(data.zones)) return null;
  const seen = new Set<string>();
  const zones: Zone[] = [];
  for (const entry of data.zones as unknown[]) {
    if (!entry || typeof entry !== "object") continue;
    const { id, name, price, hidden } = entry as Record<string, unknown>;
    if (typeof id !== "string" || !ID_FORMAT.test(id) || seen.has(id)) continue;
    if (typeof name !== "string" || !tight(name) || normalizeZoneName(name).length > MAX_ZONE_NAME) continue;
    if (price !== null && !isPrice(price)) continue;
    seen.add(id);
    const cleanName = normalizeZoneName(name);
    const aliases = builtInAliases(cleanName);
    zones.push({ id, name: cleanName, price: price === null ? null : roundCents(price), ...(aliases.length ? { aliases } : {}), ...(hidden === true ? { hidden: true } : {}) });
    if (zones.length >= MAX_ZONES) break;
  }
  return { v: 1, enabled: data.enabled === true, outsideMode: data.outsideMode === "fee" ? "fee" : "block", outsideFee: isPrice(data.outsideFee) ? roundCents(data.outsideFee) : null, zones };
}

/** Confere a tabela antes de salvar. Devolve a mensagem em português, ou null quando está tudo certo. */
export function checkZones(config: ZonesConfig): string | null {
  if (config.zones.length > MAX_ZONES) return `O máximo é ${MAX_ZONES} bairros.`;
  const owners = new Map<string, Zone>();
  for (const zone of config.zones) {
    if (!tight(zone.name)) return "Tem bairro sem nome. Escreva o nome ou remova a linha.";
    if (normalizeZoneName(zone.name).length > MAX_ZONE_NAME) return `O nome "${zone.name}" passou de ${MAX_ZONE_NAME} letras.`;
    if (zone.price !== null && !isPrice(zone.price)) return `O valor de "${zone.name}" tem que ser um número de 0 a ${MAX_ZONE_PRICE} (ou vazio).`;
    for (const label of labelsOf(zone)) {
      const key = tight(label);
      const owner = owners.get(key);
      if (owner && owner !== zone) return `"${label}" está repetido: aparece em "${owner.name}" e em "${zone.name}".`;
      if (key) owners.set(key, zone);
    }
  }
  if (config.outsideMode === "fee" && config.outsideFee !== null && !isPrice(config.outsideFee)) return `O valor pra bairro fora da lista tem que ser um número de 0 a ${MAX_ZONE_PRICE}.`;
  if (config.enabled && pricedZones(config).length === 0) return "Pra ligar, coloque o valor de pelo menos um bairro.";
  if (serializeZones(config).length > MAX_ZONES_TEXT) return "A lista ficou grande demais. Tire alguns bairros.";
  return null;
}

/** Id novo: "b-" + nome sem acento + 4 letras/números ao acaso. */
export function newZoneId(name: string, taken: ReadonlySet<string>, random: () => number = Math.random): string {
  const slug = foldZone(name).replace(/ /g, "-").slice(0, 24).replace(/-+$/, "") || "bairro";
  for (let attempt = 0; attempt < 30; attempt++) {
    // Soma a tentativa: com o mesmo sorteio (linha da lista de sempre renomeada) o id continua o mesmo de uma leitura pra outra.
    const id = `b-${slug}-${((Math.floor(random() * 36 ** 4) + attempt) % 36 ** 4).toString(36).padStart(4, "0")}`;
    if (!taken.has(id)) return id;
  }
  return `b-${slug}-${Date.now().toString(36)}`;
}

// Lista de partida, tirada dos bairros mais escritos nos pedidos. SEM preço: quem decide os valores é o dono.
const SUGGESTED_ZONES: { name: string; aliases?: string[] }[] = [
  { name: "Centro" }, { name: "Cidade Alta" }, { name: "Alto dos Lagos", aliases: ["altos dos lagos"] }, { name: "Jardim das Flores", aliases: ["jd das flores"] },
  { name: "União", aliases: ["bairro uniao"] }, { name: "Bom Futuro" }, { name: "ZH1", aliases: ["zh 1"] }, { name: "ZH3" }, { name: "ZC1", aliases: ["zc 01", "ZC1-003"] },
  { name: "Setor Industrial", aliases: ["indistrial", "zona industrial"] }, { name: "Bom Jardim" }, { name: "Linha da Rodoviária" }, { name: "Zona Rural", aliases: ["ZR1"] },
  { name: "Aeroporto" }, { name: "Hilton" },
];

/**
 * O que o painel sugere ao escrever o nome de um bairro: os MESMOS bairros que o cliente vê (a lista de sempre), em ordem alfabética,
 * sem os que já estão em outra linha da tabela. Escolher aqui, em vez de digitar do zero, evita o mesmo bairro escrito de dois jeitos.
 */
export function zoneNameSuggestions(others: Zone[], query: string): Zone[] {
  return searchZones(addSuggestedZones(others, () => 0).slice(others.length), query).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

/** Os apelidos de um bairro da lista de sempre (ex.: "zc 01" pro ZC1), pelo nome. Só o código define apelidos: a loja não escreve. */
let builtInAliasesByName: Map<string, string[]> | null = null;
function builtInAliases(name: string): string[] {
  if (!builtInAliasesByName) builtInAliasesByName = new Map(SUGGESTED_ZONES.map((suggestion) => [tight(suggestion.name), suggestion.aliases ?? []]));
  return builtInAliasesByName.get(tight(name)) ?? [];
}

/** Acrescenta só os sugeridos que ainda não estão na lista (nem como apelido). */
export function addSuggestedZones(zones: Zone[], random: () => number = Math.random): Zone[] {
  const out = [...zones];
  const taken = new Set(out.flatMap(labelsOf).map(tight));
  for (const suggestion of SUGGESTED_ZONES) {
    if (out.length >= MAX_ZONES || labelsOf(suggestion).some((label) => taken.has(tight(label)))) continue;
    out.push({ id: newZoneId(suggestion.name, new Set(out.map((zone) => zone.id)), random), price: null, ...suggestion });
    labelsOf(suggestion).forEach((label) => taken.add(tight(label)));
  }
  return out;
}

export const ZONES_TEST_STORAGE_KEY = "sooba-bairros-teste";
type TinyStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Modo de teste: ?bairros=1 liga neste aparelho (e lembra), ?bairros=0 desliga. Armazenamento bloqueado não quebra. */
export function zonesTestEnabled(search: string, storage: TinyStorage | null): boolean {
  let flag: string | null = null;
  try { flag = new URLSearchParams(search).get("bairros"); } catch { flag = null; }
  try {
    if (flag === "1") { storage?.setItem(ZONES_TEST_STORAGE_KEY, "1"); return true; }
    if (flag === "0") { storage?.removeItem(ZONES_TEST_STORAGE_KEY); return false; }
    return storage?.getItem(ZONES_TEST_STORAGE_KEY) === "1";
  } catch {
    return flag === "1";
  }
}

/** zonesTestEnabled com o endereço e o armazenamento deste navegador. */
export function zonesTestFromBrowser(): boolean {
  let storage: Storage | null = null;
  try { storage = window.localStorage; } catch { storage = null; }
  return zonesTestEnabled(window.location.search, storage);
}
