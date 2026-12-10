import type { OrderRecord } from "./adminData";
import type { Ingredient } from "./ingredients";
import type { Recipes } from "./recipes";
import type { PaymentFeeRates, PaymentMethod } from "./paymentFees";
import type { OrderCostRates } from "./orderCosts";
import { resolveRecipeItemId } from "./recipeIds";

// Só contas — nada de tela nem de Firebase aqui, pra dar pra testar sozinho.

/**
 * Como o custo de um pedido foi calculado:
 * - "completo": o pedido descontou estoque e todos os pratos tinham ficha técnica com custo real;
 * - "parcial": descontou, mas algum prato estava sem ficha técnica ou com ingrediente sem custo (custo subestimado);
 * - "sem-custo": nunca descontou estoque (pedido de antes do sistema, ou falha) — o custo dele entra como R$ 0.
 */
export type CostStatus = "completo" | "parcial" | "sem-custo";

export function orderCostStatus(order: OrderRecord): CostStatus {
  if (!order.stockDeducted) return "sem-custo";
  if (order.missingRecipeItemIds.length > 0 || order.incompleteCostItemIds.length > 0) return "parcial";
  return "completo";
}

export const orderFee = (order: OrderRecord, rates: PaymentFeeRates): number => order.total * (rates[order.paymentMethod as PaymentMethod] ?? 0);

/** Embalagem vale pra todo pedido; motoboy só pra entrega. Calculado com os valores de hoje (igual a taxa de pagamento), então vale também pros pedidos antigos. */
export const orderPackaging = (costs: OrderCostRates): number => costs.packaging;
export const orderCourier = (order: OrderRecord, costs: OrderCostRates): number => (order.deliveryType === "entrega" ? costs.courier : 0);

export type PeriodSummary = {
  orders: number;
  bruto: number;
  custo: number;
  taxas: number;
  embalagem: number;
  motoboy: number;
  /** pedidos de entrega (base do custo de motoboy) */
  entregas: number;
  /** quanto do bruto é taxa de entrega cobrada dos clientes (não é venda de comida) */
  taxaEntrega: number;
  /** bruto − ingredientes − taxas de pagamento − embalagem − motoboy (ainda sem gastos fixos) */
  margem: number;
  margemPct: number | null;
  ticket: number | null;
  completos: number;
  parciais: number;
  semCusto: number;
  /** % de margem olhando só os pedidos com custo completo — é o número mais confiável pra projetar o resto. */
  margemPctCompleta: number | null;
};

export function summarizeOrders(orders: OrderRecord[], rates: PaymentFeeRates, costs: OrderCostRates): PeriodSummary {
  let bruto = 0, custo = 0, taxas = 0, embalagem = 0, motoboy = 0, entregas = 0, taxaEntrega = 0;
  let completos = 0, parciais = 0, semCusto = 0;
  let brutoCompleto = 0, margemCompleta = 0;
  orders.forEach((order) => {
    const fee = orderFee(order, rates);
    const packaging = orderPackaging(costs);
    const courier = orderCourier(order, costs);
    bruto += order.total;
    custo += order.ingredientCost;
    taxas += fee;
    embalagem += packaging;
    motoboy += courier;
    if (order.deliveryType === "entrega") entregas += 1;
    taxaEntrega += order.deliveryFee;
    const status = orderCostStatus(order);
    if (status === "completo") { completos += 1; brutoCompleto += order.total; margemCompleta += order.total - order.ingredientCost - fee - packaging - courier; }
    else if (status === "parcial") parciais += 1;
    else semCusto += 1;
  });
  const margem = bruto - custo - taxas - embalagem - motoboy;
  return {
    orders: orders.length, bruto, custo, taxas, embalagem, motoboy, entregas, taxaEntrega, margem,
    margemPct: bruto > 0 ? margem / bruto : null,
    ticket: orders.length > 0 ? bruto / orders.length : null,
    completos, parciais, semCusto,
    margemPctCompleta: brutoCompleto > 0 ? margemCompleta / brutoCompleto : null,
  };
}

export type BreakEven = {
  fixedTotal: number;
  /** margem usada na conta (fração, ex.: 0.62) e de onde ela veio */
  marginPct: number | null;
  basis: "completa" | "estimada";
  /** faturamento do mês necessário pra cobrir os gastos fixos */
  needed: number | null;
  missing: number;
  covered: boolean;
  /** 0 a 1 */
  progress: number;
  projected: number;
  daysElapsed: number;
  daysInMonth: number;
};

/** Ponto de equilíbrio do mês: quanto precisa vender pra pagar os gastos fixos, e quanto já foi. */
export function breakEven(month: PeriodSummary, fixedTotal: number, now: Date): BreakEven {
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysElapsed = Math.max(1, now.getDate());
  const basis: "completa" | "estimada" = month.margemPctCompleta !== null ? "completa" : "estimada";
  const marginPct = month.margemPctCompleta ?? month.margemPct;
  const needed = fixedTotal <= 0 ? 0 : marginPct !== null && marginPct > 0 ? fixedTotal / marginPct : null;
  const covered = needed !== null && month.bruto >= needed;
  return {
    fixedTotal, marginPct, basis, needed,
    missing: needed !== null ? Math.max(0, needed - month.bruto) : 0,
    covered,
    progress: needed === null ? 0 : needed === 0 ? 1 : Math.min(1, month.bruto / needed),
    projected: (month.bruto / daysElapsed) * daysInMonth,
    daysElapsed, daysInMonth,
  };
}

export type PaymentRow = { method: PaymentMethod | "outro"; orders: number; bruto: number; rate: number; fee: number };

export function paymentBreakdown(orders: OrderRecord[], rates: PaymentFeeRates): PaymentRow[] {
  const methods: (PaymentMethod | "outro")[] = ["pix", "cartao", "debito", "dinheiro", "outro"];
  return methods.map((method) => {
    const group = orders.filter((order) => (method === "outro" ? !["pix", "cartao", "debito", "dinheiro"].includes(order.paymentMethod) : order.paymentMethod === method));
    const bruto = group.reduce((sum, order) => sum + order.total, 0);
    const rate = method === "outro" ? 0 : rates[method] ?? 0;
    return { method, orders: group.length, bruto, rate, fee: bruto * rate };
  }).filter((row) => row.orders > 0 || row.method !== "outro");
}

export type DeliveryKind = "entrega" | "retirada" | "semTipo";
export const DELIVERY_KINDS: DeliveryKind[] = ["entrega", "retirada", "semTipo"];
export const deliveryKindOf = (order: OrderRecord): DeliveryKind => (order.deliveryType === "entrega" ? "entrega" : order.deliveryType === "retirada" ? "retirada" : "semTipo");
export type DeliveryCounts = { orders: number; bruto: number };
export type DeliverySplit = Record<DeliveryKind, DeliveryCounts>;

/** Quantos pedidos (e quanto de venda) foram por entrega, por retirada ou sem o tipo marcado (pedido antigo ou digitado à mão). */
export function deliverySplit(orders: OrderRecord[]): DeliverySplit {
  const split: DeliverySplit = { entrega: { orders: 0, bruto: 0 }, retirada: { orders: 0, bruto: 0 }, semTipo: { orders: 0, bruto: 0 } };
  orders.forEach((order) => {
    const kind = deliveryKindOf(order);
    split[kind].orders += 1;
    split[kind].bruto += order.total;
  });
  return split;
}

export type SalesCell = { orders: number; bruto: number };
/** "cartao" = crédito e "debito" = débito; "outro" = pedido sem forma de pagamento marcada. */
export type PaymentKey = "pix" | "dinheiro" | "cartao" | "debito" | "outro";
export const PAYMENT_KEYS: PaymentKey[] = ["pix", "dinheiro", "cartao", "debito", "outro"];
export const paymentKeyOf = (order: OrderRecord): PaymentKey => (order.paymentMethod === "pix" || order.paymentMethod === "dinheiro" || order.paymentMethod === "cartao" || order.paymentMethod === "debito" ? order.paymentMethod : "outro");

export type DaySales = {
  total: SalesCell;
  byKind: Record<DeliveryKind, SalesCell>;
  byPayment: Record<PaymentKey, SalesCell>;
  /** tipo (entrega/retirada) x forma de pagamento — ex.: quantas entregas foram pagas em dinheiro */
  cross: Record<DeliveryKind, Record<PaymentKey, SalesCell>>;
};

/** Conta os pedidos por tipo (entrega/retirada), por forma de pagamento e pelos dois juntos. "bruto" é o total do pedido (inclui a taxa de entrega). */
export function daySales(orders: OrderRecord[]): DaySales {
  const cell = (): SalesCell => ({ orders: 0, bruto: 0 });
  const payments = (): Record<PaymentKey, SalesCell> => ({ pix: cell(), dinheiro: cell(), cartao: cell(), debito: cell(), outro: cell() });
  const sales: DaySales = { total: cell(), byKind: { entrega: cell(), retirada: cell(), semTipo: cell() }, byPayment: payments(), cross: { entrega: payments(), retirada: payments(), semTipo: payments() } };
  orders.forEach((order) => {
    const kind = deliveryKindOf(order);
    const payment = paymentKeyOf(order);
    [sales.total, sales.byKind[kind], sales.byPayment[payment], sales.cross[kind][payment]].forEach((target) => { target.orders += 1; target.bruto += order.total; });
  });
  return sales;
}

/** Crédito + débito juntos ("cartão") — é como o dono pensa na hora de comparar com Pix e dinheiro. */
export const cardTotal = (byPayment: Record<PaymentKey, SalesCell>): SalesCell => ({ orders: byPayment.cartao.orders + byPayment.debito.orders, bruto: byPayment.cartao.bruto + byPayment.debito.bruto });

/** Quem tem MAIS pedidos (ou mais R$, em metric "bruto"). null se ninguém vendeu ou se os dois primeiros empataram nessa medida — nunca desempata com a outra. */
export function leaderKey<K extends string>(entries: { key: K; cell: SalesCell }[], metric: "orders" | "bruto" = "orders"): K | null {
  const live = entries.filter((entry) => entry.cell.orders > 0).sort((a, b) => b.cell[metric] - a.cell[metric]);
  if (live.length === 0) return null;
  if (live.length > 1 && Math.abs(live[0].cell[metric] - live[1].cell[metric]) < 0.005) return null;
  return live[0].key;
}

/** Quem está empatado no TOPO (2 ou mais), na mesma medida e tolerância do leaderKey. Lista vazia se ninguém empatou no topo. */
export function topTiedKeys<K extends string>(entries: { key: K; cell: SalesCell }[], metric: "orders" | "bruto" = "orders"): K[] {
  const live = entries.filter((entry) => entry.cell.orders > 0);
  if (live.length < 2) return [];
  const best = Math.max(...live.map((entry) => entry.cell[metric]));
  const tied = live.filter((entry) => Math.abs(entry.cell[metric] - best) < 0.005);
  return tied.length > 1 ? tied.map((entry) => entry.key) : [];
}

const pad2 = (value: number) => String(value).padStart(2, "0");
/** Data no formato do <input type="date"> ("2026-12-09"), no fuso do aparelho. */
export const dayInputValue = (date: Date): string => date.getFullYear() + "-" + pad2(date.getMonth() + 1) + "-" + pad2(date.getDate());
/** Lê "2026-12-09" como data local (meia-noite). null se estiver vazio ou for uma data que não existe. */
export function parseDayValue(value: string): Date | null {
  const parts = value.split("-");
  if (parts.length !== 3) return null;
  const [year, month, day] = parts.map(Number);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day) || year < 2000) return null;
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}
/** Anda alguns dias pra frente/trás a partir de uma data "2026-12-09" (negativo = pra trás). */
export function shiftDayValue(value: string, deltaDays: number): string | null {
  const base = parseDayValue(value);
  if (!base) return null;
  base.setDate(base.getDate() + deltaDays);
  return dayInputValue(base);
}

/** Quantas unidades de cada prato/adicional/combo foram vendidas (pelo id da ficha técnica, então "medio-frango#abc" conta como "medio-frango"). */
export function soldByItem(orders: OrderRecord[]): Map<string, number> {
  const sold = new Map<string, number>();
  orders.forEach((order) => order.items.forEach((item) => {
    const id = resolveRecipeItemId(item.id);
    sold.set(id, (sold.get(id) ?? 0) + item.quantity);
  }));
  return sold;
}

export type CatalogItem = { id: string; name: string; price: number; hidden?: boolean };

export type RecipeCostResult = { cost: number; complete: boolean; missingNames: string[] };

/** Custo atual de um prato pela ficha técnica de hoje (não é o custo histórico do que já foi vendido). null = sem ficha técnica. */
export function recipeCost(itemId: string, recipes: Recipes, ingredients: Ingredient[]): RecipeCostResult | null {
  const recipe = recipes[itemId];
  if (!recipe || recipe.length === 0) return null;
  const missingNames: string[] = [];
  const cost = recipe.reduce((total, entry) => {
    const ingredient = ingredients.find((candidate) => candidate.id === entry.ingredientId);
    if (!ingredient) missingNames.push("ingrediente removido");
    else if (ingredient.avgCost <= 0) missingNames.push(ingredient.name);
    return total + entry.quantity * (ingredient?.avgCost ?? 0);
  }, 0);
  return { cost, complete: missingNames.length === 0, missingNames };
}

export type DishRow = { id: string; name: string; price: number; cost: number; margin: number; marginPct: number | null; sold: number; profit: number; complete: boolean; missingNames: string[] };
export type DishWithoutRecipe = { id: string; name: string; sold: number };

/** Separa os pratos (que ainda estão no cardápio) entre os que têm ficha técnica e os que não têm. Item excluído do site fica de fora. */
export function analyzeDishes(catalog: CatalogItem[], recipes: Recipes, ingredients: Ingredient[], sold: Map<string, number>): { withRecipe: DishRow[]; withoutRecipe: DishWithoutRecipe[] } {
  const withRecipe: DishRow[] = [];
  const withoutRecipe: DishWithoutRecipe[] = [];
  catalog.filter((item) => !item.hidden).forEach((item) => {
    const soldQuantity = sold.get(item.id) ?? 0;
    const result = recipeCost(item.id, recipes, ingredients);
    if (!result) { withoutRecipe.push({ id: item.id, name: item.name, sold: soldQuantity }); return; }
    const margin = item.price - result.cost;
    withRecipe.push({ id: item.id, name: item.name, price: item.price, cost: result.cost, margin, marginPct: item.price > 0 ? margin / item.price : null, sold: soldQuantity, profit: margin * soldQuantity, complete: result.complete, missingNames: result.missingNames });
  });
  withoutRecipe.sort((a, b) => b.sold - a.sold || a.name.localeCompare(b.name, "pt-BR"));
  return { withRecipe, withoutRecipe };
}

/** Ingredientes que entram em alguma ficha técnica mas ainda não têm nenhuma compra registrada (custo desconhecido). */
export function ingredientsWithoutCost(ingredients: Ingredient[], recipes: Recipes): Ingredient[] {
  const used = new Set<string>();
  Object.values(recipes).forEach((rows) => rows.forEach((row) => used.add(row.ingredientId)));
  return ingredients.filter((ingredient) => used.has(ingredient.id) && ingredient.avgCost <= 0);
}

/**
 * Menor preço terminado em ,90 que dá pelo menos a margem desejada (0 a 1) sobre o custo.
 * Margem = (preço − custo) ÷ preço, igual à da tabela "Lucro por prato". null se não der pra calcular.
 */
export function suggestPrice(cost: number, targetMargin: number): number | null {
  if (!(cost > 0) || !(targetMargin >= 0) || targetMargin >= 0.95) return null;
  const raw = cost / (1 - targetMargin);
  let candidate = Math.floor(raw) + 0.9;
  if (candidate < raw - 1e-9) candidate += 1;
  return Math.round(candidate * 100) / 100;
}

export type PriceSimulation = {
  price: number;
  /** quanto sobra por prato depois do custo dos ingredientes */
  sobra: number;
  marginPct: number | null;
  /** lucro do mês com este preço, SE vender a mesma quantidade */
  lucroMes: number;
  /** quanto isso muda no mês em relação ao preço de hoje (mesma quantidade vendida) */
  ganhoMes: number;
};

/** O que acontece com um prato se ele passar a custar `newPrice`. Não prevê queda de venda: só faz a conta com a quantidade do mês. */
export function simulatePrice(dish: { cost: number; price: number; sold: number }, newPrice: number): PriceSimulation {
  const sobra = newPrice - dish.cost;
  const lucroMes = sobra * dish.sold;
  return { price: newPrice, sobra, marginPct: newPrice > 0 ? sobra / newPrice : null, lucroMes, ganhoMes: lucroMes - (dish.price - dish.cost) * dish.sold };
}
