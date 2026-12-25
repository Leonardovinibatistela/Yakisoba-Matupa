import { doc, onSnapshot } from "firebase/firestore";
import { db } from "./firebase";

// Os documentos que mudam o que o cliente vê de preço e de item à venda. Enquanto o SERVIDOR não responder todos, o site não
// mostra o cardápio nem aceita pedido: sem eles a tela cairia nos preços de fábrica (menuData.ts), que ficam velhos. Foi assim
// que clientes viram e pediram com valor antigo (24/12/2026): o banco demorava, ou o navegador não conseguia falar com ele.
const NEEDED = ["priceOverrides", "hiddenItems", "soldOut", "deliveryFee"] as const;

export type MenuStatus = "carregando" | "pronto" | "falhou";

export function subscribeMenuReady(onStatus: (status: MenuStatus) => void, onSync?: (inSync: boolean) => void): () => void {
  const missing = new Set<string>(NEEDED);
  // Documentos que o aparelho está mostrando de memória (conexão com a loja caiu).
  const offline = new Set<string>();
  let inSync = true;
  let settled: MenuStatus = "carregando";
  const settle = (status: MenuStatus) => {
    // Depois de pronto não volta atrás (o cliente pode estar no meio do pedido); depois de falhar, só recarregando.
    if (settled !== "carregando") return;
    settled = status;
    onStatus(status);
  };
  // Depois de carregado, conta quando a conexão cai ou volta (o pedido trava enquanto estiver caída).
  const report = () => {
    if (settled !== "pronto" || (offline.size === 0) === inSync) return;
    inSync = offline.size === 0;
    onSync?.(inSync);
  };
  const unsubscribes = NEEDED.map((id) =>
    onSnapshot(doc(db, "menuStatus", id), { includeMetadataChanges: true },
      (snapshot) => {
        if (snapshot.metadata.fromCache) offline.add(id);
        else { offline.delete(id); missing.delete(id); }
        if (missing.size === 0) settle("pronto");
        report();
      },
      () => { offline.add(id); settle("falhou"); report(); }));

  return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
}
