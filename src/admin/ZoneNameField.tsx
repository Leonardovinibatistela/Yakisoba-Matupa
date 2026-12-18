import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { MAX_ZONE_NAME, normalizeZoneName, type Zone } from "../deliveryZones";

type Props = {
  id: string;
  value: string;
  onChange: (text: string) => void;
  /** Sugestões pro que está escrito: a mesma lista de bairros que o cliente vê (sem os que já estão em outra linha). */
  options: (query: string) => Zone[];
  /** Outras linhas da tabela que já têm esse nome: exact = é exatamente o mesmo; names = os que parecem com o que foi escrito. */
  inList: (text: string) => { exact: boolean; names: string[] };
  onPick: (zone: Zone) => void;
  autoFocus?: boolean;
  className: string;
};

const touchScreen = () => typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;

/**
 * Campo "Bairro" do painel, com sugestões. Escolher na lista (em vez de digitar do zero) garante que o nome fica igual ao que o cliente vê,
 * sem bairro escrito de dois jeitos. Se o bairro não existe na lista, vale o nome escrito. A lista fica no fluxo da página (não flutua).
 * Quem escreveu algo parecido com um bairro da lista e saiu do campo sem escolher ainda recebe o aviso, com o botão pra trocar pelo nome da lista.
 */
export default function ZoneNameField({ id, value, onChange, options, inList, onPick, autoFocus, className }: Props) {
  const listId = useId();
  const notesId = `${listId}-notes`;
  const [open, setOpen] = useState(autoFocus === true); // linha nova já nasce com foco e com a lista aberta
  const [typed, setTyped] = useState(false); // sem digitar, a lista mostra todos (pra trocar o bairro); digitando, filtra
  const [active, setActive] = useState(0);
  const [moved, setMoved] = useState(false); // só destaca (e o Enter só escolhe) depois que a pessoa mexeu na lista, ou quando sobra uma opção só
  const blurTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => () => clearTimeout(blurTimer.current), []);
  useEffect(() => {
    if (!autoFocus || !touchScreen()) return;
    const timer = setTimeout(() => wrapRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }), 300); // o teclado do celular cobre a metade de baixo
    return () => clearTimeout(timer);
  }, [autoFocus]);

  const text = value.trim();
  const found = open ? options(typed ? value : "") : [];
  const similar = text ? inList(value) : { exact: false, names: [] as string[] };
  const duplicated = similar.exact;
  const nearOther = !duplicated && open && typed && found.length === 0 && similar.names.length > 0; // sem sugestão sobrando, o que já está na tabela pode ser o mesmo bairro
  const isNew = open && typed && text !== "" && found.length === 0 && !duplicated && !nearOther;
  // Fora do campo: se o que está escrito parece um bairro da lista (outra caixa, sem acento, só um pedaço), oferece trocar pelo nome da lista.
  const hints = !open && text && !duplicated ? options(value).filter((zone) => zone.name !== normalizeZoneName(value)).slice(0, 3) : [];
  const hasNotes = duplicated || nearOther || isNew || hints.length > 0;
  const index = Math.max(0, Math.min(active, found.length - 1));
  const highlighted = found.length > 0 && (moved || found.length === 1) ? index : -1;
  const optionId = (position: number) => `${listId}-option-${position}`;

  const choose = (zone: Zone) => { onPick(zone); setOpen(false); setTyped(false); };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) { setOpen(true); return; }
      if (found.length === 0) return;
      const down = event.key === "ArrowDown";
      const next = moved ? (index + (down ? 1 : -1) + found.length) % found.length : down ? 0 : found.length - 1;
      setMoved(true);
      setActive(next);
      requestAnimationFrame(() => document.getElementById(optionId(next))?.scrollIntoView({ block: "nearest" }));
    } else if (event.key === "Enter" && open && highlighted >= 0) { event.preventDefault(); choose(found[highlighted]); }
    else if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); }
  };

  return (
    <div ref={wrapRef} className="scroll-mt-2">
      <input
        id={id} type="text" role="combobox" aria-expanded={open && found.length > 0} aria-controls={found.length > 0 ? `${listId}-list` : undefined} aria-autocomplete="list"
        aria-activedescendant={open && highlighted >= 0 ? optionId(highlighted) : undefined} aria-describedby={hasNotes ? notesId : undefined}
        autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="done" value={value} maxLength={MAX_ZONE_NAME} autoFocus={autoFocus} className={className}
        placeholder="Escreva e escolha na lista"
        onChange={(event) => { onChange(event.target.value); setOpen(true); setTyped(true); setActive(0); setMoved(false); }}
        onClick={() => setOpen(true)}
        onFocus={(event) => {
          clearTimeout(blurTimer.current);
          setOpen(true); setTyped(false); setActive(0); setMoved(false);
          if (event.currentTarget.value) { const input = event.currentTarget; requestAnimationFrame(() => input.select()); } // pra trocar o bairro é só escrever por cima
          if (touchScreen()) setTimeout(() => wrapRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }), 300);
        }}
        onKeyDown={onKeyDown}
        // Fecha um instante depois: fechar na hora encolhe a página e o toque na sugestão cairia no lugar errado.
        onBlur={() => { blurTimer.current = setTimeout(() => setOpen(false), 150); }}
      />
      {open && found.length > 0 && (
        <ul id={`${listId}-list`} role="listbox" aria-label="Bairros" onMouseDown={(event) => event.preventDefault()} className="mt-1 max-h-48 overflow-y-auto rounded-xl border border-white/15 bg-[#261d1a] py-1 text-white">
          {found.map((zone, position) => (
            <li key={zone.id} id={optionId(position)} role="option" aria-selected={position === highlighted} onClick={() => choose(zone)} onMouseMove={() => { setActive(position); setMoved(true); }} className={`flex min-h-[44px] cursor-pointer items-center px-3.5 py-2 text-sm font-semibold leading-snug ${position === highlighted ? "bg-[#ff5a19]/15" : ""}`}>
              <span className="min-w-0 break-words">{zone.name}</span>
            </li>
          ))}
        </ul>
      )}
      {hasNotes && (
        <div id={notesId} className="mt-1 space-y-1.5">
          {duplicated && <p className="break-words text-[11px] font-bold text-amber-300">&ldquo;{text}&rdquo; já está em outra linha da tabela. Use a linha dele.</p>}
          {nearOther && <p className="break-words text-[11px] font-bold text-amber-300">Já tem em outra linha da tabela: {similar.names.slice(0, 3).join(", ")}. Se for o mesmo bairro, use a linha dele.</p>}
          {isNew && <p className="break-words text-[11px] text-white/50">Não está na lista de sempre. O nome fica do jeito que você escreveu: &ldquo;{text}&rdquo;.</p>}
          {hints.length > 0 && (
            <div>
              <p className="break-words text-[11px] font-bold text-amber-300">Isso parece um bairro da lista. Pra ficar igual ao que o cliente vê:</p>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {hints.map((zone) => <button key={zone.id} type="button" onClick={() => onPick(zone)} className="min-h-[44px] rounded-full border border-amber-300/40 px-3.5 text-xs font-bold text-amber-200 transition hover:border-amber-300/70 hover:bg-amber-300/10">Usar &ldquo;{zone.name}&rdquo;</button>)}
              </div>
            </div>
          )}
        </div>
      )}
      <p className="sr-only" role="status">{open ? `${found.length} ${found.length === 1 ? "bairro encontrado" : "bairros encontrados"}` : ""}</p>
    </div>
  );
}
