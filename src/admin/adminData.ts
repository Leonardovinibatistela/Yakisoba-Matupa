import { isCheckoutExtraId } from "../checkoutExtras";
import { collection, deleteDoc, doc, getDocs, getDocsFromServer, onSnapshot, query, QuerySnapshot, Timestamp, where } from "firebase/firestore";
import { db } from "../firebase";
import { sanitizeOrderItems } from "./orderItems";
import type { OrderLineItem } from "../orders";

export type OrderRecord = {
  id: string;
  orderNumber: number;
  customerName: string;
  customerPhone: string;
  items: OrderLineItem[];
  total: number;
  /** Taxa de entrega cobrada do cliente (já está dentro de `total`). 0 na retirada. */
  deliveryFee: number;
  notes: string;
  createdAt: Date;
  paymentMethod: "pix" | "cartao" | "debito" | "dinheiro" | "";
  /** Talher que o cliente pediu (pedido antigo, sem esse campo, vem vazio). */
  cutlery: "hashi" | "garfo" | "nenhum" | "";
  /** Quando a cozinha marcou o pedido como pronto (null = ainda por preparar). */
  kitchenReadyAt: Date | null;
  deliveryType: "retirada" | "entrega" | "";
  location: string;
  stockDeducted: boolean;
  ingredientCost: number;
  missingRecipeItemIds: string[];
  incompleteCostItemIds: string[];
  deductedIngredients: { ingredientId: string; quantity: number }[];
};

export function startOfDay(date: Date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function endOfDay(date: Date) {
  const d = startOfDay(date);
  d.setDate(d.getDate() + 1);
  return d;
}

export function startOfWeek(date: Date) {
  const d = startOfDay(date);
  const day = d.getDay(); // 0 = domingo
  const diffToMonday = day === 0 ? 6 : day - 1;
  d.setDate(d.getDate() - diffToMonday);
  return d;
}

export function startOfMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), 1, 0, 0, 0, 0);
}

export function endOfMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth() + 1, 1, 0, 0, 0, 0);
}

function mapSnapshotToOrders(snapshot: QuerySnapshot): OrderRecord[] {
  return snapshot.docs.map((docSnap) => {
    const data = docSnap.data();
    const createdAt = data.createdAt instanceof Timestamp ? data.createdAt.toDate() : new Date();
    return { id: docSnap.id, orderNumber: data.orderNumber ?? 0, customerName: data.customerName ?? "", customerPhone: data.customerPhone ?? "", items: sanitizeOrderItems(data.items), total: data.total ?? 0, deliveryFee: typeof data.deliveryFee === "number" ? data.deliveryFee : 0, notes: data.notes ?? "", createdAt, paymentMethod: data.paymentMethod ?? "", cutlery: data.cutlery ?? "", kitchenReadyAt: data.kitchenReadyAt instanceof Timestamp ? data.kitchenReadyAt.toDate() : null, deliveryType: data.deliveryType ?? "", location: data.location ?? "", stockDeducted: data.stockDeducted ?? false, ingredientCost: data.ingredientCost ?? 0, missingRecipeItemIds: data.missingRecipeItemIds ?? [], incompleteCostItemIds: data.incompleteCostItemIds ?? [], deductedIngredients: data.deductedIngredients ?? [] };
  });
}

/**
 * Busca pedidos entre duas datas (usado pro "hoje/semana/mês" ao vivo e pra pesquisa de um dia específico).
 * serverOnly: só aceita resposta do servidor (se estiver sem internet dá erro em vez de devolver uma lista vazia/parcial do cache) —
 * usado por quem publica algo pro site a partir desses pedidos (ver "Mais pedidos").
 */
export async function fetchOrdersBetween(from: Date, to: Date, options: { serverOnly?: boolean } = {}): Promise<OrderRecord[]> {
  const ordersQuery = query(collection(db, "orders"), where("createdAt", ">=", Timestamp.fromDate(from)), where("createdAt", "<", Timestamp.fromDate(to)));
  const snapshot = options.serverOnly ? await getDocsFromServer(ordersQuery) : await getDocs(ordersQuery);
  return mapSnapshotToOrders(snapshot);
}

/** De quando em diante os pedidos "ao vivo" (hoje/semana/mês) são lidos: início da semana ou do mês, o que vier primeiro. */
export function recentOrdersStart(now: Date): Date {
  const monthStart = startOfMonth(now);
  const weekStart = startOfWeek(now);
  return weekStart < monthStart ? weekStart : monthStart;
}

/** Busca tudo desde o início da semana ou do mês (o que vier primeiro) até agora — cobre hoje/semana/mês numa única consulta. */
export async function fetchRecentOrders(): Promise<OrderRecord[]> {
  const now = new Date();
  return fetchOrdersBetween(recentOrdersStart(now), endOfDay(now));
}

/**
 * Igual fetchRecentOrders, mas ao vivo: chama onUpdate toda vez que um pedido
 * novo chega, sem precisar recarregar a página. Retorna a função pra parar de
 * escutar (chamar quando o componente desmontar).
 */
export function subscribeToRecentOrders(onUpdate: (orders: OrderRecord[]) => void, onError: (error: unknown) => void): () => void {
  const queryStart = recentOrdersStart(new Date());
  const ordersQuery = query(collection(db, "orders"), where("createdAt", ">=", Timestamp.fromDate(queryStart)));
  // Internet ruim: o Firebase entrega primeiro uma lista vazia do aparelho. Se ela valesse, o mês inteiro pareceria pedido novo
  // (sino, baixa de estoque e impressão de tudo). Nada é entregue antes da primeira resposta do servidor.
  let synced = false;
  return onSnapshot(ordersQuery, { includeMetadataChanges: true }, (snapshot) => {
    if (!synced && snapshot.metadata.fromCache) return;
    if (synced && snapshot.docChanges().length === 0) return;
    synced = true;
    onUpdate(mapSnapshotToOrders(snapshot));
  }, onError);
}

export function sumRevenue(orders: OrderRecord[]) {
  return orders.reduce((total, order) => total + order.total, 0);
}

// Bebidas não entram no ranking de "mais vendidos" — o objetivo desse ranking
// é ajudar a planejar produção de comida, e uma bebida barata vendendo em
// quantidade acabaria tomando o lugar de um prato no top 5. Acompanhamentos de yakisoba
// (linhas com "::" no id) também ficam de fora, pelo mesmo motivo. Atualiza esse
// conjunto sempre que adicionar uma bebida nova no cardápio (src/App.tsx).
const DRINK_ITEM_IDS = new Set(["coca-lata", "agua-com-gas", "coca-1-5"]);

export function bestSellers(orders: OrderRecord[], limit: number) {
  const quantityByItem = new Map<string, number>();
  orders.forEach((order) => order.items.forEach((item) => {
    if (DRINK_ITEM_IDS.has(item.id)) return;
    if (item.id.includes("::")) return; // acompanhamento (brócolis, repolho...) não é prato: não entra no ranking
    if (isCheckoutExtraId(item.id)) return; // adicional do fechamento (hashi, tarê...) também não
    quantityByItem.set(item.name, (quantityByItem.get(item.name) ?? 0) + item.quantity);
  }));
  return Array.from(quantityByItem.entries())
    .map(([name, quantity]) => ({ name, quantity }))
    .sort((a, b) => b.quantity - a.quantity)
    .slice(0, limit);
}

/** Apaga um pedido (ex.: duplicado por engano) — só o admin autenticado pode. */
export function deleteOrder(id: string): Promise<void> {
  return deleteDoc(doc(db, "orders", id));
}

export function ordersInRange(orders: OrderRecord[], from: Date, to?: Date) {
  return orders.filter((order) => order.createdAt >= from && (!to || order.createdAt < to));
}

const weekdayLabels = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

/** Soma o faturamento por dia da semana (domingo a sábado, nessa ordem) para o conjunto de pedidos passado. */
export function revenueByWeekday(orders: OrderRecord[]) {
  const totals = [0, 0, 0, 0, 0, 0, 0];
  orders.forEach((order) => { totals[order.createdAt.getDay()] += order.total; });
  return weekdayLabels.map((label, index) => ({ label, total: totals[index] }));
}
