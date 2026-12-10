import type { ReactNode } from "react";
import type { OrderRecord } from "./adminData";
import { DELIVERY_KINDS, PAYMENT_KEYS, cardTotal, dayInputValue, daySales, leaderKey, parseDayValue, shiftDayValue, type DaySales, type DeliveryKind, type PaymentKey, type SalesCell } from "./financeiroMath";

// "Ver um dia" do Financeiro: escolhe um dia (hoje, ontem, anteontem ou qualquer data) e mostra quanto foi
// entrega x retirada e quanto entrou em Pix, dinheiro e cartão. Só mostra — não mexe em nenhum dado.

const money = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pctText = (value: number) => `${Math.round(value * 100)}%`;
const KIND_LABELS: Record<DeliveryKind, string> = { entrega: "Entrega", retirada: "Retirada no local", semTipo: "Tipo não informado" };
const PAY_LABELS: Record<PaymentKey, string> = { pix: "Pix", dinheiro: "Dinheiro", cartao: "Crédito", debito: "Débito", outro: "Sem forma informada" };

/** O dia escolhido e os pedidos dele (orders = null enquanto ainda não chegaram). Vem do painel, que já busca os pedidos de qualquer data. */
export type DayPicker = { date: string; onChange: (value: string) => void; orders: OrderRecord[] | null; loading: boolean };

type SalesRow = { key: string; label: string; cell: SalesCell; leader?: boolean; sub?: boolean };

const th = "border border-slate-300 px-3 py-2";

function SalesTable({ heading, rows, total }: { heading: string; rows: SalesRow[]; total: SalesCell }) {
  return (
    <div className="min-w-0 overflow-x-auto rounded-md border border-slate-300 bg-white text-[13px] text-slate-800 shadow-sm">
      <table className="w-full min-w-[300px] border-collapse">
        <thead><tr className="bg-slate-100 text-left text-[11px] font-bold uppercase tracking-wide text-slate-600">
          <th className={th}>{heading}</th><th className={`${th} text-right`}>Pedidos</th><th className={`${th} text-right`}>Vendas</th><th title="Parte dos pedidos do dia" className={`${th} text-right`}>%</th>
        </tr></thead>
        <tbody>
          {rows.map((row) => {
            const tone = row.sub ? "text-xs text-slate-500" : "";
            return (
              <tr key={row.key} className={row.leader ? "bg-emerald-50" : ""}>
                <td className={`${th} ${row.sub ? "pl-6 text-xs text-slate-500" : "font-semibold"}`}>{row.label}{row.leader && <span className="ml-2 whitespace-nowrap rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">mais pedidos</span>}</td>
                <td className={`${th} text-right tabular-nums ${tone}`}>{row.cell.orders}</td>
                <td className={`${th} text-right tabular-nums ${tone}`}>{money(row.cell.bruto)}</td>
                <td className={`${th} text-right tabular-nums ${tone || "text-slate-600"}`}>{total.orders > 0 ? pctText(row.cell.orders / total.orders) : "—"}</td>
              </tr>
            );
          })}
          <tr className="bg-slate-50 font-bold">
            <td className={th}>Total</td>
            <td className={`${th} text-right tabular-nums`}>{total.orders}</td>
            <td className={`${th} text-right tabular-nums`}>{money(total.bruto)}</td>
            <td className={`${th} text-right tabular-nums`}>100%</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** Cada tipo de pedido por forma de pagamento — ex.: quantas entregas foram pagas em dinheiro (o motoboy precisa levar troco). */
function CrossTable({ sales }: { sales: DaySales }) {
  const columns = PAYMENT_KEYS.filter((key) => sales.byPayment[key].orders > 0);
  const kinds = DELIVERY_KINDS.filter((kind) => sales.byKind[kind].orders > 0);
  return (
    <div className="mt-4 overflow-x-auto rounded-md border border-slate-300 bg-white text-[13px] text-slate-800 shadow-sm">
      <table className="w-full min-w-[360px] border-collapse">
        <thead><tr className="bg-slate-100 text-left text-[11px] font-bold uppercase tracking-wide text-slate-600">
          <th className={th}>Tipo × pagamento</th>
          {columns.map((key) => <th key={key} className={`${th} text-right`}>{PAY_LABELS[key]}</th>)}
        </tr></thead>
        <tbody>
          {kinds.map((kind) => (
            <tr key={kind}>
              <td className={`${th} font-semibold`}>{KIND_LABELS[kind]}</td>
              {columns.map((key) => {
                const cell = sales.cross[kind][key];
                return <td key={key} className={`${th} text-right tabular-nums`}>{cell.orders > 0 ? <><strong>{cell.orders}</strong> <span className="text-slate-500">· {money(cell.bruto)}</span></> : <span className="text-slate-300">—</span>}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const chipClass = (active: boolean) => `min-h-[40px] rounded-full border px-3.5 py-2 text-xs font-bold transition ${active ? "border-[#ff5a19] bg-[#ff5a19] text-white" : "border-white/15 text-white/70 hover:border-white/35 hover:text-white"}`;

export default function DayBreakdownCard({ picker, aside }: { picker: DayPicker; aside?: ReactNode }) {
  const today = dayInputValue(new Date());
  const chips: [string, string][] = [["Hoje", today], ["Ontem", shiftDayValue(today, -1) ?? today], ["Anteontem", shiftDayValue(today, -2) ?? today]];
  const parsed = parseDayValue(picker.date);
  const longDate = parsed ? parsed.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long", year: "numeric" }) : "";
  const title = longDate ? longDate.charAt(0).toUpperCase() + longDate.slice(1) : "Escolha um dia";

  const orders = picker.loading ? null : picker.orders;
  const sales = orders ? daySales(orders) : null;
  const card = sales ? cardTotal(sales.byPayment) : null;
  const kindLeader = sales ? leaderKey([{ key: "entrega" as const, cell: sales.byKind.entrega }, { key: "retirada" as const, cell: sales.byKind.retirada }]) : null;
  const payEntries: { key: "pix" | "dinheiro" | "cartao"; cell: SalesCell }[] = sales && card ? [{ key: "pix", cell: sales.byPayment.pix }, { key: "dinheiro", cell: sales.byPayment.dinheiro }, { key: "cartao", cell: card }] : [];
  const payLeader = leaderKey(payEntries);
  const payValueLeader = leaderKey(payEntries, "bruto");
  const payLabel = (key: "pix" | "dinheiro" | "cartao") => (key === "cartao" ? "Cartão (crédito + débito)" : PAY_LABELS[key]);
  const payCell = (key: "pix" | "dinheiro" | "cartao") => payEntries.find((entry) => entry.key === key)?.cell ?? { orders: 0, bruto: 0 };
  const payLiveCount = payEntries.filter((entry) => entry.cell.orders > 0).length;

  let body: ReactNode;
  if (!sales || !card) {
    body = <p role="status" className="mt-4 text-sm text-white/50">Buscando os pedidos desse dia…</p>;
  } else if (sales.total.orders === 0) {
    body = <p className="mt-4 rounded-xl border border-white/10 p-4 text-sm text-white/55">Nenhum pedido nesse dia.</p>;
  } else {
    const total = sales.total;
    const kindRows: SalesRow[] = DELIVERY_KINDS.filter((kind) => kind !== "semTipo" || sales.byKind.semTipo.orders > 0).map((kind) => ({ key: kind, label: KIND_LABELS[kind], cell: sales.byKind[kind], leader: kindLeader === kind }));
    const payRows: SalesRow[] = [
      { key: "pix", label: PAY_LABELS.pix, cell: sales.byPayment.pix, leader: payLeader === "pix" },
      { key: "dinheiro", label: PAY_LABELS.dinheiro, cell: sales.byPayment.dinheiro, leader: payLeader === "dinheiro" },
      { key: "cartao", label: PAY_LABELS.cartao, cell: sales.byPayment.cartao },
      { key: "debito", label: PAY_LABELS.debito, cell: sales.byPayment.debito },
      ...(card.orders > 0 ? [{ key: "cartao-total", label: "Cartão no total (crédito + débito)", cell: card, sub: true, leader: payLeader === "cartao" }] : []),
      ...(sales.byPayment.outro.orders > 0 ? [{ key: "outro", label: PAY_LABELS.outro, cell: sales.byPayment.outro }] : []),
    ];
    const bothTypes = sales.byKind.entrega.orders > 0 && sales.byKind.retirada.orders > 0;
    body = (
      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0">
          <p className="text-sm text-white/70"><strong className="text-white">{total.orders}</strong> pedido{total.orders === 1 ? "" : "s"} · <strong className="text-white">{money(total.bruto)}</strong> em vendas · ticket médio <strong className="text-white">{money(total.bruto / total.orders)}</strong></p>
          <ul className="mt-2 space-y-1 text-sm text-white/70">
            {kindLeader ? <li>Mais pedidos por <strong className="text-white">{KIND_LABELS[kindLeader].toLowerCase()}</strong>: {sales.byKind[kindLeader].orders} de {total.orders} ({pctText(sales.byKind[kindLeader].orders / total.orders)}).</li> : bothTypes ? <li>Entrega e retirada empataram em número de pedidos.</li> : null}
            {payLeader ? <li>Forma de pagamento com mais pedidos: <strong className="text-white">{payLabel(payLeader)}</strong> — {payCell(payLeader).orders} pedido{payCell(payLeader).orders === 1 ? "" : "s"}, {money(payCell(payLeader).bruto)}.</li> : payLiveCount > 1 ? <li>As formas de pagamento empataram em número de pedidos.</li> : null}
            {payValueLeader && payValueLeader !== payLeader ? <li>Maior valor vendido em: <strong className="text-white">{payLabel(payValueLeader)}</strong> — {money(payCell(payValueLeader).bruto)}.</li> : null}
          </ul>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <SalesTable heading="Entrega ou retirada" rows={kindRows} total={total} />
            <SalesTable heading="Forma de pagamento" rows={payRows} total={total} />
          </div>
          <CrossTable sales={sales} />
          <p className="mt-2 text-[11px] text-white/40">“Vendas” é o total do pedido, já com a taxa de entrega. “Mais pedidos” conta pedidos, não valor.</p>
        </div>
        {aside}
      </div>
    );
  }

  return (
    <section aria-label="Ver um dia" className="rounded-2xl border border-[#ff5a19]/25 bg-[#171211] p-4 sm:p-6">
      <p className="text-xs font-bold uppercase tracking-[.18em] text-[#ff7c50]">Ver um dia</p>
      <h3 className="mt-1 font-display text-lg font-extrabold tracking-[-.03em]">{title}</h3>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {chips.map(([text, value]) => <button key={text} type="button" onClick={() => picker.onChange(value)} aria-pressed={picker.date === value} className={chipClass(picker.date === value)}>{text}</button>)}
        <label htmlFor="financeiro-day-input" className="sr-only">Escolher outro dia</label>
        <input id="financeiro-day-input" type="date" value={picker.date} max={today} onChange={(event) => { if (event.target.value) picker.onChange(event.target.value); }} className="min-h-[40px] rounded-xl border border-white/15 bg-white/[0.06] px-3.5 py-2 text-sm text-white outline-none focus:border-[#ff6b32]" />
      </div>
      {body}
    </section>
  );
}
