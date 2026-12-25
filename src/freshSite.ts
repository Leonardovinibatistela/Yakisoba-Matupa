// Chaves da "atualização" do site do cliente (menu só com preço confirmado + conferência de versão). Sem Firebase, dá pra testar.

// Enquanto for false, só quem abrir o site com ?atualizado=1 usa o comportamento novo (o aparelho lembra; ?atualizado=0 desliga).
// Depois de testado no ar, vira true e vale pra todo mundo.
export const FRESH_SITE_FOR_EVERYONE = false;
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
  const check = async () => {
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
  return () => { clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("pageshow", onVisible); };
}
