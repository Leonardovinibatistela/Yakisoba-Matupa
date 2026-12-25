import { Fragment, createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { newOrderId, registerOrderWithRetry, subscribeNextOrderNumber, type OrderPayload } from "./orders";
import { addonSections, menuSections, type MenuItem } from "./menuData";
import { keepAddonsWithDish, unavailableCartIds } from "./cartAvailability";
import { BUSINESS_DAY_END_HOUR } from "./manualOpenRule";
import { groupOrderItems } from "./orderLines";
import { formatDaysLabel, subscribeDailyCombos, type DailyCombo } from "./dailyCombos";
import { subscribeSoldOutItems } from "./soldOut";
import { subscribeMenuReady, type MenuStatus } from "./menuReady";
import { clearDraft, freshSiteEnabled, saveDraft, siteResponds, takeDraft, watchLongAbsence, watchNewVersion } from "./freshSite";
import { subscribePriceOverrides } from "./priceOverrides";
import { subscribePhotoOverrides } from "./photoOverrides";
import { subscribeNameOverrides } from "./nameOverrides";
import { subscribeDescriptionOverrides } from "./descriptionOverrides";
import { subscribeCustomItems, type CustomMenuItem } from "./customItems";
import { subscribeHiddenItems } from "./hiddenItems";
import { subscribeEmergencyPause } from "./emergencyPause";
import { subscribeManualOpen } from "./manualOpen";
import type { ManualOpenInfo } from "./manualOpenRule";
import { subscribeManualClose } from "./manualClose";
import { isManualCloseActive, type ManualCloseInfo } from "./manualCloseRule";
import { STORE_HOURS_LABEL, computeStoreOpen, isStoreOpen } from "./storeHours";
import { subscribeDeliveryFeeConfig } from "./deliveryFee";
import { ESTIMATED_MINUTES, estimatedTimeLine, estimatedTimeNotice } from "./estimatedTime";
import { arrangeSections, orderSections, type MenuLayout } from "./menuLayout";
import SectionNav from "./SectionNav";
import { chipLabel } from "./sectionNavLogic";
import { buildAddToCart, msSinceLoad, track, trackOnce } from "./analytics";
import { stripThumbUrl } from "./imageThumb";
import { checkoutExtraItem, checkoutExtrasEnabledForVisitor, describeExtraRule, extraLineTotal, isCheckoutExtraId, type CheckoutExtra } from "./checkoutExtras";
import { subscribeCheckoutExtras } from "./checkoutExtrasStore";
import { pickVisibleTop } from "./topItems";
import { subscribeTopItems } from "./topItemsStore";
import { subscribeMenuLayout } from "./menuLayoutStore";
import { toMenuSection, type CustomSection } from "./customSections";
import { subscribeCustomSections } from "./customSectionsStore";
import { DISTANCE_FEE_ENABLED, LEGACY_FLAT_FEE, computeDeliveryFee, describeDeliveryRule, estimateRoadKm, flatDeliveryFee, isBeyondMaxKm, type DeliveryFeeConfig } from "./deliveryFeeRule";
import { MAX_HOUSE_NUMBER, MAX_STREET, OUTSIDE_PICK, defaultFee, findExactZone, offeredZones, quoteZone, zoneLocation, zonesActive, zonesTestFromBrowser, type OfferedZone, type ZoneQuote, type ZonesConfig } from "./deliveryZones";
import { subscribeDeliveryZones } from "./deliveryZonesStore";
import ZonePicker from "./ZonePicker";

const allItems = [...menuSections, ...addonSections].flatMap((section) => section.items);
const allItemsById = new Map(allItems.map((item) => [item.id, item]));

// Acompanhamento vira uma linha de carrinho PRÓPRIA, com id composto
// "<item pai>::<acompanhamento>" — assim "Couve flor" pedida junto do Frango
// e "Couve flor" pedida junto do Porco nunca se misturam no carrinho.
type CartLine = MenuItem & { parentId?: string; /** Só nos adicionais do fechamento: quantos dos primeiros são grátis. */ freeQuantity?: number };
const ADDON_SEPARATOR = "::";
const addonCartId = (parentId: string, addonId: string) => `${parentId}${ADDON_SEPARATOR}${addonId}`;
const parseAddonCartId = (id: string): { parentId: string; addonId: string } | null => {
  const separatorIndex = id.indexOf(ADDON_SEPARATOR);
  if (separatorIndex === -1) return null;
  return { parentId: id.slice(0, separatorIndex), addonId: id.slice(separatorIndex + ADDON_SEPARATOR.length) };
};

// Yakisoba (yaki-medio/yaki-grande) permite acompanhamento — e quando a
// pessoa pede mais de um do mesmo sabor, cada um pode querer um
// acompanhamento diferente (ex.: pediu 3 Carne 750g, quer brócolis só num).
// Pra isso, cada "Adicionar ao pedido" cria uma instância própria
// ("<item>#<id único>"), com seu próprio acompanhamento — em vez de só somar
// numa quantidade compartilhada. Isso já funciona sozinho no carrinho/
// WhatsApp porque cada instância vira uma linha própria (id diferente).
const INSTANCE_SEPARATOR = "#";
let instanceSeq = 0;
const makeInstanceId = (baseId: string) => { instanceSeq += 1; return `${baseId}${INSTANCE_SEPARATOR}${Date.now().toString(36)}${instanceSeq}`; };
const parseInstanceId = (id: string): string | null => {
  const separatorIndex = id.indexOf(INSTANCE_SEPARATOR);
  return separatorIndex === -1 ? null : id.slice(0, separatorIndex);
};
/** Aplica preço e foto alterados pelo admin (se houver) em cima do item padrão do cardápio. */
const applyOverrides = (item: MenuItem, priceOverrides: Record<string, number>, photoOverrides: Record<string, string>, nameOverrides: Record<string, string>): MenuItem => {
  const price = priceOverrides[item.id];
  const image = photoOverrides[item.id];
  const name = nameOverrides[item.id];
  if (price === undefined && image === undefined && name === undefined) return item;
  return { ...item, ...(price !== undefined ? { price, priceLabel: formatTotal(price) } : {}), ...(image !== undefined ? { image } : {}), ...(name !== undefined ? { name } : {}) };
};
/** Converte um item que o admin adicionou pelo painel pro mesmo formato usado pelo resto do cardápio. */
const fromCustomItem = (item: CustomMenuItem): MenuItem => ({ id: item.id, name: item.name, description: item.description, price: item.price, priceLabel: item.priceLabel, image: item.image, addedAt: item.addedAt });
const fromDailyCombo = (combo: DailyCombo): MenuItem => ({ id: combo.id, name: combo.name, description: combo.description, price: combo.price, priceLabel: combo.priceLabel, image: combo.image, addedAt: combo.addedAt });

// Etiqueta "Novo" no cardápio: some sozinha depois de N dias, sem precisar
// ninguém tirar manualmente. Cobre tanto item novo no código (addedAt fixo em
// menuData.ts) quanto item/combo que o admin acabou de criar pelo painel
// (addedAt = data real de criação no Firestore).
const NEW_ITEM_WINDOW_DAYS = 14;
const isRecentlyAdded = (addedAt?: string) => !!addedAt && Date.now() - new Date(addedAt).getTime() < NEW_ITEM_WINDOW_DAYS * 24 * 60 * 60 * 1000;

// Destaque temporário de lançamento (banner "Novidade" lá em cima, junto com
// a Promoção do dia). Some sozinho depois do último dia — pra tirar antes da
// hora, é só mudar NOVELTY_LAST_DAY pra uma data no passado.
const NOVELTY_LAST_DAY = "2026-09-09"; // "hoje e amanhã" a partir de 08/09/2026
const isNoveltyActive = () => new Date().toLocaleDateString("en-CA") <= NOVELTY_LAST_DAY;

// Agrupa itens que têm o mesmo variantGroup (ex.: "Copo da Felicidade" cru e
// grelhado) numa lista só — pra mostrar uma linha com botõezinhos de opção no
// cardápio, em vez de uma linha pra cada opção. Item sem variantGroup vira um
// grupo de 1 (comportamento normal, sem mudar nada).
function groupMenuItems(items: MenuItem[]): MenuItem[][] {
  const seenGroups = new Set<string>();
  const groups: MenuItem[][] = [];
  items.forEach((item) => {
    if (item.variantGroup) {
      if (seenGroups.has(item.variantGroup)) return;
      seenGroups.add(item.variantGroup);
      groups.push(items.filter((candidate) => candidate.variantGroup === item.variantGroup));
    } else {
      groups.push([item]);
    }
  });
  return groups;
}

// Linha do cardápio pra um grupo de opções da mesma comida (ex.: cru/grelhado).
// Mostra o nome sem a opção entre parênteses + botõezinhos pra trocar; o item
// escolhido continua indo pro carrinho/WhatsApp com o nome completo certo.
function MenuVariantRow({ items, quantities, setQuantity, soldOutIds, priceOverrides, photoOverrides, nameOverrides, descriptionOverrides }: { items: MenuItem[]; quantities: Record<string, number>; setQuantity: (id: string, nextQuantity: number) => void; soldOutIds: Set<string>; priceOverrides: Record<string, number>; photoOverrides: Record<string, string>; nameOverrides: Record<string, string>; descriptionOverrides: Record<string, string> }) {
  const [selectedId, setSelectedId] = useState(items[0].id);
  const item = items.find((candidate) => candidate.id === selectedId) ?? items[0];
  const quantity = quantities[item.id] ?? 0;
  const isSoldOut = soldOutIds.has(item.id);
  const isNewItem = items.some((candidate) => isRecentlyAdded(candidate.addedAt));
  const itemName = nameOverrides[item.id] ?? item.name;
  const itemDescription = descriptionOverrides[item.id] ?? item.description;
  const priceLabel = priceOverrides[item.id] !== undefined ? formatTotal(priceOverrides[item.id]) : item.priceLabel;
  const itemImage = photoOverrides[item.id] ?? item.image;
  const baseName = itemName.replace(/\s*\([^)]*\)\s*$/, "");
  const pillOn = "border-[#1a1513] bg-[#1a1513] text-white";
  const pillOff = "border-[#1a1513]/15 text-[#6a5d55] hover:border-[#1a1513]/40";
  return <div><article className={`group grid gap-4 py-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-8 ${isSoldOut ? "opacity-50" : ""}`}><div className="flex items-center gap-4">{itemImage && <img src={itemImage} alt={baseName} loading="lazy" className="h-16 w-16 shrink-0 rounded-xl object-cover ring-1 ring-[#1a1513]/10" onError={(event) => { event.currentTarget.style.display = "none"; }} />}<div><h4 className="flex items-center gap-2 text-[15px] font-bold leading-tight text-[#1d1714] sm:text-base">{baseName}{isNewItem && !isSoldOut && <span className="rounded-full bg-[#ff5a19]/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#ff5a19]">Novo</span>}{isSoldOut && <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-red-600">Esgotado</span>}</h4>{itemDescription && <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-[#756861]">{itemDescription}</p>}<div className="mt-2.5 flex flex-wrap gap-1.5">{items.map((option) => <button key={option.id} type="button" onClick={() => setSelectedId(option.id)} className={`rounded-full border px-3 py-1.5 text-[11px] font-bold transition ${option.id === selectedId ? pillOn : pillOff}`}>{option.variantLabel ?? (nameOverrides[option.id] ?? option.name)}</button>)}</div></div></div><div className="flex items-center justify-between gap-4 sm:justify-end"><span className="font-display text-lg font-extrabold tracking-[-.04em] text-[#dc4814]">{priceLabel}</span>{quantity > 0 ? <QuantityControl quantity={quantity} onChange={(next) => setQuantity(item.id, next)} label={itemName} /> : isSoldOut ? <span className="inline-flex h-10 items-center rounded-full border border-[#1a1513]/15 px-4 text-xs font-bold text-[#1a1513]/40">Indisponível</span> : <button type="button" onClick={() => setQuantity(item.id, 1)} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#1c1714] px-4 text-xs font-bold text-white transition hover:-translate-y-0.5 hover:bg-[#dc4814]"><PlusIcon className="h-3.5 w-3.5" /> Adicionar ao pedido</button>}</div></article></div>;
}
const resolveCartLine = (id: string, itemsById: Map<string, MenuItem>, priceOverrides: Record<string, number>, photoOverrides: Record<string, string>, nameOverrides: Record<string, string>, extras: readonly CheckoutExtra[]): CartLine | null => {
  const extra = checkoutExtraItem(id, extras);
  if (extra) return { ...applyOverrides(extra, priceOverrides, photoOverrides, nameOverrides), id, freeQuantity: extra.freeQuantity };
  const parsed = parseAddonCartId(id);
  if (parsed) {
    const addon = itemsById.get(parsed.addonId);
    return addon ? { ...applyOverrides(addon, priceOverrides, photoOverrides, nameOverrides), id, parentId: parsed.parentId } : null;
  }
  const baseId = parseInstanceId(id) ?? id;
  const direct = itemsById.get(baseId);
  return direct ? { ...applyOverrides(direct, priceOverrides, photoOverrides, nameOverrides), id } : null;
};
/** Quanto custa a linha: preço x quantidade; nos adicionais do fechamento, os primeiros (freeQuantity) são grátis. */
const lineTotalOf = (line: CartLine, quantity: number): number => (line.freeQuantity ? extraLineTotal(line.price, line.freeQuantity, quantity) : line.price * quantity);
/** Valor pro texto do WhatsApp: "grátis" quando é zero (adicional grátis). */
const moneyOrFree = (value: number): string => (value === 0 ? "grátis" : formatTotal(value));
/** Adicional (hashi, tarê...) sozinho não é pedido: sem nenhum prato no carrinho, os adicionais não contam. */
const withoutOrphanExtras = (lines: CartLine[]): CartLine[] => (lines.some((line) => !isCheckoutExtraId(line.id)) ? lines : []);
/** Agrupa uma lista de linhas do carrinho: cada item "pai" com seus acompanhamentos logo abaixo, e os que ficaram sem pai (caso raro) por último. */
const groupCartLines = (lines: CartLine[]) => {
  const parents = lines.filter((line) => !line.parentId);
  const groups = parents.map((parent) => ({ parent, addons: lines.filter((line) => line.parentId === parent.id) }));
  const orphanAddons = lines.filter((line) => line.parentId && !parents.some((parent) => parent.id === line.parentId));
  return { groups, orphanAddons };
};
/** Quando tem mais de uma unidade do mesmo item no pedido (cada yakisoba virou uma instância própria, com acompanhamento diferente), numera "(unidade 1)", "(unidade 2)" etc. — assim fica claro no WhatsApp e no resumo do pedido qual acompanhamento é de qual. Item sem repetição não ganha número. */
const labelParentNames = (groups: { parent: CartLine; addons: CartLine[] }[]): Map<string, string> => {
  const occurrences = new Map<string, number>();
  groups.forEach(({ parent }) => occurrences.set(parent.name, (occurrences.get(parent.name) ?? 0) + 1));
  const seen = new Map<string, number>();
  const labels = new Map<string, string>();
  groups.forEach(({ parent }) => {
    if ((occurrences.get(parent.name) ?? 0) > 1) {
      const n = (seen.get(parent.name) ?? 0) + 1;
      seen.set(parent.name, n);
      labels.set(parent.id, `${parent.name} (unidade ${n})`);
    } else {
      labels.set(parent.id, parent.name);
    }
  });
  return labels;
};
const formatTotal = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const kmLabel = (km: number) => km.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
const STORE_WHATSAPP_URL = "https://wa.me/556692026783";

// Taxa de entrega por distância (regra em deliveryFeeRule.ts, valores no painel). O cliente calcula a
// distância pela localização do aparelho; sem a cobrança por distância ligada, a taxa é fixa como sempre foi.
type GeoState = { status: "idle" | "loading" | "denied" | "unavailable" | "unsupported" } | { status: "ok"; km: number };
type DeliveryQuote = {
  /** Cobrança por distância ligada (null = taxa fixa). */
  config: DeliveryFeeConfig | null;
  flatFee: number;
  geo: GeoState;
  quotedFee: number | null;
  outOfRange: boolean;
  /** false = a entrega ainda não tem taxa calculada (só acontece com a cobrança por distância ligada). */
  ready: boolean;
  requestLocation: () => void;
  /** Taxa por bairro ligada (null = não: vale a taxa fixa ou por km de sempre). */
  zones: ZoneCheckout | null;
};
type ZoneCheckout = { options: OfferedZone[]; /** Loja sem valor padrão: o cliente sempre vê "Meu bairro não está na lista". */ outsideAlways: boolean; pick: string | null; quote: ZoneQuote; feeChanged: boolean; choose: (pick: string | null) => void };
// Ordem do cardápio escolhida pelo dono no painel (null = ordem de fábrica). Vai por contexto pra não entupir as props do cardápio.
const MenuLayoutContext = createContext<MenuLayout | null>(null);
// Seções que o dono criou pelo painel (somadas às de fábrica; só aparecem no site quando têm item).
const CustomSectionsContext = createContext<CustomSection[]>([]);
// Adicionais do fechamento do pedido (hashi, tarê...) que a equipe edita no painel; null = ainda carregando.
const CheckoutExtrasContext = createContext<CheckoutExtra[] | null>(null);
// Pedido travado porque a página ficou pra trás: saiu versão nova ou caiu a conexão com a loja.
type SiteBlock = { reason: "versao" | "conexao" | null; update: () => void; updating: boolean; note: string; unavailable: string[]; removeUnavailable: () => void };
const SiteBlockContext = createContext<SiteBlock>({ reason: null, update: () => {}, updating: false, note: "", unavailable: [], removeUnavailable: () => {} });
// O que é guardado quando a página precisa recarregar no meio de um pedido.
type OrderDraft = {
  quantities: Record<string, number>; customerName: string; customerPhone: string; location: string; houseNumber: string; neighborhood: string;
  zonePick: string | null; deliveryType: "retirada" | "entrega"; cutlery: "hashi" | "garfo" | "nenhum"; chopstickAdapter: boolean;
  paymentMethod: "pix" | "cartao" | "debito" | "dinheiro"; notes: string; cartOpen: boolean;
};
const DeliveryQuoteContext = createContext<DeliveryQuote>({ config: null, flatFee: LEGACY_FLAT_FEE, geo: { status: "idle" }, quotedFee: null, outOfRange: false, ready: true, requestLocation: () => {}, zones: null });

const yakiSectionIds = ["yaki-medio", "yaki-grande"];
// Pergunta "Quer adaptador de hashi?" no checkout (ligada). Pra desligar de novo, é só trocar pra false.
const CHOPSTICK_ADAPTER_ENABLED = true;
const cutleryOptions: { id: "hashi" | "garfo" | "nenhum"; label: string }[] = [{ id: "hashi", label: "Hashi" }, { id: "garfo", label: "Garfo" }, { id: "nenhum", label: "Não preciso" }];
const paymentOptions: { id: "pix" | "cartao" | "debito" | "dinheiro"; label: string }[] = [{ id: "pix", label: "Pix" }, { id: "cartao", label: "Crédito" }, { id: "debito", label: "Débito" }, { id: "dinheiro", label: "Dinheiro" }];
const PIX_KEY = "623212490001-56";
const STORE_PICKUP_LABEL = "Rua 13, nº 1616 – Bairro Centro, Matupá/MT";
const STORE_PICKUP_MAPS_URL = "https://www.google.com/maps/search/?api=1&query=-10.170444,-54.93338";

function PlusIcon({ className = "" }: { className?: string }) { return <svg className={className} viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>; }
function MinusIcon({ className = "" }: { className?: string }) { return <svg className={className} viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>; }
function CartIcon({ className = "" }: { className?: string }) { return <svg className={className} viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3h2l2.1 11.3a2 2 0 0 0 2 1.7h7.9a2 2 0 0 0 1.9-1.4L21 7H6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /><circle cx="9" cy="20" r="1.25" fill="currentColor" /><circle cx="18" cy="20" r="1.25" fill="currentColor" /></svg>; }
function ArrowIcon({ className = "" }: { className?: string }) { return <svg className={className} viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>; }
function WhatsAppIcon({ className = "" }: { className?: string }) { return <svg className={className} viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 11.9a8.2 8.2 0 0 1-12 7.3L3.5 20.5l1.3-4.8a8.2 8.2 0 1 1 15.7-3.8Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /><path d="M8.4 7.8c.2-.4.4-.4.7-.4h.5c.2 0 .4.1.5.4l.7 1.6c.1.3.1.5-.1.7l-.5.6c.5 1 1.2 1.7 2.2 2.2l.6-.5c.2-.2.4-.2.7-.1l1.6.7c.3.1.4.3.4.5v.5c0 .3 0 .5-.4.7-.3.2-.9.4-1.4.3-2.8-.4-5.1-2.7-5.5-5.5-.1-.5.1-1.1.3-1.4Z" fill="currentColor" stroke="none" /></svg>; }
function Logo() { return <a href="#inicio" className="group flex items-center gap-2.5" aria-label="Sooba Yakisoba e Sushi - início"><img src="sooba-logo.png" alt="Sooba Yakisoba e Sushi" className="h-11 w-11 rounded-full object-cover shadow-[0_0_26px_rgba(255,90,25,.35)] ring-1 ring-white/10 transition group-hover:scale-105" /></a>; }

/** No checkout, com a cobrança por distância ligada: o cliente calcula a taxa pela localização (obrigatório pra entrega). */
function DeliveryLocationBlock({ compact }: { compact: boolean }) {
  const { config, geo, quotedFee, outOfRange, requestLocation } = useContext(DeliveryQuoteContext);
  if (!config) return null;
  const strong = compact ? "text-white" : "text-[#1d1714]";
  const muted = compact ? "text-white/60" : "text-[#8a7c73]";
  const primaryButton = "w-full rounded-xl bg-[#ff5a19] px-3.5 py-2.5 text-sm font-bold text-white transition hover:bg-[#ff6a2e] disabled:cursor-wait disabled:opacity-60";
  const linkButton = "mt-1 text-xs font-bold text-[#ff5a19] underline underline-offset-2";
  const whatsappLink = <a href={`${STORE_WHATSAPP_URL}?text=${encodeURIComponent("Olá! Quero pedir com entrega, mas não consegui calcular a taxa pela localização.")}`} target="_blank" rel="noreferrer" className={linkButton}>Falar com a loja no WhatsApp</a>;
  return <div className="rounded-xl border border-dashed border-[#ff5a19]/40 bg-[#ff5a19]/5 p-3" aria-live="polite">
    {geo.status === "ok" && outOfRange ? <>
      <p className="text-sm font-bold text-[#ff5a19]">😕 Você está a ~{kmLabel(geo.km)} km e a gente entrega até {config.maxKm !== null ? kmLabel(config.maxKm) : "—"} km. Escolha "Retirar no local".</p>
      <button type="button" onClick={requestLocation} className={linkButton}>Calcular de novo</button>
    </> : geo.status === "ok" && quotedFee !== null ? <>
      <p className={`text-sm font-bold ${strong}`}>📏 Você está a ~{kmLabel(geo.km)} km · taxa de entrega {formatTotal(quotedFee)}</p>
      <button type="button" onClick={requestLocation} className={linkButton}>Calcular de novo</button>
    </> : geo.status === "loading" ? <>
      <button type="button" disabled className={primaryButton}>Calculando sua distância…</button>
    </> : <>
      <button type="button" onClick={requestLocation} className={primaryButton}>📍 Calcular a taxa pela minha localização</button>
      {geo.status === "denied" && <p className="mt-2 text-xs font-bold text-[#ff5a19]">Não conseguimos usar sua localização. No navegador, permita o acesso à localização deste site e toque no botão de novo.</p>}
      {geo.status === "unavailable" && <p className="mt-2 text-xs font-bold text-[#ff5a19]">Não conseguimos pegar sua localização agora. Ative a localização (GPS) do aparelho e toque no botão de novo.</p>}
      {geo.status === "unsupported" && <p className="mt-2 text-xs font-bold text-[#ff5a19]">Este navegador não deixa calcular pela localização. Escolha "Retirar no local" ou fale com a gente.</p>}
      {(geo.status === "denied" || geo.status === "unavailable" || geo.status === "unsupported") && whatsappLink}
    </>}
    <p className={`mt-2 text-[11px] leading-relaxed ${muted}`}>{describeDeliveryRule(config)} Precisamos da sua localização pra calcular a taxa, então use estando no endereço da entrega. Não guardamos sua posição, só a distância.</p>
  </div>;
}

/** No checkout, com a taxa por bairro ligada: o campo "Bairro" com sugestões e os avisos sobre a taxa. */
function ZoneField({ compact, fieldClass, text, onText }: { compact: boolean; fieldClass: string; text: string; onText: (value: string) => void }) {
  const { zones } = useContext(DeliveryQuoteContext);
  if (!zones) return null;
  const { options, outsideAlways, pick, quote, feeChanged, choose } = zones;
  const missing = quote.kind === "none" || (pick === OUTSIDE_PICK && !text.trim());
  const note = "mt-1.5 text-xs font-bold text-[#ff5a19]";
  return <div>
    <ZonePicker zones={options} outsideOption={outsideAlways ? "always" : "whenEmpty"} pick={pick} text={text} dark={compact} inputClassName={`${fieldClass} ${missing ? (compact ? "border-[#ff5a19]/60" : "border-[#ff5a19]/70") : ""}`} onPick={choose} onText={(value) => { onText(value); if (pick !== OUTSIDE_PICK) choose(null); }} />
    <div aria-live="polite">
      {pick !== null && quote.kind === "none" && <p className={note}>Esse bairro saiu da lista. Escolha o bairro de novo.</p>}
      {feeChanged && (quote.kind === "zone" || quote.kind === "outside") && <p className={note}>A taxa mudou para {formatTotal(quote.fee)}.</p>}
      {quote.kind === "outside" && <p className={note}>Bairro fora da lista: taxa de entrega {formatTotal(quote.fee)}.</p>}
      {quote.kind === "blocked" && <div className="mt-1.5 rounded-xl border border-dashed border-[#ff5a19]/40 bg-[#ff5a19]/5 p-3">
        <p className={`text-sm font-bold leading-snug ${compact ? "text-white" : "text-[#1d1714]"}`}>Ainda não entregamos nesse bairro pelo site. Fale com a loja no WhatsApp ou escolha "Retirar no local".</p>
        <a href={`${STORE_WHATSAPP_URL}?text=${encodeURIComponent(`Olá! Quero pedir com entrega, mas meu bairro não está na lista do site${text.trim() ? `: ${text.trim()}` : ""}. Vocês entregam aí?`)}`} target="_blank" rel="noreferrer" className="mt-2 flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-[#ff5a19] px-4 text-sm font-bold text-white transition hover:bg-[#ff6a2e]"><WhatsAppIcon className="h-4 w-4" /> Falar no WhatsApp</a>
      </div>}
    </div>
  </div>;
}

function QuantityControl({ quantity, onChange, label, dark = false, small = false }: { quantity: number; onChange: (next: number) => void; label: string; dark?: boolean; small?: boolean }) { return <div className={`flex ${small ? "h-8" : "h-10"} items-center rounded-full border ${dark ? "border-white/10 bg-white/[0.055]" : "border-[#1a1513]/15 bg-white"}`} aria-label={`Quantidade de ${label}`}><button type="button" onClick={() => onChange(Math.max(0, quantity - 1))} aria-label={`Remover uma unidade de ${label}`} className={`grid h-full ${small ? "w-9" : "w-10"} place-items-center transition hover:text-[#ff6b32] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff6b32] ${dark ? "text-white/70" : "text-[#1a1513]/70"}`}><MinusIcon className="h-3.5 w-3.5" /></button><span className={`w-5 text-center text-sm font-bold ${dark ? "text-white" : "text-[#1a1513]"}`}>{quantity}</span><button type="button" onClick={() => onChange(quantity + 1)} aria-label={`Adicionar uma unidade de ${label}`} className={`grid h-full ${small ? "w-9" : "w-10"} place-items-center transition hover:text-[#ff6b32] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff6b32] ${dark ? "text-white/70" : "text-[#1a1513]/70"}`}><PlusIcon className="h-3.5 w-3.5" /></button></div>; }

/** Adicionais do fechamento (hashi, shoyu, tarê...), só letras: o primeiro de cada um é grátis e do seguinte em diante paga (a regra e a lista são as que a equipe edita no painel). */
function ExtrasPicker({ quantities, onQuantityChange, compact }: { quantities: Record<string, number>; onQuantityChange: (id: string, next: number) => void; compact?: boolean }) {
  const extras = useContext(CheckoutExtrasContext);
  const visible = (extras ?? []).filter((extra) => !extra.hidden);
  if (visible.length === 0) return null;
  return <div>
    <p className={`text-xs font-bold uppercase tracking-[.14em] ${compact ? "text-white/55" : "text-[#8a7c73]"}`}>Adicionais</p>
    <ul className={`mt-1 divide-y ${compact ? "divide-white/10" : "divide-[#1d1714]/10"}`}>
      {visible.map((extra) => {
        const quantity = quantities[extra.id] ?? 0;
        const cost = extraLineTotal(extra.price, extra.freeQuantity ?? 0, quantity);
        return <li key={extra.id} className="flex items-center justify-between gap-3 py-2">
          <div className="min-w-0">
            <p className={`text-sm font-semibold leading-snug ${compact ? "text-white" : "text-[#2b211d]"}`}>{extra.name}</p>
            <p className={`text-xs leading-snug ${compact ? "text-white/50" : "text-[#756861]"}`}>{describeExtraRule(extra)}{quantity > 0 && <span className={`ml-1.5 font-bold ${compact ? "text-[#ff8b60]" : "text-[#d84b19]"}`}>· {cost === 0 ? "grátis" : formatTotal(cost)}</span>}</p>
          </div>
          <QuantityControl quantity={quantity} onChange={(next) => onQuantityChange(extra.id, next)} label={extra.name} dark={compact} small />
        </li>;
      })}
    </ul>
  </div>;
}

export default function App() {
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const quantitiesRef = useRef(quantities); // pra medir só o que foi ADICIONADO (soma), sem depender do render
  quantitiesRef.current = quantities;
  // null = o cliente ainda não clicou em nenhum botão de seção: destaca a PRIMEIRA da ordem atual (que o dono pode ter mudado).
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [deliveryType, setDeliveryType] = useState<"retirada" | "entrega">("retirada");
  const [cutlery, setCutlery] = useState<"hashi" | "garfo" | "nenhum">("nenhum");
  // Adaptador de hashi (aquele que ajuda a segurar): só faz sentido se escolheu Hashi.
  const [chopstickAdapter, setChopstickAdapter] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<"pix" | "cartao" | "debito" | "dinheiro">("pix");
  const [pixCopied, setPixCopied] = useState(false);
  const [confirmedOrderNumber, setConfirmedOrderNumber] = useState<number | null>(null);
  const [confirmedEstimate, setConfirmedEstimate] = useState("");
  // null = o contador ainda não carregou (ou falhou). Antes o valor inicial era 1, e a
  // mensagem do WhatsApp saía "Pedido #1" toda vez que o contador não chegava a tempo.
  const [nextOrderNumber, setNextOrderNumber] = useState<number | null>(null);
  useEffect(() => subscribeNextOrderNumber(setNextOrderNumber), []);
  // Pedido que não conseguimos confirmar no sistema da loja (mesmo depois de tentar de novo).
  const [failedOrder, setFailedOrder] = useState<{ id: string; payload: OrderPayload } | null>(null);
  const [retryingFailedOrder, setRetryingFailedOrder] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Cardápio e pedido só depois que o servidor confirmar os preços atuais (ver menuReady.ts).
  const [freshSite] = useState(() => {
    let storage: Storage | null = null;
    try { storage = window.localStorage; } catch { storage = null; }
    return freshSiteEnabled(window.location.search, storage);
  });
  const [menuStatus, setMenuStatus] = useState<MenuStatus>("carregando");
  const [inSync, setInSync] = useState(true);
  // setTimeout: deixa o resto da tela receber os preços antes de o cardápio aparecer.
  useEffect(() => (freshSite ? subscribeMenuReady((status) => { setTimeout(() => setMenuStatus(status), 0); }, setInSync) : undefined), [freshSite]);
  // Só trava se a queda durar mais que um piscar (voltar do app do banco não pode incomodar).
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (inSync) { setOffline(false); return; }
    const timer = setTimeout(() => setOffline(true), 4000);
    return () => clearTimeout(timer);
  }, [inSync]);
  const [menuSlow, setMenuSlow] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setMenuSlow(true), 10000); return () => clearTimeout(timer); }, []);
  const menuReady = !freshSite || menuStatus === "pronto";
  // Pedidos ainda sendo gravados na loja: enquanto houver um, a página não pode recarregar (perderia o pedido).
  const [savingOrders, setSavingOrders] = useState(0);
  const [newVersion, setNewVersion] = useState<string | null>(null);
  useEffect(() => (freshSite ? watchNewVersion(setNewVersion) : undefined), [freshSite]);
  // Versão pela qual esta página já recarregou: se o servidor ainda entregar a antiga, não insiste nem trava.
  const [alreadyReloaded] = useState(() => {
    let stored: string | null = null;
    try { stored = window.sessionStorage.getItem("sooba_recarregou"); } catch { stored = null; }
    return [stored, new URLSearchParams(window.location.search).get("v")]; // o ?v= vale quando o aparelho não guarda nada
  });
  // Se o aparelho não consegue guardar o pedido, versão nova não trava (recarregar apagaria o carrinho; os preços já vêm ao vivo).
  const [canKeepDraft] = useState(() => { try { window.sessionStorage.setItem("sooba_teste", "1"); window.sessionStorage.removeItem("sooba_teste"); return true; } catch { return false; } });
  const blockReason: SiteBlock["reason"] = newVersion !== null && canKeepDraft && !alreadyReloaded.includes(newVersion) ? "versao" : offline ? "conexao" : null;
  useEffect(() => { if (menuStatus === "falhou") track("menu_failed"); }, [menuStatus]);
  useEffect(() => { if (menuSlow && !menuReady) track("menu_slow"); }, [menuSlow]);
  const [soldOutIds, setSoldOutIds] = useState<Set<string>>(new Set());
  useEffect(() => subscribeSoldOutItems(setSoldOutIds), []);
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());
  useEffect(() => subscribeHiddenItems(setHiddenIds), []);
  const [priceOverrides, setPriceOverrides] = useState<Record<string, number>>({});
  useEffect(() => subscribePriceOverrides(setPriceOverrides), []);
  const [photoOverrides, setPhotoOverrides] = useState<Record<string, string>>({});
  useEffect(() => subscribePhotoOverrides(setPhotoOverrides), []);
  const [nameOverrides, setNameOverrides] = useState<Record<string, string>>({});
  useEffect(() => subscribeNameOverrides(setNameOverrides), []);
  const [descriptionOverrides, setDescriptionOverrides] = useState<Record<string, string>>({});
  useEffect(() => subscribeDescriptionOverrides(setDescriptionOverrides), []);
  const [customItems, setCustomItems] = useState<CustomMenuItem[]>([]);
  const [menuLayout, setMenuLayout] = useState<MenuLayout | null>(null);
  useEffect(() => subscribeMenuLayout(setMenuLayout, () => setMenuLayout(null)), []);
  const [customSections, setCustomSections] = useState<CustomSection[]>([]);
  useEffect(() => subscribeCustomSections(setCustomSections, () => setCustomSections([])), []);
  useEffect(() => subscribeCustomItems(setCustomItems), []);
  const [dailyCombos, setDailyCombos] = useState<DailyCombo[]>([]);
  useEffect(() => subscribeDailyCombos(setDailyCombos), []);
  // Mapa de busca (id -> item) usado pra montar o carrinho — inclui os itens
  // "de fábrica" (menuData.ts), os que o admin adicionou pelo painel, e os
  // combos do dia (também gerenciados pelo admin).
  const itemsById = useMemo(() => {
    const map = new Map(allItemsById);
    customItems.forEach((item) => map.set(item.id, fromCustomItem(item)));
    dailyCombos.forEach((combo) => map.set(combo.id, fromDailyCombo(combo)));
    return map;
  }, [customItems, dailyCombos]);
  // Faixa "Combo do dia e mais pedidos" (logo abaixo do topo): a lista dos mais pedidos vem do painel (ver topItems.ts); aqui só
  // aparece o que ainda está à venda (não excluído, não esgotado), com nome/preço/foto que o dono ajustou.
  const [topItemIds, setTopItemIds] = useState<string[]>([]);
  useEffect(() => subscribeTopItems(setTopItemIds), []);
  // Lista de adicionais do fechamento (a equipe edita no painel). null = ainda carregando: o bloco só aparece depois que chegar.
  // Com a chave CHECKOUT_EXTRAS_FOR_EVERYONE ligada todo mundo recebe a lista; desligada, só quem abriu o site com ?adicionais=1 (os outros ficam em null = sem o bloco).
  const [checkoutExtras, setCheckoutExtras] = useState<CheckoutExtra[] | null>(null);
  const [extrasEnabled] = useState(() => {
    let storage: Storage | null = null;
    try { storage = window.localStorage; } catch { storage = null; }
    return checkoutExtrasEnabledForVisitor(window.location.search, storage);
  });
  useEffect(() => (extrasEnabled ? subscribeCheckoutExtras(setCheckoutExtras) : undefined), [extrasEnabled]);
  const todayDay = new Date().getDay(); // fora do useMemo: o App refaz a conta a cada 30s, então a faixa troca o combo à meia-noite mesmo com a página aberta
  const featuredCards = useMemo<FeaturedCard[]>(() => {
    const yakiIds = new Set<string>([...menuSections.filter((section) => yakiSectionIds.includes(section.id)).flatMap((section) => section.items.map((item) => item.id)), ...customItems.filter((item) => yakiSectionIds.includes(item.sectionId)).map((item) => item.id)]);
    const combos: FeaturedCard[] = dailyCombos.filter((combo) => combo.days.includes(todayDay)).map((combo) => ({ key: `combo-${combo.id}`, kind: "combo", id: combo.id, name: combo.name, price: combo.price, image: combo.image, yaki: false }));
    const available = (id: string) => itemsById.has(id) && !hiddenIds.has(id) && !soldOutIds.has(id) && !dailyCombos.some((combo) => combo.id === id);
    const top: FeaturedCard[] = pickVisibleTop(topItemIds, available).map((id, index) => {
      const item = applyOverrides(itemsById.get(id)!, priceOverrides, photoOverrides, nameOverrides);
      return { key: `top-${id}`, kind: "top", id, name: item.name, price: item.price, image: item.image, rank: index + 1, yaki: yakiIds.has(id) }; // 1º a 5º = ordem dos cartões que aparecem: se um item sumir ou esgotar, os seguintes sobem (pedido do dono)
    });
    return [...combos, ...top];
  }, [topItemIds, itemsById, hiddenIds, soldOutIds, priceOverrides, photoOverrides, nameOverrides, dailyCombos, customItems, todayDay]);
  const [emergencyPaused, setEmergencyPaused] = useState(false);
  useEffect(() => subscribeEmergencyPause(setEmergencyPaused), []);
  const [manualOpenInfo, setManualOpenInfo] = useState<ManualOpenInfo>({ open: false, openedAt: null });
  useEffect(() => subscribeManualOpen(setManualOpenInfo), []);
  const [manualCloseInfo, setManualCloseInfo] = useState<ManualCloseInfo>({ closed: false, closedAt: null });
  useEffect(() => subscribeManualClose(setManualCloseInfo), []);
  const [scheduleState, setScheduleState] = useState(() => ({ open: isStoreOpen() }));
  useEffect(() => {
    const recheck = () => setScheduleState({ open: isStoreOpen() });
    const interval = setInterval(recheck, 30000);
    // Celular com a tela apagada/dormindo pausa o setInterval (economia de bateria dos navegadores) — sem
    // isso, quem deixa uma aba aberta a noite inteira só vê o site "abrir"/"fechar" de novo depois de tocar
    // na tela, e só na próxima batida de 30s. Recheca na hora em que a aba volta a ficar visível ou em foco.
    const onVisible = () => { if (document.visibilityState === "visible") recheck(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", recheck);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", recheck);
    };
  }, []);
  // "Abrir agora": abre o site fora do horário, mas só vale até as 2h da manhã seguinte (expira sozinho) —
  // assim o site fecha sozinho mesmo se o admin esquecer o botão ligado.
  // scheduleState troca a cada 30s, então isso é reavaliado sozinho na virada do dia.
  const manualCloseActive = isManualCloseActive(manualCloseInfo, new Date());
  const storeOpen = computeStoreOpen(scheduleState.open, manualOpenInfo, manualCloseInfo, new Date());
  const [notes, setNotes] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [location, setLocation] = useState("");
  const [houseNumber, setHouseNumber] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [feeConfig, setFeeConfig] = useState<DeliveryFeeConfig | null>(null);
  useEffect(() => subscribeDeliveryFeeConfig(setFeeConfig), []);
  const [geo, setGeo] = useState<GeoState>({ status: "idle" });
  const geoRequestId = useRef(0);
  const requestLocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) { setGeo({ status: "unsupported" }); return; }
    // Só a resposta do pedido MAIS RECENTE vale (uma resposta atrasada de uma tentativa antiga não sobrescreve a nova).
    const requestId = ++geoRequestId.current;
    const finish = (next: GeoState) => { if (geoRequestId.current === requestId) setGeo(next); };
    setGeo({ status: "loading" });
    // Alguns navegadores nunca respondem se a pessoa fecha o aviso de permissão sem escolher: não deixa a tela presa em "Calculando…".
    setTimeout(() => { if (geoRequestId.current === requestId) setGeo((current) => (current.status === "loading" ? { status: "unavailable" } : current)); }, 25000);
    try {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const km = estimateRoadKm({ lat: position.coords.latitude, lng: position.coords.longitude });
          finish(km === null ? { status: "unavailable" } : { status: "ok", km });
        },
        (error) => finish({ status: error.code === 1 ? "denied" : "unavailable" }),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
      );
    } catch {
      finish({ status: "unavailable" });
    }
  };
  useEffect(() => {
    const elements = Array.from(document.querySelectorAll<HTMLElement>(".reveal-on-scroll"));
    if (!("IntersectionObserver" in window)) { elements.forEach((el) => el.classList.add("is-revealed")); return; }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) { entry.target.classList.add("is-revealed"); observer.unobserve(entry.target); }
      });
    }, { threshold: 0.1, rootMargin: "0px 0px -5% 0px" });
    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [menuReady]);
  const cartItems = useMemo(() => withoutOrphanExtras(keepAddonsWithDish(Object.keys(quantities).filter((id) => quantities[id] > 0).map((id) => resolveCartLine(id, itemsById, priceOverrides, photoOverrides, nameOverrides, checkoutExtras ?? [])).filter((line): line is CartLine => line !== null))), [quantities, itemsById, priceOverrides, photoOverrides, nameOverrides, checkoutExtras]);
  const totalQuantity = cartItems.reduce((total, item) => total + quantities[item.id], 0);
  // Esgotou, foi excluído ou é combo de outro dia: o pedido não sai enquanto o cliente não tirar.
  const validDays = [todayDay, new Date(Date.now() - BUSINESS_DAY_END_HOUR * 3600_000).getDay()];
  const unavailableIds = unavailableCartIds(cartItems.map((line) => line.id), { hidden: hiddenIds, soldOut: soldOutIds, comboDays: new Map(dailyCombos.map((combo) => [combo.id, combo.days])), validDays });
  // Vira true quando o pedido guardado já foi devolvido pra tela.
  const draftRestored = useRef(false);
  // Recarregamento já pedido: a página ainda roda um instante antes de sair, e não pode consumir o pedido guardado.
  const reloading = useRef(false);
  const [updating, setUpdating] = useState(false);
  const [offlineOnUpdate, setOfflineOnUpdate] = useState(false);
  // Sempre o pedido mais recente, pra salvar o que estiver na tela no instante de sair.
  const draftRef = useRef<OrderDraft | null>(null);
  // Recarrega guardando o pedido; ele volta quando o cardápio atualizado aparecer.
  const reloadKeepingOrder = async (version: string | null) => {
    if (reloading.current) return;
    reloading.current = true;
    setUpdating(true);
    setOfflineOnUpdate(false);
    if (!(await siteResponds())) { reloading.current = false; setUpdating(false); setOfflineOnUpdate(true); return; }
    let session: Storage | null = null;
    try { session = window.sessionStorage; } catch { session = null; }
    // Antes disso a tela ainda está vazia: salvar agora apagaria o pedido que está esperando pra voltar.
    if (draftRestored.current && draftRef.current) saveDraft(session, draftRef.current);
    try { if (version) session?.setItem("sooba_recarregou", version); } catch { /* segue mesmo assim */ }
    const url = new URL(window.location.href);
    url.searchParams.set("v", version ?? Date.now().toString(36));
    window.location.replace(url.toString());
    // Se a página continuar aqui (a troca não aconteceu), libera o botão de novo.
    setTimeout(() => { reloading.current = false; setUpdating(false); }, 15000);
  };
  // Versão nova publicada: recarrega sozinho, mas só sem carrinho, confirmação ou aviso de falha na tela.
  useEffect(() => {
    if (!newVersion || cartItems.length > 0 || cartOpen || savingOrders > 0 || failedOrder || confirmedOrderNumber !== null) return;
    // Uma vez por versão: se o servidor ainda entregar a página antiga, não fica recarregando sem parar.
    try { if (window.sessionStorage.getItem("sooba_recarregou") === newVersion) return; window.sessionStorage.setItem("sooba_recarregou", newVersion); } catch { return; }
    reloadKeepingOrder(newVersion);
  }, [newVersion, cartItems.length, cartOpen, savingOrders, failedOrder, confirmedOrderNumber]);
  const subtotal = cartItems.reduce((total, item) => total + lineTotalOf(item, quantities[item.id]), 0);
  // Tirou todos os pratos: zera também os adicionais que sobraram (senão voltariam sozinhos quando o cliente escolhesse outro prato).
  useEffect(() => {
    const hasDish = Object.keys(quantities).some((id) => !isCheckoutExtraId(id) && quantities[id] > 0);
    if (!hasDish && Object.keys(quantities).some((id) => isCheckoutExtraId(id) && quantities[id] > 0)) {
      setQuantities((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !isCheckoutExtraId(id))));
    }
  }, [cartItems.length, quantities]);
  // Taxa por bairro (deliveryZones.ts): ligada, o cliente escolhe o bairro e a cobrança por km (GPS) não é usada.
  const [zonesConfig, setZonesConfig] = useState<ZonesConfig | null>(null);
  useEffect(() => subscribeDeliveryZones(setZonesConfig), []);
  const [zonesTest] = useState(zonesTestFromBrowser);
  // Só o id (ou "fora"): nome e preço são sempre lidos da tabela atual.
  const [zonePick, setZonePick] = useState<string | null>(null);
  const zonesOn = zonesActive(zonesConfig, zonesTest);
  const zoneOptions = zonesOn ? offeredZones(zonesConfig) : [];
  const pick = zonesOn ? zonePick ?? findExactZone(zoneOptions, neighborhood)?.id ?? null : null;
  const zoneQuote = zonesOn ? quoteZone(zonesConfig, pick) : null;
  const zoneFee = zoneQuote?.kind === "zone" || zoneQuote?.kind === "outside" ? zoneQuote.fee : null;
  // Texto igual a um bairro vira escolha de verdade (assim renomear no painel não desfaz).
  useEffect(() => { if (zonePick === null && pick !== null) setZonePick(pick); }, [zonePick, pick]);
  // Sem a taxa por bairro o campo é texto livre: a escolha antiga não pode voltar valendo depois.
  useEffect(() => { if (!zonesOn) setZonePick(null); }, [zonesOn]);
  const [zoneFeeChanged, setZoneFeeChanged] = useState(false);
  const seenZoneFee = useRef<{ pick: string; fee: number } | null>(null);
  useEffect(() => {
    const seen = seenZoneFee.current;
    seenZoneFee.current = pick !== null && zoneFee !== null ? { pick, fee: zoneFee } : null;
    setZoneFeeChanged(seen !== null && seen.pick === pick && zoneFee !== null && seen.fee !== zoneFee);
  }, [pick, zoneFee]);
  const distanceConfig = DISTANCE_FEE_ENABLED && !zonesOn && feeConfig !== null && feeConfig.enabled ? feeConfig : null;
  const flatFee = flatDeliveryFee(feeConfig);
  const quotedKm = geo.status === "ok" ? geo.km : null;
  const outOfRange = distanceConfig !== null && quotedKm !== null && isBeyondMaxKm(quotedKm, distanceConfig);
  const quotedFee = distanceConfig !== null && quotedKm !== null && !outOfRange ? computeDeliveryFee(quotedKm, distanceConfig) : null;
  const deliveryReady = zonesOn ? zoneFee !== null : distanceConfig === null || quotedFee !== null;
  const deliveryFee = deliveryType === "entrega" ? (zonesOn ? zoneFee ?? 0 : distanceConfig === null ? flatFee : quotedFee ?? 0) : 0;
  const total = subtotal + deliveryFee;
  // Aba parada por mais de 30 minutos: ao voltar, recarrega (guardando o pedido), pra não seguir com nada antigo.
  const [returns, setReturns] = useState(0);
  useEffect(() => (freshSite ? watchLongAbsence(30, () => setReturns((n) => n + 1)) : undefined), [freshSite]);
  useEffect(() => {
    if (returns === 0 || savingOrders > 0 || failedOrder || confirmedOrderNumber !== null || (cartItems.length > 0 && !canKeepDraft)) return;
    reloadKeepingOrder(null);
  }, [returns]);
  useEffect(() => {
    if (!menuReady || draftRestored.current || reloading.current) return;
    draftRestored.current = true;
    let session: Storage | null = null;
    try { session = window.sessionStorage; } catch { session = null; }
    const draft = takeDraft<OrderDraft>(session);
    if (!draft) return;
    if (draft.quantities) setQuantities(draft.quantities);
    if (draft.customerName) setCustomerName(draft.customerName);
    if (draft.customerPhone) setCustomerPhone(draft.customerPhone);
    if (draft.location) setLocation(draft.location);
    if (draft.houseNumber) setHouseNumber(draft.houseNumber);
    if (draft.neighborhood) setNeighborhood(draft.neighborhood);
    if (draft.zonePick) setZonePick(draft.zonePick);
    if (draft.deliveryType) setDeliveryType(draft.deliveryType);
    if (draft.cutlery) setCutlery(draft.cutlery);
    if (draft.chopstickAdapter) setChopstickAdapter(true);
    if (draft.paymentMethod) setPaymentMethod(draft.paymentMethod);
    if (draft.notes) setNotes(draft.notes);
    if (draft.cartOpen) setCartOpen(true);
  }, [menuReady, updating]);
  // Medição (analytics.ts): viu o cardápio, abriu o carrinho, começou a preencher.
  useEffect(() => {
    const heading = document.getElementById("menu-title");
    if (!heading || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) { trackOnce("view_menu", "view_menu", { ms_since_load: msSinceLoad() }); observer.disconnect(); }
    }, { threshold: 0.5 });
    observer.observe(heading);
    return () => observer.disconnect();
  }, [menuReady]);
  useEffect(() => { if (cartOpen && cartItems.length > 0) track("view_cart", { currency: "BRL", value: total, items_count: cartItems.length }); }, [cartOpen]);
  useEffect(() => { if (cartItems.length > 0 && (customerName.trim() || customerPhone.trim())) trackOnce("begin_checkout", "begin_checkout", { currency: "BRL", value: total, items_count: cartItems.length }); }, [customerName, customerPhone]);
  const deliveryQuote: DeliveryQuote = { config: distanceConfig, flatFee, geo, quotedFee, outOfRange, ready: deliveryReady, requestLocation, zones: zoneQuote ? { options: zoneOptions, outsideAlways: zonesConfig === null || defaultFee(zonesConfig) === null, pick, quote: zoneQuote, feeChanged: zoneFeeChanged, choose: setZonePick } : null };
  const setQuantity = (id: string, nextQuantity: number) => {
    const added = nextQuantity - (quantitiesRef.current[id] ?? 0);
    if (added > 0) {
      // Medição do caminho do cliente (ver analytics.ts): sem nome, telefone, endereço ou observação.
      trackOnce("view_menu", "view_menu"); // quem adiciona pela faixa do topo pode nunca passar pelo título do cardápio: sem isso o funil perderia esse cliente
      trackOnce("first_add", "first_add_to_cart", { ms_since_load: msSinceLoad() });
      const line = resolveCartLine(id, itemsById, priceOverrides, photoOverrides, nameOverrides, checkoutExtras ?? []);
      track("add_to_cart", buildAddToCart(id, added, line ? { name: line.name, price: line.price } : null));
    }
    setQuantities((current) => ({ ...current, [id]: nextQuantity }));
  };
  // Cada clique em "Adicionar ao pedido" de um yakisoba cria uma instância
  // nova (não soma numa quantidade só) — assim cada um pode ter seu próprio
  // acompanhamento. Remover uma instância já limpa os acompanhamentos dela
  // junto, pra não sobrar acompanhamento "órfão" no carrinho.
  const addYakiInstance = (baseId: string) => setQuantity(makeInstanceId(baseId), 1);
  const removeYakiInstance = (instanceId: string) => setQuantities((current) => {
    const next = { ...current };
    delete next[instanceId];
    Object.keys(next).forEach((key) => { if (key.startsWith(instanceId + ADDON_SEPARATOR)) delete next[key]; });
    return next;
  });
  const changeSection = (id: string, scroll = true) => { setActiveSection(id); if (scroll) { track("select_section", { section_id: id }); document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }); } };
  // Grava o pedido no sistema da loja (roda em segundo plano, depois do WhatsApp já aberto).
  // Se não der nem depois de tentar de novo, avisa o cliente na tela em vez de engolir o erro.
  const saveOrder = (orderId: string, payload: OrderPayload) => { setSavingOrders((n) => n + 1); return registerOrderWithRetry(payload, orderId)
    .then((orderNumber) => {
      // Só o próprio pedido tira o aviso dele: o sucesso de outro não pode apagar o que ainda não foi registrado.
      setFailedOrder((current) => (current?.id === orderId ? null : current));
      setConfirmedOrderNumber(orderNumber);
      setConfirmedEstimate(estimatedTimeNotice(payload.deliveryType, Date.now()));
      setTimeout(() => setConfirmedOrderNumber(null), 10000);
    })
    .catch(() => { track("order_save_failed"); setFailedOrder({ id: orderId, payload }); })
    .finally(() => setSavingOrders((n) => n - 1)); };
  const retryFailedOrder = () => {
    if (!failedOrder || retryingFailedOrder) return;
    setRetryingFailedOrder(true);
    saveOrder(failedOrder.id, failedOrder.payload).finally(() => setRetryingFailedOrder(false));
  };
  const checkout = () => {
    if (!menuReady || blockReason !== null || reloading.current || unavailableIds.length > 0 || !cartItems.length || !storeOpen || emergencyPaused || isSubmitting) return;
    if (!customerName.trim() || !customerPhone.trim()) return;
    if (deliveryType === "entrega" && (!location.trim() || !houseNumber.trim() || !neighborhood.trim())) return;
    if (deliveryType === "entrega" && !deliveryReady) return;
    setIsSubmitting(true);
    track("send_order", { currency: "BRL", value: total, items_count: cartItems.length, delivery_type: deliveryType, payment_method: paymentMethod });
    const orderTime = new Date().toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const cutleryLabel = cutleryOptions.find((option) => option.id === cutlery)?.label ?? "Hashi";
    const paymentLabel = paymentOptions.find((option) => option.id === paymentMethod)?.label ?? "Pix";
    const { groups, orphanAddons } = groupCartLines(cartItems);
    const parentLabels = labelParentNames(groups);
    const itemLines = groups.flatMap(({ parent, addons }) => [
      `${quantities[parent.id]}x ${parentLabels.get(parent.id) ?? parent.name} - ${moneyOrFree(lineTotalOf(parent, quantities[parent.id]))}`,
      ...addons.map((addon) => `   + ${quantities[addon.id]}x ${addon.name} - ${formatTotal(addon.price * quantities[addon.id])}`),
    ]).concat(orphanAddons.map((addon) => `${quantities[addon.id]}x ${addon.name} - ${formatTotal(addon.price * quantities[addon.id])}`));
    // Com a taxa por bairro, o nome vai como está na tabela ("jd das flores" sai "Jardim das Flores").
    const neighborhoodName = zoneQuote?.kind === "zone" ? zoneQuote.zone.name : neighborhood.trim();
    const outsideList = zoneQuote?.kind === "outside";
    const buildMessage = () => [
      "Olá, Sooba! Gostaria de fazer este pedido:",
      ...(nextOrderNumber !== null ? [`Pedido #${nextOrderNumber}`] : []),
      "",
      `Nome: ${customerName.trim()}`,
      `Telefone: ${customerPhone.trim()}`,
      "",
      ...itemLines,
      "",
      deliveryType === "entrega" ? `Entrega (+ ${formatTotal(deliveryFee)})\n📍 Rua: ${location.trim()}, nº ${houseNumber.trim()} - Bairro: ${neighborhoodName}${outsideList ? " (fora da lista)" : ""}${distanceConfig !== null && quotedKm !== null ? `\n📏 Distância estimada: ~${kmLabel(quotedKm)} km` : ""}` : `Retirar no local\nLocal de retirada: ${STORE_PICKUP_LABEL}`,
      `Talher: ${cutleryLabel}${CHOPSTICK_ADAPTER_ENABLED && cutlery === "hashi" ? ` (adaptador de hashi: ${chopstickAdapter ? "SIM" : "não"})` : ""}`,
      `Forma de pagamento: ${paymentLabel}${paymentMethod === "pix" ? " (já vou pagar pela chave Pix)" : ""}`,
      ...(paymentMethod === "pix" ? ["📎 Vou anexar o comprovante do Pix aqui em seguida."] : []),
      ...(notes.trim() ? [`Observações: ${notes.trim()}`] : []),
      "",
      `Total do pedido: ${formatTotal(total)}`,
      "",
      `Horário do pedido: ${orderTime}`,
      estimatedTimeLine(deliveryType, Date.now()),
      "",
      "Aguardo a confirmação do pedido. Obrigado!",
    ].join("\n");
    const orderId = newOrderId();
    const wantsAdapter = CHOPSTICK_ADAPTER_ENABLED && cutlery === "hashi" && chopstickAdapter;
    const savedNotes = [wantsAdapter ? "ADAPTADOR DE HASHI: SIM" : "", notes.trim()].filter(Boolean).join(" | ").slice(0, 500);
    const orderPayload: OrderPayload = {
      customerName: customerName.trim().slice(0, 100),
      customerPhone: customerPhone.trim().slice(0, 30),
      items: groupOrderItems(cartItems).map((item) => ({ id: item.id, name: item.name, quantity: quantities[item.id], unitPrice: item.price, lineTotal: lineTotalOf(item, quantities[item.id]), ...(item.parentId ? { parentId: item.parentId } : {}) })),
      subtotal,
      deliveryFee,
      total,
      deliveryType,
      location: (deliveryType === "entrega" && zoneQuote ? zoneLocation(location.trim(), houseNumber.trim(), neighborhoodName, outsideList) : deliveryType === "entrega" ? `${location.trim()}, nº ${houseNumber.trim()} - ${neighborhood.trim()}${distanceConfig !== null && quotedKm !== null ? ` (~${kmLabel(quotedKm)} km)` : ""}` : location).slice(0, 300),
      cutlery,
      paymentMethod,
      notes: savedNotes,
    };
    // Abre o WhatsApp IMEDIATAMENTE e de forma síncrona, no mesmo instante do
    // clique — é a única forma realmente confiável de não ser bloqueado por
    // extensões/navegadores (qualquer espera, mesmo de poucos segundos, já é
    // suficiente pra alguns bloqueadores recusarem abrir a aba). O registro no
    // Firestore roda em segundo plano, sem atrasar a abertura.
    window.open(`https://wa.me/556692026783?text=${encodeURIComponent(buildMessage())}`, "_blank", "noopener,noreferrer");
    // Esvazia o carrinho na hora — além de ser o comportamento certo depois de
    // um pedido concluído, também evita que um clique duplo (ou o cliente
    // clicando de novo achando que não funcionou) crie um segundo pedido.
    setQuantities({});
    setIsSubmitting(false);
    try { clearDraft(window.sessionStorage); } catch { /* sem armazenamento */ }
    saveOrder(orderId, orderPayload);
  };
  draftRef.current = { quantities, customerName, customerPhone, location, houseNumber, neighborhood, zonePick, deliveryType, cutlery, chopstickAdapter, paymentMethod, notes, cartOpen };
  const siteBlock: SiteBlock = {
    reason: blockReason,
    updating,
    note: savingOrders > 0 ? "Aguarde um instante: ainda estamos enviando seu pedido anterior."
      : failedOrder ? "Antes, resolva o aviso do pedido anterior."
      : offlineOnUpdate ? "Ainda sem internet. Tente de novo em instantes."
      : canKeepDraft ? "Seu carrinho fica salvo." : "",
    update: () => { if (savingOrders === 0 && !failedOrder) reloadKeepingOrder(blockReason === "versao" ? newVersion : null); },
    // Um nome por prato (adicional de prato indisponível sai junto, sem repetir na lista).
    unavailable: [...new Set(cartItems.filter((line) => unavailableIds.includes(line.id) && !(line.parentId && unavailableIds.includes(line.parentId))).map((line) => line.name))],
    removeUnavailable: () => setQuantities((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !unavailableIds.includes(id)))),
  };
  return <SiteBlockContext.Provider value={siteBlock}><MenuLayoutContext.Provider value={menuLayout}><CustomSectionsContext.Provider value={customSections}><DeliveryQuoteContext.Provider value={deliveryQuote}><CheckoutExtrasContext.Provider value={checkoutExtras}><div className="min-h-screen overflow-x-clip bg-[#100d0c] text-[#f7f3ef] selection:bg-[#ff5a19] selection:text-white">
    <header className="fixed inset-x-0 top-0 z-40 border-b border-white/[0.07] bg-[#100d0c]/75 backdrop-blur-xl"><nav className="mx-auto flex h-[72px] max-w-7xl items-center justify-between px-5 lg:px-8" aria-label="Navegação principal"><Logo /><div className="hidden items-center gap-7 text-sm font-medium text-white/65 md:flex"><a className="transition hover:text-white" href="#menu">Cardápio</a><a className="transition hover:text-white" href="#sobre">A experiência</a><a className="transition hover:text-white" href="#duvidas">Dúvidas</a></div><button type="button" onClick={() => setCartOpen(true)} className="inline-flex items-center gap-2 rounded-full border border-[#ff6b32]/30 bg-[#ff5a19]/10 px-3.5 py-2 text-xs font-bold text-[#ff8b60] transition hover:border-[#ff6b32]/65 hover:bg-[#ff5a19]/20" aria-label="Abrir meu pedido"><CartIcon className="h-4 w-4" /><span className="hidden sm:inline">Meu Pedido</span>{totalQuantity > 0 && <span className="grid h-4 min-w-4 place-items-center rounded-full bg-[#ff5a19] px-1 text-[10px] text-white">{totalQuantity}</span>}</button></nav></header>
    {emergencyPaused ? <div className="relative z-30 mt-[72px] bg-[#c02626] px-5 py-3 text-center text-sm font-bold text-white">⏸️ Pedidos pausados no momento — voltamos já já! Dá pra ver o cardápio, mas o envio está temporariamente desligado.</div>
      : manualCloseActive ? <div className="relative z-30 mt-[72px] bg-[#c02626] px-5 py-3 text-center text-sm font-bold text-white">🔒 Fechados hoje — sem pedidos hoje. Dá pra ver o cardápio, mas voltamos amanhã, {STORE_HOURS_LABEL}.</div>
      : !storeOpen && <div className="relative z-30 mt-[72px] bg-[#ff5a19] px-5 py-3 text-center text-sm font-bold text-white">🕒 Estamos fechados agora — funcionamos {STORE_HOURS_LABEL}. Dá pra ver o cardápio, mas os pedidos só abrem no nosso horário.</div>}
    <main>
      <section id="inicio" className="relative isolate flex min-h-[560px] items-end overflow-hidden pt-[72px] sm:min-h-[790px] lg:min-h-[820px]" aria-labelledby="hero-title"><img src="sooba-hero.jpg" alt="Prato de yakisoba e seleção de sushi (uramaki, sashimi de salmão) do Sooba sobre mesa escura" className="absolute inset-0 -z-20 h-full w-full object-cover object-[62%_center] motion-safe:animate-[hero-in_1.2s_ease-out_both]" /><div className="absolute inset-0 -z-10 bg-[linear-gradient(90deg,rgba(16,13,12,.96)_0%,rgba(16,13,12,.80)_34%,rgba(16,13,12,.24)_75%),linear-gradient(0deg,rgba(16,13,12,.94)_0%,transparent_49%)]" /><div className="hero-glow absolute -left-28 top-36 -z-10 h-72 w-72 rounded-full bg-[#ff4d12]/20 blur-[105px]" /><div className="mx-auto w-full max-w-7xl px-5 pb-10 pt-10 sm:pb-20 sm:pt-24 lg:px-8 lg:pb-24"><div className="max-w-[655px]"><p className="reveal-up text-xs font-bold uppercase tracking-[0.23em] text-[#ff7c50]">Comida japonesa: sushi e yakisoba delivery em Matupá e Peixoto de Azevedo</p><div className="reveal-up delay-1 mt-4 overflow-hidden"><p className="font-display text-[clamp(4.2rem,11vw,8.8rem)] font-black leading-[.76] tracking-[-0.105em] text-white">SOOBA<span className="text-[#ff5a19]">.</span></p></div><h1 id="hero-title" className="reveal-up delay-2 mt-7 max-w-xl font-display text-[clamp(2.25rem,4.3vw,4.4rem)] font-extrabold leading-[.95] tracking-[-0.07em] text-[#fff9f3]">Seu delivery favorito de sushi e yakisoba.</h1><p className="reveal-up delay-3 mt-5 max-w-md text-base leading-relaxed text-white/70 sm:text-lg">Uramaki, sashimi de salmão e yakisoba, prontos pra pedir. A gente prepara em Matupá, você confirma pelo WhatsApp.</p><div className="reveal-up delay-4 mt-8 flex flex-wrap gap-3"><a href="#menu" className="group inline-flex items-center gap-2 rounded-full bg-[#ff5a19] px-5 py-3.5 text-sm font-bold text-white shadow-[0_12px_35px_rgba(255,90,25,.24)] transition hover:-translate-y-0.5 hover:bg-[#ff6a2e]">Ver cardápio <ArrowIcon className="h-4 w-4 transition group-hover:translate-x-0.5" /></a><a href="https://wa.me/556692026783" target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/[0.07] px-5 py-3.5 text-sm font-bold text-white backdrop-blur-sm transition hover:-translate-y-0.5 hover:bg-white/[0.14]"><WhatsAppIcon className="h-4 w-4" /> Pedir no WhatsApp</a></div></div></div><a href="#menu" className="absolute bottom-7 right-6 hidden items-center gap-3 text-[10px] font-bold uppercase tracking-[.2em] text-white/60 lg:flex"><span className="h-px w-9 bg-white/30" /> Explore o cardápio</a></section>
      {menuReady ? <>
      <FeaturedStrip cards={featuredCards} quantities={quantities} setQuantity={setQuantity} addYakiInstance={addYakiInstance} />
      <MenuSectionView quantities={quantities} setQuantity={setQuantity} addYakiInstance={addYakiInstance} removeYakiInstance={removeYakiInstance} activeSection={activeSection} changeSection={changeSection} cartItems={cartItems} subtotal={subtotal} total={total} checkout={checkout} deliveryType={deliveryType} setDeliveryType={setDeliveryType} deliveryFee={deliveryFee} cutlery={cutlery} setCutlery={setCutlery} chopstickAdapter={chopstickAdapter} setChopstickAdapter={setChopstickAdapter} paymentMethod={paymentMethod} setPaymentMethod={setPaymentMethod} pixCopied={pixCopied} setPixCopied={setPixCopied} storeOpen={storeOpen} emergencyPaused={emergencyPaused} notes={notes} setNotes={setNotes} customerName={customerName} setCustomerName={setCustomerName} customerPhone={customerPhone} setCustomerPhone={setCustomerPhone} location={location} setLocation={setLocation} houseNumber={houseNumber} setHouseNumber={setHouseNumber} neighborhood={neighborhood} setNeighborhood={setNeighborhood} soldOutIds={soldOutIds} priceOverrides={priceOverrides} photoOverrides={photoOverrides} nameOverrides={nameOverrides} descriptionOverrides={descriptionOverrides} customItems={customItems} hiddenIds={hiddenIds} />
      </> : <MenuUnavailable failed={menuStatus === "falhou"} slow={menuSlow} />}
      <section className="border-y border-white/[0.08] bg-[#171211] py-6" aria-label="Destaques do Sooba"><div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-10 gap-y-3 px-5 text-xs font-semibold uppercase tracking-[0.16em] text-white/55 lg:px-8"><span className="text-white/85">Sushi com presença</span><span className="hidden h-1 w-1 rounded-full bg-[#ff5a19] sm:block" /><span>Yakisoba feito na hora</span><span className="hidden h-1 w-1 rounded-full bg-[#ff5a19] sm:block" /><span>Pedido direto no WhatsApp</span></div></section>
      {menuReady && <>
      <NoveltyHighlight quantities={quantities} setQuantity={setQuantity} />
      <PromoCarousel quantities={quantities} setQuantity={setQuantity} combos={dailyCombos} />
      </>}
      <section id="sobre" className="bg-[#100d0c] py-20 sm:py-28" aria-labelledby="sobre-title"><div className="mx-auto grid max-w-7xl gap-12 px-5 lg:grid-cols-[.82fr_1.18fr] lg:items-end lg:gap-24 lg:px-8"><div className="reveal-on-scroll"><p className="text-xs font-bold uppercase tracking-[.22em] text-[#ff7548]">Do corte à wok</p><h2 id="sobre-title" className="mt-4 max-w-md font-display text-4xl font-extrabold leading-[.96] tracking-[-.065em] text-white sm:text-5xl">Duas vontades. Um pedido memorável.</h2><p className="mt-6 max-w-md text-base leading-relaxed text-white/62">Sushi para quem quer delicadeza. Yakisoba para quem quer intensidade. No Sooba, você escolhe os dois sem abrir mão do sabor.</p><a href="#menu" className="mt-7 inline-flex items-center gap-2 text-sm font-bold text-[#ff7c50] transition hover:text-[#ff9b79]">Montar meu pedido <ArrowIcon className="h-4 w-4" /></a></div><div className="grid grid-cols-2 gap-3 sm:gap-5"><figure className="reveal-on-scroll group relative col-span-1 aspect-[4/5] overflow-hidden bg-[#201817]"><img src="sooba-sushi.jpg" alt="Sushi, sashimi e hot rolls preparados pelo Sooba" className="h-full w-full object-cover transition duration-700 group-hover:scale-105" loading="lazy" /><figcaption className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-5 pb-5 pt-16 text-sm font-semibold text-white">Sushi que chama atenção</figcaption></figure><figure className="reveal-on-scroll delay-1 group relative mt-10 aspect-[4/5] overflow-hidden bg-[#201817] sm:mt-14"><img src="sooba-yakisoba.jpg" alt="Yakisoba com carne, legumes frescos e macarrão preparado pelo Sooba" className="h-full w-full object-cover transition duration-700 group-hover:scale-105" loading="lazy" /><figcaption className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-5 pb-5 pt-16 text-sm font-semibold text-white">Yakisoba de verdade</figcaption></figure></div></div></section>
      <section className="bg-[#171211] py-20 sm:py-28" aria-labelledby="processo-title"><div className="mx-auto max-w-7xl px-5 lg:px-8"><div className="max-w-lg reveal-on-scroll"><p className="text-xs font-bold uppercase tracking-[.22em] text-[#ff7548]">Sem complicação</p><h2 id="processo-title" className="mt-4 font-display text-4xl font-extrabold leading-[.96] tracking-[-.065em] text-white sm:text-5xl">Do cardápio à sua mesa em poucos toques.</h2></div><div className="mt-12 grid gap-10 border-t border-white/10 pt-8 sm:grid-cols-3 sm:gap-8">{["Escolha", "Monte", "Confirme"].map((step, index) => <div key={step} className={`reveal-on-scroll delay-${index + 1}`}><span className="font-display text-6xl font-black tracking-[-.1em] text-[#ff5a19]">0{index + 1}</span><h3 className="mt-5 text-xl font-bold text-white">{step} seu sabor</h3><p className="mt-3 max-w-xs text-sm leading-relaxed text-white/55">{index === 0 ? "Navegue pelo cardápio e encontre o seu pedido ideal." : index === 1 ? "Adicione tudo ao Meu Pedido e acompanhe o total." : "Envie no WhatsApp para pagamento e confirmação."}</p></div>)}</div></div></section>
      <section className="bg-[#f5f0eb] py-20 text-[#191514] sm:py-28" aria-labelledby="voices-title"><div className="mx-auto max-w-7xl px-5 lg:px-8"><p className="text-xs font-bold uppercase tracking-[.22em] text-[#db4611]">Feito para matar a vontade</p><h2 id="voices-title" className="mt-4 max-w-xl font-display text-4xl font-extrabold leading-[.96] tracking-[-.065em] sm:text-5xl">Quando dá vontade de Sooba, você entende.</h2><div className="mt-12 grid gap-0 divide-y divide-[#1a1513]/15 border-y border-[#1a1513]/15 sm:grid-cols-3 sm:divide-x sm:divide-y-0">{[["O yakisoba chega com aquele cheirinho que abre o apetite antes da primeira garfada.", "Pedido de yakisoba"], ["Sushi bonito, saboroso e perfeito para transformar a noite em casa.", "Pedido de sushi"], ["O melhor é montar tudo e resolver o pedido no WhatsApp, sem enrolação.", "Pedido misto"]].map(([quote, label], index) => <figure key={label} className={`reveal-on-scroll py-7 sm:px-8 ${index === 0 ? "sm:pl-0" : ""}`}><blockquote className="font-display text-xl font-bold leading-snug tracking-[-.035em] text-[#2a211d]">“{quote}”</blockquote><figcaption className="mt-5 text-xs font-bold uppercase tracking-[.16em] text-[#946f5c]">{label}</figcaption></figure>)}</div></div></section>
      <section id="duvidas" className="bg-[#100d0c] py-20 sm:py-28" aria-labelledby="faq-title"><div className="mx-auto grid max-w-7xl gap-12 px-5 lg:grid-cols-[.75fr_1.25fr] lg:gap-24 lg:px-8"><div className="reveal-on-scroll"><p className="text-xs font-bold uppercase tracking-[.22em] text-[#ff7548]">Sem mistério</p><h2 id="faq-title" className="mt-4 font-display text-4xl font-extrabold leading-[.96] tracking-[-.065em] text-white sm:text-5xl">Dúvidas frequentes</h2><p className="mt-5 max-w-sm text-base leading-relaxed text-white/58">Prefere falar com a gente? Chame no WhatsApp e confirme os detalhes do seu pedido.</p><a href="https://wa.me/556692026783" target="_blank" rel="noreferrer" className="mt-7 inline-flex items-center gap-2 text-sm font-bold text-[#ff7c50] transition hover:text-[#ff9b79]"><WhatsAppIcon className="h-4 w-4" /> Falar no WhatsApp</a></div><div className="divide-y divide-white/10 border-y border-white/10"><FaqItem question="Como faço meu pedido?" answer="Adicione os itens ao Meu Pedido e toque em Finalizar pedido no WhatsApp. A mensagem já vai com seus itens, quantidades e total." /><FaqItem question="Como é feito o pagamento?" answer="O pagamento e a confirmação são combinados diretamente pelo WhatsApp com o Sooba." /><FaqItem question="Posso pedir sushi e yakisoba juntos?" answer="Sim. Monte seu pedido com os itens que quiser e envie tudo em uma única mensagem pelo WhatsApp." /></div></div></section>
      <section className="relative overflow-hidden bg-[#ff5a19] py-20 sm:py-24" aria-labelledby="cta-title"><div className="cta-orbit absolute -right-16 -top-20 h-80 w-80 rounded-full border border-white/20" /><div className="cta-orbit absolute -right-4 -top-8 h-56 w-56 rounded-full border border-white/20" /><div className="relative mx-auto max-w-7xl px-5 text-center lg:px-8"><p className="text-xs font-bold uppercase tracking-[.22em] text-white/75">Sabor no seu tempo</p><h2 id="cta-title" className="mx-auto mt-4 max-w-3xl font-display text-4xl font-extrabold leading-[.92] tracking-[-.07em] text-white sm:text-6xl">Seu pedido está a poucos toques de distância.</h2><a href="#menu" className="mt-8 inline-flex items-center gap-2 rounded-full bg-[#171211] px-6 py-4 text-sm font-bold text-white shadow-lg shadow-[#9a2c0c]/20 transition hover:-translate-y-0.5 hover:bg-black">Escolher do cardápio <ArrowIcon className="h-4 w-4" /></a></div></section>
    </main>
    <footer className="bg-[#100d0c] py-12 text-white/60"><div className="mx-auto flex max-w-7xl flex-col gap-10 px-5 lg:px-8"><div className="flex flex-col justify-between gap-8 sm:flex-row sm:items-end"><Logo /><div className="flex flex-col gap-1.5 text-sm sm:text-right"><a href="tel:+556692026783" className="font-semibold text-white transition hover:text-[#ff7c50]">(66) 9202-6783</a><a href="https://www.instagram.com/sooba.yakisoba" target="_blank" rel="noreferrer" className="transition hover:text-[#ff7c50]">Instagram @sooba.yakisoba</a></div></div><div className="flex flex-col justify-between gap-3 border-t border-white/10 pt-5 text-xs sm:flex-row"><p>Sooba Yakisoba Delivery — comida japonesa em Matupá e Peixoto de Azevedo, MT</p><a href="#inicio" className="transition hover:text-white">Voltar ao topo</a></div></div></footer>
    <button type="button" onClick={() => setCartOpen(true)} className="fixed inset-x-3 bottom-3 z-40 flex items-center justify-between rounded-2xl bg-[#1d1714] px-4 py-3.5 text-white shadow-[0_15px_35px_rgba(0,0,0,.35)] ring-1 ring-white/10 lg:hidden" aria-label="Abrir meu pedido"><span className="flex items-center gap-2.5"><span className="grid h-9 w-9 place-items-center rounded-full bg-[#ff5a19]"><CartIcon className="h-4 w-4" /></span><span className="text-left"><span className="block text-xs font-bold">Meu Pedido</span><span className="block text-[11px] text-white/55">{totalQuantity ? `${totalQuantity} ${totalQuantity === 1 ? "item" : "itens"} selecionado${totalQuantity === 1 ? "" : "s"}` : "Nenhum item selecionado"}</span></span></span><span className="font-display text-lg font-extrabold tracking-[-.04em] text-[#ff875c]">{formatTotal(subtotal)}</span></button>
    {cartOpen && <div className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Meu Pedido" onMouseDown={() => setCartOpen(false)}><div className="flex h-full w-full max-w-md flex-col bg-[#1a1513] shadow-2xl" onMouseDown={(event) => event.stopPropagation()}><div className="flex items-center justify-between border-b border-white/10 px-5 py-5"><div><p className="text-xs font-bold uppercase tracking-[.18em] text-[#ff7c50]">Sooba</p><h2 className="mt-1 font-display text-2xl font-extrabold tracking-[-.05em] text-white">Meu Pedido</h2></div><button type="button" onClick={() => setCartOpen(false)} className="grid h-10 w-10 place-items-center rounded-full border border-white/15 text-white/70 transition hover:border-white/35 hover:text-white" aria-label="Fechar pedido"><span className="text-xl leading-none">×</span></button></div><div className="min-h-0 flex-1 overflow-y-auto px-5 py-5"><CartSummary cartItems={cartItems} quantities={quantities} subtotal={subtotal} total={total} onQuantityChange={setQuantity} onRemoveYakiInstance={removeYakiInstance} onCheckout={checkout} compact deliveryType={deliveryType} setDeliveryType={setDeliveryType} deliveryFee={deliveryFee} cutlery={cutlery} setCutlery={setCutlery} chopstickAdapter={chopstickAdapter} setChopstickAdapter={setChopstickAdapter} paymentMethod={paymentMethod} setPaymentMethod={setPaymentMethod} pixCopied={pixCopied} setPixCopied={setPixCopied} storeOpen={storeOpen} emergencyPaused={emergencyPaused} notes={notes} setNotes={setNotes} customerName={customerName} setCustomerName={setCustomerName} customerPhone={customerPhone} setCustomerPhone={setCustomerPhone} location={location} setLocation={setLocation} houseNumber={houseNumber} setHouseNumber={setHouseNumber} neighborhood={neighborhood} setNeighborhood={setNeighborhood} /></div></div></div>}
    {confirmedOrderNumber !== null && <div className="fixed inset-x-3 top-3 z-[60] mx-auto flex max-w-sm items-center gap-3 rounded-2xl border border-[#ff5a19]/40 bg-[#1a1513] px-4 py-3.5 shadow-[0_12px_35px_rgba(0,0,0,.4)] sm:left-1/2 sm:right-auto sm:-translate-x-1/2" role="status"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#ff5a19] font-display text-sm font-extrabold text-white">#{confirmedOrderNumber}</span><div><p className="text-sm font-bold text-white">Pedido #{confirmedOrderNumber} confirmado!</p>{confirmedEstimate && <p className="text-xs font-bold text-[#ff8b60]">{confirmedEstimate}</p>}<p className="text-xs text-white/55">Guarde esse número — ele também aparece no painel do Sooba.</p></div><button type="button" onClick={() => setConfirmedOrderNumber(null)} aria-label="Fechar aviso" className="ml-auto shrink-0 text-white/50 transition hover:text-white">×</button></div>}
    {failedOrder && <div className="fixed inset-x-3 top-3 z-[60] mx-auto max-w-sm rounded-2xl border border-red-400/50 bg-[#2a1210] px-4 py-4 shadow-[0_12px_35px_rgba(0,0,0,.4)] sm:left-1/2 sm:right-auto sm:-translate-x-1/2" role="alert">
      <p className="text-sm font-bold text-red-300">⚠️ Não conseguimos confirmar o registro do seu pedido de {formatTotal(failedOrder.payload.total)} no sistema da loja.</p>
      <p className="mt-1.5 text-xs leading-relaxed text-white/70">A mensagem já foi pelo WhatsApp, então confirme por lá com a loja. Se quiser, tente registrar de novo — não cria pedido repetido.</p>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={retryFailedOrder} disabled={retryingFailedOrder} className="rounded-full bg-[#ff5a19] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#ff6a2e] disabled:cursor-wait disabled:opacity-60">{retryingFailedOrder ? "Tentando…" : "Tentar de novo"}</button>
        <button type="button" onClick={() => setFailedOrder(null)} className="rounded-full border border-white/20 px-4 py-2 text-xs font-bold text-white/75 transition hover:border-white/40 hover:text-white">Fechar</button>
      </div>
    </div>}
  </div></CheckoutExtrasContext.Provider></DeliveryQuoteContext.Provider></CustomSectionsContext.Provider></MenuLayoutContext.Provider></SiteBlockContext.Provider>;
}

// No lugar do cardápio enquanto os preços atuais não chegam: nenhum preço aparece e não dá pra pedir.
function MenuUnavailable({ failed, slow }: { failed: boolean; slow: boolean }) {
  return <section id="menu" className="flex min-h-[55vh] scroll-mt-20 flex-col items-center justify-center bg-[#f5f0eb] px-5 py-16 text-center text-[#191514]" aria-live="polite">
    {failed || slow ? <>
      <h2 className="font-display text-2xl font-extrabold">{failed ? "Não conseguimos carregar o cardápio atualizado" : "Ainda carregando o cardápio…"}</h2>
      <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-[#5f5148]">{failed ? "Pra você não pedir com preço antigo, o pedido pelo site fica desligado até carregar. Confira a internet e atualize a página. Se continuar, abra o site no Chrome ou peça pelo WhatsApp." : "Sua internet pode estar lenta. Pode esperar mais um pouco, atualizar a página ou pedir pelo WhatsApp."}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <button type="button" onClick={() => window.location.reload()} className="min-h-[48px] rounded-full bg-[#ff5a19] px-6 text-sm font-bold text-white">Atualizar a página</button>
        <a href="https://wa.me/556692026783?text=Ol%C3%A1%2C%20Sooba!%20O%20card%C3%A1pio%20do%20site%20n%C3%A3o%20carregou%20aqui%20e%20quero%20fazer%20um%20pedido." target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[48px] items-center rounded-full border border-[#191514]/25 px-6 text-sm font-bold">Pedir pelo WhatsApp</a>
      </div>
    </> : <p className="animate-pulse text-sm font-semibold text-[#5f5148]">Carregando o cardápio com os preços de hoje…</p>}
  </section>;
}

function NoveltyHighlight({ quantities, setQuantity }: { quantities: Record<string, number>; setQuantity: (id: string, nextQuantity: number) => void }) {
  const [variant, setVariant] = useState<"cru" | "grelhado">("cru");
  if (!isNoveltyActive()) return null; // depois de NOVELTY_LAST_DAY some sozinho
  const itemId = variant === "cru" ? "copo-felicidade" : "copo-felicidade-grelhado";
  const quantity = quantities[itemId] ?? 0;
  const pillOn = "border-[#ff5a19] bg-[#ff5a19] text-white";
  const pillOff = "border-white/15 text-white/70 hover:border-white/35";
  return <section className="bg-[#100d0c] pt-14 sm:pt-16" aria-labelledby="novidade-title">
    <div className="mx-auto max-w-7xl px-5 lg:px-8">
      <p className="text-xs font-bold uppercase tracking-[.22em] text-[#ff7548]">Acabou de chegar</p>
      <h2 id="novidade-title" className="mt-2 font-display text-3xl font-extrabold tracking-[-.04em] text-white sm:text-4xl">Novidade no cardápio</h2>
      <div className="relative mt-8 overflow-hidden rounded-3xl border border-[#ff5a19]/25 bg-gradient-to-br from-[#241813] to-[#100d0c] p-6 sm:p-10">
        <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-[1fr_auto]">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ff5a19] px-3 py-1 text-[11px] font-black uppercase tracking-[.1em] text-white">🆕 Novo</span>
            <h3 className="mt-3 font-display text-2xl font-extrabold tracking-[-.03em] text-white sm:text-3xl">Copo da Felicidade</h3>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-white/60">150g de salmão, arroz japonês, cream cheese, cebolinha, gergelim e alga nori.</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={() => setVariant("cru")} className={`rounded-full border px-3.5 py-2 text-xs font-bold transition ${variant === "cru" ? pillOn : pillOff}`}>Salmão cru</button>
              <button type="button" onClick={() => setVariant("grelhado")} className={`rounded-full border px-3.5 py-2 text-xs font-bold transition ${variant === "grelhado" ? pillOn : pillOff}`}>Salmão grelhado</button>
            </div>
            <div className="mt-6 flex flex-wrap items-center gap-4">
              <span className="font-display text-2xl font-extrabold tracking-[-.04em] text-[#ff875c]">$49,90</span>
              {quantity > 0 ? <QuantityControl quantity={quantity} onChange={(next) => setQuantity(itemId, next)} label="Copo da Felicidade" dark /> : <button type="button" onClick={() => setQuantity(itemId, 1)} className="inline-flex h-11 items-center gap-1.5 rounded-full bg-[#ff5a19] px-5 text-sm font-bold text-white transition hover:-translate-y-0.5 hover:bg-[#ff6a2e]"><PlusIcon className="h-3.5 w-3.5" /> Adicionar ao pedido</button>}
            </div>
          </div>
          <img src="cardapio/copo-felicidade.jpg" alt="Copo da Felicidade" loading="lazy" className="aspect-square w-full rounded-2xl bg-black/40 object-contain sm:w-64 lg:w-72" />
        </div>
      </div>
    </div>
  </section>;
}

type FeaturedCard = { key: string; kind: "combo" | "top"; id: string; name: string; price: number; image?: string; rank?: number; yaki: boolean };

/** Faixa compacta logo abaixo do topo: combo do dia + itens mais pedidos, com "+" direto (igual aos apps de delivery). Some sozinha se não tiver nada. */
function FeaturedStrip({ cards, quantities, setQuantity, addYakiInstance }: { cards: FeaturedCard[]; quantities: Record<string, number>; setQuantity: (id: string, nextQuantity: number) => void; addYakiInstance: (baseId: string) => void }) {
  if (cards.length === 0) return null;
  const hasCombo = cards.some((card) => card.kind === "combo");
  const hasTop = cards.some((card) => card.kind === "top");
  const title = hasCombo && hasTop ? "Combo do dia e mais pedidos" : hasTop ? "Mais pedidos" : "Combo do dia";
  return <section className="bg-[#100d0c] pb-7 pt-6 sm:pb-9 sm:pt-8" aria-labelledby="destaques-title">
    <div className="mx-auto max-w-7xl px-5 lg:px-8">
      <h2 id="destaques-title" className="font-display text-xl font-extrabold tracking-[-.03em] text-white sm:text-2xl">{title}</h2>
      <ul className="no-scrollbar -mx-5 mt-4 flex snap-x gap-3 overflow-x-auto px-5 pb-1 lg:-mx-8 lg:px-8">
        {cards.map((card) => {
          const instances = card.yaki ? Object.keys(quantities).filter((qid) => (quantities[qid] ?? 0) > 0 && qid.startsWith(card.id + INSTANCE_SEPARATOR) && !qid.includes(ADDON_SEPARATOR)).length : 0;
          const quantity = card.yaki ? instances : (quantities[card.id] ?? 0);
          const addButton = <button type="button" onClick={() => (card.yaki ? addYakiInstance(card.id) : setQuantity(card.id, 1))} className="inline-flex h-10 w-full items-center justify-center gap-1 rounded-full bg-[#ff5a19] px-3 text-xs font-bold text-white transition hover:bg-[#ff6a2e]"><span aria-hidden="true">+</span> Adicionar<span className="sr-only"> {card.name}</span></button>;
          return <li key={card.key} className="relative w-[158px] shrink-0 snap-start sm:w-[196px]">
            <div className={`flex h-full flex-col overflow-hidden rounded-2xl border bg-[#1a1513] ${card.kind === "combo" ? "border-[#ff5a19]/50" : "border-white/10"}`}>
              <div className="relative h-24 bg-gradient-to-br from-[#2a1d17] to-[#161110] sm:h-28">
                {card.kind === "top" && !card.image && <span aria-hidden="true" className="absolute inset-0 grid place-items-center font-display text-5xl font-black text-white/10">{card.rank}º</span>}
                {card.kind === "combo" && !card.image && <span aria-hidden="true" className="absolute inset-0 grid place-items-center text-4xl opacity-25">🔥</span>}
                {card.image && <img src={stripThumbUrl(card.image)} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" onError={(event) => { const img = event.currentTarget; if (img.getAttribute("src") !== card.image) img.src = card.image!; else img.style.display = "none"; }} />}
                <span className={`absolute left-2 top-2 rounded-full px-2 py-1 text-[10px] font-black uppercase tracking-[.08em] text-white ${card.kind === "combo" ? "bg-[#ff5a19]" : "bg-black/60"}`}>{card.kind === "combo" ? "🔥 Combo do dia" : `${card.rank}º mais pedido`}</span>
                {card.yaki && quantity > 0 && <span className="absolute bottom-2 right-2 rounded-full bg-[#ff5a19] px-2 py-1 text-[10px] font-black text-white">No pedido: {quantity}</span>}
              </div>
              <div className="flex flex-1 flex-col p-3">
                <p className="line-clamp-2 min-h-[2.5rem] text-sm font-bold leading-snug text-white">{card.name}</p>
                <p className="mt-1 font-display text-base font-extrabold tracking-[-.03em] text-[#ff875c]">{formatTotal(card.price)}</p>
                <div className="mt-3">
                  {card.yaki || quantity === 0 ? addButton : <div className="flex justify-center"><QuantityControl quantity={quantity} onChange={(next) => setQuantity(card.id, next)} label={card.name} dark /></div>}
                </div>
              </div>
            </div>
          </li>;
        })}
      </ul>
    </div>
  </section>;
}

function PromoCarousel({ quantities, setQuantity, combos }: { quantities: Record<string, number>; setQuantity: (id: string, nextQuantity: number) => void; combos: DailyCombo[] }) {
  const todayDay = new Date().getDay();
  const todaysCombos = useMemo(() => combos.filter((offer) => offer.days.includes(todayDay)), [combos, todayDay]);
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (todaysCombos.length <= 1) return;
    const interval = setInterval(() => setIndex((current) => (current + 1) % todaysCombos.length), 5000);
    return () => clearInterval(interval);
  }, [todaysCombos.length]);
  if (todaysCombos.length === 0) return null; // nenhum combo cadastrado pra hoje
  const combo = todaysCombos[index % todaysCombos.length];
  const quantity = quantities[combo.id] ?? 0;
  const goTo = (nextIndex: number) => setIndex((nextIndex + todaysCombos.length) % todaysCombos.length);
  return <section className="bg-[#100d0c] py-14 sm:py-16" aria-labelledby="combos-title">
    <div className="mx-auto max-w-7xl px-5 lg:px-8">
      <p className="text-xs font-bold uppercase tracking-[.22em] text-[#ff7548]">Combo fixo de hoje</p>
      <h2 id="combos-title" className="mt-2 font-display text-3xl font-extrabold tracking-[-.04em] text-white sm:text-4xl">Promoção do dia</h2>
      <div className="relative mt-8 overflow-hidden rounded-3xl border border-[#ff5a19]/25 bg-gradient-to-br from-[#241813] to-[#100d0c] p-6 sm:p-10">
        <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-[1fr_auto]">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ff5a19] px-3 py-1 text-[11px] font-black uppercase tracking-[.1em] text-white">🔥 Vale hoje</span>
              <span className="text-xs font-bold uppercase tracking-[.12em] text-[#ff9b79]">{formatDaysLabel(combo.days)}</span>
            </div>
            <h3 className="mt-3 font-display text-2xl font-extrabold tracking-[-.03em] text-white sm:text-3xl">{combo.name}</h3>
            {combo.description && <p className="mt-2 max-w-md text-sm leading-relaxed text-white/60">{combo.description}</p>}
            <div className="mt-6 flex flex-wrap items-center gap-4">
              <span className="font-display text-2xl font-extrabold tracking-[-.04em] text-[#ff875c]">{combo.priceLabel}</span>
              {quantity > 0 ? <QuantityControl quantity={quantity} onChange={(next) => setQuantity(combo.id, next)} label={combo.name} dark /> : <button type="button" onClick={() => setQuantity(combo.id, 1)} className="inline-flex h-11 items-center gap-1.5 rounded-full bg-[#ff5a19] px-5 text-sm font-bold text-white transition hover:-translate-y-0.5 hover:bg-[#ff6a2e]"><PlusIcon className="h-3.5 w-3.5" /> Adicionar ao pedido</button>}
            </div>
          </div>
          {combo.image && <img src={combo.image} alt={combo.name} loading="lazy" className="aspect-square w-full rounded-2xl bg-black/40 object-contain sm:w-64 lg:w-72" onError={(event) => { event.currentTarget.style.display = "none"; }} />}
        </div>
        {todaysCombos.length > 1 && <>
          <button type="button" onClick={() => goTo(index - 1)} aria-label="Combo anterior" className="absolute left-3 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-black/50 text-white backdrop-blur transition hover:bg-black/70"><ArrowIcon className="h-4 w-4 rotate-180" /></button>
          <button type="button" onClick={() => goTo(index + 1)} aria-label="Próximo combo" className="absolute right-3 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-black/50 text-white backdrop-blur transition hover:bg-black/70"><ArrowIcon className="h-4 w-4" /></button>
          <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-2">{todaysCombos.map((offer, i) => <span key={offer.id} className={`h-2 rounded-full transition-all ${i === index ? "w-6 bg-[#ff5a19]" : "w-2 bg-white/25"}`} />)}</div>
        </>}
      </div>
    </div>
  </section>;
}

function MenuSectionView({ quantities, setQuantity, addYakiInstance, removeYakiInstance, activeSection, changeSection, cartItems, subtotal, total, checkout, deliveryType, setDeliveryType, deliveryFee, cutlery, setCutlery, chopstickAdapter, setChopstickAdapter, paymentMethod, setPaymentMethod, pixCopied, setPixCopied, storeOpen, emergencyPaused, notes, setNotes, customerName, setCustomerName, customerPhone, setCustomerPhone, location, setLocation, houseNumber, setHouseNumber, neighborhood, setNeighborhood, soldOutIds, priceOverrides, photoOverrides, nameOverrides, descriptionOverrides, customItems, hiddenIds }: { quantities: Record<string, number>; setQuantity: (id: string, nextQuantity: number) => void; addYakiInstance: (baseId: string) => void; removeYakiInstance: (instanceId: string) => void; activeSection: string | null; changeSection: (id: string, scroll?: boolean) => void; cartItems: CartLine[]; subtotal: number; total: number; checkout: () => void; deliveryType: "retirada" | "entrega"; setDeliveryType: (value: "retirada" | "entrega") => void; deliveryFee: number; cutlery: "hashi" | "garfo" | "nenhum"; setCutlery: (value: "hashi" | "garfo" | "nenhum") => void; chopstickAdapter: boolean; setChopstickAdapter: (value: boolean) => void; paymentMethod: "pix" | "cartao" | "debito" | "dinheiro"; setPaymentMethod: (value: "pix" | "cartao" | "debito" | "dinheiro") => void; pixCopied: boolean; setPixCopied: (value: boolean) => void; storeOpen: boolean; emergencyPaused: boolean; notes: string; setNotes: (value: string) => void; customerName: string; setCustomerName: (value: string) => void; customerPhone: string; setCustomerPhone: (value: string) => void; location: string; setLocation: (value: string) => void; houseNumber: string; setHouseNumber: (value: string) => void; neighborhood: string; setNeighborhood: (value: string) => void; soldOutIds: Set<string>; priceOverrides: Record<string, number>; photoOverrides: Record<string, string>; nameOverrides: Record<string, string>; descriptionOverrides: Record<string, string>; customItems: CustomMenuItem[]; hiddenIds: Set<string> }) {
  const [openAddons, setOpenAddons] = useState<Record<string, boolean>>({});
  // Cardápio "de fábrica" + itens que o admin adicionou pelo painel, juntos
  // na seção certa — menos os que o admin excluiu do site. Pro público, é
  // tudo um cardápio só.
  const menuLayout = useContext(MenuLayoutContext);
  const customSections = useContext(CustomSectionsContext);
  const allSections = [...menuSections, ...customSections.map(toMenuSection)];
  // Seção sem nenhum item visível (o dono moveu tudo pra outra ou excluiu tudo do site) some, com o botão dela, em vez de ficar um título vazio.
  const mergedSections = arrangeSections(allSections.map((section) => ({ ...section, items: [...section.items, ...customItems.filter((item) => item.sectionId === section.id).map(fromCustomItem)].filter((item) => !hiddenIds.has(item.id)) })), menuLayout);
  const visibleSections = mergedSections.filter((section) => section.items.length > 0);
  return <section id="menu" className="scroll-mt-20 bg-[#f5f0eb] pb-20 pt-12 text-[#191514] sm:py-28" aria-labelledby="menu-title"><div className="mx-auto max-w-7xl px-5 lg:px-8"><div className="max-w-xl reveal-on-scroll"><p className="text-xs font-bold uppercase tracking-[.22em] text-[#db4611]">Escolha seu favorito</p><h2 id="menu-title" className="mt-4 font-display text-4xl font-extrabold leading-[.96] tracking-[-.065em] sm:text-5xl">Cardápio Sooba</h2><p className="mt-5 text-base leading-relaxed text-[#615750]">Adicione os itens e envie seu pedido completo direto para nosso WhatsApp.</p></div><SectionNav items={orderSections(allSections, menuLayout).filter((section) => visibleSections.some((visible) => visible.id === section.id)).map((section) => ({ id: section.id, label: chipLabel(section.eyebrow) }))} activeId={activeSection ?? visibleSections[0]?.id ?? ""} onSelect={changeSection} /><div className="mt-12 grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_330px] lg:gap-16"><div className="space-y-16">{visibleSections.map((section) => <Fragment key={section.id}><section id={section.id} className="scroll-mt-36" aria-labelledby={`${section.id}-title`}><div className="mb-5 border-b border-[#1a1513]/15 pb-4 sm:mb-6"><p className="text-[10px] font-bold uppercase tracking-[.2em] text-[#d34b19]">{section.eyebrow}</p><h3 id={`${section.id}-title`} className="mt-1.5 font-display text-2xl font-extrabold tracking-[-.045em] sm:text-3xl">{section.title}</h3>{section.subtitle && <p className="mt-1.5 text-sm text-[#71665e]">{section.subtitle}</p>}</div><div className="divide-y divide-[#1a1513]/10 border-y border-[#1a1513]/10">{groupMenuItems(section.items).map((groupItems) => groupItems.length > 1 ? <MenuVariantRow key={groupItems[0].variantGroup} items={groupItems} quantities={quantities} setQuantity={setQuantity} soldOutIds={soldOutIds} priceOverrides={priceOverrides} photoOverrides={photoOverrides} nameOverrides={nameOverrides} descriptionOverrides={descriptionOverrides} /> : (() => {
  const item = groupItems[0];
  const isYakiItem = yakiSectionIds.includes(section.id);
  const instanceIds = isYakiItem ? Object.keys(quantities).filter((qid) => (quantities[qid] ?? 0) > 0 && qid.startsWith(item.id + INSTANCE_SEPARATOR) && !qid.includes(ADDON_SEPARATOR)) : [];
  const quantity = isYakiItem ? instanceIds.length : (quantities[item.id] ?? 0);
  const isSoldOut = soldOutIds.has(item.id);
  const isNewItem = isRecentlyAdded(item.addedAt);
  const itemName = nameOverrides[item.id] ?? item.name;
  const itemDescription = descriptionOverrides[item.id] ?? item.description;
  const priceLabel = priceOverrides[item.id] !== undefined ? formatTotal(priceOverrides[item.id]) : item.priceLabel;
  const itemImage = photoOverrides[item.id] ?? item.image;
  return <div key={item.id}>
    <article className={`group grid gap-4 py-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-8 ${isSoldOut ? "opacity-50" : ""}`}>
      <div className="flex items-center gap-4">
        {itemImage && <img src={itemImage} alt={itemName} loading="lazy" className="h-16 w-16 shrink-0 rounded-xl object-cover ring-1 ring-[#1a1513]/10" onError={(event) => { event.currentTarget.style.display = "none"; }} />}
        <div>
          <h4 className="flex items-center gap-2 text-[15px] font-bold leading-tight text-[#1d1714] sm:text-base">{itemName}{isNewItem && !isSoldOut && <span className="rounded-full bg-[#ff5a19]/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#ff5a19]">Novo</span>}{isSoldOut && <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-red-600">Esgotado</span>}</h4>
          {itemDescription && <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-[#756861]">{itemDescription}</p>}
        </div>
      </div>
      <div className="flex items-center justify-between gap-4 sm:justify-end">
        <span className="font-display text-lg font-extrabold tracking-[-.04em] text-[#dc4814]">{priceLabel}</span>
        {isYakiItem ? (
          isSoldOut ? <span className="inline-flex h-10 items-center rounded-full border border-[#1a1513]/15 px-4 text-xs font-bold text-[#1a1513]/40">Indisponível</span> : <button type="button" onClick={() => addYakiInstance(item.id)} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#1c1714] px-4 text-xs font-bold text-white transition hover:-translate-y-0.5 hover:bg-[#dc4814]"><PlusIcon className="h-3.5 w-3.5" /> {instanceIds.length > 0 ? "Adicionar outro" : "Adicionar ao pedido"}</button>
        ) : (
          quantity > 0 ? <QuantityControl quantity={quantity} onChange={(next) => setQuantity(item.id, next)} label={itemName} /> : isSoldOut ? <span className="inline-flex h-10 items-center rounded-full border border-[#1a1513]/15 px-4 text-xs font-bold text-[#1a1513]/40">Indisponível</span> : <button type="button" onClick={() => setQuantity(item.id, 1)} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#1c1714] px-4 text-xs font-bold text-white transition hover:-translate-y-0.5 hover:bg-[#dc4814]"><PlusIcon className="h-3.5 w-3.5" /> Adicionar ao pedido</button>
        )}
      </div>
    </article>
    {isYakiItem && instanceIds.map((instanceId, index) => (
      <div key={instanceId} className="mb-5 overflow-hidden rounded-2xl border border-[#ff5a19]/30 bg-[#fff4ec]">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
          <button type="button" onClick={() => setOpenAddons((current) => ({ ...current, [instanceId]: !current[instanceId] }))} aria-expanded={!!openAddons[instanceId]} className="flex items-center gap-2 text-left text-sm font-black uppercase tracking-[.1em] text-[#d34b19]">
            <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border border-[#d34b19]/40 text-sm font-normal transition ${openAddons[instanceId] ? "rotate-45" : ""}`}>+</span>
            Acompanhamento do {itemName}{instanceIds.length > 1 ? ` #${index + 1}` : ""}
          </button>
          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold text-[#d34b19]/70">{openAddons[instanceId] ? "Ocultar" : "Ver opções"}</span>
            <button type="button" onClick={() => removeYakiInstance(instanceId)} className="text-xs font-bold text-red-500/70 underline decoration-dotted underline-offset-2 hover:text-red-600">Remover</button>
          </div>
        </div>
        {openAddons[instanceId] && <div className="border-t border-[#ff5a19]/20 px-5 py-5 sm:px-6">
          <p className="text-sm text-[#756861]">Adicione legumes ou mais carne nesse yakisoba.</p>
          <div className="mt-4 space-y-4">
            {addonSections.map((addonSection) => (
              <div key={addonSection.id}>
                <p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#a08f84]">{addonSection.id === "legumes" ? "Legumes" : "Carnes"}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {addonSection.items.map((addonItem) => {
                    const cartId = addonCartId(instanceId, addonItem.id);
                    const qty = quantities[cartId] ?? 0;
                    const addonPriceLabel = priceOverrides[addonItem.id] !== undefined ? formatTotal(priceOverrides[addonItem.id]) : addonItem.priceLabel;
                    return <button key={addonItem.id} type="button" onClick={() => setQuantity(cartId, qty + 1)} className="inline-flex items-center gap-1.5 rounded-full border border-[#1a1513]/15 bg-white px-3.5 py-2 text-xs font-bold text-[#1d1714] transition hover:border-[#ff5a19] hover:text-[#d34b19]"><PlusIcon className="h-3 w-3" /> {addonItem.name} · {addonPriceLabel}{qty > 0 && <span className="ml-1 grid h-4 min-w-4 place-items-center rounded-full bg-[#ff5a19] px-1 text-[10px] text-white">{qty}</span>}</button>;
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>}
      </div>
    ))}
  </div>;
})())}</div></section></Fragment>)}<div className="border-l-2 border-[#ff5a19] bg-[#ecdfd4]/55 px-5 py-5 text-sm leading-relaxed text-[#5f5148]"><p><strong className="text-[#211916]">Nossos legumes frescos:</strong> repolho roxo, repolho, cenoura, pimentão (amarelo e vermelho), brócolis, couve flor e cebola.</p><p className="mt-2"><strong className="text-[#211916]">Proteínas disponíveis:</strong> frango e carne bovina.</p></div></div><aside className="sticky top-36 hidden border border-[#1d1714]/15 bg-[#fbf8f5] p-6 [scrollbar-width:thin] lg:block lg:max-h-[calc(100dvh-10rem)] lg:overflow-y-auto" aria-label="Resumo do pedido"><CartSummary cartItems={cartItems} quantities={quantities} subtotal={subtotal} total={total} onQuantityChange={setQuantity} onRemoveYakiInstance={removeYakiInstance} onCheckout={checkout} compact={false} deliveryType={deliveryType} setDeliveryType={setDeliveryType} deliveryFee={deliveryFee} cutlery={cutlery} setCutlery={setCutlery} chopstickAdapter={chopstickAdapter} setChopstickAdapter={setChopstickAdapter} paymentMethod={paymentMethod} setPaymentMethod={setPaymentMethod} pixCopied={pixCopied} setPixCopied={setPixCopied} storeOpen={storeOpen} emergencyPaused={emergencyPaused} notes={notes} setNotes={setNotes} customerName={customerName} setCustomerName={setCustomerName} customerPhone={customerPhone} setCustomerPhone={setCustomerPhone} location={location} setLocation={setLocation} houseNumber={houseNumber} setHouseNumber={setHouseNumber} neighborhood={neighborhood} setNeighborhood={setNeighborhood} /></aside></div></div></section>; }

function CartSummary({ cartItems, quantities, subtotal, total, onQuantityChange, onRemoveYakiInstance, onCheckout, compact, deliveryType, setDeliveryType, deliveryFee, cutlery, setCutlery, chopstickAdapter, setChopstickAdapter, paymentMethod, setPaymentMethod, pixCopied, setPixCopied, storeOpen, emergencyPaused, notes, setNotes, customerName, setCustomerName, customerPhone, setCustomerPhone, location, setLocation, houseNumber, setHouseNumber, neighborhood, setNeighborhood }: { cartItems: CartLine[]; quantities: Record<string, number>; subtotal: number; total: number; onQuantityChange: (id: string, nextQuantity: number) => void; onRemoveYakiInstance: (instanceId: string) => void; onCheckout: () => void; compact: boolean; deliveryType: "retirada" | "entrega"; setDeliveryType: (value: "retirada" | "entrega") => void; deliveryFee: number; cutlery: "hashi" | "garfo" | "nenhum"; setCutlery: (value: "hashi" | "garfo" | "nenhum") => void; chopstickAdapter: boolean; setChopstickAdapter: (value: boolean) => void; paymentMethod: "pix" | "cartao" | "debito" | "dinheiro"; setPaymentMethod: (value: "pix" | "cartao" | "debito" | "dinheiro") => void; pixCopied: boolean; setPixCopied: (value: boolean) => void; storeOpen: boolean; emergencyPaused: boolean; notes: string; setNotes: (value: string) => void; customerName: string; setCustomerName: (value: string) => void; customerPhone: string; setCustomerPhone: (value: string) => void; location: string; setLocation: (value: string) => void; houseNumber: string; setHouseNumber: (value: string) => void; neighborhood: string; setNeighborhood: (value: string) => void }) {
  const siteBlock = useContext(SiteBlockContext);
  const { config: deliveryConfig, flatFee: deliveryFlatFee, ready: deliveryReady, outOfRange: deliveryOutOfRange, zones } = useContext(DeliveryQuoteContext);
  const zoneDelivery = zones !== null && deliveryType === "entrega";
  const zoneFee = zones && (zones.quote.kind === "zone" || zones.quote.kind === "outside") ? zones.quote.fee : null;
  const labelClass = `text-xs font-bold uppercase tracking-[.14em] ${compact ? "text-white/55" : "text-[#8a7c73]"}`;
  const fieldClass = `w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none transition ${compact ? "border-white/15 bg-white/[0.06] text-white placeholder:text-white/35 focus:border-[#ff6b32]" : "border-[#1d1714]/15 bg-white text-[#1d1714] placeholder:text-[#9c8f86] focus:border-[#ff5a19]"}`;
  const pillBase = "rounded-full border px-3.5 py-2 text-xs font-bold transition";
  const pillOn = "border-[#ff5a19] bg-[#ff5a19] text-white";
  const pillOff = compact ? "border-white/15 text-white/70 hover:border-white/35" : "border-[#1d1714]/15 text-[#6a5d55] hover:border-[#1d1714]/40";
  return <div className={compact ? "flex min-h-full flex-col" : ""}>{!compact && <><p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#d64a17]">Seu pedido</p><h3 className="mt-1 font-display text-2xl font-extrabold tracking-[-.05em] text-[#1d1714]">Tudo certo por aqui?</h3></>}{cartItems.length === 0 ? <div className={`flex ${compact ? "flex-1" : "py-9"} items-center justify-center text-center`}><div><span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[#ff5a19]/10 text-[#ff7548]"><CartIcon className="h-5 w-5" /></span><p className={`mt-4 font-bold ${compact ? "text-white" : "text-[#1d1714]"}`}>Seu pedido está vazio.</p><p className={`mt-1 text-sm ${compact ? "text-white/55" : "text-[#756861]"}`}>Adicione seus favoritos para continuar.</p></div></div> : <><div className={`mt-5 divide-y ${compact ? "divide-white/10" : "divide-[#1d1714]/10"}`}>{(() => { const { groups, orphanAddons } = groupCartLines(cartItems.filter((line) => !isCheckoutExtraId(line.id))); const parentLabels = labelParentNames(groups); return <>{groups.map(({ parent, addons }) => <div key={parent.id} className="py-4 first:pt-0"><div className="flex justify-between gap-3"><p className={`text-sm font-bold leading-snug ${compact ? "text-white" : "text-[#2b211d]"}`}>{parentLabels.get(parent.id) ?? parent.name}</p><span className={`shrink-0 font-display text-sm font-extrabold ${compact ? "text-[#ff8b60]" : "text-[#d84b19]"}`}>{formatTotal(parent.price * quantities[parent.id])}</span></div><div className="mt-3 flex items-center justify-between"><span className={`text-xs ${compact ? "text-white/50" : "text-[#756861]"}`}>{parent.priceLabel} cada</span><QuantityControl quantity={quantities[parent.id]} onChange={(next) => (next === 0 && parent.id.includes(INSTANCE_SEPARATOR) ? onRemoveYakiInstance(parent.id) : onQuantityChange(parent.id, next))} label={parentLabels.get(parent.id) ?? parent.name} dark={compact} /></div>{addons.length > 0 && <div className={`mt-3 space-y-2.5 border-l-2 pl-3 ${compact ? "border-white/15" : "border-[#ff5a19]/25"}`}>{addons.map((addon) => <div key={addon.id} className="flex items-center justify-between gap-3"><p className={`text-xs font-semibold leading-snug ${compact ? "text-white/70" : "text-[#6a5d55]"}`}>+ {addon.name}</p><div className="flex shrink-0 items-center gap-2"><span className={`font-display text-xs font-bold ${compact ? "text-[#ff8b60]/80" : "text-[#d84b19]/80"}`}>{formatTotal(addon.price * quantities[addon.id])}</span><QuantityControl quantity={quantities[addon.id]} onChange={(next) => onQuantityChange(addon.id, next)} label={`${addon.name} do ${parentLabels.get(parent.id) ?? parent.name}`} dark={compact} /></div></div>)}</div>}</div>)}{orphanAddons.map((addon) => <div key={addon.id} className="py-4 first:pt-0"><div className="flex justify-between gap-3"><p className={`text-sm font-bold leading-snug ${compact ? "text-white" : "text-[#2b211d]"}`}>{addon.name}</p><span className={`shrink-0 font-display text-sm font-extrabold ${compact ? "text-[#ff8b60]" : "text-[#d84b19]"}`}>{formatTotal(addon.price * quantities[addon.id])}</span></div><div className="mt-3 flex items-center justify-between"><span className={`text-xs ${compact ? "text-white/50" : "text-[#756861]"}`}>{addon.priceLabel} cada</span><QuantityControl quantity={quantities[addon.id]} onChange={(next) => onQuantityChange(addon.id, next)} label={addon.name} dark={compact} /></div></div>)}</>; })()}</div><div className={`mt-5 space-y-5 border-t pt-5 ${compact ? "border-white/10" : "border-[#1d1714]/15"}`}><ExtrasPicker quantities={quantities} onQuantityChange={onQuantityChange} compact={compact} /><div><label className={labelClass} htmlFor="order-notes">Observações</label><textarea id="order-notes" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Ex: mais molho, sem cebola…" rows={2} maxLength={450} className={`mt-2 resize-none ${fieldClass}`} /></div><div className="grid grid-cols-2 gap-3"><div><label className={labelClass} htmlFor="customer-name">Seu nome</label><input id="customer-name" type="text" maxLength={100} value={customerName} onChange={(event) => setCustomerName(event.target.value)} placeholder="Como podemos te chamar?" className={`mt-2 ${fieldClass} ${!customerName.trim() ? (compact ? "border-[#ff5a19]/60" : "border-[#ff5a19]/70") : ""}`} /></div><div><label className={labelClass} htmlFor="customer-phone">Seu WhatsApp</label><input id="customer-phone" type="tel" maxLength={30} value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} placeholder="(66) 9...." className={`mt-2 ${fieldClass} ${!customerPhone.trim() ? (compact ? "border-[#ff5a19]/60" : "border-[#ff5a19]/70") : ""}`} /></div></div><div><p className={labelClass}>Entrega</p><div className="mt-2 flex flex-wrap gap-2"><button type="button" onClick={() => setDeliveryType("retirada")} className={`${pillBase} ${deliveryType === "retirada" ? pillOn : pillOff}`}>Retirar no local</button><button type="button" onClick={() => setDeliveryType("entrega")} className={`${pillBase} ${deliveryType === "entrega" ? pillOn : pillOff}`}>{zones ? (zoneFee !== null ? `Entrega (+ ${formatTotal(zoneFee)})` : "Entrega (taxa pelo bairro)") : deliveryConfig ? `Entrega (a partir de ${formatTotal(deliveryConfig.baseFee)})` : `Entrega (+ ${formatTotal(deliveryFlatFee)})`}</button></div>{deliveryType === "entrega" && <div className="mt-3 space-y-2"><input type="text" value={location} onChange={(event) => setLocation(event.target.value)} placeholder="📍 Rua (obrigatório)" maxLength={zones ? MAX_STREET : 150} className={`${fieldClass} ${!location.trim() ? (compact ? "border-[#ff5a19]/60" : "border-[#ff5a19]/70") : ""}`} /><div className="flex gap-2"><input type="text" value={houseNumber} onChange={(event) => setHouseNumber(event.target.value)} placeholder="Número da casa (obrigatório)" maxLength={zones ? MAX_HOUSE_NUMBER : 20} className={`${fieldClass} ${!houseNumber.trim() ? (compact ? "border-[#ff5a19]/60" : "border-[#ff5a19]/70") : ""}`} />{!zones && <input type="text" value={neighborhood} onChange={(event) => setNeighborhood(event.target.value)} placeholder="Bairro (obrigatório)" maxLength={80} className={`${fieldClass} ${!neighborhood.trim() ? (compact ? "border-[#ff5a19]/60" : "border-[#ff5a19]/70") : ""}`} />}</div><ZoneField compact={compact} fieldClass={fieldClass} text={neighborhood} onText={setNeighborhood} /><DeliveryLocationBlock compact={compact} /></div>}{deliveryType === "retirada" && <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-dashed border-[#ff5a19]/40 bg-[#ff5a19]/5 p-3"><div><p className={`text-xs font-bold ${compact ? "text-white/70" : "text-[#6a5d55]"}`}>Local de retirada</p><p className={`mt-0.5 text-sm font-bold ${compact ? "text-white" : "text-[#1d1714]"}`}>{STORE_PICKUP_LABEL}</p></div><a href={STORE_PICKUP_MAPS_URL} target="_blank" rel="noreferrer" className="shrink-0 rounded-lg bg-[#ff5a19] px-3 py-2 text-xs font-bold text-white transition hover:bg-[#ff6a2e]">Ver no mapa</a></div>}</div><div><p className={labelClass}>Talher</p><div className="mt-2 flex flex-wrap gap-2">{cutleryOptions.map((option) => <button key={option.id} type="button" onClick={() => setCutlery(option.id)} className={`${pillBase} ${cutlery === option.id ? pillOn : pillOff}`}>{option.label}</button>)}</div>{CHOPSTICK_ADAPTER_ENABLED && cutlery === "hashi" && <div className="mt-3"><p className={`text-xs font-bold ${compact ? "text-white/70" : "text-[#6a5d55]"}`}>Quer adaptador de hashi? <span className="font-normal opacity-70">(ajuda a segurar)</span></p><div className="mt-2 flex flex-wrap gap-2"><button type="button" onClick={() => setChopstickAdapter(true)} className={`${pillBase} ${chopstickAdapter ? pillOn : pillOff}`}>Sim, quero</button><button type="button" onClick={() => setChopstickAdapter(false)} className={`${pillBase} ${!chopstickAdapter ? pillOn : pillOff}`}>Não</button></div></div>}</div><div><p className={labelClass}>Forma de pagamento</p><div className="mt-2 flex flex-wrap gap-2">{paymentOptions.map((option) => <button key={option.id} type="button" onClick={() => setPaymentMethod(option.id)} className={`${pillBase} ${paymentMethod === option.id ? pillOn : pillOff}`}>{option.label}</button>)}</div>{paymentMethod === "pix" && <div className="mt-3 rounded-xl border border-dashed border-[#ff5a19]/40 bg-[#ff5a19]/5 p-3"><p className={`text-xs font-bold ${compact ? "text-white/70" : "text-[#6a5d55]"}`}>Chave Pix do Sooba</p><div className="mt-1.5 flex items-center gap-2"><code className={`min-w-0 flex-1 truncate rounded-lg px-2.5 py-2 text-xs font-bold ${compact ? "bg-white/[0.06] text-white" : "bg-white text-[#1d1714]"}`}>{PIX_KEY}</code><button type="button" onClick={() => { navigator.clipboard.writeText(PIX_KEY); setPixCopied(true); setTimeout(() => setPixCopied(false), 2000); }} className="shrink-0 rounded-lg bg-[#ff5a19] px-3 py-2 text-xs font-bold text-white transition hover:bg-[#ff6a2e]">{pixCopied ? "Copiado!" : "Copiar"}</button></div><p className={`mt-2 text-[11px] leading-relaxed ${compact ? "text-white/40" : "text-[#8a7c73]"}`}>Copie a chave, pague no app do seu banco, tire print do comprovante e envie junto com esse pedido no WhatsApp.</p></div>}</div></div></>}<div className={`mt-auto border-t pt-5 ${compact ? "border-white/10" : "border-[#1d1714]/15"}`}>{(deliveryFee > 0 || zoneDelivery) && <div className={`flex items-center justify-between text-sm ${compact ? "text-white/70" : "text-[#6a5d55]"}`}><span>Subtotal</span><span>{formatTotal(subtotal)}</span></div>}{(deliveryFee > 0 || zoneDelivery) && <div className={`mt-1 flex items-center justify-between text-sm ${compact ? "text-white/70" : "text-[#6a5d55]"}`}><span>Entrega</span><span>{zoneDelivery && zoneFee === null ? (zones.quote.kind === "blocked" ? "Fora da lista" : "Escolha o bairro") : formatTotal(deliveryFee)}</span></div>}<div className={`flex items-end justify-between ${deliveryFee > 0 || zoneDelivery ? "mt-2" : ""} ${compact ? "text-white" : "text-[#1d1714]"}`}><span className="text-sm font-bold">Total</span><span className="font-display text-2xl font-extrabold tracking-[-.05em]">{formatTotal(total)}</span></div>{emergencyPaused ? <p className="mb-2 rounded-lg bg-red-500/10 px-3 py-2 text-center text-xs font-bold text-red-400">⏸️ Pedidos pausados no momento — volta já já</p> : !storeOpen && <p className="mb-2 rounded-lg bg-[#ff5a19]/10 px-3 py-2 text-center text-xs font-bold text-[#ff875c]">🕒 Fechado agora — abrimos {STORE_HOURS_LABEL}</p>}{(!customerName.trim() || !customerPhone.trim()) && <p className="mb-2 text-center text-xs font-bold text-[#ff5a19]">✍️ Preencha seu nome e WhatsApp pra liberar o envio.</p>}{deliveryType === "entrega" && (!location.trim() || !houseNumber.trim() || !neighborhood.trim()) && <p className="mb-2 text-center text-xs font-bold text-[#ff5a19]">📍 Preencha rua, número e bairro pra liberar o envio.</p>}{zoneDelivery && zones.quote.kind === "none" && !!location.trim() && !!houseNumber.trim() && !!neighborhood.trim() && <p className="mb-2 text-center text-xs font-bold text-[#ff5a19]">📍 Escolha o bairro na lista pra liberar o envio.</p>}{deliveryType === "entrega" && !!location.trim() && !!houseNumber.trim() && !!neighborhood.trim() && !!deliveryConfig && !deliveryReady && !deliveryOutOfRange && <p className="mb-2 text-center text-xs font-bold text-[#ff5a19]">📏 Calcule a taxa de entrega pela sua localização pra liberar o envio.</p>}<p className={`mt-4 text-center text-xs font-bold ${compact ? "text-white/70" : "text-[#6a5d55]"}`}>⏱️ Tempo estimado: {ESTIMATED_MINUTES[deliveryType]} minutos</p>{(siteBlock.reason !== null || siteBlock.updating) && cartItems.length > 0 && <div role="alert" className="mt-4 rounded-2xl border border-[#ff5a19]/50 bg-[#ff5a19]/10 px-3 py-3 text-center"><p className={`text-xs font-bold leading-relaxed ${compact ? "text-white" : "text-[#191514]"}`}>{siteBlock.updating ? "Atualizando a página…" : siteBlock.reason === "conexao" ? "Sem conexão com a loja agora. Confira a internet e atualize a página." : "O site foi atualizado. Atualize a página pra finalizar o pedido."} {siteBlock.note}</p><button type="button" onClick={siteBlock.update} disabled={siteBlock.updating} className="mt-2 min-h-[44px] rounded-full bg-[#ff5a19] px-5 text-sm font-bold text-white disabled:opacity-50">{siteBlock.updating ? "Atualizando…" : "Atualizar a página"}</button></div>}{siteBlock.unavailable.length > 0 && <div role="alert" className="mt-4 rounded-2xl border border-[#ff5a19]/50 bg-[#ff5a19]/10 px-3 py-3 text-center"><p className={`text-xs font-bold leading-relaxed ${compact ? "text-white" : "text-[#191514]"}`}>{siteBlock.unavailable.length === 1 ? "Não está mais disponível" : "Não estão mais disponíveis"}: {siteBlock.unavailable.join(", ")}. Tire do pedido pra finalizar.</p><button type="button" onClick={siteBlock.removeUnavailable} className="mt-2 min-h-[44px] rounded-full bg-[#ff5a19] px-5 text-sm font-bold text-white">Tirar do pedido</button></div>}<button type="button" onClick={onCheckout} disabled={siteBlock.reason !== null || siteBlock.updating || siteBlock.unavailable.length > 0 || cartItems.length === 0 || !storeOpen || emergencyPaused || !customerName.trim() || !customerPhone.trim() || (deliveryType === "entrega" && (!location.trim() || !houseNumber.trim() || !neighborhood.trim() || !deliveryReady))} className="mt-5 flex w-full items-center justify-center gap-2 rounded-full bg-[#ff5a19] px-4 py-3.5 text-sm font-bold text-white transition hover:-translate-y-0.5 hover:bg-[#ff6a2e] disabled:cursor-not-allowed disabled:opacity-40"><WhatsAppIcon className="h-4 w-4" /> {emergencyPaused ? "Pedidos pausados" : storeOpen ? "Finalizar pedido no WhatsApp" : "Estamos fechados"}</button><p className={`mt-3 text-center text-[11px] leading-relaxed ${compact ? "text-white/45" : "text-[#8a7c73]"}`}>Pagamento e confirmação pelo WhatsApp.</p></div></div>; }

function FaqItem({ question, answer }: { question: string; answer: string }) { const [isOpen, setIsOpen] = useState(false); return <div className="py-5"><button type="button" className="flex w-full items-center justify-between gap-5 text-left text-base font-bold text-white" onClick={() => setIsOpen(!isOpen)} aria-expanded={isOpen}><span>{question}</span><span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border border-white/20 text-lg font-normal text-[#ff7c50] transition ${isOpen ? "rotate-45" : ""}`}>+</span></button>{isOpen && <p className="max-w-2xl pt-3 pr-10 text-sm leading-relaxed text-white/58">{answer}</p>}</div>; }