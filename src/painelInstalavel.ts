/**
 * Deixa o PAINEL (endereço terminado em #admin) instalável como aplicativo, sem mexer no site do cliente.
 * O site do cliente continua com public/site.webmanifest (display "browser": o navegador não oferece instalar).
 * Só quando o painel abre, trocamos para public/painel.webmanifest (display "standalone", abre direto no #admin).
 */
type MetaLike = { setAttribute(name: string, value: string): void };
type DocumentLike = {
  baseURI: string;
  head: { append(node: never): void };
  querySelector(selector: string): unknown;
  createElement(tag: string): unknown;
};

/** Nome do arquivo do manifest do painel (fica em public/). */
export const PAINEL_MANIFEST = "painel.webmanifest";

function definirMeta(doc: DocumentLike, name: string, content: string) {
  let meta = doc.querySelector(`meta[name="${name}"]`) as MetaLike | null;
  if (!meta) {
    meta = doc.createElement("meta") as MetaLike;
    meta.setAttribute("name", name);
    doc.head.append(meta as never);
  }
  meta.setAttribute("content", content);
}

export function tornarPainelInstalavel(doc: DocumentLike = document as unknown as DocumentLike): void {
  const url = new URL(PAINEL_MANIFEST, doc.baseURI).href;
  let link = doc.querySelector('link[rel="manifest"]') as MetaLike | null;
  if (!link) {
    link = doc.createElement("link") as MetaLike;
    link.setAttribute("rel", "manifest");
    doc.head.append(link as never);
  }
  link.setAttribute("href", url);
  // iPhone: nome do ícone e abrir sem a barra do Safari (o iPhone mais novo já lê isso do manifest; os antigos só aqui).
  definirMeta(doc, "apple-mobile-web-app-capable", "yes");
  definirMeta(doc, "mobile-web-app-capable", "yes");
  definirMeta(doc, "apple-mobile-web-app-title", "Painel Sooba");
  definirMeta(doc, "apple-mobile-web-app-status-bar-style", "black");
}
