import { useId, useRef, useState, type KeyboardEvent } from "react";
import { MAX_OUTSIDE_NAME, MAX_ZONE_NAME, OUTSIDE_PICK, foldZone, isNeighborCity, searchZones, type OfferedZone } from "./deliveryZones";

type Props = {
  zones: OfferedZone[];
  /** Id do bairro escolhido, OUTSIDE_PICK ou null. */
  pick: string | null;
  /** O que está escrito no campo (a busca, ou o nome do bairro fora da lista). */
  text: string;
  onText: (text: string) => void;
  onPick: (pick: string | null) => void;
  dark: boolean;
  inputClassName: string;
  /**
   * Como escolher um bairro que não está na lista:
   * "whenEmpty" = só quando o que foi digitado não acha nenhum bairro (aparece "Meu bairro é ..."); "always" = sempre o botão
   * "Meu bairro não está na lista" (loja que não entrega pelo site em bairro sem valor); "never" = no pedido manual o nome digitado já vale.
   */
  outsideOption?: "whenEmpty" | "always" | "never";
};

const touchScreen = () => typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;

/** Campo "Bairro" com busca e sugestões. A lista fica no fluxo da página (não flutua), pra gaveta do pedido não cortar. */
export default function ZonePicker({ zones, pick, text, onText, onPick, dark, inputClassName, outsideOption = "always" }: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState<number | null>(null); // null = destaca o bairro escolhido
  const [typed, setTyped] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const blurTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const picked = zones.find((zone) => zone.id === pick);
  // Com um bairro já escolhido, abrir o campo mostra a lista inteira (pra trocar); enquanto digita, filtra.
  const query = !typed && picked && foldZone(text) === foldZone(picked.name) ? "" : text;
  const results = searchZones(zones, query);
  const typedNothing = results.length === 0 && foldZone(query) !== "";
  // Cidade vizinha (Peixoto de Azevedo, sempre em primeiro): quem digita um bairro que a lista não tem (ex.: de Peixoto) vê essa opção antes do "Meu bairro é ...".
  const cityOptions = outsideOption !== "never" && typedNothing ? zones.filter(isNeighborCity) : [];
  const shown = [...results, ...cityOptions];
  const showOutside = outsideOption === "always" || (outsideOption === "whenEmpty" && typedNothing);
  const options = [...shown.map((zone) => zone.id), ...(showOutside ? [OUTSIDE_PICK] : [])];
  // Digitou um bairro que a lista não tem: o Enter (ou o OK do celular) fica no "Meu bairro é ..." e NUNCA escolhe a cidade vizinha sozinho. Ela só vale se o cliente tocar nela ou descer até ela.
  const startIndex = cityOptions.length > 0 && !options.includes(pick ?? "") ? options.length - 1 : Math.max(0, options.indexOf(pick ?? ""));
  const activeIndex = Math.min(active ?? startIndex, options.length - 1);
  const optionId = (index: number) => `${id}-option-${index}`;

  const reopen = () => { if (!open) { setTyped(false); setActive(null); setOpen(true); } };
  const choose = (value: string) => {
    const zone = zones.find((candidate) => candidate.id === value);
    if (zone) onText(zone.name);
    else if (picked) onText(""); // "não está na lista" com um bairro escolhido: o nome dele não serve
    onPick(value);
    setOpen(false);
    if (zone && touchScreen()) inputRef.current?.blur(); // fecha o teclado do celular
  };
  const move = (step: number) => {
    if (!open) { reopen(); return; }
    const next = (activeIndex + step + options.length) % options.length;
    setActive(next);
    requestAnimationFrame(() => document.getElementById(optionId(next))?.scrollIntoView({ block: "nearest" }));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); move(event.key === "ArrowDown" ? 1 : -1); }
    // OK do teclado sem ter digitado nada só fecha o teclado: não escolhe o primeiro da lista (nem a taxa dele) sozinho.
    else if (event.key === "Enter" && open && options[activeIndex] && (text.trim() !== "" || active !== null)) { event.preventDefault(); choose(options[activeIndex]); }
    else if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); }
  };

  const muted = dark ? "text-white/55" : "text-[#756861]";
  const accent = dark ? "text-[#ff8b60]" : "text-[#c4430f]";

  if (pick === OUTSIDE_PICK) return (
    <div>
      <input key="outside" type="text" aria-label="Nome do seu bairro" value={text} maxLength={MAX_OUTSIDE_NAME} autoFocus={!text} autoComplete="off" onChange={(event) => onText(event.target.value)} placeholder="Qual é o seu bairro? (obrigatório)" className={inputClassName} />
      <button type="button" onClick={() => { onPick(null); onText(""); }} className={`min-h-[44px] text-xs font-bold underline underline-offset-2 ${accent}`}>← Voltar para a lista de bairros</button>
    </div>
  );

  return (
    <div ref={wrapRef} className="scroll-mt-2 lg:scroll-mt-24">
      <input
        key="search" ref={inputRef} type="text" role="combobox" aria-label="Bairro" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list"
        aria-activedescendant={open && options.length > 0 ? optionId(activeIndex) : undefined}
        autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="done" maxLength={MAX_ZONE_NAME}
        value={focused ? text : picked?.name ?? text} placeholder="Digite seu bairro (obrigatório)" className={inputClassName}
        onChange={(event) => { onText(event.target.value); setTyped(true); setOpen(true); setActive(null); }}
        onClick={reopen}
        onKeyDown={onKeyDown}
        onFocus={(event) => {
          clearTimeout(blurTimer.current);
          setFocused(true);
          setTyped(false);
          setOpen(true);
          setActive(null);
          if (picked) { const input = event.currentTarget; requestAnimationFrame(() => input.select()); }
          // No celular o teclado cobre a metade de baixo: sobe o campo pra lista aparecer.
          if (touchScreen()) setTimeout(() => wrapRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }), 300);
        }}
        // Fecha um instante depois: fechar na hora encolhe a página e o toque em outro botão cairia no lugar errado.
        onBlur={() => { blurTimer.current = setTimeout(() => { setFocused(false); setOpen(false); }, 150); }}
      />
      {open && (
        <ul id={`${id}-list`} role="listbox" aria-label="Bairros" onMouseDown={(event) => event.preventDefault()} className={`mt-1 max-h-[40dvh] overflow-y-auto rounded-xl border py-1 ${dark ? "border-white/15 bg-[#261d1a] text-white" : "border-[#1d1714]/15 bg-white text-[#1d1714]"}`}>
          {results.length === 0 && <li role="presentation" className={`px-3.5 py-2.5 text-sm ${muted}`}>Nenhum bairro encontrado.{outsideOption === "never" && " Vale o nome que você escreveu."}{cityOptions.length > 0 && " Se você mora em outra cidade, escolha abaixo."}</li>}
          {options.map((value, index) => {
            const zone = shown[index];
            return (
              <li
                key={value} id={optionId(index)} role="option" aria-selected={value === pick} onClick={() => choose(value)} onMouseMove={() => setActive(index)}
                className={`flex min-h-[44px] cursor-pointer items-center justify-between gap-2 px-3.5 py-2 text-sm leading-snug ${index === activeIndex ? "bg-[#ff5a19]/15" : ""} ${zone ? "font-semibold" : `border-t font-bold ${accent} ${dark ? "border-white/10" : "border-[#1d1714]/10"}`}`}
              >
                <span className="min-w-0 break-words">{zone ? zone.name : outsideOption === "whenEmpty" ? `Meu bairro é “${text.trim()}”` : "Meu bairro não está na lista"}</span>
                {value === pick && <span aria-hidden="true" className={accent}>✓</span>}
              </li>
            );
          })}
        </ul>
      )}
      <p className="sr-only" role="status">{open ? `${results.length} ${results.length === 1 ? "bairro encontrado" : "bairros encontrados"}` : ""}</p>
    </div>
  );
}
