import type { ReactNode, Ref } from "react";
import type { SidebarGroups, SidebarItem } from "./adminSidebarLogic";

// Desenhos simples (traço), um por aba. Sem biblioteca de ícones.
const ICONS: Record<string, string> = {
  visao: "M3 11l9-8 9 8M5 9.5V20h14V9.5",
  cozinha: "M7 17h10M7 21h10v-8a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10 0 4 4 0 0 0 0 8z",
  cardapio: "M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01",
  combos: "M12 3l2.7 5.6 6.1.8-4.4 4.3 1.1 6.1-5.5-3-5.5 3 1.1-6.1-4.4-4.3 6.1-.8z",
  estoque: "M12 3l9 5v8l-9 5-9-5V8zM3 8l9 5 9-5M12 13v8",
  financeiro: "M12 2v20M17 6H9.5a3 3 0 0 0 0 6h5a3 3 0 0 1 0 6H6",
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

/** Casco do painel com o menu à esquerda (computador). O conteúdo de sempre vai dentro, em `children`. */
export default function AdminSidebar<Id extends string>({ children, ...menu }: Props<Id>) {
  return (
    // --admin-sidebar-w: os painéis de dentro usam pra barra fixa do rodapé não passar por baixo do menu.
    <div className="bg-[#100d0c] lg:flex lg:[--admin-sidebar-w:248px]">
      <aside className="sticky top-0 hidden h-dvh w-[248px] shrink-0 flex-col overflow-y-auto border-r border-white/10 bg-[#171211] lg:flex">
        <Menu {...menu} />
      </aside>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
