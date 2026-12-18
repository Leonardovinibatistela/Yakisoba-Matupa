import { useEffect, useState } from "react";
import { EMPTY_ZONES, MAX_ZONES, MAX_ZONE_NAME, addSuggestedZones, checkZones, newZoneId, normalizeZoneName, roundCents, type ZonesConfig } from "../deliveryZones";
import { SAVE_FAILED, formatMoney, parseNumber, toDraft, withTimeout } from "./stockFormat";

const inputClass = "min-h-[44px] w-full rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1.5 text-[16px] text-white outline-none placeholder:text-white/30 focus:border-[#ff6b32] md:text-sm";
const labelClass = "text-[10px] font-bold uppercase tracking-[.14em] text-white/45";
const smallButton = "min-h-[44px] rounded-full border border-white/15 px-4 text-xs font-bold text-white/75 transition hover:border-white/35 hover:text-white disabled:cursor-not-allowed disabled:opacity-40";

type Row = { id: string; name: string; price: string; aliases: string; hidden: boolean };
type Drafts = { enabled: boolean; outsideMode: ZonesConfig["outsideMode"]; outsideFee: string; rows: Row[] };

const toRows = (zones: ZonesConfig["zones"]): Row[] => zones.map((zone) => ({ id: zone.id, name: zone.name, price: zone.price === null ? "" : toDraft(zone.price), aliases: (zone.aliases ?? []).join(", "), hidden: zone.hidden === true }));
const toDrafts = (config: ZonesConfig): Drafts => ({ enabled: config.enabled, outsideMode: config.outsideMode, outsideFee: config.outsideFee === null ? "" : toDraft(config.outsideFee), rows: toRows(config.zones) });

/** Campo vazio = sem valor; texto que não é número vira NaN (a conferência recusa). */
const readPrice = (text: string): number | null => (text.trim() === "" ? null : roundCents(parseNumber(text)));

function readDrafts(drafts: Drafts): ZonesConfig {
  return {
    v: 1,
    enabled: drafts.enabled,
    outsideMode: drafts.outsideMode,
    outsideFee: readPrice(drafts.outsideFee),
    zones: drafts.rows.map((row) => {
      const aliases = row.aliases.split(",").map(normalizeZoneName).filter(Boolean);
      return { id: row.id, name: normalizeZoneName(row.name), price: readPrice(row.price), ...(aliases.length ? { aliases } : {}), ...(row.hidden ? { hidden: true } : {}) };
    }),
  };
}

/** Taxa por bairro: o dono põe o valor de cada bairro e o cliente escolhe o dele numa lista. Tudo é salvo de uma vez. */
export default function DeliveryZonesPanel({ config, onSave }: { config: ZonesConfig | null | undefined; onSave: (config: ZonesConfig) => Promise<void> }) {
  const [drafts, setDrafts] = useState<Drafts>(() => toDrafts(config ?? EMPTY_ZONES));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [newRowId, setNewRowId] = useState<string | null>(null);
  // Se a tabela chegar (ou mudar em outro aparelho) e ninguém mexeu em nada aqui, acompanha.
  useEffect(() => { if (!dirty) setDrafts(toDrafts(config ?? EMPTY_ZONES)); }, [config, dirty]);

  const edit = (patch: Partial<Drafts>) => { setDrafts((current) => ({ ...current, ...patch })); setDirty(true); setSaved(false); setError(null); };
  const editRow = (id: string, patch: Partial<Row>) => edit({ rows: drafts.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)) });
  const addRow = () => {
    const id = newZoneId("bairro", new Set(drafts.rows.map((row) => row.id)));
    setNewRowId(id);
    edit({ rows: [...drafts.rows, { id, name: "", price: "", aliases: "", hidden: false }] });
  };
  const addSuggested = () => {
    const known = readDrafts(drafts).zones;
    const added = addSuggestedZones(known).slice(known.length);
    if (added.length === 0) { setError("Os bairros sugeridos já estão todos na lista."); return; }
    edit({ rows: [...drafts.rows, ...toRows(added)] });
  };
  const removeRow = (row: Row) => {
    if (row.name.trim() && !window.confirm(`Tirar "${row.name.trim()}" da lista? Só vale depois de Salvar.`)) return;
    edit({ rows: drafts.rows.filter((candidate) => candidate.id !== row.id) });
  };
  const handleSave = () => {
    const next = readDrafts(drafts);
    const problem = checkZones(next);
    if (problem) { setError(problem); return; }
    setSaving(true);
    setError(null);
    withTimeout(onSave(next))
      .then(() => { setDirty(false); setSaved(true); })
      .catch(() => setError(SAVE_FAILED))
      .finally(() => setSaving(false));
  };

  const priced = drafts.rows.filter((row) => !row.hidden && row.price.trim() !== "").length;
  const unpriced = drafts.rows.filter((row) => !row.hidden && row.price.trim() === "");
  const unpricedNames = unpriced.map((row) => row.name.trim()).filter(Boolean).join(", ");
  // Com "cobrar um valor padrão", quem mora em bairro sem valor não fica sem entrega: paga o de fora da lista.
  const fallbackFee = drafts.outsideMode === "fee" ? readPrice(drafts.outsideFee) : null;
  const fallbackText = fallbackFee !== null && fallbackFee >= 0 ? formatMoney(fallbackFee) : null;

  return (
    <div className="mt-3 rounded-2xl border border-white/10 bg-[#171211] p-4 sm:p-6">
      <p className="text-xs font-bold uppercase tracking-[.18em] text-[#ff7c50]">Taxa de entrega</p>
      <h2 className="mt-1 font-display text-xl font-extrabold tracking-[-.03em]">Taxa por bairro</h2>
      <p className="mt-1.5 text-sm text-white/50">O cliente escolhe o bairro numa lista e a taxa aparece sozinha, sem pedir localização. Só aparecem pro cliente os bairros com valor preenchido.</p>
      <p className="mt-1.5 text-sm text-white/50">Pra ligar basta o valor de um bairro. Quem mora em bairro sem valor escolhe "Meu bairro não está na lista" e {fallbackText ? `paga ${fallbackText}` : "não consegue pedir entrega pelo site"}. Depois marque "Cobrar pelo bairro" e toque em Salvar.</p>

      {config === undefined ? <p className="mt-4 text-sm text-white/45">Carregando…</p> : (
        <>
          <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
            <input type="checkbox" checked={drafts.enabled} disabled={!drafts.enabled && priced === 0} onChange={(event) => edit({ enabled: event.target.checked })} className="mt-0.5 h-5 w-5 shrink-0 accent-[#ff5a19]" />
            <span>
              <span className="block text-sm font-bold text-white">Cobrar pelo bairro</span>
              <span className="mt-0.5 block text-xs text-white/50">{drafts.enabled ? (fallbackText ? `Ligado: bairro com valor cobra o valor dele; os outros pagam ${fallbackText}.` : "Ligado: bairro com valor cobra o valor dele; os outros não entregam pelo site.") : priced === 0 ? "Desligado. Pra ligar, coloque o valor de pelo menos um bairro." : "Desligado: o site continua como está."}</span>
            </span>
          </label>

          {unpriced.length > 0 && (
            <p role="status" className="mt-3 break-words rounded-xl border border-amber-300/40 bg-amber-300/10 px-3 py-2.5 text-sm text-amber-200">
              <strong>{drafts.enabled ? "Atenção, tem bairro sem valor" : "Preencha os valores antes de ligar"} ({unpriced.length}){unpricedNames && ":"}</strong> {unpricedNames}
              <span className="mt-1 block text-xs">Bairro sem valor não aparece pro cliente{fallbackText ? `: quem mora lá paga ${fallbackText}, o valor de fora da lista` : ""}.</span>
            </p>
          )}

          {drafts.rows.length === 0 && <p className="mt-4 rounded-xl border border-dashed border-white/15 p-4 text-sm text-white/55">Nenhum bairro ainda. Toque em "Adicionar bairros sugeridos" e depois coloque o valor de cada um.</p>}
          <ul className="mt-4 space-y-2.5">
            {drafts.rows.map((row) => (
              <li key={row.id} className={`rounded-xl border border-white/10 p-3 ${row.hidden ? "bg-white/[0.02] opacity-70" : "bg-white/[0.04]"}`}>
                <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-2 sm:grid-cols-[minmax(0,1fr)_7rem_minmax(0,1.2fr)]">
                  <div>
                    <label htmlFor={`zone-name-${row.id}`} className={labelClass}>Bairro</label>
                    <input id={`zone-name-${row.id}`} type="text" value={row.name} maxLength={MAX_ZONE_NAME} autoFocus={row.id === newRowId} onChange={(event) => editRow(row.id, { name: event.target.value })} className={`mt-1 ${inputClass}`} />
                  </div>
                  <div>
                    <label htmlFor={`zone-price-${row.id}`} className={labelClass}>Taxa (R$)</label>
                    <input id={`zone-price-${row.id}`} type="text" inputMode="decimal" value={row.price} placeholder="—" onChange={(event) => editRow(row.id, { price: event.target.value })} className={`mt-1 ${inputClass}`} />
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <label htmlFor={`zone-aliases-${row.id}`} className={labelClass}>Outros nomes (separe com vírgula)</label>
                    <input id={`zone-aliases-${row.id}`} type="text" value={row.aliases} placeholder="ex: jd das flores" onChange={(event) => editRow(row.id, { aliases: event.target.value })} className={`mt-1 ${inputClass}`} />
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => editRow(row.id, { hidden: !row.hidden })} className={smallButton}>{row.hidden ? "👁 Mostrar" : "🙈 Ocultar"}</button>
                  <button type="button" onClick={() => removeRow(row)} className="min-h-[44px] rounded-full border border-red-400/30 px-4 text-xs font-bold text-red-300 transition hover:border-red-400/60 hover:bg-red-400/10">🗑 Remover</button>
                  {row.hidden ? <span className="text-[11px] font-bold text-amber-300">Oculto: o cliente não vê</span> : row.price.trim() === "" && <span className="text-[11px] font-bold text-amber-300">Sem valor ainda: não aparece pro cliente</span>}
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={addRow} disabled={drafts.rows.length >= MAX_ZONES} className={smallButton}>＋ Adicionar bairro</button>
            <button type="button" onClick={addSuggested} disabled={drafts.rows.length >= MAX_ZONES} className={smallButton}>Adicionar bairros sugeridos</button>
          </div>

          <fieldset className="mt-5 rounded-xl border border-white/10 bg-white/[0.03] p-3">
            <legend className={`px-1 ${labelClass}`}>Bairro que não está na lista</legend>
            {([["block", "Não entregar pelo site", "O cliente é orientado a chamar a loja no WhatsApp ou retirar no local."], ["fee", "Cobrar um valor padrão", "O cliente escreve o bairro e paga esse valor. Atenção: ocultar um bairro NÃO impede a entrega; quem mora lá paga esse valor."]] as const).map(([mode, title, hint]) => (
              <label key={mode} className="flex min-h-[44px] cursor-pointer items-start gap-3 py-2">
                <input type="radio" name="zones-outside" checked={drafts.outsideMode === mode} onChange={() => edit({ outsideMode: mode })} className="mt-0.5 h-5 w-5 shrink-0 accent-[#ff5a19]" />
                <span>
                  <span className="block text-sm font-bold text-white">{title}</span>
                  <span className="mt-0.5 block text-xs text-white/50">{hint}</span>
                </span>
              </label>
            ))}
            {drafts.outsideMode === "fee" && (
              <div className="ml-8 max-w-[12rem]">
                <label htmlFor="zones-outside-fee" className={labelClass}>Valor padrão (R$)</label>
                <input id="zones-outside-fee" type="text" inputMode="decimal" value={drafts.outsideFee} onChange={(event) => edit({ outsideFee: event.target.value })} className={`mt-1 ${inputClass}`} />
                {drafts.outsideFee.trim() === "" && <p className="mt-1 text-[11px] font-bold text-amber-300">Sem valor, funciona como "não entregar".</p>}
              </div>
            )}
          </fieldset>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button type="button" onClick={handleSave} disabled={saving || !dirty} className="min-h-[44px] rounded-full bg-[#ff5a19] px-5 py-2 text-xs font-bold text-white transition hover:bg-[#ff6a2e] disabled:cursor-not-allowed disabled:opacity-50">{saving ? "Salvando…" : "Salvar"}</button>
            {saved && !dirty && <span role="status" className="text-xs font-bold text-emerald-300">✓ Salvo{drafts.enabled ? " — o site já usa esses valores" : " (desligado: o site continua como está)"}</span>}
            {dirty && !error && <span className="text-xs text-white/45">Tem alteração ainda não salva.</span>}
          </div>
          {error && <p role="alert" className="mt-2 break-words text-xs font-semibold text-red-400">{error}</p>}
        </>
      )}
    </div>
  );
}
