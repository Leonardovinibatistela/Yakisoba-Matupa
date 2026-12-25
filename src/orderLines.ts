// Só regra — sem tela nem Firebase. Ordem de leitura das linhas de um pedido (recibo, painel e o pedido gravado).
import { isCheckoutExtraId } from "./checkoutExtras";

type Line = { id: string; parentId?: string };

/** O acompanhamento é uma linha recuada embaixo do prato; o extra do fechamento (hashi, tarê...) também. */
export const isSubLine = (item: Line): boolean => Boolean(item.parentId) || isCheckoutExtraId(item.id);

/**
 * Cada prato seguido dos próprios acompanhamentos; depois os sem prato e, por último, os extras do fechamento.
 * O pedido é gravado na ordem em que o cliente foi clicando: sem arrumar, o acompanhamento sai embaixo do prato errado.
 */
export function groupOrderItems<T extends Line>(items: readonly T[]): T[] {
  const waiting = new Set(items.filter((item) => item.parentId));
  const grouped: T[] = [];
  for (const dish of items.filter((item) => !isSubLine(item))) {
    grouped.push(dish);
    for (const addon of waiting) {
      if (addon.parentId !== dish.id) continue;
      grouped.push(addon);
      waiting.delete(addon);
    }
  }
  return [...grouped, ...waiting, ...items.filter((item) => !item.parentId && isCheckoutExtraId(item.id))];
}
