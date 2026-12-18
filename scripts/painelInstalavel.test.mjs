// Confere que só o painel vira aplicativo e que o site do cliente continua sem oferecer instalar.
// Rodar: node scripts/painelInstalavel.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { tornarPainelInstalavel, PAINEL_MANIFEST } from "../src/painelInstalavel.ts";

const lerJson = (arquivo) => JSON.parse(fs.readFileSync(new URL(`../public/${arquivo}`, import.meta.url), "utf8"));

// Documento de mentira, só com o que a função usa.
function fakeDoc(baseURI, comManifest) {
  const nos = [];
  const novo = (tag) => { const attrs = {}; return { tag, attrs, setAttribute: (k, v) => { attrs[k] = v; } }; };
  if (comManifest) { const l = novo("link"); l.attrs.rel = "manifest"; l.attrs.href = "/site.webmanifest"; nos.push(l); }
  return {
    baseURI, nos,
    head: { append: (n) => nos.push(n) },
    createElement: novo,
    querySelector: (sel) => {
      const m = sel.match(/^(\w+)\[(\w+)="([^"]+)"\]$/);
      return nos.find((n) => n.tag === m[1] && n.attrs[m[2]] === m[3]) ?? null;
    },
  };
}

// 1) Troca o manifest que já existe (caso do site de verdade) e não cria um segundo.
const real = fakeDoc("https://soobayakisoba.com.br/", true);
tornarPainelInstalavel(real);
assert.equal(real.nos.filter((n) => n.tag === "link").length, 1);
assert.equal(real.querySelector('link[rel="manifest"]').attrs.href, "https://soobayakisoba.com.br/painel.webmanifest");
assert.equal(real.querySelector('meta[name="apple-mobile-web-app-title"]').attrs.content, "Painel Sooba");
assert.equal(real.querySelector('meta[name="apple-mobile-web-app-capable"]').attrs.content, "yes");

// 2) Sem manifest na página: cria um. E rodar de novo não duplica nada.
const sem = fakeDoc("http://127.0.0.1:5919/dev", false);
tornarPainelInstalavel(sem); tornarPainelInstalavel(sem);
assert.equal(sem.nos.filter((n) => n.tag === "link").length, 1);
assert.equal(sem.nos.filter((n) => n.tag === "meta").length, 4);
assert.equal(sem.querySelector('link[rel="manifest"]').attrs.href, "http://127.0.0.1:5919/painel.webmanifest");

// 3) O manifest do painel: abre direto no painel, como aplicativo, com os ícones que existem.
const painel = lerJson(PAINEL_MANIFEST);
assert.equal(painel.display, "standalone");
assert.equal(painel.start_url, "./#admin");
assert.equal(painel.scope, "./");
assert.ok(painel.name && painel.short_name && painel.id);
for (const icone of painel.icons) assert.ok(fs.existsSync(new URL(`../public/${icone.src}`, import.meta.url)), `ícone faltando: ${icone.src}`);
assert.deepEqual(painel.icons.map((i) => i.sizes).sort(), ["192x192", "512x512"]);

// 4) O site do cliente NÃO pode virar instalável sem querer.
const site = lerJson("site.webmanifest");
assert.equal(site.display, "browser");
assert.equal(site.start_url, "./");

console.log("painelInstalavel: tudo certo");
