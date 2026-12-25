// Item esgotado, excluído ou combo de outro dia não pode continuar no pedido.
import assert from "node:assert/strict";
import { unavailableCartIds } from "../src/cartAvailability.ts";

const regras = {
  hidden: new Set(["excluido", "legume-excluido"]),
  soldOut: new Set(["ceviche", "medio-frango"]),
  comboDays: new Map([["combo-hoje", [3, 4]], ["combo-ontem", [3]], ["combo-sem-dia", []]]),
  today: 4,
};
const fora = (...ids) => unavailableCartIds(ids, regras);

assert.deepEqual(fora("temaki", "temaki#a1", "temaki#a1::brocolis", "extra-hashi"), [], "item à venda, adicional e item do fechamento ficam");
assert.deepEqual(fora("ceviche", "temaki"), ["ceviche"], "esgotado");
assert.deepEqual(fora("excluido"), ["excluido"], "excluído do site");
assert.deepEqual(fora("medio-frango#k1", "medio-frango#k2::brocolis"), ["medio-frango#k1", "medio-frango#k2::brocolis"], "cada unidade do yaki esgotado, com os adicionais dela");
assert.deepEqual(fora("temaki#a1::legume-excluido"), ["temaki#a1::legume-excluido"], "adicional excluído sai sozinho");
assert.deepEqual(fora("combo-hoje", "combo-ontem", "combo-sem-dia"), ["combo-ontem", "combo-sem-dia"], "só o combo de hoje");
assert.deepEqual(unavailableCartIds(["combo-que-ainda-nao-chegou"], { ...regras, comboDays: new Map() }), [], "combo que ainda não carregou não é acusado");

console.log("carrinhoDisponivel: tudo certo");
