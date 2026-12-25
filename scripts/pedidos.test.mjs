// Pedidos: ordem das linhas, lista de pedidos do painel, estoque, planilha e duplicados. Rodar: node scripts/pedidos.test.mjs
import assert from "node:assert/strict";
import { build } from "esbuild";

const stubs = {
  "firebase/firestore": "export const collection = () => ({}); export const doc = (...args) => ({ id: 'x', path: args.slice(1).join('/') }); export const onSnapshot = (_q, ...rest) => { globalThis.__escuta = rest.find((x) => typeof x === 'function'); return () => {}; }; export const runTransaction = async (_db, fn) => (globalThis.__tx ? fn(globalThis.__tx) : 0); export const serverTimestamp = () => 0; export const getDocs = async () => ({ docs: [] }); export const getDocsFromServer = getDocs; export const query = () => ({}); export const where = () => ({}); export const deleteDoc = async () => {}; export class QuerySnapshot {} export class Timestamp { static fromDate(d) { return d; } } export const setDoc = async () => {};",
  "../firebase": "export const db = {};",
  "./firebase": "export const db = {};",
};
async function load(entry) {
  const out = await build({
    entryPoints: [entry], bundle: true, format: "esm", write: false, platform: "node",
    plugins: [{ name: "stubs", setup: (b) => {
      b.onResolve({ filter: /^(firebase\/firestore|\.\.?\/firebase)$/ }, (a) => ({ path: a.path, namespace: "stub" }));
      b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => ({ contents: stubs[a.path] }));
    } }],
  });
  return import("data:text/javascript;base64," + Buffer.from(out.outputFiles[0].text).toString("base64"));
}

// --- ordem das linhas (o caso real: acompanhamento posto depois de já ter outro prato)
const { groupOrderItems } = await load("src/orderLines.ts");
const frango = { id: "frango#1", name: "Frango 500g", quantity: 1, unitPrice: 40, lineTotal: 40 };
const carne = { id: "carne#2", name: "Carne 750g", quantity: 1, unitPrice: 55, lineTotal: 55 };
const brocolis = { id: "frango#1::brocolis", name: "Brocolis", quantity: 1, unitPrice: 5, lineTotal: 5, parentId: "frango#1" };
const hashi = { id: "extra-hashi", name: "Hashi", quantity: 2, unitPrice: 0, lineTotal: 0 };
const solto = { id: "sumiu::repolho", name: "Repolho", quantity: 1, unitPrice: 3, lineTotal: 3, parentId: "sumiu" };
const ids = (list) => list.map((item) => item.id);
assert.deepEqual(ids(groupOrderItems([frango, carne, brocolis])), ["frango#1", "frango#1::brocolis", "carne#2"]);
assert.deepEqual(ids(groupOrderItems([hashi, solto, carne, frango, brocolis])), ["carne#2", "frango#1", "frango#1::brocolis", "sumiu::repolho", "extra-hashi"]);
assert.equal(groupOrderItems([frango, frango, brocolis]).length, 3, "linha repetida não duplica o acompanhamento");
assert.deepEqual(groupOrderItems([]), []);

const { buildReceiptLines, receiptPreviewText } = await load("src/admin/receiptLayout.ts");
const order = { id: "a", orderNumber: 7, customerName: "Ana", customerPhone: "6699", items: [frango, carne, brocolis], total: 100, deliveryFee: 0, notes: "", createdAt: new Date(), paymentMethod: "pix", cutlery: "hashi", deliveryType: "retirada", location: "" };
const paper = receiptPreviewText(buildReceiptLines(order));
assert.ok(paper.indexOf("FRANGO") < paper.indexOf("BROCOLIS") && paper.indexOf("BROCOLIS") < paper.indexOf("CARNE"), "o brócolis sai embaixo do frango:\n" + paper);



// --- possível duplicado: o sufixo de cada yakisoba não pode esconder o repetido; sem telefone não marca ninguém
const { findDuplicateSuspects } = await load("src/admin/duplicateOrders.ts");
const pedido = (id, phone, itemId, minutos = 0) => ({ id, customerPhone: phone, total: 40, createdAt: new Date(2026, 11, 24, 20, minutos), items: [{ id: itemId, quantity: 1 }] });
assert.deepEqual([...findDuplicateSuspects([pedido("a", "(66) 9 1111-1111", "frango#x1"), pedido("b", "66911111111", "frango#z9", 3)])], ["a", "b"]);
assert.equal(findDuplicateSuspects([pedido("a", "-", "coca"), pedido("b", "-", "coca", 1)]).size, 0, "dois de balcão sem telefone");
assert.equal(findDuplicateSuspects([pedido("a", "66911111111", "frango#1"), pedido("b", "66911111111", "carne#2", 1)]).size, 0);
assert.equal(findDuplicateSuspects([pedido("a", "66911111111", "coca"), pedido("b", "66911111111", "coca", 30)]).size, 0, "longe no tempo");
console.log("duplicados ok");

// --- linha estragada (o pedido é gravado sem login): não derruba o painel nem vira NaN no estoque
const { sanitizeOrderItems } = await load("src/admin/orderItems.ts");
const sujo = sanitizeOrderItems([null, {}, "x", { id: 5, name: {}, quantity: "a", lineTotal: NaN, parentId: 3 }, { id: "a", name: "A", quantity: 1e6, unitPrice: 1, lineTotal: 2 }, frango, brocolis]);
assert.equal(sujo.length, 7);
assert.ok(sujo.every((item) => typeof item.id === "string" && typeof item.name === "string" && Number.isFinite(item.quantity) && Number.isFinite(item.lineTotal)));
assert.equal(sujo[4].quantity, 0, "quantidade absurda");
assert.deepEqual(sujo.slice(5), [frango, brocolis], "linha boa passa igual");
assert.deepEqual(sanitizeOrderItems("x"), []);
assert.deepEqual(sanitizeOrderItems(undefined), []);
const { bestSellers } = await load("src/admin/adminData.ts");
assert.doesNotThrow(() => bestSellers([{ items: sujo }], 5));

const { computeIngredientUsage, totalUsageByIngredient } = await load("src/admin/stockDeduction.ts");
const receitas = { frango: [{ ingredientId: "arroz", quantity: 100 }] };
const consumo = computeIngredientUsage([null, {}, { id: "frango", quantity: "a" }, { id: "frango", quantity: 1e6 }, { id: "frango", quantity: -3 }, { id: "frango#1", quantity: 2 }], receitas);
assert.deepEqual(totalUsageByIngredient(consumo.consumptions), { arroz: 200 });
console.log("linhas estragadas ok");

// --- planilha: texto do cliente não vira fórmula no Excel
const { ordersToCsv } = await load("src/admin/backupFormat.ts");
const csv = ordersToCsv([{ id: "a", data: { orderNumber: 1, customerName: "=HIPERLINK(\"x\";\"y\")", customerPhone: "-", notes: "@soma", location: "Rua A", items: [null, { quantity: 1, name: "Coca" }], subtotal: 7, total: 7 } }]);
assert.ok(csv.includes("\"'=HIPERLINK(\"\"x\"\";\"\"y\"\")\""), csv);
assert.ok(csv.includes(";'@soma"), csv);
assert.ok(csv.includes(";-;"), "telefone '-' do pedido manual continua '-':\n" + csv);
assert.ok(csv.includes("1x Coca"));
console.log("planilha ok");

// --- bairro sugerido depois de renomear: o id tem que ser sempre o mesmo de uma leitura pra outra
const { newZoneId } = await load("src/deliveryZones.ts");
const ocupado = new Set(["b-centro-0000"]);
assert.equal(newZoneId("Centro", ocupado, () => 0), "b-centro-0001");
assert.equal(newZoneId("Centro", ocupado, () => 0), "b-centro-0001");
console.log("bairro ok");

// --- impressão: uma de cada vez, e uma falha não trava as próximas
const { oneAtATime } = await load("src/admin/printer.ts");
const log = [];
const escrever = oneAtATime(async (bytes) => { log.push("ini " + bytes[0]); await new Promise((r) => setTimeout(r, 5)); if (bytes[0] === 2) throw new Error("sem papel"); log.push("fim " + bytes[0]); });
const resultados = await Promise.allSettled([escrever([1]), escrever([2]), escrever([3])]);
assert.deepEqual(log, ["ini 1", "fim 1", "ini 2", "ini 3", "fim 3"]);
assert.deepEqual(resultados.map((r) => r.status), ["fulfilled", "rejected", "fulfilled"]);
console.log("impressao ok");

// --- pedidos ao vivo: a lista vazia do aparelho (internet ruim) não vale antes do servidor responder
{
  const { subscribeToRecentOrders } = await load("src/admin/adminData.ts");
  const recebidos = [];
  globalThis.__escuta = null;
  const fora = subscribeToRecentOrders((lista) => recebidos.push(lista.length), () => {});
  const snap = (fromCache, n, mudancas) => ({ metadata: { fromCache }, docs: Array.from({ length: n }, (_, i) => ({ id: "p" + i, data: () => ({}) })), docChanges: () => Array(mudancas) });
  globalThis.__escuta(snap(true, 0, 0));
  assert.deepEqual(recebidos, [], "lista vazia do aparelho ignorada");
  globalThis.__escuta(snap(false, 3, 3));
  globalThis.__escuta(snap(false, 3, 0));
  globalThis.__escuta(snap(true, 4, 1));
  assert.deepEqual(recebidos, [3, 4]);
  fora?.();
}
console.log("pedidos ao vivo ok");

// --- pedido manual tentado de novo: se já tinha gravado, devolve o número e não grava por cima
{
  const { registerOrder } = await load("src/orders.ts");
  const gravados = [];
  const banco = (salvo) => ({
    get: async (ref) => (ref.path === "counters/orders" ? { exists: () => true, data: () => ({ current: 6 }) } : { exists: () => salvo, data: () => ({ orderNumber: 3 }) }),
    set: (ref, value) => gravados.push(value),
  });
  globalThis.__tx = banco(true);
  let jaGravado = 0;
  assert.equal(await registerOrder({}, "abc", () => { jaGravado++; }), 3);
  assert.equal(jaGravado, 1, "o painel fica sabendo que a tentativa anterior tinha gravado");
  assert.equal(gravados.length, 0);
  globalThis.__tx = banco(false);
  assert.equal(await registerOrder({}, "abc", () => { jaGravado++; }), 7);
  assert.equal(jaGravado, 1);
  assert.equal(gravados.length, 2);
  globalThis.__tx = undefined;
}
console.log("pedido manual ok");

// --- dinheiro com ponto de milhar ("1.500" é mil e quinhentos, não um e cinquenta)
const { parseReais, parseNumber } = await load("src/admin/stockFormat.ts");
assert.equal(parseReais("1.500"), 1500);
assert.equal(parseReais(" 1.500,50 "), 1500.5);
assert.equal(parseReais("12.345.678"), 12345678);
assert.equal(parseReais("1,5"), 1.5);
assert.equal(parseReais("1.5"), 1.5);
assert.equal(parseReais("0.125"), 0.125);
assert.ok(Number.isNaN(parseReais("abc")));
assert.equal(parseNumber("1.500"), 1.5, "quantidade (kg, litros) não muda");
console.log("dinheiro ok");

// --- observação do cliente que começa com "Talher:" não pode sumir do papel
const { parseOrderNotes } = await load("src/admin/receiptLayout.ts");
assert.deepEqual(parseOrderNotes("PEDIDO MANUAL (balcão) | Talher: Hashi | sem cebola"), { madeBy: "balcão", cutlery: "Hashi", adapter: false, obs: "sem cebola" });
assert.equal(parseOrderNotes("Talher: colocar 3 a mais").obs, "Talher: colocar 3 a mais");
console.log("observacao ok");

// --- planilha: telefone com +55 continua como foi digitado
const comMais = ordersToCsv([{ id: "b", data: { orderNumber: 2, customerName: "+1+1", customerPhone: "+55 66 99999-9999", items: [] } }]);
assert.ok(comMais.includes(";+55 66 99999-9999;"), comMais);
assert.ok(comMais.includes("'+1+1"), comMais);
console.log("telefone ok");
