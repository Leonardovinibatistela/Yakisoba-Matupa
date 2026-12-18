import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import type { SidebarGroups, SidebarItem } from "./adminSidebarLogic";

// Desenhos simples (traço), um por aba. Sem biblioteca de ícones.
const ICONS: Record<string, string> = {
  visao: "M3 11l9-8 9 8M5 9.5V20h14V9.5",
  cozinha: "M7 17h10M7 21h10v-8a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10 0 4 4 0 0 0 0 8z",
  cardapio: "M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01",
  combos: "M12 3l2.7 5.6 6.1.8-4.4 4.3 1.1 6.1-5.5-3-5.5 3 1.1-6.1-4.4-4.3 6.1-.8z",
  estoque: "M12 3l9 5v8l-9 5-9-5V8zM3 8l9 5 9-5M12 13v8",
  entregas: "M12 21s-7-5.5-7-11a7 7 0 0 1 14 0c0 5.5-7 11-7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  financeiro: "M12 2v20M17 6H9.5a3 3 0 0 0 0 6h5a3 3 0 0 1 0 6H6",
  tutoriais: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM10 8.5l5 3.5-5 3.5z",
  backup: "M12 3v12M7 10l5 5 5-5M5 21h14",
  importar: "M12 15V3M7 8l5-5 5 5M5 21h14",
};

function Icon({ path }: { path: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={path} />
    </svg>
  );
}

type MenuProps<Id extends string> = {
  groups: SidebarGroups<Id>;
  activeId: Id;
  onSelect: (id: Id) => void;
  firstItemRef?: Ref<HTMLButtonElement>;
};

/** Lista de abas + rodapé com a marca. */
function Menu<Id extends string>({ groups, activeId, onSelect, firstItemRef }: MenuProps<Id>) {
  const renderItem = (item: SidebarItem<Id>, index: number, ref?: Ref<HTMLButtonElement>) => {
    const active = item.id === activeId;
    return (
      <li key={item.id}>
        <button
          ref={index === 0 ? ref : undefined}
          type="button"
          onClick={() => onSelect(item.id)}
          aria-current={active ? "page" : undefined}
          className={`flex min-h-11 w-full items-center gap-3 rounded-full py-1.5 pl-1.5 pr-3 text-left text-sm font-bold leading-tight transition-colors ${active ? "bg-gradient-to-r from-[#ff5a19] to-[#e8480a] text-white" : "text-white/70 hover:bg-white/5 hover:text-white"}`}
        >
          <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${active ? "bg-white/20" : "bg-white/[0.06]"}`}>
            <Icon path={ICONS[item.id] ?? ICONS.visao} />
          </span>
          <span className="min-w-0">{item.label}</span>
        </button>
      </li>
    );
  };

  return (
    <>
      <nav aria-label="Menu do painel" className="p-3">
        <ul className="space-y-1">{groups.main.map((item, index) => renderItem(item, index, firstItemRef))}</ul>
        {groups.developer.length > 0 && (
          <>
            <p className="mt-4 border-t border-white/10 px-3 pb-2 pt-4 text-[10px] font-bold uppercase tracking-[.14em] text-white/45">Só desenvolvedor</p>
            <ul aria-label="Só desenvolvedor" className="space-y-1">{groups.developer.map((item, index) => renderItem(item, index))}</ul>
          </>
        )}
      </nav>
      <div className="mt-auto flex items-center gap-3 border-t border-white/10 px-5 py-4">
        <img src="icon-192.png" alt="" width={40} height={40} className="h-10 w-10 shrink-0 rounded-full" />
        <p className="min-w-0 leading-tight">
          <span className="block font-display text-sm font-extrabold text-white">Sooba Yakisoba</span>
          <span className="block text-[11px] text-white/55">Painel do dono</span>
        </p>
      </div>
    </>
  );
}

type Props<Id extends string> = Omit<MenuProps<Id>, "firstItemRef"> & { children: ReactNode };

/** Casco do painel: menu fixo à esquerda no computador; no celular, barra no topo que abre o menu numa gaveta. O conteúdo de sempre vai em `children`. */
export default function AdminSidebar<Id extends string>({ children, ...menu }: Props<Id>) {
  const { groups, activeId, onSelect } = menu;
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const firstItemRef = useRef<HTMLButtonElement>(null);
  const currentLabel = [...groups.main, ...groups.developer].find((item) => item.id === activeId)?.label;

  // Gaveta aberta: <dialog> modal (o navegador prende o foco e fecha no Esc), página de trás parada, e fecha se a tela virar "computador".
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const menuButton = menuButtonRef.current;
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    const desktop = window.matchMedia("(min-width: 1024px)");
    const closeOnDesktop = () => { if (desktop.matches) setOpen(false); };
    dialog.showModal();
    firstItemRef.current?.focus();
    root.style.overflow = "hidden";
    desktop.addEventListener("change", closeOnDesktop);
    return () => {
      desktop.removeEventListener("change", closeOnDesktop);
      root.style.overflow = previousOverflow;
      dialog.close();
      // Se a tela virou "computador" com a gaveta aberta, o botão está escondido: não mexe no foco.
      if (menuButton?.getClientRects().length) menuButton.focus({ preventScroll: true });
    };
  }, [open]);

  const selectFromDrawer = (id: Id) => {
    onSelect(id);
    setOpen(false);
  };

  return (
    // Estas variáveis são lidas pelos painéis de dentro: a barra fixa do pedido manual não passa por baixo do menu
    // e, em tela de 1024 a 1279 px, a coluna "Itens do pedido" fica mais
    // estreita pra lista de pratos não espremer e o "Top 5" da Visão geral desce pra baixo (senão o faturamento vaza do cartão);
    // o "Ver um dia" do Financeiro fica em 2 colunas (senão o valor quebra no meio).
    <div className="bg-[#100d0c] lg:flex lg:[--admin-sidebar-w:248px] lg:max-xl:[--admin-order-col:340px] lg:max-xl:[--admin-period-cols:minmax(0,1fr)] lg:max-xl:[--admin-day-cols:repeat(2,minmax(0,1fr))]">
      <aside className="sticky top-0 hidden h-dvh w-[248px] shrink-0 flex-col overflow-y-auto border-r border-white/10 bg-[#171211] lg:flex">
        <Menu {...menu} />
      </aside>
      {/* Enquanto a barra existe (abaixo de 1024 px), a página reserva o espaço dela na rolagem: o que recebe foco ou é rolado
          até a vista não fica escondido atrás. 64 px = 56 da barra + 8 do contorno de foco. */}
      <header className="sticky top-0 z-40 flex h-14 items-center gap-3 border-b border-white/10 bg-[#171211] px-3 lg:hidden max-lg:[html:has(&)]:scroll-pt-16">
        <button ref={menuButtonRef} type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open} className="flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-white/20 px-4 text-sm font-bold text-white">
          <Icon path="M4 6h16M4 12h16M4 18h16" />
          Menu
        </button>
        <p className="min-w-0 truncate font-display text-sm font-extrabold text-white">{currentLabel}</p>
      </header>
      <dialog
        ref={dialogRef}
        aria-label="Menu do painel"
        onClose={() => setOpen(false)}
        // Toque no fundo escurecido chega como clique no próprio <dialog>; o que é de dentro chega nos filhos.
        onClick={(event) => { if (event.target === event.currentTarget) setOpen(false); }}
        className="m-0 h-dvh max-h-none w-[min(288px,85vw)] max-w-none overflow-y-auto overscroll-contain border-r border-white/10 bg-[#171211] p-0 text-white backdrop:bg-black/70 motion-safe:transition-transform motion-safe:duration-200 motion-safe:starting:open:-translate-x-full"
      >
        <div className="flex min-h-full flex-col">
          <div className="flex items-center justify-between gap-3 px-3 pt-3">
            <p className="px-3 text-xs font-bold uppercase tracking-[.18em] text-[#ff7c50]">Menu</p>
            <button type="button" onClick={() => setOpen(false)} aria-label="Fechar menu" className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white/15 text-white/70">
              <Icon path="M6 6l12 12M18 6L6 18" />
            </button>
          </div>
          <Menu {...menu} onSelect={selectFromDrawer} firstItemRef={firstItemRef} />
        </div>
      </dialog>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
