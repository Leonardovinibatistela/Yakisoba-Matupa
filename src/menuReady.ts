import { doc, onSnapshot } from "firebase/firestore";
import { db } from "./firebase";

// Os documentos que mudam o que o cliente vê de preço e de item à venda. Enquanto o SERVIDOR não responder os três, o site não
// mostra o cardápio nem aceita pedido: sem eles a tela cairia nos preços de fábrica (menuData.ts), que ficam velhos. Foi assim
// que clientes viram e pediram com valor antigo (24/12/2026): o banco demorava, ou o navegador não conseguia falar com ele.
const NEEDED = ["priceOverrides", "hiddenItems", "soldOut"] as const;

export type MenuStatus = "carregando" | "pronto" | "falhou";

export function subscribeMenuReady(onStatus: (status: MenuStatus) => void): () => void {
  const missing = new Set<string>(NEEDED);
  let settled: MenuStatus = "carregando";
  const settle = (status: MenuStatus) => {
    // Depois de pronto não volta atrás (o cliente pode estar no meio do pedido); depois de falhar, só recarregando.
    if (settled !== "carregando") return;
    settled = status;
    onStatus(status);
  };
  const unsubscribes = NEEDED.map((id) =>
    onSnapshot(
      doc(db, "menuStatus", id),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (snapshot.metadata.fromCache) return; // veio da memória do aparelho (ou está sem internet): ainda não vale
        missing.delete(id);
        if (missing.size === 0) settle("pronto");
      },
      () => settle("falhou"),
    ),
  );
  return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
}
