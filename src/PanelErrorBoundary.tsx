import { Component, type ReactNode } from "react";

/** Rede de segurança do painel: um erro na tela vira um aviso com botão, em vez de uma tela preta sem explicação. */
export default class PanelErrorBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(error: unknown) { return { error: error instanceof Error ? error.message : String(error) }; }
  render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div role="alert" className="grid min-h-screen place-items-center bg-[#100d0c] px-6 text-center text-white">
        <div className="max-w-sm">
          <p className="text-lg font-bold">O painel deu um erro.</p>
          <p className="mt-2 text-sm text-white/60">Os pedidos continuam salvos. Recarregue a página; se voltar a acontecer, mande uma foto desta tela pro suporte.</p>
          <button type="button" onClick={() => window.location.reload()} className="mt-4 min-h-[44px] rounded-full bg-[#ff5a19] px-6 text-sm font-bold text-white">Recarregar</button>
          <p className="mt-3 break-words text-[11px] text-white/35">{this.state.error}</p>
        </div>
      </div>
    );
  }
}
