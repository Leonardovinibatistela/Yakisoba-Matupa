import type { ReactNode } from "react";
import type { OrderRecord } from "./adminData";
import { DELIVERY_KINDS, PAYMENT_KEYS, cardTotal, dayInputValue, daySales, leaderKey, parseDayValue, shiftDayValue, topTiedKeys, type DeliveryKind, type PaymentKey, type SalesCell } from "./financeiroMath";

// "Ver um dia" do Financeiro: escolhe um dia e mostra quanto foi entrega x retirada e quanto entrou em
// Pix, dinheiro, crédito e débito. Só mostra — não mexe em nenhum dado.

const money = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pctText = (value: number) => `${Math.round(value * 100)}%`;
const ordersText = (count: number) => `${count} pedido${count === 1 ? "" : "s"}`;
/** "Pix", "Pix e Dinheiro", "Pix, Dinheiro e Cartão". */
const joinPt = (items: string[]) => (items.length <= 1 ? items.join("") : items.slice(0, -1).join(", ") + " e " + items[items.length - 1]);
const KIND_LABELS: Record<DeliveryKind, string> = { entrega: "Entrega", retirada: "Retirada no local", semTipo: "Tipo não informado" };
const PAY_LABELS: Record<PaymentKey, string> = { pix: "Pix", dinheiro: "Dinheiro", cartao: "Crédito", debito: "Débito", outro: "Sem forma informada" };
/** Cor de cada tipo na barra Entrega x Retirada (laranja da marca e azul). */
const KIND_COLORS: Record<DeliveryKind, string> = { entrega: "bg-[#ff5a19]", retirada: "bg-sky-500", semTipo: "bg-white/35" };

/** Primeiro dia com pedido no site (17/08/2026): antes disso não tem o que ver. */
const FIRST_ORDER_DAY = "2026-08-17";

/** O dia escolhido e os pedidos dele (orders = null enquanto ainda não chegaram). Vem do painel, que já busca os pedidos de qualquer data. */
export type DayPicker = { date: string; onChange: (value: string) => void; orders: OrderRecord[] | null; loading: boolean };

const navButton = "grid min-h-[40px] min-w-[40px] place-items-center rounded-full border border-white/15 text-lg font-bold leading-none text-white/80 transition hover:border-white/35 hover:text-white disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:border-white/15 disabled:hover:text-white/80";
const chipClass = (active: boolean) => `min-h-[40px] rounded-full border px-3.5 py-2 text-xs font-bold transition ${active ? "border-[#ff5a19] bg-[#ff5a19] text-white" : "border-white/15 text-white/70 hover:border-white/35 hover:text-white"}`;
const subCard = "min-w-0 rounded-xl border border-white/10 bg-white/[0.04]";

function LeaderBadge() {
  return <span className="whitespace-nowrap rounded-full bg-emerald-400 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-emerald-950">mais pedidos</span>;
}

/** Barrinha de % (parte dos pedidos do dia). */
function ShareBar({ share, label, color }: { share: number; label: string; color: string }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)} aria-label={label}>
      <div className={`h-full rounded-full ${color}`} style={{ width: `${share * 100}%` }} />
    </div>
  );
}

function PayCard({ label, cell, totalOrders, leader }: { label: string; cell: SalesCell; totalOrders: number; leader?: boolean }) {
  const share = totalOrders > 0 ? cell.orders / totalOrders : 0;
  return (
    <div className={`min-w-0 rounded-xl border p-3.5 sm:p-4 ${leader ? "border-emerald-400/40 bg-emerald-400/[0.07]" : "border-white/10 bg-white/[0.04]"}`}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p className="text-xs font-bold uppercase tracking-[.14em] text-white/60">{label}</p>
        {leader && <LeaderBadge />}
      </div>
      <p className="mt-2 break-words font-display text-lg font-extrabold tabular-nums tracking-[-.02em] sm:text-xl">{money(cell.bruto)}</p>
      <p className="mt-0.5 text-xs tabular-nums text-white/60">{ordersText(cell.orders)} · {pctText(share)}</p>
      <div className="mt-3"><ShareBar share={share} label={`${label}: parte dos pedidos do dia`} color={leader ? "bg-emerald-400" : "bg-[#ff7c50]"} /></div>
    </div>
  );
}

/** Uma barra só: quanto do dia foi entrega, retirada (e, se existir, pedido sem tipo). */
function KindBar({ byKind, totalOrders, leader }: { byKind: Record<DeliveryKind, SalesCell>; totalOrders: number; leader: DeliveryKind | null }) {
  const kinds = DELIVERY_KINDS.filter((kind) => kind !== "semTipo" || byKind.semTipo.orders > 0);
  const summary = kinds.map((kind) => `${KIND_LABELS[kind]} ${pctText(byKind[kind].orders / totalOrders)}`).join(", ");
  return (
    <div className={`${subCard} p-4`}>
      <p className="text-xs font-bold uppercase tracking-[.14em] text-white/60">Entrega × Retirada</p>
      <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-white/10" role="img" aria-label={`Parte dos pedidos do dia: ${summary}`}>
        {kinds.map((kind) => byKind[kind].orders > 0 ? <div key={kind} className={KIND_COLORS[kind]} style={{ width: `${(byKind[kind].orders / totalOrders) * 100}%` }} /> : null)}
      </div>
      <div className={`mt-3 grid gap-3 ${kinds.length > 2 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
        {kinds.map((kind) => (
          <div key={kind} className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${KIND_COLORS[kind]}`} />
              <span className="text-sm font-bold">{KIND_LABELS[kind]}</span>
              {leader === kind && <LeaderBadge />}
            </div>
            <p className="mt-0.5 text-xs tabular-nums text-white/60">{ordersText(byKind[kind].orders)} · {money(byKind[kind].bruto)} · {pctText(byKind[kind].orders / totalOrders)}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Cada tipo de pedido por forma de pagamento — ex.: quantas entregas foram pagas em dinheiro (o motoboy precisa levar troco). */
function CrossList({ cross, byKind, byPayment }: { cross: Record<DeliveryKind, Record<PaymentKey, SalesCell>>; byKind: Record<DeliveryKind, SalesCell>; byPayment: Record<PaymentKey, SalesCell> }) {
  const payments = PAYMENT_KEYS.filter((key) => byPayment[key].orders > 0);
  const kinds = DELIVERY_KINDS.filter((kind) => byKind[kind].orders > 0);
  return (
    <div className={`${subCard} p-4`}>
      <p className="text-xs font-bold uppercase tracking-[.14em] text-white/60">Tipo × pagamento</p>
      <ul className="mt-3 space-y-3">
        {kinds.map((kind) => (
          <li key={kind} className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:gap-3">
            <span className="shrink-0 text-sm font-bold sm:w-36">{KIND_LABELS[kind]}</span>
            <div className="flex min-w-0 flex-wrap gap-2">
              {payments.filter((key) => cross[kind][key].orders > 0).map((key) => {
                const cell = cross[kind][key];
                const changeNeeded = kind === "entrega" && key === "dinheiro";
                return (
                  <span key={key} className={`rounded-lg border px-2.5 py-1.5 text-xs tabular-nums ${changeNeeded ? "border-amber-400/40 bg-amber-400/10" : "border-white/10 bg-white/[0.04]"}`}>
                    <span className="text-white/60">{PAY_LABELS[key]}</span> <strong>{cell.orders}</strong> <span className="text-white/60">· {money(cell.bruto)}</span>
                    {changeNeeded && <strong className="ml-1.5 text-amber-300">levar troco</strong>}
                  </span>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DayMessage({ children, detail }: { children: ReactNode; detail?: string }) {
  return (
    <div role="status" className="mt-4 rounded-xl border border-white/10 p-4">
      <p className="text-sm font-bold text-white/70">{children}</p>
      {detail && <p className="mt-1 text-xs text-white/50">{detail}</p>}
    </div>
  );
}

function DaySkeleton() {
  return (
    <div role="status" className="mt-4 space-y-3">
      <p className="text-sm text-white/55">Buscando os pedidos desse dia…</p>
      <div className="h-24 rounded-2xl bg-white/[0.06] motion-safe:animate-pulse" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-[var(--admin-day-cols,repeat(4,minmax(0,1fr)))]">{[0, 1, 2, 3].map((index) => <div key={index} className="h-28 rounded-xl bg-white/[0.06] motion-safe:animate-pulse" />)}</div>
    </div>
  );
}

export default function DayBreakdownCard({ picker, aside }: { picker: DayPicker; aside?: ReactNode }) {
  const today = dayInputValue(new Date());
  const parsed = parseDayValue(picker.date);
  // Data no mesmo formato do campo ("2026-12-09") pra comparar com hoje e com o primeiro dia; "" se o campo estiver vazio ou inválido.
  const current = parsed ? dayInputValue(parsed) : "";
  const chips: [string, string][] = [["Hoje", today], ["Ontem", shiftDayValue(today, -1) ?? today]];
  // Sem data válida, as setas partem de hoje: ‹ vai pra ontem e › fica travada. Data futura digitada: ‹ volta pra hoje.
  const previousDay = current > today ? today : shiftDayValue(current || today, -1);
  const nextDay = shiftDayValue(current || today, 1);
  const canGoBack = !!previousDay && (!current || current > FIRST_ORDER_DAY);
  const canGoForward = !!current && !!nextDay && current < today;
  const longDate = parsed ? parsed.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long", year: "numeric" }) : "";
  const title = longDate ? longDate.charAt(0).toUpperCase() + longDate.slice(1) : "Escolha um dia";

  const orders = picker.loading || !parsed ? null : picker.orders;
  const sales = orders ? daySales(orders) : null;
  const card = sales ? cardTotal(sales.byPayment) : null;
  const kindLeader = sales ? leaderKey([{ key: "entrega" as const, cell: sales.byKind.entrega }, { key: "retirada" as const, cell: sales.byKind.retirada }]) : null;
  type PayEntryKey = "pix" | "dinheiro" | "cartao" | "outro";
  const payEntries: { key: PayEntryKey; cell: SalesCell }[] = sales && card ? [{ key: "pix", cell: sales.byPayment.pix }, { key: "dinheiro", cell: sales.byPayment.dinheiro }, { key: "cartao", cell: card }, { key: "outro", cell: sales.byPayment.outro }] : [];
  const payLeader = leaderKey(payEntries);
  const payValueLeader = leaderKey(payEntries, "bruto");
  const payLabel = (key: PayEntryKey) => (key === "cartao" ? "Cartão (crédito + débito)" : PAY_LABELS[key]);
  const payCell = (key: PayEntryKey) => payEntries.find((entry) => entry.key === key)?.cell ?? { orders: 0, bruto: 0 };
  const payTied = topTiedKeys(payEntries);

  let body: ReactNode;
  if (!parsed) {
    body = <DayMessage>Escolha um dia</DayMessage>;
  } else if (!sales || !card) {
    body = <DaySkeleton />;
  } else if (sales.total.orders === 0) {
    body = <DayMessage detail={parsed.toLocaleDateString("pt-BR")}>Nenhum pedido nesse dia.</DayMessage>;
  } else {
    const total = sales.total;
    const bothTypes = sales.byKind.entrega.orders > 0 && sales.byKind.retirada.orders > 0;
    const hasUnknownPayment = sales.byPayment.outro.orders > 0;
    body = (
      <div className="mt-4 space-y-4">
        <div className="rounded-2xl bg-gradient-to-br from-[#b53708] via-[#d9450c] to-[#e8500f] p-5 shadow-lg shadow-black/30 sm:p-6">
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-[.18em] text-white/85">Vendas do dia</p>
              <p className="mt-1 break-words font-display text-3xl font-extrabold tabular-nums tracking-[-.03em] text-white sm:text-4xl">{money(total.bruto)}</p>
            </div>
            <p className="rounded-xl bg-black/25 px-3 py-2 text-sm tabular-nums text-white sm:text-right">
              <strong>{ordersText(total.orders)}</strong><br />
              <span className="text-white/85">ticket médio <strong className="text-white">{money(total.bruto / total.orders)}</strong></span>
            </p>
          </div>
        </div>

        <div>
          <div className={`grid grid-cols-2 gap-3 ${hasUnknownPayment ? "lg:grid-cols-[var(--admin-day-cols,repeat(5,minmax(0,1fr)))]" : "lg:grid-cols-[var(--admin-day-cols,repeat(4,minmax(0,1fr)))]"}`}>
            <PayCard label={PAY_LABELS.pix} cell={sales.byPayment.pix} totalOrders={total.orders} leader={payLeader === "pix"} />
            <PayCard label={PAY_LABELS.dinheiro} cell={sales.byPayment.dinheiro} totalOrders={total.orders} leader={payLeader === "dinheiro"} />
            <PayCard label={PAY_LABELS.cartao} cell={sales.byPayment.cartao} totalOrders={total.orders} />
            <PayCard label={PAY_LABELS.debito} cell={sales.byPayment.debito} totalOrders={total.orders} />
            {hasUnknownPayment && <PayCard label={PAY_LABELS.outro} cell={sales.byPayment.outro} totalOrders={total.orders} />}
          </div>
          {card.orders > 0 && (
            <p className={`mt-3 flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl border px-3.5 py-2.5 text-sm ${payLeader === "cartao" ? "border-emerald-400/40 bg-emerald-400/[0.07] text-white" : "border-white/10 text-white/70"}`}>
              <span>Cartão no total (crédito + débito): <strong className="tabular-nums text-white">{ordersText(card.orders)} · {money(card.bruto)}</strong></span>
              {payLeader === "cartao" && <LeaderBadge />}
            </p>
          )}
          {!payLeader && payTied.length > 1 && <p className="mt-2 text-xs text-white/60">Empate em número de pedidos entre <strong className="text-white/85">{joinPt(payTied.map(payLabel))}</strong> ({payCell(payTied[0]).orders} cada).</p>}
          {payValueLeader && payValueLeader !== payLeader && <p className="mt-2 text-xs text-white/60">Maior valor vendido em: <strong className="text-white/85">{payLabel(payValueLeader)}</strong> — {money(payCell(payValueLeader).bruto)}.</p>}
        </div>

        <KindBar byKind={sales.byKind} totalOrders={total.orders} leader={kindLeader} />
        {!kindLeader && bothTypes && <p className="-mt-2 text-xs text-white/60">Entrega e retirada empataram em número de pedidos.</p>}

        <CrossList cross={sales.cross} byKind={sales.byKind} byPayment={sales.byPayment} />

        <p className="text-[11px] text-white/55">“Vendas” é o total do pedido, já com a taxa de entrega. “Mais pedidos” conta pedidos, não valor.</p>
        {aside ? <div className="max-w-md">{aside}</div> : null}
      </div>
    );
  }

  return (
    <section aria-label="Ver um dia" className="rounded-2xl border border-[#ff5a19]/25 bg-[#171211] p-4 sm:p-6">
      <p className="text-xs font-bold uppercase tracking-[.18em] text-[#ff7c50]">Ver um dia</p>
      <h3 className="mt-1 font-display text-lg font-extrabold tracking-[-.03em]">{title}</h3>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" aria-label="Dia anterior" disabled={!canGoBack} onClick={() => previousDay && picker.onChange(previousDay)} className={navButton}>‹</button>
        <input type="date" aria-label="Escolher o dia" value={picker.date} min={FIRST_ORDER_DAY} max={today} onChange={(event) => picker.onChange(event.target.value)} className="min-h-[40px] rounded-xl border border-white/15 bg-white/[0.06] px-3 py-2 text-sm text-white outline-none [color-scheme:dark] focus:border-[#ff6b32]" />
        <button type="button" aria-label="Próximo dia" disabled={!canGoForward} onClick={() => nextDay && picker.onChange(nextDay)} className={navButton}>›</button>
        {chips.map(([text, value]) => <button key={text} type="button" onClick={() => picker.onChange(value)} aria-pressed={current === value} className={chipClass(current === value)}>{text}</button>)}
      </div>
      {body}
    </section>
  );
}
