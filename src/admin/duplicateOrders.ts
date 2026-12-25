// Só regra — aviso de "Possível duplicado" na lista de pedidos.
import type { OrderRecord } from "./adminData";

// Assinatura do pedido (itens + total) — dois pedidos com a mesma assinatura,
// do MESMO telefone, feitos poucos minutos um do outro, provavelmente são o
// mesmo cliente tentando de novo (ex.: internet fraca). Clientes diferentes
// pedindo a mesma coisa por coincidência não contam como duplicado.
// Cada yakisoba leva um sufixo "#..." sorteado no aparelho: ele sai da assinatura, senão o repetido nunca bate.
const orderSignature = (order: OrderRecord) => order.items.map((item) => `${item.id.replace(/#[^:]*/g, "")}:${item.quantity}`).sort().join("|") + `#${order.total}`;
const normalizePhone = (phone: string) => phone.replace(/\D/g, "");
const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;

export function findDuplicateSuspects(orders: OrderRecord[]): Set<string> {
  const suspects = new Set<string>();
  for (let i = 0; i < orders.length; i++) {
    for (let j = i + 1; j < orders.length; j++) {
      const a = orders[i];
      const b = orders[j];
      // Sem telefone (pedido de balcão, gravado como "-") não dá pra saber se é a mesma pessoa.
      const phone = normalizePhone(a.customerPhone);
      const samePerson = phone !== "" && phone === normalizePhone(b.customerPhone);
      if (samePerson && orderSignature(a) === orderSignature(b) && Math.abs(a.createdAt.getTime() - b.createdAt.getTime()) <= DUPLICATE_WINDOW_MS) {
        suspects.add(a.id);
        suspects.add(b.id);
      }
    }
  }
  return suspects;
}
