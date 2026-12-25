// Só regra — as linhas de um pedido vêm de fora (o site grava sem login): uma linha estragada não pode derrubar o painel nem o estoque.
import type { OrderLineItem } from "../orders";

/** Teto folgado por linha: acima disso é lixo, não pedido. */
export const MAX_LINE_QUANTITY = 500;

export const isLineQuantity = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0 && (value as number) <= MAX_LINE_QUANTITY;

const asText = (value: unknown, fallback: string) => (typeof value === "string" ? value : fallback);
const asNumber = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

export function sanitizeOrderItems(raw: unknown): OrderLineItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((entry: unknown, index) => {
    const item = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    return {
      id: asText(item.id, `invalido-${index}`),
      name: asText(item.name, "Item inválido"),
      quantity: isLineQuantity(item.quantity) ? item.quantity : 0,
      unitPrice: asNumber(item.unitPrice),
      lineTotal: asNumber(item.lineTotal),
      ...(typeof item.parentId === "string" && item.parentId ? { parentId: item.parentId } : {}),
    };
  });
}
