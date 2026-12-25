// Cardápio só com preço confirmado pelo servidor + conferência de versão. Rodar: node scripts/sitePreco.test.mjs
import assert from "node:assert/strict";
import { build } from "esbuild";
import { freshSiteEnabled, watchNewVersion, FRESH_SITE_FOR_EVERYONE } from "../src/freshSite.ts";

// --- chave do teste
const caixa = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
const s = caixa();
assert.equal(FRESH_SITE_FOR_EVERYONE, true, "liberado pra todos em 24/12/2026");
assert.equal(freshSiteEnabled("", s), true, "cliente comum tem a trava");
assert.equal(freshSiteEnabled("?atualizado=0", s), true, "liberado: não se desliga pelo endereço");
assert.equal(freshSiteEnabled("", s, false), false, "chave desligada: cliente comum não muda");
assert.equal(freshSiteEnabled("?atualizado=1", s, false), true);
assert.equal(freshSiteEnabled("", s, false), true, "o aparelho lembra");
assert.equal(freshSiteEnabled("?atualizado=0", s, false), false);
assert.equal(freshSiteEnabled("", s, false), false);
const quebrada = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); }, removeItem: () => {} };
assert.equal(freshSiteEnabled("?atualizado=1", quebrada, false), true);
assert.equal(freshSiteEnabled("", quebrada, false), false);

// --- trava: só libera quando o SERVIDOR responde os três
const stubs = {
  "firebase/firestore": "export const doc = (_db, c, id) => id; export const onSnapshot = (id, opts, next, error) => { globalThis.__ouvintes.push({ id, opts, next, error }); return () => { globalThis.__desligados++; }; };",
  "./firebase": "export const db = {};",
};
const saida = await build({
  entryPoints: ["src/menuReady.ts"], bundle: true, format: "esm", write: false,
  plugins: [{ name: "stubs", setup: (b) => {
    b.onResolve({ filter: /^(firebase\/firestore|\.\/firebase)$/ }, (a) => ({ path: a.path, namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => ({ contents: stubs[a.path] }));
  } }],
});
const { subscribeMenuReady } = await import(`data:text/javascript;base64,${Buffer.from(saida.outputFiles[0].text).toString("base64")}`);
const ligar = () => { globalThis.__ouvintes = []; globalThis.__desligados = 0; const vistos = []; const desligar = subscribeMenuReady((st) => vistos.push(st)); return { vistos, desligar, o: Object.fromEntries(globalThis.__ouvintes.map((x) => [x.id, x])) }; };
const snap = (fromCache) => ({ metadata: { fromCache } });

let t = ligar();
assert.deepEqual(Object.keys(t.o).sort(), ["hiddenItems", "priceOverrides", "soldOut"]);
assert.ok(Object.values(t.o).every((x) => x.opts.includeMetadataChanges));
for (const x of Object.values(t.o)) x.next(snap(true));
assert.deepEqual(t.vistos, [], "resposta da memória do aparelho não libera");
t.o.priceOverrides.next(snap(false)); t.o.hiddenItems.next(snap(false));
assert.deepEqual(t.vistos, [], "faltando um, não libera");
t.o.soldOut.next(snap(false));
assert.deepEqual(t.vistos, ["pronto"]);
t.o.soldOut.error(new Error("depois")); t.o.priceOverrides.next(snap(false));
assert.deepEqual(t.vistos, ["pronto"], "depois de pronto não volta atrás");
t.desligar(); assert.equal(globalThis.__desligados, 3);

t = ligar();
t.o.priceOverrides.error(new Error("permission-denied"));
t.o.hiddenItems.next(snap(false)); t.o.soldOut.next(snap(false)); t.o.priceOverrides.next(snap(false));
assert.deepEqual(t.vistos, ["falhou"], "falhou não vira pronto");

// --- versão nova
const versao = async (atual, resposta) => {
  const avisos = [];
  globalThis.document = { querySelector: () => (atual ? { getAttribute: () => atual } : null), addEventListener() {}, removeEventListener() {}, visibilityState: "visible" };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  globalThis.fetch = async () => resposta();
  const parar = watchNewVersion((id) => avisos.push(id));
  await new Promise((r) => setTimeout(r, 10)); parar();
  return avisos;
};
const ok = (texto) => () => ({ ok: true, text: async () => texto });
assert.deepEqual(await versao("aaa", ok("bbb\n")), ["bbb"]);
assert.deepEqual(await versao("aaa", ok("aaa")), []);
assert.deepEqual(await versao("aaa", ok("<!DOCTYPE html>")), [], "página de erro não é versão");
assert.deepEqual(await versao("aaa", () => ({ ok: false, text: async () => "bbb" })), []);
assert.deepEqual(await versao("aaa", () => { throw new Error("sem internet"); }), []);
assert.deepEqual(await versao(null, ok("bbb")), []);
console.log("sitePreco: tudo certo");
process.exit(0);
