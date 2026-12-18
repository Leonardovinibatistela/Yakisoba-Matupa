import { doc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "./firebase";
import { parseZones, serializeZones, type ZonesConfig } from "./deliveryZones";

// A tabela de bairros fica num campo de TEXTO (deliveryZonesJson) do documento público menuStatus/hiddenItems: leitura pública e
// escrita só do admin, então não precisa mexer nas regras do Firebase. NÃO usar menuStatus/deliveryFee: lá o setDoc é sem merge
// e apagaria o campo. Só nomes de bairro e preços — nenhum dado de cliente.
const zonesRef = doc(db, "menuStatus", "hiddenItems");

/** onUpdate(null) = nada salvo (ou texto estragado). Erro de leitura: sem onError, também vira null (o site segue como antes). */
export function subscribeDeliveryZones(onUpdate: (config: ZonesConfig | null) => void, onError?: (error: unknown) => void): () => void {
  return onSnapshot(
    zonesRef,
    (snap) => {
      // Sem internet o Firebase pode "responder" que o documento não existe: isso não é lista vazia, é ainda não saber
      // (o painel não pode mostrar vazio e deixar salvar por cima).
      if (!snap.exists() && snap.metadata.fromCache) return;
      onUpdate(parseZones(snap.exists() ? snap.data().deliveryZonesJson : undefined));
    },
    (error) => (onError ? onError(error) : onUpdate(null)),
  );
}

/** Só o painel (admin) chama isso. Merge: não mexe nos outros campos do documento. */
export async function saveDeliveryZones(config: ZonesConfig): Promise<void> {
  await setDoc(zonesRef, { deliveryZonesJson: serializeZones(config) }, { merge: true });
}
