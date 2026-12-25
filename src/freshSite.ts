// Chaves da "atualização" do site do cliente (menu só com preço confirmado + conferência de versão). Sem Firebase, dá pra testar.

// Liberado pra todo mundo em 24/12/2026. Se precisar voltar atrás, false: aí só quem abrir com ?atualizado=1 usa
// o comportamento novo (o aparelho lembra; ?atualizado=0 desliga).
export const FRESH_SITE_FOR_EVERYONE = true;
const STORAGE_KEY = "sooba_atualizado";

type FlagStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function freshSiteEnabled(search: string, storage: FlagStorage | null, forEveryone: boolean = FRESH_SITE_FOR_EVERYONE): boolean {
  if (forEveryone) return true;
  let flag: string | null = null;
  try { flag = new URLSearchParams(search).get("atualizado"); } catch { flag = null; }
  try {
    if (flag === "1") storage?.setItem(STORAGE_KEY, "1");
    if (flag === "0") storage?.removeItem(STORAGE_KEY);
    if (flag === "1" || flag === "0") return flag === "1";
    return storage?.getItem(STORAGE_KEY) === "1";
  } catch {
    return flag === "1";
  }
}

/** Avisa quando foi publicada uma versão diferente da que está aberta (aba guardada por dias continuava com a antiga). */
export function watchNewVersion(onNewVersion: (id: string) => void): () => void {
  const current = document.querySelector('meta[name="build-id"]')?.getAttribute("content");
  if (!current) return () => {}; // no computador de desenvolvimento não há número de versão
  let lastCheck = 0;
  const check = async () => {
    lastCheck = Date.now();
    try {
      // version.txt é gerado junto com o site (vite.config.ts): poucos bytes, não gasta a internet do cliente.
      const response = await fetch(`version.txt?v=${Date.now()}`, { cache: "no-store" });
      if (!response.ok) return;
      const latest = (await response.text()).trim();
      if (/^[a-z0-9]{1,20}$/.test(latest) && latest !== current) onNewVersion(latest);
    } catch { /* sem internet agora: tenta de novo na próxima */ }
  };
  check();
  const timer = setInterval(check, 5 * 60 * 1000);
  const onVisible = () => { if (document.visibilityState === "visible") check(); };
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("pageshow", onVisible);
  // Também quando o cliente mexe na página (tocar num campo, abrir o carrinho), no máximo a cada 30s: assim a
  // resposta já chegou quando ele for finalizar.
  const onUse = () => { if (Date.now() - lastCheck > 30000) check(); };
  document.addEventListener("focusin", onUse);
  document.addEventListener("pointerdown", onUse);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("pageshow", onVisible);
    document.removeEventListener("focusin", onUse);
    document.removeEventListener("pointerdown", onUse);
  };
}

/** Avisa quando a aba volta depois de muito tempo parada: o celular congela a página, e o que está nela pode estar velho. */
export function watchLongAbsence(minutes: number, onReturn: () => void): () => void {
  let hiddenAt: number | null = null;
  const onChange = () => {
    if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
    const away = hiddenAt === null ? 0 : Date.now() - hiddenAt;
    hiddenAt = null;
    if (away >= minutes * 60_000) onReturn();
  };
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

const DRAFT_KEY = "sooba_pedido_salvo";

/** Guarda o pedido em andamento antes de recarregar a página, pra o cliente não perder nada. */
export function saveDraft(storage: FlagStorage | null, draft: object): void {
  try { storage?.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* sem armazenamento: recarrega sem guardar */ }
}

/** Pedido enviado: o que estava guardado não pode voltar pro carrinho. */
export function clearDraft(storage: FlagStorage | null): void {
  try { storage?.removeItem(DRAFT_KEY); } catch { /* sem armazenamento não há o que apagar */ }
}

/** O site responde de verdade? Sinal sem internet trocaria o site pela tela de erro do navegador ao recarregar. */
export async function siteResponds(timeoutMs = 5000): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return (await fetch(`version.txt?v=${Date.now()}`, { cache: "no-store", signal: controller.signal })).ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Devolve o pedido guardado (uma vez só). */
export function takeDraft<T>(storage: FlagStorage | null): Partial<T> | null {
  try {
    const raw = storage?.getItem(DRAFT_KEY);
    if (!raw) return null;
    storage?.removeItem(DRAFT_KEY);
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" ? (value as Partial<T>) : null;
  } catch {
    return null;
  }
}
