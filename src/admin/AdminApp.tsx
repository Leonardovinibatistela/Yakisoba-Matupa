import { useEffect, useRef, useState } from "react";
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { auth } from "../firebase";
import { bestSellers, deleteOrder, endOfDay, endOfMonth, fetchOrdersBetween, ordersInRange, recentOrdersStart, revenueByWeekday, startOfDay, startOfMonth, startOfWeek, subscribeToRecentOrders, sumRevenue, type OrderRecord } from "./adminData";
import { uploadImageToCloudinary } from "../cloudinary";
import { addonSections, menuSections } from "../menuData";
import { setItemSoldOut, subscribeSoldOutItems } from "../soldOut";
import { clearItemPrice, setItemPrice, subscribePriceOverrides } from "../priceOverrides";
import { clearItemPhoto, setItemPhoto, subscribePhotoOverrides } from "../photoOverrides";
import { clearItemName, setItemName, subscribeNameOverrides } from "../nameOverrides";
import { clearItemDescription, setItemDescription, subscribeDescriptionOverrides } from "../descriptionOverrides";
import { addCustomItem, removeCustomItem, subscribeCustomItems, type CustomMenuItem } from "../customItems";
import { deleteItemForever, setItemHidden, subscribeDeletedItems, subscribeHiddenItems } from "../hiddenItems";
import { arrangeSections, compatibleSectionIds, moveItemInSection, moveItemToSection, moveSection, snapshotLayout, type MenuLayout } from "../menuLayout";
import { resetMenuLayout, saveMenuLayout, subscribeMenuLayout } from "../menuLayoutStore";
import { TOP_WINDOW_DAYS, mergeOrdersById, rankTopItemIds, sameIds } from "../topItems";
import { saveTopItems, subscribeTopItems } from "../topItemsStore";
import { MAX_CUSTOM_SECTIONS, addSection, newSectionId, normalizeSectionName, removeSection, renameSection, sectionDeleteBlocker, toMenuSection, validateSectionName, type CustomSection } from "../customSections";
import { saveCustomSections, subscribeCustomSections } from "../customSectionsStore";
import { YAKI_SECTION_IDS } from "./manualOrderLogic";
import { setEmergencyPause, subscribeEmergencyPauseInfo } from "../emergencyPause";
import { setManualOpen, subscribeManualOpen } from "../manualOpen";
import { setManualClose, subscribeManualClose } from "../manualClose";
import type { ManualCloseInfo } from "../manualCloseRule";
import { setDeliveryFeeConfig, subscribeDeliveryFeeConfig } from "../deliveryFee";
import type { DeliveryFeeConfig } from "../deliveryFeeRule";
import DeliveryFeePanel from "./DeliveryFeePanel";
import DeliveryZonesPanel from "./DeliveryZonesPanel";
import TutorialsPanel from "./TutorialsPanel";
import { saveDeliveryZones, subscribeDeliveryZones } from "../deliveryZonesStore";
import { zonesActive, type ZonesConfig } from "../deliveryZones";
import CheckoutExtrasPanel from "./CheckoutExtrasPanel";
import { saveCheckoutExtras, subscribeCheckoutExtras } from "../checkoutExtrasStore";
import { CHECKOUT_EXTRAS_FOR_EVERYONE, type CheckoutExtra } from "../checkoutExtras";
import type { ManualOpenInfo } from "../manualOpenRule";
import { describeSite, planCancelSkip, planSitePress, planSkipToday, type SiteWrites } from "../siteControl";
import { addDailyCombo, DEFAULT_DAILY_COMBOS, formatDaysLabel, removeDailyCombo, subscribeDailyCombos, updateDailyCombo, WEEKDAYS, type DailyCombo } from "../dailyCombos";
import { connectPrinter, connectUsbPrinter, printOrder as printOrderReceipt, reconnectUsbPrinter, watchUsbPrinterAvailable, type PrinterConnection } from "./printer";
import { playNewOrderChime } from "./notificationSound";
import { subscribeIngredients, subscribeIngredientPurchases, addIngredient, registerPurchase, adjustStock, setMinStock, setIngredientReferenceCost, setIngredientCategory, renameIngredient, deleteIngredient, editPurchase, deletePurchase, type Ingredient, type IngredientPurchase } from "./ingredients";
import { subscribeRecipes, setRecipe, type Recipes } from "./recipes";
import { subscribeFixedExpenses, subscribeFixedExpenseHistory, addFixedExpense, updateFixedExpense, deleteFixedExpense, type FixedExpense, type FixedExpenseHistoryEntry } from "./fixedExpenses";
import { subscribePaymentFeeRates, setPaymentFeeRates as persistPaymentFeeRates, type PaymentFeeRates } from "./paymentFees";
import { deductStockForOrder, restoreStockForOrder } from "./stockDeduction";
import { subscribeStockMovements, type StockMovement } from "./stockMovements";
import IngredientsPanel from "./IngredientsPanel";
import RecipeEditor from "./RecipeEditor";
import { subscribeOrderCostRates, setOrderCostRates as persistOrderCostRates, DEFAULT_ORDER_COST_RATES, type OrderCostRates } from "./orderCosts";
import FinanceiroPanel from "./FinanceiroPanel";
import StockMovementsLog from "./StockMovementsLog";
import BackupPanel, { readLastBackup } from "./BackupPanel";
import ImportPanel from "./ImportPanel";
import { fetchBackup, fetchOrders } from "./backupData";
import { isBackupOverdue } from "./backupFormat";
import ShoppingList from "./ShoppingList";
import AdminSidebar from "./AdminSidebar";
import { buildSidebarGroups } from "./adminSidebarLogic";
import KitchenWorkspace from "./KitchenWorkspace";
import { isKitchenLocked, resetKitchenLock } from "./kitchenLock";
import { subscribeConnection } from "./connectionHealth";
import { actionNotice, buildDiagnosticText, clockIssues, connectionNotice, storeClock, type ActionLog, type ConnectionState, type Notice } from "./siteDiagnostics";

const formatTotal = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
/** "🔒 Fechar o site agora" -> "Fechar o site agora" (pro registro de ordens do diagnóstico). */
const plainLabel = (label: string) => label.replace(/^[^\p{L}]+/u, "");

// Abas do painel — só organiza como as coisas aparecem na tela (menos
// rolagem, cada assunto na sua página). Não mexe em nenhum dado.
type AdminTab = "visao" | "cozinha" | "cardapio" | "combos" | "estoque" | "entregas" | "financeiro" | "tutoriais" | "backup" | "importar";
const PAYMENT_METHOD_LABELS: Record<string, string> = { pix: "Pix", cartao: "Crédito", debito: "Débito", dinheiro: "Dinheiro" };

// As abas Backup e Importar só aparecem pra quem cuida do sistema (é só a tela que some — quem administra o
// site continua sendo quem está nas regras do Firebase). Em minúsculas, igual o Firebase devolve o e-mail.
const DEVELOPER_TAB_EMAILS = ["lv6696184@gmail.com"];
// O "Pedido manual" (que fica dentro da aba Cozinha, junto com a lista de pedidos) está liberado pra equipe da loja (true).
// Pra voltar a mostrar só pra quem cuida do sistema, é só trocar pra false.
const MANUAL_ORDER_TAB_FOR_STAFF = true;
// A aba "Cozinha" (pra quem ajuda a cozinhar: só o que preparar, sem nenhum valor, e dá pra travar o aparelho nela) está
// liberada pra equipe da loja (true), autorizado pelo dono. Pra voltar a mostrar só pra quem cuida do sistema, troque pra false.
const KITCHEN_TAB_FOR_STAFF = true;
// O botão "❌ Deletar de vez" (embaixo de "Restaurar no site", em item já excluído do site) apaga o item também da lista do painel e não tem
// desfazer. Por enquanto só aparece pra quem cuida do sistema; só libere pra equipe da loja (true) depois do OK do desenvolvedor.
const ITEM_DELETE_FOR_STAFF = false;
// O botão "🔌 Conectar impressora USB" (impressora térmica de 80mm no cabo, ex.: POS80) foi testado com a impressora de verdade e está liberado
// pra equipe da loja (true), com o OK do desenvolvedor (16/11). Pra voltar a mostrar só pra quem cuida do sistema, troque pra false.
// No Windows, cada computador que vai usar a impressora USB precisa ter o driver dela trocado pra WinUSB (programa Zadig), uma única vez.
const PRINTER_USB_FOR_STAFF = true;
// O botão "🛵 Via do entregador" (mesmo recibo, com o endereço bem grande e sem o personagem; só em pedido de entrega) está liberado pra equipe da loja
// (true), com o OK do desenvolvedor (18/11). Pra voltar a mostrar só pra quem cuida do sistema, troque pra false.
const DRIVER_COPY_FOR_STAFF = true;
// O quadro "Ver um dia" no topo do Financeiro (escolhe o dia e mostra entrega x retirada e Pix/dinheiro/cartão) nasce visível só pra quem cuida
// do sistema. Pra liberar pra equipe da loja, troque pra true — só depois do OK do desenvolvedor.
const FINANCEIRO_DAY_FOR_STAFF = true; // liberado pra equipe em 10/12/2026, com o OK do desenvolvedor
// Menu lateral (no celular, gaveta "☰ Menu") no lugar da barra de abas de cima. Nasce visível só pra quem cuida do sistema.
// Pra liberar pra equipe da loja, troque pra true — só depois do OK do desenvolvedor.
const SIDEBAR_FOR_STAFF = false;
// A aba "Entregas" (valor da taxa de cada bairro). A cobrança por bairro continua desligada até alguém ligar lá dentro.
// Pra voltar a mostrar só pra quem cuida do sistema, troque pra false.
const DELIVERY_ZONES_FOR_STAFF = true; // liberada pra equipe em 18/12/2026, com o OK do desenvolvedor
// A aba "Tutoriais" (vídeos de cada parte do painel + como instalar como aplicativo) nasce visível só pra quem cuida do sistema.
// Pra liberar pra equipe da loja, troque pra true — só depois do OK do desenvolvedor (e com o painel já configurado como aplicativo).
const TUTORIALS_FOR_STAFF = false;
const DEVELOPER_TAB_IDS: AdminTab[] = [
  "backup",
  "importar",
  ...(KITCHEN_TAB_FOR_STAFF ? [] : (["cozinha"] as AdminTab[])),
  ...(DELIVERY_ZONES_FOR_STAFF ? [] : (["entregas"] as AdminTab[])),
  ...(TUTORIALS_FOR_STAFF ? [] : (["tutoriais"] as AdminTab[])),
];

const ADMIN_TABS: { id: AdminTab; label: string }[] = [
  { id: "visao", label: "Visão geral" },
  { id: "cozinha", label: "Cozinha e pedido manual" },
  { id: "cardapio", label: "Cardápio" },
  { id: "combos", label: "Combos do dia" },
  { id: "estoque", label: "Estoque" },
  { id: "entregas", label: "Entregas" },
  { id: "financeiro", label: "Financeiro" },
  { id: "tutoriais", label: "Tutoriais" },
  { id: "backup", label: "Backup" },
  { id: "importar", label: "Importar" },
];

// Assinatura do pedido (itens + total) — dois pedidos com a mesma assinatura,
// do MESMO telefone, feitos poucos minutos um do outro, provavelmente são o
// mesmo cliente tentando de novo (ex.: internet fraca). Clientes diferentes
// pedindo a mesma coisa por coincidência não contam como duplicado.
const orderSignature = (order: OrderRecord) => order.items.map((item) => `${item.id}:${item.quantity}`).sort().join("|") + `#${order.total}`;
const normalizePhone = (phone: string) => phone.replace(/\D/g, "");
const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;
function findDuplicateSuspects(orders: OrderRecord[]): Set<string> {
  const suspects = new Set<string>();
  for (let i = 0; i < orders.length; i++) {
    for (let j = i + 1; j < orders.length; j++) {
      const a = orders[i];
      const b = orders[j];
      const samePerson = normalizePhone(a.customerPhone) === normalizePhone(b.customerPhone);
      if (samePerson && orderSignature(a) === orderSignature(b) && Math.abs(a.createdAt.getTime() - b.createdAt.getTime()) <= DUPLICATE_WINDOW_MS) {
        suspects.add(a.id);
        suspects.add(b.id);
      }
    }
  }
  return suspects;
}
const toDateInputValue = (date: Date) => {
  const d = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 10);
};

export default function AdminApp() {
  const [user, setUser] = useState<User | null | undefined>(undefined); // undefined = ainda carregando

  useEffect(() => onAuthStateChanged(auth, setUser), []);

  if (user === undefined) return <div className="grid min-h-screen place-items-center bg-[#100d0c] text-white/60">Carregando…</div>;
  return user ? <Dashboard user={user} /> : <LoginScreen />;
}

function LoginScreen() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    setLoading(true);
    signInWithEmailAndPassword(auth, email, password)
      .catch(() => setError("E-mail ou senha incorretos."))
      .finally(() => setLoading(false));
  };

  return (
    <div className="grid min-h-screen place-items-center bg-[#100d0c] px-5">
      <form onSubmit={handleSubmit} className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#171211] p-7">
        <p className="text-xs font-bold uppercase tracking-[.18em] text-[#ff7c50]">Sooba</p>
        <h1 className="mt-1 font-display text-2xl font-extrabold tracking-[-.04em] text-white">Painel administrativo</h1>
        <div className="mt-6 space-y-3">
          <input type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="E-mail" className="w-full rounded-xl border border-white/15 bg-white/[0.06] px-3.5 py-2.5 text-sm text-white placeholder:text-white/35 outline-none focus:border-[#ff6b32]" />
          <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Senha" className="w-full rounded-xl border border-white/15 bg-white/[0.06] px-3.5 py-2.5 text-sm text-white placeholder:text-white/35 outline-none focus:border-[#ff6b32]" />
        </div>
        {error && <p className="mt-3 text-sm text-red-400">{error}</p>}
        <button type="submit" disabled={loading} className="mt-5 flex w-full items-center justify-center gap-2 rounded-full bg-[#ff5a19] px-4 py-3 text-sm font-bold text-white transition hover:-translate-y-0.5 hover:bg-[#ff6a2e] disabled:cursor-not-allowed disabled:opacity-50">
          {loading ? "Entrando…" : "Entrar"}
        </button>
      </form>
    </div>
  );
}

function Dashboard({ user }: { user: User }) {
  const isDeveloper = DEVELOPER_TAB_EMAILS.includes((user.email ?? "").toLowerCase());
  const kitchenAllowed = isDeveloper || KITCHEN_TAB_FOR_STAFF;
  const itemDeleteAllowed = isDeveloper || ITEM_DELETE_FOR_STAFF;
  const printerUsbAllowed = isDeveloper || PRINTER_USB_FOR_STAFF;
  const driverCopyAllowed = isDeveloper || DRIVER_COPY_FOR_STAFF;
  const financeiroDayAllowed = isDeveloper || FINANCEIRO_DAY_FOR_STAFF;
  const manualOrderAllowed = isDeveloper || MANUAL_ORDER_TAB_FOR_STAFF;
  const sidebarOn = isDeveloper || SIDEBAR_FOR_STAFF;
  const deliveryZonesAllowed = isDeveloper || DELIVERY_ZONES_FOR_STAFF;
  const tutorialsAllowed = isDeveloper || TUTORIALS_FOR_STAFF;
  // Aparelho travado na Cozinha: só aquela tela aparece (sem faturamento, financeiro, estoque…) até digitar a senha.
  const [kitchenLocked, setKitchenLocked] = useState(() => kitchenAllowed && isKitchenLocked());
  const [activeTab, setActiveTab] = useState<AdminTab>("visao");
  const [orders, setOrders] = useState<OrderRecord[] | null>(null);
  const [error, setError] = useState("");
  // Se os pedidos demorarem demais pra carregar (conexão ruim, instabilidade
  // do Firebase), avisa em vez de deixar a tela girando pra sempre sem
  // explicação — só afeta quem está nas abas que realmente precisam de
  // pedido (Visão, Financeiro); as outras abas (Estoque, Cardápio, Combos)
  // funcionam mesmo enquanto isso.
  const [ordersTimedOut, setOrdersTimedOut] = useState(false);
  useEffect(() => {
    if (orders !== null) { setOrdersTimedOut(false); return; }
    const timer = setTimeout(() => setOrdersTimedOut(true), 15000);
    return () => clearTimeout(timer);
  }, [orders]);
  // Aviso fixo (não some sozinho) pra erro ao salvar preço/nome/foto — um
  // alert() pode passar despercebido (some rápido, ou o navegador bloqueia),
  // então isso fica na tela até a pessoa fechar, com o erro real do Firebase.
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pickedDate, setPickedDate] = useState(() => toDateInputValue(new Date()));
  const [pickedDayOrders, setPickedDayOrders] = useState<OrderRecord[] | null>(null);
  const [pickedMonthOrders, setPickedMonthOrders] = useState<OrderRecord[] | null>(null);
  const [pickedLoading, setPickedLoading] = useState(false);
  const orderListRef = useRef<HTMLDivElement>(null);
  const [isOrderListFullscreen, setIsOrderListFullscreen] = useState(false);
  useEffect(() => {
    const handler = () => setIsOrderListFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", handler);
    return () => document.removeEventListener("fullscreenchange", handler);
  }, []);
  const toggleOrderListFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else orderListRef.current?.requestFullscreen();
  };
  const [deletingOrderId, setDeletingOrderId] = useState<string | null>(null);
  const handleDeleteOrder = (order: OrderRecord) => {
    if (!window.confirm(`Apagar o Pedido #${order.orderNumber}? Essa ação não pode ser desfeita.`)) return;
    setDeletingOrderId(order.id);
    restoreStockForOrder(order.id)
      .then(() => deleteOrder(order.id))
      .catch(() => setSaveError(`Não foi possível apagar o Pedido #${order.orderNumber} (falha ao devolver o estoque). Tenta de novo.`))
      .finally(() => setDeletingOrderId(null));
  };

  // Impressora térmica (Bluetooth) — conecta uma vez, aí dá pra imprimir
  // pedido por pedido (botão) ou ligar a impressão automática pros que
  // chegarem novos. Só funciona no Chrome (não funciona no iPhone/Safari).
  const [printerConn, setPrinterConn] = useState<PrinterConnection | null>(null);
  const [connectingPrinter, setConnectingPrinter] = useState(false);
  const [printingOrderId, setPrintingOrderId] = useState<string | null>(null);
  const [autoPrint, setAutoPrint] = useState(() => { try { return localStorage.getItem("sooba_auto_print") === "1"; } catch { return false; } });
  const seenOrderIdsRef = useRef<Set<string> | null>(null);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  useEffect(() => subscribeIngredients(setIngredients), []);
  const [ingredientPurchases, setIngredientPurchases] = useState<IngredientPurchase[]>([]);
  useEffect(() => subscribeIngredientPurchases(setIngredientPurchases), []);
  const [recipes, setRecipes] = useState<Recipes>({});
  useEffect(() => subscribeRecipes(setRecipes), []);
  const [fixedExpenses, setFixedExpenses] = useState<FixedExpense[]>([]);
  useEffect(() => subscribeFixedExpenses(setFixedExpenses), []);
  const [fixedExpenseHistory, setFixedExpenseHistory] = useState<FixedExpenseHistoryEntry[]>([]);
  useEffect(() => subscribeFixedExpenseHistory(setFixedExpenseHistory), []);
  const [paymentFeeRates, setPaymentFeeRates] = useState<PaymentFeeRates>({ pix: 0, cartao: 0, debito: 0, dinheiro: 0 });
  useEffect(() => subscribePaymentFeeRates(setPaymentFeeRates), []);
  const [orderCostRates, setOrderCostRates] = useState<OrderCostRates>(DEFAULT_ORDER_COST_RATES);
  useEffect(() => subscribeOrderCostRates(setOrderCostRates), []);
  const [deliveryFeeConfig, setDeliveryFeeConfigState] = useState<DeliveryFeeConfig | null>(null);
  useEffect(() => subscribeDeliveryFeeConfig(setDeliveryFeeConfigState), []);
  // Tabela de taxa por bairro: undefined = ainda não sabemos (o painel não deixa salvar por cima); null = nunca salva.
  const [deliveryZones, setDeliveryZones] = useState<ZonesConfig | null | undefined>(undefined);
  useEffect(() => subscribeDeliveryZones(setDeliveryZones, () => setDeliveryZones(undefined)), []);
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
  useEffect(() => subscribeStockMovements(setStockMovements), []);
  // Impressora USB que já foi liberada antes neste navegador: reconecta sozinha ao abrir o painel (sem abrir o seletor de novo).
  const printerConnRef = useRef<PrinterConnection | null>(null);
  printerConnRef.current = printerConn;
  useEffect(() => {
    if (!printerUsbAllowed) return;
    let cancelled = false;
    const tryReconnect = () => {
      if (printerConnRef.current) return;
      reconnectUsbPrinter()
        .then((conn) => {
          if (!conn || cancelled || printerConnRef.current) return;
          setPrinterConn(conn);
          conn.onDisconnect(() => setPrinterConn((current) => (current === conn ? null : current)));
        })
        .catch(() => undefined);
    };
    tryReconnect();
    // Impressora desligada e ligada de novo (ou o PC acordou): o navegador avisa e a gente reconecta sozinho.
    const stopWatching = watchUsbPrinterAvailable(tryReconnect);
    return () => { cancelled = true; stopWatching(); };
  }, [printerUsbAllowed]);
  const handleConnectPrinter = (connect: () => Promise<PrinterConnection>) => {
    setConnectingPrinter(true);
    connect()
      .then((conn) => {
        setPrinterConn(conn);
        conn.onDisconnect(() => setPrinterConn((current) => (current === conn ? null : current)));
      })
      .catch((error) => setSaveError(`Não foi possível conectar na impressora.\n\nDetalhe do erro: ${error?.message ?? error}`))
      .finally(() => setConnectingPrinter(false));
  };
  const handlePrintOrder = (order: OrderRecord) => {
    if (!printerConn) { setSaveError("Conecta a impressora primeiro (botão \"Conectar impressora\" aqui em cima)."); return; }
    setPrintingOrderId(order.id);
    printOrderReceipt(printerConn, order).catch((error) => setSaveError(`Não foi possível imprimir o Pedido #${order.orderNumber}.\n\nDetalhe do erro: ${error?.message ?? error}`)).finally(() => setPrintingOrderId(null));
  };
  const handlePrintDriverCopy = (order: OrderRecord) => {
    if (!printerConn) { setSaveError("Conecta a impressora primeiro (botão \"Conectar impressora\" aqui em cima)."); return; }
    setPrintingOrderId(order.id);
    printOrderReceipt(printerConn, order, { driverCopy: true }).catch((error) => setSaveError(`Não foi possível imprimir a via do entregador do Pedido #${order.orderNumber}.\n\nDetalhe do erro: ${error?.message ?? error}`)).finally(() => setPrintingOrderId(null));
  };
  const handleToggleAutoPrint = () => {
    setAutoPrint((current) => {
      const next = !current;
      try { localStorage.setItem("sooba_auto_print", next ? "1" : "0"); } catch { /* localStorage indisponível, tudo bem seguir sem salvar */ }
      return next;
    });
  };

  // Som de pedido novo: pode desligar (checkbox) e ajustar o volume
  // (controle deslizante) — fica salvo no navegador desse computador/celular.
  const [soundEnabled, setSoundEnabled] = useState(() => { try { return localStorage.getItem("sooba_sound_enabled") !== "0"; } catch { return true; } });
  const [soundVolume, setSoundVolume] = useState(() => { try { const saved = localStorage.getItem("sooba_sound_volume"); return saved !== null ? Number(saved) : 70; } catch { return 70; } });
  const handleToggleSound = () => {
    setSoundEnabled((current) => {
      const next = !current;
      try { localStorage.setItem("sooba_sound_enabled", next ? "1" : "0"); } catch { /* localStorage indisponível, tudo bem seguir sem salvar */ }
      return next;
    });
  };
  const handleChangeSoundVolume = (value: number) => {
    setSoundVolume(value);
    try { localStorage.setItem("sooba_sound_volume", String(value)); } catch { /* localStorage indisponível, tudo bem seguir sem salvar */ }
  };

  const [emergencyPaused, setEmergencyPausedState] = useState(false);
  const [lastBackupAt, setLastBackupAt] = useState<Date | null>(() => readLastBackup());
  const [pausedSince, setPausedSince] = useState<Date | null>(null);
  const [togglingPause, setTogglingPause] = useState(false);
  useEffect(() => subscribeEmergencyPauseInfo((info) => { setEmergencyPausedState(info.paused); setPausedSince(info.since); }), []);
  // "19:40" se foi hoje, "20/09 19:40" se já vem de outro dia.
  const pausedSinceLabel = pausedSince ? (pausedSince.toDateString() === new Date().toDateString() ? pausedSince.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : pausedSince.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })) : "";
  const handleToggleEmergencyPause = () => {
    const next = !emergencyPaused;
    if (next && !window.confirm("Pausar pedidos agora? O site continua de pé, mas ninguém consegue finalizar pedido até você reativar.")) return;
    setTogglingPause(true);
    setEmergencyPause(next).catch(() => window.alert("Não foi possível atualizar. Tenta de novo.")).finally(() => setTogglingPause(false));
  };

  const [manualOpenInfo, setManualOpenInfo] = useState<ManualOpenInfo>({ open: false, openedAt: null });
  useEffect(() => subscribeManualOpen(setManualOpenInfo), []);
  // Painel que fica aberto o dia todo continua com o código de quando foi carregado: avisa quando sai versão nova
  // (a cada 5 min e quando a aba volta ao foco) em vez de depender de alguém lembrar do Ctrl+F5. A mesma consulta
  // traz a HORA CERTA da internet (cabeçalho Date), pra avisar quando o relógio deste computador está errado.
  const [newVersionReady, setNewVersionReady] = useState(false);
  const [latestBuildId, setLatestBuildId] = useState<string | null>(null);
  const [serverClock, setServerClock] = useState<{ serverMs: number; readAt: number } | null>(null);
  useEffect(() => {
    const current = document.querySelector('meta[name="build-id"]')?.getAttribute("content");
    const check = async () => {
      try {
        const response = await fetch(`${window.location.pathname}?v=${Date.now()}`, { cache: "no-store" });
        const dateHeader = response.headers.get("date");
        // Só o "date": o cache do GitHub Pages já devolve a hora de agora nele, e o "age" é há quanto tempo a cópia está guardada
        // (até 10 min). Somar os dois adiantava a hora certa e fazia o painel acusar um relógio "atrasado" que estava certo.
        if (dateHeader && !Number.isNaN(Date.parse(dateHeader))) setServerClock({ serverMs: Date.parse(dateHeader), readAt: Date.now() });
        const latest = /<meta name="build-id" content="([a-z0-9]+)"/.exec(await response.text())?.[1];
        if (latest) {
          setLatestBuildId(latest);
          if (current && latest !== current) setNewVersionReady(true);
        }
      } catch { /* sem internet agora: tenta de novo na próxima */ }
    };
    check();
    const timer = setInterval(check, 5 * 60 * 1000);
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, []);

  // Reavalia a cada 30s: quando o site fecha no horário oficial (ou passa das 2h da manhã), a abertura antecipada
  // deixa de valer e o botão volta sozinho a "Abrir agora" — mesmo com o painel aberto a noite inteira,
  // pra quem só olha o painel enxergar que o site fechou. Mesma regra do site (storeHours.ts).
  const [, setClockTick] = useState(0);
  useEffect(() => {
    const tick = () => setClockTick((current) => current + 1);
    const timer = setInterval(tick, 30000);
    // Celular/tablet com a tela apagada pausa o setInterval (economia de bateria) — o painel que fica ligado
    // a noite inteira na loja só reavaliava de novo depois de tocar na tela E esperar a próxima batida de
    // 30s, dando a impressão de "site aberto" por mais tempo do que realmente estava. Recheca na hora em
    // que a tela volta a ficar visível ou em foco, em vez de esperar.
    const onVisible = () => { if (document.visibilityState === "visible") tick(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", tick);
    };
  }, []);

  const [manualCloseInfo, setManualCloseInfo] = useState<ManualCloseInfo>({ closed: false, closedAt: null });
  useEffect(() => subscribeManualClose(setManualCloseInfo), []);
  // Ordem do cardápio (ver menuLayout.ts): o dono sobe/desce itens, move item pra outra seção e sobe/desce seções.
  const [menuLayout, setMenuLayout] = useState<MenuLayout | null>(null);
  useEffect(() => subscribeMenuLayout(setMenuLayout, () => setMenuLayout(null)), []);
  const [organizing, setOrganizing] = useState(false);
  const [layoutError, setLayoutError] = useState("");
  const [layoutSaving, setLayoutSaving] = useState(false);
  // Seções novas que o dono cria (ver customSections.ts): criar, renomear e excluir (só vazia).
  const [customSections, setCustomSections] = useState<CustomSection[]>([]);
  // Só libera "Criar seção" depois que a lista salva chegou: criar antes disso gravaria uma lista incompleta por cima das seções que já existem.
  const [customSectionsLoaded, setCustomSectionsLoaded] = useState(false);
  useEffect(() => subscribeCustomSections((list) => { setCustomSections(list); setCustomSectionsLoaded(true); }), []);
  const [sectionFormOpen, setSectionFormOpen] = useState(false);
  const [sectionName, setSectionName] = useState("");
  const [sectionBusy, setSectionBusy] = useState(false);
  const [sectionMsg, setSectionMsg] = useState("");
  const [renamingSectionId, setRenamingSectionId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  // Status + botões do site (ver siteControl.ts): botão principal (abrir/fechar AGORA) e o botão "Hoje não vamos abrir".
  // Atualiza junto com o relógio (clockTick), então o texto e os botões mudam sozinhos na hora de abrir/fechar.
  const [togglingSite, setTogglingSite] = useState(false);
  const siteView = describeSite(new Date(), manualOpenInfo, manualCloseInfo);
  // Registro da ÚLTIMA ordem dada ao site neste aparelho: mostra se o servidor confirmou de verdade. Sem isso, um
  // computador sem conexão com o servidor mostrava o botão "funcionando" (o painel atualiza na hora, mesmo antes de o
  // servidor confirmar) enquanto o site dos clientes continuava como estava.
  const [siteAction, setSiteAction] = useState<ActionLog | null>(null);
  const applySiteWrites = (label: string, writes: SiteWrites, confirmText: string | null) => {
    if (confirmText && !window.confirm(confirmText)) return;
    const at = Date.now();
    setSiteAction({ label, at, state: "pending" });
    setTogglingSite(true);
    // 8 s sem o servidor confirmar: avisa (e solta o botão) em vez de ficar "carregando" pra sempre.
    const slowTimer = setTimeout(() => {
      setSiteAction((current) => (current && current.at === at && current.state === "pending" ? { ...current, state: "slow" } : current));
      setTogglingSite(false);
    }, 8000);
    Promise.all([setManualClose(writes.manualClose), setManualOpen(writes.manualOpen)])
      .then(() => setSiteAction((current) => (current && current.at === at ? { label, at, state: "ok" } : current)))
      .catch((error) => {
        const detail = String((error as { code?: string } | null)?.code ?? (error as Error | null)?.message ?? error);
        setSiteAction((current) => (current && current.at === at ? { label, at, state: "error", detail } : current));
        window.alert("Não foi possível atualizar. Tenta de novo.");
      })
      .finally(() => { clearTimeout(slowTimer); setTogglingSite(false); });
  };
  const handlePrimarySite = () => {
    const now = new Date();
    const view = describeSite(now, manualOpenInfo, manualCloseInfo);
    applySiteWrites(plainLabel(view.primary.label), planSitePress(now, manualOpenInfo, manualCloseInfo), view.primary.confirmText);
  };
  const handleSecondarySite = () => {
    const secondary = describeSite(new Date(), manualOpenInfo, manualCloseInfo).secondary;
    if (!secondary) return;
    applySiteWrites(plainLabel(secondary.label), secondary.kind === "skip" ? planSkipToday() : planCancelSkip(), secondary.confirmText);
  };
  // Conexão deste painel com o servidor (e com a internet) pro diagnóstico.
  const [conn, setConn] = useState<ConnectionState | null>(null);
  const [lastServerOkAt, setLastServerOkAt] = useState<number | null>(null);
  useEffect(() => subscribeConnection((state) => { setConn(state); if (!state.fromCache) setLastServerOkAt(state.at); }), []);
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => { window.removeEventListener("online", goOnline); window.removeEventListener("offline", goOffline); };
  }, []);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [diagCopied, setDiagCopied] = useState(false);

  const [soldOutIds, setSoldOutIds] = useState<Set<string>>(new Set());
  const [togglingItemId, setTogglingItemId] = useState<string | null>(null);
  useEffect(() => subscribeSoldOutItems(setSoldOutIds), []);
  const handleToggleSoldOut = (itemId: string, currentlySoldOut: boolean) => {
    setTogglingItemId(itemId);
    setItemSoldOut(itemId, !currentlySoldOut).catch((error) => setSaveError(`Não foi possível atualizar esse item.\n\nDetalhe do erro: ${error?.message ?? error}`)).finally(() => setTogglingItemId(null));
  };

  // Itens "de fábrica" (menuData.ts) que o admin excluiu do site — não apaga
  // nada do código, só some do cardápio público. Reversível a qualquer hora.
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());
  const [togglingHiddenId, setTogglingHiddenId] = useState<string | null>(null);
  useEffect(() => subscribeHiddenItems(setHiddenIds), []);
  // Itens que o dono deletou de vez (botão "Deletar" embaixo de "Restaurar no site"): somem também desta lista.
  const [deletedIds, setDeletedIds] = useState<Set<string>>(new Set());
  const [deletingId, setDeletingId] = useState<string | null>(null);
  useEffect(() => subscribeDeletedItems(setDeletedIds), []);
  const handleDeleteForever = (itemId: string, itemName: string) => {
    if (!window.confirm(`Deletar "${itemName}" de vez? Ele some do site e também desta lista, e não dá pra restaurar por aqui.`)) return;
    setDeletingId(itemId);
    deleteItemForever(itemId).catch(() => window.alert("Não foi possível deletar esse item. Tenta de novo.")).finally(() => setDeletingId(null));
  };
  const handleToggleHidden = (itemId: string, itemName: string, currentlyHidden: boolean) => {
    if (!currentlyHidden && !window.confirm(`Excluir "${itemName}" do site? Ele some do cardápio pro público, mas fica guardado aqui — dá pra restaurar quando quiser.`)) return;
    setTogglingHiddenId(itemId);
    setItemHidden(itemId, !currentlyHidden).catch(() => window.alert("Não foi possível atualizar esse item. Tenta de novo.")).finally(() => setTogglingHiddenId(null));
  };

  const [togglingSectionId, setTogglingSectionId] = useState<string | null>(null);
  const handleToggleSection = (sectionId: string, itemIds: string[], markSoldOut: boolean) => {
    setTogglingSectionId(sectionId);
    Promise.all(itemIds.map((itemId) => setItemSoldOut(itemId, markSoldOut)))
      .catch(() => window.alert("Não foi possível atualizar todos os itens. Confere um por um."))
      .finally(() => setTogglingSectionId(null));
  };

  const [priceOverrides, setPriceOverrides] = useState<Record<string, number>>({});
  useEffect(() => subscribePriceOverrides(setPriceOverrides), []);
  const [nameOverrides, setNameOverrides] = useState<Record<string, string>>({});
  useEffect(() => subscribeNameOverrides(setNameOverrides), []);
  const [descriptionOverrides, setDescriptionOverrides] = useState<Record<string, string>>({});
  useEffect(() => subscribeDescriptionOverrides(setDescriptionOverrides), []);
  const [photoOverrides, setPhotoOverrides] = useState<Record<string, string>>({});
  useEffect(() => subscribePhotoOverrides(setPhotoOverrides), []);

  // Edição unificada: aperta "Editar" uma vez e mexe em nome, preço,
  // descrição e foto juntos, num formulário só — "Salvar" grava tudo de
  // uma vez (não precisa apertar editar/salvar item por item de novo).
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [expandedRecipeItemId, setExpandedRecipeItemId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState("");
  const [priceDraft, setPriceDraft] = useState("");
  const [descriptionDraft, setDescriptionDraft] = useState("");
  const [photoDraftFile, setPhotoDraftFile] = useState<File | null>(null);
  const [photoDraftPreview, setPhotoDraftPreview] = useState<string | null>(null);
  // "Remover foto": o item fica sem foto nenhuma (grava a foto como vazia). "Restaurar padrão" devolve a foto original.
  const [photoRemoveDraft, setPhotoRemoveDraft] = useState(false);
  const [savingItemId, setSavingItemId] = useState<string | null>(null);
  const startEditItem = (itemId: string, currentName: string, currentPrice: number, currentDescription: string) => {
    setEditingItemId(itemId);
    setNameDraft(currentName);
    setPriceDraft(currentPrice.toFixed(2).replace(".", ","));
    setDescriptionDraft(currentDescription);
    setPhotoDraftFile(null);
    setPhotoDraftPreview(null);
    setPhotoRemoveDraft(false);
  };
  const handlePickPhotoDraft = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setPhotoDraftFile(file);
    setPhotoDraftPreview(URL.createObjectURL(file));
    setPhotoRemoveDraft(false);
  };
  const handleSaveItem = async (itemId: string) => {
    const trimmedName = nameDraft.trim();
    if (!trimmedName) { setSaveError("Digite um nome válido."); return; }
    const parsedPrice = Number(priceDraft.replace(",", "."));
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) { setSaveError("Digite um preço válido."); return; }
    setSavingItemId(itemId);
    try {
      if (photoDraftFile) {
        const { url } = await uploadImageToCloudinary(photoDraftFile);
        await setItemPhoto(itemId, url);
      } else if (photoRemoveDraft) {
        await setItemPhoto(itemId, "");
      }
      await Promise.all([
        setItemName(itemId, trimmedName),
        setItemPrice(itemId, parsedPrice),
        setItemDescription(itemId, descriptionDraft.trim()),
      ]);
      setEditingItemId(null);
    } catch (error: any) {
      setSaveError(`Não foi possível salvar as alterações.\n\nDetalhe do erro: ${error?.code ? `[${error.code}] ` : ""}${error?.message ?? error}`);
    } finally {
      setSavingItemId(null);
    }
  };
  const handleResetItemAll = async (itemId: string) => {
    setSavingItemId(itemId);
    try {
      await Promise.all([clearItemName(itemId), clearItemPrice(itemId), clearItemDescription(itemId), clearItemPhoto(itemId)]);
    } catch (error: any) {
      setSaveError(`Não foi possível restaurar o padrão.\n\nDetalhe do erro: ${error?.code ? `[${error.code}] ` : ""}${error?.message ?? error}`);
    } finally {
      setSavingItemId(null);
    }
  };

  // Itens que o próprio cliente adiciona pelo painel (sabor novo, combinado
  // novo etc.) — somados aos itens "de fábrica" na hora de listar cada seção.
  const [customItems, setCustomItems] = useState<CustomMenuItem[]>([]);
  useEffect(() => subscribeCustomItems(setCustomItems), []);
  // Adicionais do fechamento do pedido (hashi, tarê...): a equipe edita na aba Cardápio. null = ainda carregando.
  const [checkoutExtras, setCheckoutExtras] = useState<CheckoutExtra[] | null>(null);
  useEffect(() => subscribeCheckoutExtras(setCheckoutExtras), []);

  // "Mais pedidos" do site (regra em topItems.ts): este painel conta o que mais saiu nos últimos 30 dias e guarda SÓ a lista de ids
  // (nenhum dado de cliente) num campo público; o site lê e mostra. Roda em qualquer painel aberto, só grava quando a lista MUDA
  // e no máximo a cada 10 minutos, e só depois de uns segundos de tudo carregado (itens excluídos, bebidas criadas pelo dono...).
  const [storedTopIds, setStoredTopIds] = useState<string[] | null>(null);
  const [last30Orders, setLast30Orders] = useState<OrderRecord[] | null>(null);
  const [topSettled, setTopSettled] = useState(false);
  const lastTopWriteAt = useRef(0);
  useEffect(() => subscribeTopItems(setStoredTopIds), []);
  useEffect(() => {
    // Só aceita resposta do SERVIDOR: sem internet a leitura comum devolve lista vazia/parcial do cache e apagaria o "mais pedidos" do
    // site. Se falhar, tenta de novo a cada 1 minuto (até 5 vezes).
    let cancelled = false;
    let retryTimer: number | undefined;
    let attempts = 0;
    const load = () => {
      const now = new Date();
      fetchOrdersBetween(new Date(now.getTime() - TOP_WINDOW_DAYS * 24 * 60 * 60 * 1000), endOfDay(now), { serverOnly: true })
        .then((loaded) => { if (!cancelled) setLast30Orders(loaded); })
        .catch(() => { if (!cancelled && ++attempts < 5) retryTimer = window.setTimeout(load, 60000); });
    };
    load();
    const timer = window.setTimeout(() => setTopSettled(true), 8000);
    return () => { cancelled = true; window.clearTimeout(retryTimer); window.clearTimeout(timer); };
  }, []);
  useEffect(() => {
    if (!topSettled || storedTopIds === null || last30Orders === null || orders === null) return;
    const drinkIds = [...(menuSections.find((section) => section.id === "bebidas")?.items ?? []).map((item) => item.id), ...customItems.filter((item) => item.sectionId === "bebidas").map((item) => item.id)];
    // Hoje/semana/mês vêm ao vivo (`orders`: pedido apagado pelo dono some na hora); a busca dos 30 dias só completa o que é mais antigo.
    const recentStart = recentOrdersStart(new Date());
    const wanted = rankTopItemIds(mergeOrdersById(last30Orders.filter((order) => order.createdAt < recentStart), orders), { now: new Date(), excludeIds: new Set([...drinkIds, ...hiddenIds, ...deletedIds]) });
    if (sameIds(wanted, storedTopIds) || Date.now() - lastTopWriteAt.current < 10 * 60 * 1000) return;
    lastTopWriteAt.current = Date.now();
    saveTopItems(wanted).catch(() => {});
  }, [topSettled, storedTopIds, last30Orders, orders, customItems, hiddenIds, deletedIds]);
  const [removingItemId, setRemovingItemId] = useState<string | null>(null);
  const handleRemoveCustomItem = (item: CustomMenuItem) => {
    if (!window.confirm(`Remover "${item.name}" do cardápio? Essa ação não pode ser desfeita.`)) return;
    setRemovingItemId(item.id);
    removeCustomItem(item.id).catch(() => window.alert("Não foi possível remover esse item. Tenta de novo.")).finally(() => setRemovingItemId(null));
  };

  const [newItemSectionId, setNewItemSectionId] = useState(menuSections[0].id);
  const [newItemName, setNewItemName] = useState("");
  const [newItemDescription, setNewItemDescription] = useState("");
  const [newItemPrice, setNewItemPrice] = useState("");
  const [newItemPhotoFile, setNewItemPhotoFile] = useState<File | null>(null);
  const [newItemPhotoPreview, setNewItemPhotoPreview] = useState<string | null>(null);
  const [addingItem, setAddingItem] = useState(false);
  const handlePickNewItemPhoto = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setNewItemPhotoFile(file);
    setNewItemPhotoPreview(URL.createObjectURL(file));
  };
  const resetNewItemForm = () => {
    setNewItemName("");
    setNewItemDescription("");
    setNewItemPrice("");
    setNewItemPhotoFile(null);
    setNewItemPhotoPreview(null);
  };
  const handleAddItem = () => {
    const name = newItemName.trim();
    const price = Number(newItemPrice.replace(",", "."));
    if (!name) { window.alert("Digite o nome do item."); return; }
    if (!Number.isFinite(price) || price < 0) { window.alert("Digite um preço válido."); return; }
    // A seção escolhida pode ter sido excluída em outro aparelho: nesse caso o item vai pra primeira seção (nunca fica sem seção, invisível).
    const sectionId = [...menuSections, ...customSections].some((section) => section.id === newItemSectionId) ? newItemSectionId : menuSections[0].id;
    setAddingItem(true);
    const create = (image?: string) =>
      addCustomItem({ sectionId, name, description: newItemDescription.trim() || undefined, price, image })
        .then(resetNewItemForm)
        .catch(() => window.alert("Não foi possível adicionar o item. Tenta de novo."))
        .finally(() => setAddingItem(false));
    if (newItemPhotoFile) {
      uploadImageToCloudinary(newItemPhotoFile).then(({ url }) => create(url)).catch(() => { window.alert("Não foi possível enviar a foto. Tenta de novo."); setAddingItem(false); });
    } else {
      create(undefined);
    }
  };

  // Combos da "Promoção do dia" — o admin escolhe nome, preço, foto e em
  // quais dias da semana cada combo aparece no site.
  const [dailyCombos, setDailyCombosState] = useState<DailyCombo[] | null>(null);
  useEffect(() => subscribeDailyCombos(setDailyCombosState), []);
  const [importingCombos, setImportingCombos] = useState(false);
  const handleImportDefaultCombos = () => {
    setImportingCombos(true);
    Promise.all(DEFAULT_DAILY_COMBOS.map((combo) => addDailyCombo(combo)))
      .catch(() => window.alert("Não foi possível importar os combos. Tenta de novo."))
      .finally(() => setImportingCombos(false));
  };
  const [editingComboId, setEditingComboId] = useState<string | null>(null);
  const [comboPriceDraft, setComboPriceDraft] = useState("");
  const [savingComboId, setSavingComboId] = useState<string | null>(null);
  const startEditComboPrice = (combo: DailyCombo) => { setEditingComboId(combo.id); setComboPriceDraft(combo.price.toFixed(2).replace(".", ",")); };
  const handleSaveComboPrice = (comboId: string) => {
    const parsed = Number(comboPriceDraft.replace(",", "."));
    if (!Number.isFinite(parsed) || parsed < 0) { window.alert("Digite um preço válido."); return; }
    setSavingComboId(comboId);
    updateDailyCombo(comboId, { price: parsed }).then(() => setEditingComboId(null)).catch(() => window.alert("Não foi possível salvar o preço. Tenta de novo.")).finally(() => setSavingComboId(null));
  };
  const handleToggleComboDay = (combo: DailyCombo, day: number) => {
    const nextDays = combo.days.includes(day) ? combo.days.filter((d) => d !== day) : [...combo.days, day].sort((a, b) => a - b);
    updateDailyCombo(combo.id, { days: nextDays }).catch(() => window.alert("Não foi possível atualizar os dias desse combo. Tenta de novo."));
  };
  const [uploadingComboPhotoId, setUploadingComboPhotoId] = useState<string | null>(null);
  const handleChangeComboPhoto = (comboId: string) => (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setUploadingComboPhotoId(comboId);
    uploadImageToCloudinary(file)
      .then(({ url }) => updateDailyCombo(comboId, { image: url }))
      .catch(() => window.alert("Não foi possível enviar essa foto. Tenta de novo."))
      .finally(() => setUploadingComboPhotoId(null));
  };
  const [removingComboId, setRemovingComboId] = useState<string | null>(null);
  const handleRemoveCombo = (combo: DailyCombo) => {
    if (!window.confirm(`Remover "${combo.name}" da Promoção do dia? Essa ação não pode ser desfeita.`)) return;
    setRemovingComboId(combo.id);
    removeDailyCombo(combo.id).catch(() => window.alert("Não foi possível remover esse combo. Tenta de novo.")).finally(() => setRemovingComboId(null));
  };
  const [newComboName, setNewComboName] = useState("");
  const [newComboDescription, setNewComboDescription] = useState("");
  const [newComboPrice, setNewComboPrice] = useState("");
  const [newComboDays, setNewComboDays] = useState<number[]>([]);
  const [newComboPhotoFile, setNewComboPhotoFile] = useState<File | null>(null);
  const [newComboPhotoPreview, setNewComboPhotoPreview] = useState<string | null>(null);
  const [addingCombo, setAddingCombo] = useState(false);
  const handlePickNewComboPhoto = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setNewComboPhotoFile(file);
    setNewComboPhotoPreview(URL.createObjectURL(file));
  };
  const toggleNewComboDay = (day: number) => setNewComboDays((current) => (current.includes(day) ? current.filter((d) => d !== day) : [...current, day].sort((a, b) => a - b)));
  const resetNewComboForm = () => {
    setNewComboName("");
    setNewComboDescription("");
    setNewComboPrice("");
    setNewComboDays([]);
    setNewComboPhotoFile(null);
    setNewComboPhotoPreview(null);
  };
  const handleAddCombo = () => {
    const name = newComboName.trim();
    const price = Number(newComboPrice.replace(",", "."));
    if (!name) { window.alert("Digite o nome do combo."); return; }
    if (!Number.isFinite(price) || price < 0) { window.alert("Digite um preço válido."); return; }
    if (newComboDays.length === 0) { window.alert("Escolhe pelo menos um dia da semana pro combo aparecer."); return; }
    setAddingCombo(true);
    const create = (image?: string) =>
      addDailyCombo({ name, description: newComboDescription.trim() || undefined, price, image, days: newComboDays })
        .then(resetNewComboForm)
        .catch(() => window.alert("Não foi possível adicionar o combo. Tenta de novo."))
        .finally(() => setAddingCombo(false));
    if (newComboPhotoFile) {
      uploadImageToCloudinary(newComboPhotoFile).then(({ url }) => create(url)).catch(() => { window.alert("Não foi possível enviar a foto. Tenta de novo."); setAddingCombo(false); });
    } else {
      create(undefined);
    }
  };

  useEffect(() => {
    const unsubscribe = subscribeToRecentOrders(setOrders, () => setError("Não foi possível carregar os pedidos."));
    return unsubscribe;
  }, []);

  // Pedido novo: na primeira carga só "marca como visto" os pedidos que já
  // existiam (não dispara som nem reimprime o dia inteiro ao abrir a
  // página) — só os que chegarem DEPOIS disso tocam o sininho e, se a
  // impressora estiver ligada com a opção marcada, saem impressos sozinhos.
  useEffect(() => {
    if (!orders) return;
    if (seenOrderIdsRef.current === null) {
      seenOrderIdsRef.current = new Set(orders.map((order) => order.id));
      // Varredura única: tenta descontar de novo o estoque de pedidos que já
      // existiam mas nunca tiveram stockDeducted true (ex.: erro de rede numa
      // sessão anterior). Silencioso de propósito — não é um problema novo,
      // é recuperação de algo que já devia ter acontecido. deductStockForOrder
      // é idempotente, então tentar de novo nunca duplica nada. Ignora
      // qualquer pedido que esteja sendo apagado agora, pra não brigar com a
      // devolução de estoque (ver handleDeleteOrder). Limitado a pedidos de
      // HOJE — orders pode conter até um mês de histórico (ver
      // subscribeToRecentOrders), e todo pedido anterior ao deploy dessa
      // feature também está sem stockDeducted; varrer o mês inteiro gravaria
      // ingredientCost: 0 permanentemente num backlog que nunca foi uma falha
      // de verdade. Sequencial (não concorrente) pra não disparar várias
      // transações simultâneas competindo pelos mesmos documentos de
      // ingredients/*.
      const todayStart = startOfDay(new Date());
      const staleOrders = orders.filter((order) => !order.stockDeducted && order.id !== deletingOrderId && order.createdAt >= todayStart);
      (async () => {
        for (const order of staleOrders) {
          await deductStockForOrder(order.id).catch(() => {});
        }
      })();
      return;
    }
    const newOrders = orders.filter((order) => !seenOrderIdsRef.current!.has(order.id));
    if (newOrders.length === 0) return;
    newOrders.forEach((order) => seenOrderIdsRef.current!.add(order.id));
    if (soundEnabled) playNewOrderChime(soundVolume / 100);
    newOrders.forEach((order) => {
      deductStockForOrder(order.id).catch((error) => setSaveError(`Não consegui descontar o estoque do Pedido #${order.orderNumber}.\n\nDetalhe do erro: ${error?.message ?? error}`));
    });
    if (!autoPrint || !printerConn) return;
    newOrders.forEach((order) => {
      printOrderReceipt(printerConn, order).catch((error) => setSaveError(`Não consegui imprimir o Pedido #${order.orderNumber} automaticamente.\n\nDetalhe do erro: ${error?.message ?? error}`));
    });
  }, [orders, autoPrint, printerConn, soundEnabled, soundVolume, deletingOrderId]);

  useEffect(() => {
    const [year, month, day] = pickedDate.split("-").map(Number);
    if (!year || !month || !day) { setPickedLoading(false); return; }
    const picked = new Date(year, month - 1, day);
    const dayStart = startOfDay(picked);
    const dayEnd = endOfDay(picked);
    const monthStart = startOfMonth(picked);
    const monthEnd = endOfMonth(picked);
    const now = new Date();
    const isCurrentMonth = picked.getFullYear() === now.getFullYear() && picked.getMonth() === now.getMonth();
    if (isCurrentMonth && orders) {
      // Mês atual: os pedidos já estão sendo escutados ao vivo — deriva
      // direto daí, sem nova busca, então atualiza sozinho quando chega pedido novo.
      const monthOrders = ordersInRange(orders, monthStart, monthEnd);
      setPickedMonthOrders(monthOrders);
      setPickedDayOrders(monthOrders.filter((order) => order.createdAt >= dayStart && order.createdAt < dayEnd));
      setPickedLoading(false);
      return;
    }
    // Se a data mudar antes da busca terminar, a resposta antiga é descartada (senão ela sobrescreveria o dia novo).
    let cancelled = false;
    setPickedLoading(true);
    fetchOrdersBetween(monthStart, monthEnd)
      .then((monthOrders) => {
        if (cancelled) return;
        setPickedMonthOrders(monthOrders);
        setPickedDayOrders(monthOrders.filter((order) => order.createdAt >= dayStart && order.createdAt < dayEnd));
      })
      .catch(() => { if (!cancelled) setError("Não foi possível buscar essa data."); })
      .finally(() => { if (!cancelled) setPickedLoading(false); });
    return () => { cancelled = true; };
  }, [pickedDate, orders]);

  if (error) return <div className="grid min-h-screen place-items-center bg-[#100d0c] px-5 text-center text-white/70">{error}</div>;

  const manualOrderProps = manualOrderAllowed ? { customItems, dailyCombos, soldOutIds, hiddenIds, priceOverrides, nameOverrides, deliveryFeeConfig, menuLayout, customSections, zones: deliveryZones ?? null } : null;

  const handleForgotKitchenPin = () => {
    resetKitchenLock();
    setKitchenLocked(false);
    signOut(auth);
  };

  if (kitchenLocked && kitchenAllowed) {
    return (
      <div className="min-h-screen bg-[#100d0c] px-5 py-6 text-white sm:px-8">
        <div className="mx-auto max-w-3xl">
          {newVersionReady && (
            <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-400/40 bg-sky-500/10 px-4 py-3">
              <p className="text-sm font-bold text-sky-200">🔄 Tem uma versão nova do painel.</p>
              <button type="button" onClick={() => window.location.reload()} className="rounded-full bg-sky-500 px-4 py-2 text-xs font-bold text-white">Recarregar</button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
            <span className="text-xs font-extrabold uppercase tracking-[.18em] text-[#ff7c50]">Sooba · Cozinha</span>
            <label className="ml-auto inline-flex items-center gap-1.5 text-[11px] font-bold text-white/70">
              <input type="checkbox" checked={soundEnabled} onChange={handleToggleSound} className="h-3.5 w-3.5" />
              🔔 Som de pedido novo
            </label>
            <label className={`inline-flex items-center gap-1.5 text-[11px] font-bold ${soundEnabled ? "text-white/70" : "text-white/30"}`}>
              Volume
              <input type="range" min={0} max={100} step={5} value={soundVolume} disabled={!soundEnabled} onChange={(e) => handleChangeSoundVolume(Number(e.target.value))} className="h-1.5 w-24 accent-[#ff5a19] disabled:opacity-40" />
              <button type="button" onClick={() => { if (soundEnabled) playNewOrderChime(soundVolume / 100); }} disabled={!soundEnabled} title="Testar som" className="rounded-full border border-white/15 px-2 py-0.5 text-[10px] font-bold text-white/70 transition hover:border-white/35 hover:text-white disabled:cursor-not-allowed disabled:opacity-40">▶ Testar</button>
            </label>
          </div>
          <KitchenWorkspace kitchen={{ orders, locked: true, onLockChange: setKitchenLocked, onForgotPin: handleForgotKitchenPin, ordersTimedOut }} manualOrder={manualOrderProps} />
        </div>
      </div>
    );
  }

  // Cardápio do painel já na ordem escolhida (itens de fábrica + os que o admin adicionou, mesmo os excluídos do site).
  const allMenuSections = [...menuSections, ...customSections.map(toMenuSection)];
  const newItemSectionShown = allMenuSections.some((section) => section.id === newItemSectionId) ? newItemSectionId : menuSections[0].id;
  const arrangedMenuSections = arrangeSections(allMenuSections.map((section) => ({ ...section, items: [...section.items, ...customItems.filter((item) => item.sectionId === section.id)].filter((item) => !deletedIds.has(item.id)) })), menuLayout);
  const currentLayout = snapshotLayout(arrangedMenuSections);
  const applyLayout = (next: MenuLayout) => {
    if (next === currentLayout) return;
    setLayoutError("");
    setLayoutSaving(true);
    saveMenuLayout(next).catch(() => setLayoutError("Não consegui salvar a ordem. Confira a internet e tente de novo.")).finally(() => setLayoutSaving(false));
  };
  const handleMoveItem = (sectionId: string, itemId: string, delta: -1 | 1) => applyLayout(moveItemInSection(currentLayout, sectionId, itemId, delta));
  const handleMoveItemToSection = (itemId: string, toSectionId: string) => applyLayout(moveItemToSection(currentLayout, itemId, toSectionId));
  const handleMoveSection = (sectionId: string, delta: -1 | 1) => applyLayout(moveSection(currentLayout, sectionId, delta));
  const handleResetLayout = () => {
    if (!window.confirm("Voltar o cardápio pra ordem de fábrica? Os itens e as seções voltam pros lugares de antes. Dá pra organizar de novo depois.")) return;
    setLayoutError("");
    setLayoutSaving(true);
    resetMenuLayout().catch(() => setLayoutError("Não consegui voltar a ordem. Confira a internet e tente de novo.")).finally(() => setLayoutSaving(false));
  };
  // Seções novas: o nome não pode repetir o de nenhuma outra (de fábrica ou criada pelo dono).
  const otherSectionNames = (exceptId?: string) => allMenuSections.filter((section) => section.id !== exceptId).flatMap((section) => [section.eyebrow, section.title]);
  const persistSections = async (next: CustomSection[], okMessage: string): Promise<boolean> => {
    setSectionBusy(true);
    setSectionMsg("");
    try {
      await saveCustomSections(next);
      setSectionMsg(okMessage);
      return true;
    } catch {
      setSectionMsg("Não consegui salvar. Confira a internet e tente de novo.");
      return false;
    } finally {
      setSectionBusy(false);
    }
  };
  const handleCreateSection = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!customSectionsLoaded) { setSectionMsg("Espera um instante: ainda estou carregando as seções que já existem."); return; }
    const name = normalizeSectionName(sectionName);
    const problem = validateSectionName(name, otherSectionNames());
    if (problem) { setSectionMsg(problem); return; }
    if (customSections.length >= MAX_CUSTOM_SECTIONS) { setSectionMsg(`Dá pra criar até ${MAX_CUSTOM_SECTIONS} seções novas.`); return; }
    const id = newSectionId(name, allMenuSections.map((section) => section.id));
    if (await persistSections(addSection(customSections, { id, name }), `✓ Seção "${name}" criada. Ela só aparece no site depois que tiver um item: adicione um item nela no formulário "Adicionar item", ou use ↕ Organizar pra mover itens pra cá.`)) {
      setSectionName("");
      setSectionFormOpen(false);
      setNewItemSectionId(id);
    }
  };
  const handleRenameSection = async (id: string) => {
    const name = normalizeSectionName(renameDraft);
    const problem = validateSectionName(name, otherSectionNames(id));
    if (problem) { setSectionMsg(problem); return; }
    if (await persistSections(renameSection(customSections, id, name), `✓ Seção renomeada pra "${name}".`)) setRenamingSectionId(null);
  };
  const handleDeleteSection = async (id: string) => {
    const section = arrangedMenuSections.find((candidate) => candidate.id === id);
    if (!section) return;
    const blocker = sectionDeleteBlocker(section.items.length, customItems.filter((item) => item.sectionId === id).length);
    if (blocker) { setSectionMsg(blocker); return; }
    if (!window.confirm(`Excluir a seção "${section.eyebrow}"? Ela está vazia, então nenhum item some.`)) return;
    if ((await persistSections(removeSection(customSections, id), `✓ Seção "${section.eyebrow}" excluída.`)) && newItemSectionId === id) setNewItemSectionId(menuSections[0].id);
  };

  const now = new Date();
  const todayOrders = orders ? ordersInRange(orders, startOfDay(now)) : [];
  const weekOrders = orders ? ordersInRange(orders, startOfWeek(now)) : [];
  const monthOrders = orders ? ordersInRange(orders, startOfMonth(now)) : [];
  const itemCatalog = [
    ...[...menuSections.flatMap((section) => section.items), ...customItems].map((item) => ({ id: item.id, name: nameOverrides[item.id] ?? item.name, price: priceOverrides[item.id] ?? item.price, hidden: hiddenIds.has(item.id) })),
    ...addonSections.flatMap((section) => section.items).map((item) => ({ id: item.id, name: item.name, price: item.price })),
    ...(dailyCombos ?? []).map((combo) => ({ id: combo.id, name: combo.name, price: combo.price })),
  ];
  const monthPurchasesTotal = ingredientPurchases.filter((purchase) => purchase.createdAt >= startOfMonth(now)).reduce((total, purchase) => total + purchase.totalCost, 0);
  // O gráfico e o Top 5 aqui embaixo (dentro de "Rever outra data") seguem o
  // mês escolhido no calendário, não a semana atual — assim dá pra comparar
  // qualquer mês passado, não só hoje.
  const weekdayChart = revenueByWeekday(pickedMonthOrders ?? []);
  const maxWeekdayValue = Math.max(1, ...weekdayChart.map((bucket) => bucket.total));

  const pickedDateObj = (() => {
    const [year, month, day] = pickedDate.split("-").map(Number);
    return new Date(year, (month || 1) - 1, day || 1);
  })();

  // O ranking "Top 5" acompanha o mês inteiro quando o usuário está em "Hoje"
  // ou "Mês passado" (visão de resumo), mas quando ele escolhe um dia
  // específico no calendário, mostra o ranking só daquele dia — é o que
  // faz sentido pra ver o que vendeu mais NAQUELE dia.
  const lastMonthPresetDate = (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d; })();
  const isTodayPicked = pickedDateObj.toDateString() === now.toDateString();
  const isLastMonthPresetPicked = pickedDateObj.getFullYear() === lastMonthPresetDate.getFullYear() && pickedDateObj.getMonth() === lastMonthPresetDate.getMonth() && pickedDateObj.getDate() === 1;
  const showDayTop5 = !isTodayPicked && !isLastMonthPresetPicked;
  const pickedTop5 = bestSellers((showDayTop5 ? pickedDayOrders : pickedMonthOrders) ?? [], 5);

  const ordersLoadingNotice = (
    <div className="mt-10 rounded-2xl border border-white/10 bg-[#171211] p-6 text-center">
      {ordersTimedOut ? (
        <>
          <p className="text-sm font-bold text-amber-300">Isso está demorando mais que o normal pra carregar os pedidos.</p>
          <p className="mt-1.5 text-sm text-white/50">Pode ser a conexão. Tenta recarregar a página.</p>
          <button type="button" onClick={() => window.location.reload()} className="mt-4 rounded-full bg-[#ff5a19] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#ff6a2e]">Recarregar</button>
        </>
      ) : (
        <p className="text-sm text-white/60">Carregando pedidos…</p>
      )}
    </div>
  );

  const page = (
    <div className="min-h-screen bg-[#100d0c] px-5 py-8 text-white sm:px-8">
      {newVersionReady && <div role="status" className="mx-auto mb-5 flex max-w-5xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-400/40 bg-sky-500/10 px-4 py-3"><p className="text-sm font-bold text-sky-200">🔄 Tem uma versão nova do painel. Atualize pra usar as melhorias.</p><button type="button" onClick={() => window.location.reload()} className="rounded-full bg-sky-500 px-4 py-2 text-xs font-bold text-white transition hover:bg-sky-400">Atualizar agora</button></div>}
      {saveError && <div className={`sticky ${sidebarOn ? "top-[68px] lg:top-3" : "top-3"} z-50 mx-auto mb-5 max-w-5xl rounded-2xl border border-red-400/40 bg-[#2a1210] p-4 shadow-lg`}><div className="flex items-start justify-between gap-3"><p className="whitespace-pre-line text-sm font-bold text-red-300">⚠️ {saveError}</p><button type="button" onClick={() => setSaveError(null)} className="shrink-0 rounded-full border border-white/15 px-3 py-1 text-xs font-bold text-white/70 hover:border-white/35 hover:text-white">Fechar</button></div></div>}
      <div className="mx-auto max-w-5xl">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 max-w-full">
            <p className="text-xs font-bold uppercase tracking-[.18em] text-[#ff7c50]">Sooba · Painel</p>
            <h1 className="mt-1 font-display text-2xl font-extrabold tracking-[-.045em] [overflow-wrap:anywhere] sm:text-3xl">Olá, {user.email}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={handleToggleEmergencyPause} disabled={togglingPause} title="Emergência (cozinha lotou, faltou algo)? Pausa o envio de pedido no site na hora, sem mexer no horário oficial." className={`rounded-full border px-3.5 py-2 text-xs font-bold transition disabled:cursor-wait disabled:opacity-50 ${emergencyPaused ? "border-red-400/60 bg-red-500 text-white" : "border-white/15 text-white/70 hover:border-white/35 hover:text-white"}`}>
              {togglingPause ? "…" : emergencyPaused ? `⏸️ Pausado${pausedSinceLabel ? ` desde ${pausedSinceLabel}` : ""} — reativar` : "⏸️ Pausar pedidos"}
            </button>
            {siteView.secondary && <button type="button" onClick={handleSecondarySite} disabled={togglingSite} title={siteView.secondary.hint} className={`rounded-full border px-3.5 py-2 text-xs font-bold transition disabled:cursor-wait disabled:opacity-50 ${siteView.secondary.kind === "cancelSkip" ? "border-red-400/60 bg-red-500 text-white" : "border-white/15 text-white/70 hover:border-white/35 hover:text-white"}`}>{togglingSite ? "…" : siteView.secondary.label}</button>}
            <button type="button" onClick={() => signOut(auth)} className="rounded-full border border-white/15 px-4 py-2 text-xs font-bold text-white/70 transition hover:border-white/35 hover:text-white">Sair</button>
          </div>
        </div>

        {(() => {
          // Pedidos pausados: o site está de pé mas ninguém consegue finalizar — não pode aparecer como "aberto e recebendo".
          const pausedOpen = emergencyPaused && siteView.open;
          const tone = pausedOpen ? "border-amber-400/40 bg-amber-500/10" : siteView.open ? "border-emerald-400/30 bg-emerald-500/10" : "border-red-400/30 bg-red-500/10";
          const headColor = pausedOpen ? "text-amber-300" : siteView.open ? "text-emerald-300" : "text-red-300";
          return (
            <div className={`mt-5 flex flex-wrap items-center justify-between gap-x-8 gap-y-4 rounded-2xl border px-5 py-4 sm:px-6 ${tone}`}>
              <div className="min-w-0 flex-1 basis-72">
                <p className={`text-xl font-extrabold tracking-wide sm:text-2xl ${headColor}`}>{pausedOpen ? "⏸️ SITE ABERTO, MAS PEDIDOS PAUSADOS · não recebe pedidos" : siteView.headline}</p>
                <p className="mt-1 text-sm leading-relaxed text-white/70">{pausedOpen ? 'Ninguém consegue finalizar pedido até você reativar (botão "Pausado — reativar", no topo). ' : ""}{siteView.detail}</p>
              </div>
              <div className="flex w-full shrink-0 flex-col gap-1.5 sm:w-80">
                <button type="button" onClick={handlePrimarySite} disabled={togglingSite} className={`min-h-[52px] w-full rounded-full px-6 py-3 text-sm font-bold transition disabled:cursor-wait disabled:opacity-50 ${siteView.open ? "border border-red-400/60 text-red-200 hover:bg-red-500/15" : "bg-emerald-500 text-white hover:bg-emerald-400"}`}>{togglingSite ? "…" : siteView.primary.label}</button>
                <p className="px-2 text-center text-[11px] leading-snug text-white/55">{siteView.primary.hint}</p>
              </div>
            </div>
          );
        })()}
        {(() => {
          // Avisos que explicam por que ESTE aparelho pode estar diferente do celular de outra pessoa (relógio/fuso, internet, servidor, ordem não confirmada).
          const nowMs = Date.now();
          const deviceOffset = new Date().getTimezoneOffset();
          const serverMsNow = serverClock ? nowMs - (serverClock.readAt - serverClock.serverMs) : null;
          const connection = connectionNotice({ online, conn, lastOkAt: lastServerOkAt }, nowMs);
          const action = actionNotice(siteAction, nowMs);
          const notices: Notice[] = [...clockIssues(nowMs, deviceOffset, serverMsNow).map((text): Notice => ({ tone: "error", text: `⏰ ${text}` })), ...(connection ? [connection] : []), ...(action ? [action] : [])];
          const toneClass = { ok: "border-emerald-400/30 bg-emerald-500/10 text-emerald-200", info: "border-sky-400/30 bg-sky-500/10 text-sky-200", warn: "border-amber-400/40 bg-amber-500/10 text-amber-200", error: "border-red-400/50 bg-red-500/10 text-red-200" };
          const since = (date: Date | null) => (date ? ` (desde ${storeClock(date.getTime())})` : "");
          const diagText = showDiagnostics
            ? buildDiagnosticText({
                buildId: document.querySelector('meta[name="build-id"]')?.getAttribute("content") ?? null,
                latestBuildId,
                nowMs,
                deviceOffsetMinutes: deviceOffset,
                timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                serverMs: serverMsNow,
                online,
                conn,
                lastOkAt: lastServerOkAt,
                email: user.email ?? "?",
                userAgent: navigator.userAgent,
                siteState: `${siteView.headline} · ${siteView.detail}`,
                flags: `abrir=${manualOpenInfo.open ? "ligada" + since(manualOpenInfo.openedAt) : "desligada"} · fechar=${manualCloseInfo.closed ? "ligada" + since(manualCloseInfo.closedAt) : "desligada"}`,
                action: siteAction,
              })
            : "";
          const copyDiagnostics = async () => {
            try { await navigator.clipboard.writeText(diagText); setDiagCopied(true); setTimeout(() => setDiagCopied(false), 2500); } catch { window.alert("Não consegui copiar sozinho. Selecione o texto e use Ctrl + C."); }
          };
          return (
            <>
              {notices.length > 0 && <div className="mt-3 space-y-2" aria-live="polite">{notices.map((notice, index) => <p key={index} className={`rounded-xl border px-4 py-2.5 text-xs font-semibold leading-relaxed ${toneClass[notice.tone]}`}>{notice.text}</p>)}</div>}
              <div className="mt-2 text-right"><button type="button" onClick={() => setShowDiagnostics((value) => !value)} className="text-[11px] font-semibold text-white/40 transition hover:text-white/70">ℹ️ Diagnóstico</button></div>
              {showDiagnostics && (
                <div className="mt-2 rounded-2xl border border-white/10 bg-[#171211] p-4">
                  <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-white/75">{diagText}</pre>
                  <button type="button" onClick={copyDiagnostics} className="mt-3 rounded-full border border-white/20 px-4 py-2 text-xs font-bold text-white/80 transition hover:bg-white/10">{diagCopied ? "✓ Copiado" : "Copiar pra mandar"}</button>
                </div>
              )}
            </>
          );
        })()}
        {emergencyPaused && <div role="alert" className="mt-5 rounded-2xl border border-red-400/50 bg-red-500/10 px-4 py-3 text-sm font-bold text-red-200">⏸️ O site está PAUSADO{pausedSinceLabel ? ` desde ${pausedSinceLabel}` : ""} — ninguém consegue finalizar pedido. Clique em "Pausado — reativar" (no topo) pra voltar a receber.</div>}

        {!sidebarOn && <div className="mt-6 flex gap-1.5 overflow-x-auto rounded-full border border-white/10 bg-[#171211] p-1.5">
          {ADMIN_TABS.filter((tab) => !DEVELOPER_TAB_IDS.includes(tab.id) || isDeveloper).map((tab) => (
            <button key={tab.id} type="button" onClick={() => setActiveTab(tab.id)} className={`shrink-0 rounded-full px-4 py-2 text-xs font-bold transition ${activeTab === tab.id ? "bg-[#ff5a19] text-white" : "text-white/55 hover:text-white"}`}>
              {tab.id === "backup" && isBackupOverdue(lastBackupAt, new Date()) ? "Backup ⚠️" : tab.label}
            </button>
          ))}
        </div>}

        {activeTab === "visao" && (orders ? <>
        <PeriodSection title="Hoje" orders={todayOrders} />
        <PeriodSection title="Essa semana" orders={weekOrders} />
        <PeriodSection title="Esse mês" orders={monthOrders} monthLabel={now.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })} />

        <div className="mt-10 rounded-2xl border border-[#ff5a19]/25 bg-[#171211] p-6">
          <p className="text-xs font-bold uppercase tracking-[.18em] text-[#ff7c50]">Rever outra data</p>
          <h2 className="mt-1 font-display text-xl font-extrabold tracking-[-.03em]">Pesquisar dia, mês e ano</h2>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <input type="date" value={pickedDate} onChange={(e) => setPickedDate(e.target.value)} max={toDateInputValue(new Date())} className="rounded-xl border border-white/15 bg-white/[0.06] px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#ff6b32]" />
            <button type="button" onClick={() => setPickedDate(toDateInputValue(new Date()))} className="rounded-full border border-white/15 px-3.5 py-2.5 text-xs font-bold text-white/70 transition hover:border-white/35 hover:text-white">Hoje</button>
            <button type="button" onClick={() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); setPickedDate(toDateInputValue(d)); }} className="rounded-full border border-white/15 px-3.5 py-2.5 text-xs font-bold text-white/70 transition hover:border-white/35 hover:text-white">Mês passado</button>
          </div>
          {pickedLoading ? (
            <p className="mt-4 text-sm text-white/50">Buscando…</p>
          ) : pickedDayOrders && pickedMonthOrders ? (
            <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="min-w-0 rounded-xl border border-white/10 bg-white/[0.03] p-4">
                <p className="text-[10px] font-bold uppercase tracking-[.14em] text-white/45">{pickedDateObj.toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" })}</p>
                <p className="mt-2 font-display text-2xl font-extrabold">{formatTotal(sumRevenue(pickedDayOrders))}</p>
                <p className="mt-1 text-xs text-white/55"><strong className="text-white">{pickedDayOrders.length}</strong> pedido{pickedDayOrders.length === 1 ? "" : "s"} nesse dia</p>
              </div>
              <div className="min-w-0 rounded-xl border border-white/10 bg-white/[0.03] p-4">
                <p className="text-[10px] font-bold uppercase tracking-[.14em] text-white/45">{pickedDateObj.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })} (mês inteiro)</p>
                <p className="mt-2 font-display text-2xl font-extrabold">{formatTotal(sumRevenue(pickedMonthOrders))}</p>
                <p className="mt-1 text-xs text-white/55"><strong className="text-white">{pickedMonthOrders.length}</strong> pedido{pickedMonthOrders.length === 1 ? "" : "s"} nesse mês</p>
              </div>
              <div className="min-w-0 rounded-xl border border-white/10 bg-white/[0.03] p-4 md:col-span-2">
                <p className="text-[10px] font-bold uppercase tracking-[.14em] text-white/45">
                  {showDayTop5
                    ? `Top 5 mais vendidos em ${pickedDateObj.toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" })}`
                    : `Top 5 mais vendidos em ${pickedDateObj.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}`}
                </p>
                {pickedTop5.length === 0 ? (
                  <p className="mt-3 text-sm text-white/50">{showDayTop5 ? "Sem pedidos nesse dia." : "Sem pedidos nesse mês."}</p>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {pickedTop5.map((item, index) => (
                      <div key={item.name} className="flex items-center gap-3">
                        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#ff5a19]/15 text-xs font-extrabold text-[#ff875c]">{index + 1}º</span>
                        <span className="min-w-0 flex-1 truncate text-sm font-bold">{item.name}</span>
                        <span className="shrink-0 text-xs text-white/55">{item.quantity}x</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}

          <div className="mt-5 flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-3">
            {printerConn ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1.5 text-[11px] font-bold text-emerald-300">🖨️ Impressora conectada{printerConn.name ? `: ${printerConn.name}` : ""}</span>
            ) : (
              <>
                <button type="button" onClick={() => handleConnectPrinter(connectPrinter)} disabled={connectingPrinter} className="rounded-full border border-white/15 px-3.5 py-1.5 text-[11px] font-bold text-white/70 transition hover:border-white/35 hover:text-white disabled:cursor-wait disabled:opacity-50">
                  {connectingPrinter ? "Conectando…" : "🖨️ Conectar impressora"}
                </button>
                {printerUsbAllowed && (
                  <button type="button" onClick={() => handleConnectPrinter(connectUsbPrinter)} disabled={connectingPrinter} className="rounded-full border border-white/15 px-3.5 py-1.5 text-[11px] font-bold text-white/70 transition hover:border-white/35 hover:text-white disabled:cursor-wait disabled:opacity-50">
                    {connectingPrinter ? "Conectando…" : "🔌 Conectar impressora USB"}
                  </button>
                )}
              </>
            )}
            <label className={`inline-flex items-center gap-1.5 text-[11px] font-bold ${printerConn ? "text-white/70" : "text-white/30"}`}>
              <input type="checkbox" checked={autoPrint} onChange={handleToggleAutoPrint} disabled={!printerConn} className="h-3.5 w-3.5" />
              Imprimir pedidos novos automaticamente
            </label>
            <span className="hidden h-4 w-px bg-white/15 sm:block" />
            <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-white/70">
              <input type="checkbox" checked={soundEnabled} onChange={handleToggleSound} className="h-3.5 w-3.5" />
              🔔 Som de pedido novo
            </label>
            <label className={`inline-flex items-center gap-1.5 text-[11px] font-bold ${soundEnabled ? "text-white/70" : "text-white/30"}`}>
              Volume
              <input type="range" min={0} max={100} step={5} value={soundVolume} disabled={!soundEnabled} onChange={(e) => handleChangeSoundVolume(Number(e.target.value))} className="h-1.5 w-24 accent-[#ff5a19] disabled:opacity-40" />
              <button type="button" onClick={() => { if (soundEnabled) playNewOrderChime(soundVolume / 100); }} disabled={!soundEnabled} title="Testar som" className="rounded-full border border-white/15 px-2 py-0.5 text-[10px] font-bold text-white/70 transition hover:border-white/35 hover:text-white disabled:cursor-not-allowed disabled:opacity-40">▶ Testar</button>
            </label>
          </div>

          {!pickedLoading && pickedDayOrders && pickedDayOrders.length > 0 && (() => {
            const duplicateSuspects = findDuplicateSuspects(pickedDayOrders);
            return (
              <div ref={orderListRef} className={isOrderListFullscreen ? "mt-5 bg-[#100d0c] p-6" : "mt-5"}>
                <div className="flex items-center justify-between gap-3">
                  <p className={`font-bold uppercase tracking-[.14em] text-white/45 ${isOrderListFullscreen ? "text-sm" : "text-[10px]"}`}>Pedidos desse dia ({pickedDayOrders.length})</p>
                  <button type="button" onClick={toggleOrderListFullscreen} className="shrink-0 rounded-full border border-white/15 px-3 py-1.5 text-[10px] font-bold text-white/70 transition hover:border-white/35 hover:text-white">
                    {isOrderListFullscreen ? "✕ Sair da tela cheia" : "⛶ Tela cheia"}
                  </button>
                </div>
                <div className={`mt-2 space-y-2 overflow-y-auto rounded-xl border border-white/10 bg-white/[0.03] p-3 ${isOrderListFullscreen ? "max-h-[calc(100vh-110px)]" : "max-h-96"}`}>
                  {[...pickedDayOrders]
                    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
                    .map((order) => {
                      const isSuspect = duplicateSuspects.has(order.id);
                      return (
                        <div key={order.id} className={`rounded-lg border p-3 ${isSuspect ? "border-amber-400/50 bg-amber-400/[0.06]" : "border-white/10 bg-[#171211]"}`}>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className={`flex items-center gap-2 font-bold text-white ${isOrderListFullscreen ? "text-lg" : "text-sm"}`}>
                              Pedido #{order.orderNumber}
                              {isSuspect && <span className="rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-300">⚠️ Possível duplicado</span>}
                            </span>
                            <div className="flex flex-wrap items-center justify-end gap-2">
                              <span className={`text-white/45 ${isOrderListFullscreen ? "text-sm" : "text-xs"}`}>{order.createdAt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>
                              {printerConn && <button type="button" onClick={() => handlePrintOrder(order)} disabled={printingOrderId === order.id} aria-label={`Imprimir Pedido #${order.orderNumber}`} className="rounded-full border border-white/15 px-2 py-1 text-[10px] font-bold text-white/70 transition hover:border-white/35 hover:text-white disabled:cursor-wait disabled:opacity-50">
                                {printingOrderId === order.id ? "Imprimindo…" : "🖨️ Imprimir"}
                              </button>}
                              {printerConn && driverCopyAllowed && order.deliveryType === "entrega" && <button type="button" onClick={() => handlePrintDriverCopy(order)} disabled={printingOrderId === order.id} aria-label={`Imprimir via do entregador do Pedido #${order.orderNumber}`} className="rounded-full border border-white/15 px-2 py-1 text-[10px] font-bold text-white/70 transition hover:border-white/35 hover:text-white disabled:cursor-wait disabled:opacity-50">
                                {printingOrderId === order.id ? "Imprimindo…" : "🛵 Via do entregador"}
                              </button>}
                              <button type="button" onClick={() => handleDeleteOrder(order)} disabled={deletingOrderId === order.id} aria-label={`Apagar Pedido #${order.orderNumber}`} className="rounded-full border border-red-400/30 px-2 py-1 text-[10px] font-bold text-red-300 transition hover:border-red-400/60 hover:bg-red-400/10 disabled:cursor-wait disabled:opacity-50">
                                {deletingOrderId === order.id ? "Apagando…" : "🗑 Apagar"}
                              </button>
                            </div>
                          </div>
                          {(order.customerName || order.customerPhone) && <p className={`mt-1 font-semibold text-white/60 ${isOrderListFullscreen ? "text-sm" : "text-xs"}`}>👤 {order.customerName}{order.customerName && order.customerPhone ? " · " : ""}{order.customerPhone}</p>}
                          {order.deliveryType === "entrega" && (() => {
                            const location = order.location.trim();
                            const textClass = `mt-1 font-semibold text-white/60 ${isOrderListFullscreen ? "text-sm" : "text-xs"}`;
                            return <p className={textClass}>🛵 Entrega{location ? `: ${location}` : ""}</p>;
                          })()}
                          {order.deliveryType === "retirada" && <p className={`mt-1 font-semibold text-white/60 ${isOrderListFullscreen ? "text-sm" : "text-xs"}`}>🏪 Retirada no local</p>}
                          {order.paymentMethod && <p className={`mt-1 font-semibold text-white/60 ${isOrderListFullscreen ? "text-sm" : "text-xs"}`}>💳 Pagamento: {PAYMENT_METHOD_LABELS[order.paymentMethod] ?? order.paymentMethod}</p>}
                          {order.notes.trim() && <p className={`mt-1 font-bold text-[#ff875c] ${isOrderListFullscreen ? "text-sm" : "text-xs"}`}>📝 Observação: {order.notes.trim()}</p>}
                          <div className="mt-2 space-y-1">
                            {order.items.map((item) => (
                              <div key={item.id} className={`flex items-center justify-between text-white/65 ${isOrderListFullscreen ? "text-sm" : "text-xs"}`}>
                                <span>{item.quantity}x {item.name}</span>
                                <span>{formatTotal(item.lineTotal)}</span>
                              </div>
                            ))}
                          </div>
                          <div className={`mt-2 flex items-center justify-between border-t border-white/10 pt-2 font-bold text-[#ff875c] ${isOrderListFullscreen ? "text-base" : "text-sm"}`}>
                            <span>Total</span>
                            <span>{formatTotal(order.total)}</span>
                          </div>
                        </div>
                      );
                    })}
                </div>
                {duplicateSuspects.size > 0 && <p className="mt-2 text-[11px] leading-relaxed text-amber-300/80">⚠️ Os pedidos marcados têm os mesmos itens e foram feitos com poucos minutos de diferença — confirme com o cliente pelo WhatsApp antes de preparar os dois, pode ser o mesmo pedido tentado de novo.</p>}
              </div>
            );
          })()}

          <div className="mt-6 border-t border-white/10 pt-5">
            <p className="text-[10px] font-bold uppercase tracking-[.14em] text-white/45">{pickedDateObj.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}</p>
            <h3 className="mt-1 text-sm font-bold text-white">Qual dia da semana vendeu mais</h3>
            <div className="mt-5 flex justify-between gap-2 sm:gap-3" style={{ height: "140px" }}>
              {weekdayChart.map((bucket) => (
                <div key={bucket.label} className="flex flex-1 flex-col items-center gap-2">
                  <div className="flex w-full flex-1 items-end justify-center">
                    <div className="w-full max-w-9 rounded-t-md bg-[#ff5a19]" style={{ height: `${Math.max(4, (bucket.total / maxWeekdayValue) * 100)}%` }} title={formatTotal(bucket.total)} />
                  </div>
                  <span className="text-center text-[9px] font-bold uppercase leading-tight text-white/45">{bucket.label.slice(0, 3)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        </> : ordersLoadingNotice)}

        {activeTab === "cozinha" && kitchenAllowed && <KitchenWorkspace kitchen={{ orders, locked: false, onLockChange: setKitchenLocked, onForgotPin: handleForgotKitchenPin, ordersTimedOut }} manualOrder={manualOrderProps} />}

        {activeTab === "backup" && isDeveloper && <BackupPanel lastBackupAt={lastBackupAt} loadBackup={fetchBackup} loadOrders={fetchOrders} onBackupDone={setLastBackupAt} />}

        {activeTab === "importar" && isDeveloper && <ImportPanel ingredients={ingredients} recipes={recipes} catalog={itemCatalog} onAddIngredient={addIngredient} onSetReferenceCost={setIngredientReferenceCost} onSetRecipe={setRecipe} />}

        {activeTab === "entregas" && deliveryZonesAllowed && (
          <div className="mt-6">
            <p className="text-xs leading-relaxed text-white/50">A taxa por km antiga continua em Cardápio &gt; Taxa de entrega e deixa de valer no site quando a taxa por bairro estiver ligada.</p>
            <DeliveryZonesPanel config={deliveryZones} onSave={saveDeliveryZones} />
          </div>
        )}

        {activeTab === "tutoriais" && tutorialsAllowed && <TutorialsPanel />}

        {activeTab === "estoque" && (
          <div className="space-y-8">
            <IngredientsPanel ingredients={ingredients} ingredientPurchases={ingredientPurchases} recipes={recipes} onRenameIngredient={renameIngredient} onAddIngredient={addIngredient} onRegisterPurchase={registerPurchase} onAdjustStock={adjustStock} onSetMinStock={setMinStock} onSetCategory={setIngredientCategory} onDeleteIngredient={deleteIngredient} onEditPurchase={editPurchase} onDeletePurchase={deletePurchase} />
            <ShoppingList ingredients={ingredients} onRegisterPurchase={registerPurchase} />
          </div>
        )}

        {activeTab === "financeiro" && (orders ? (
          <>
          <FinanceiroPanel
            todayOrders={todayOrders}
            weekOrders={weekOrders}
            monthOrders={monthOrders}
            monthPurchasesTotal={monthPurchasesTotal}
            ingredients={ingredients}
            recipes={recipes}
            fixedExpenses={fixedExpenses}
            fixedExpenseHistory={fixedExpenseHistory}
            paymentFeeRates={paymentFeeRates}
            orderCostRates={orderCostRates}
            itemCatalog={itemCatalog}
            onAddFixedExpense={addFixedExpense}
            onUpdateFixedExpense={updateFixedExpense}
            onDeleteFixedExpense={deleteFixedExpense}
            onSetPaymentFeeRates={persistPaymentFeeRates}
            onSetOrderCostRates={persistOrderCostRates}
            dayPicker={financeiroDayAllowed ? { date: pickedDate, onChange: setPickedDate, orders: pickedDayOrders, loading: pickedLoading } : undefined}
          />
          <StockMovementsLog movements={stockMovements} />
          </>
        ) : ordersLoadingNotice)}

        {activeTab === "cardapio" && <>
        <div className="mt-10 rounded-2xl border border-white/10 bg-[#171211] p-6">
          <p className="text-xs font-bold uppercase tracking-[.18em] text-[#ff7c50]">Cardápio</p>
          <h2 className="mt-1 font-display text-xl font-extrabold tracking-[-.03em]">Adicionar item novo</h2>
          <p className="mt-1.5 text-sm text-white/50">Um sabor novo de yakisoba, um combinado novo — o que for. Escolhe a seção, preenche e já aparece no site na hora.</p>
          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-[auto_1fr]">
            <label className={`flex h-28 w-28 flex-col items-center justify-center gap-1.5 overflow-hidden rounded-xl border border-dashed border-white/20 text-[11px] font-bold text-white/50 transition hover:border-[#ff5a19]/50 hover:text-white ${addingItem ? "pointer-events-none opacity-50" : "cursor-pointer"}`}>
              {newItemPhotoPreview ? <img src={newItemPhotoPreview} alt="Prévia do item novo" className="h-full w-full object-cover" /> : <><PlusIconAdmin /> Foto (opcional)</>}
              <input type="file" accept="image/*" onChange={handlePickNewItemPhoto} disabled={addingItem} className="hidden" />
            </label>
            <div className="grid min-w-0 gap-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="min-w-0">
                  <label className="text-[10px] font-bold uppercase tracking-[.14em] text-white/45">Seção</label>
                  <select value={newItemSectionShown} onChange={(event) => setNewItemSectionId(event.target.value)} className="mt-1.5 w-full rounded-lg border border-white/15 bg-white/[0.06] px-3 py-2 text-sm text-white outline-none focus:border-[#ff6b32]">
                    {allMenuSections.map((section) => <option key={section.id} value={section.id} className="bg-[#171211]">{section.eyebrow}</option>)}
                  </select>
                </div>
                <div className="min-w-0">
                  <label className="text-[10px] font-bold uppercase tracking-[.14em] text-white/45">Preço (R$)</label>
                  <input type="text" inputMode="decimal" value={newItemPrice} onChange={(event) => setNewItemPrice(event.target.value)} placeholder="Ex: 36,90" className="mt-1.5 w-full rounded-lg border border-white/15 bg-white/[0.06] px-3 py-2 text-sm text-white outline-none placeholder:text-white/30 focus:border-[#ff6b32]" />
                </div>
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase tracking-[.14em] text-white/45">Nome do item</label>
                <input type="text" value={newItemName} onChange={(event) => setNewItemName(event.target.value)} placeholder="Ex: Yakisoba de camarão 500g" className="mt-1.5 w-full rounded-lg border border-white/15 bg-white/[0.06] px-3 py-2 text-sm text-white outline-none placeholder:text-white/30 focus:border-[#ff6b32]" />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase tracking-[.14em] text-white/45">Descrição (opcional)</label>
                <input type="text" value={newItemDescription} onChange={(event) => setNewItemDescription(event.target.value)} placeholder="Ex: Camarão, legumes e macarrão" className="mt-1.5 w-full rounded-lg border border-white/15 bg-white/[0.06] px-3 py-2 text-sm text-white outline-none placeholder:text-white/30 focus:border-[#ff6b32]" />
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <button type="button" onClick={handleAddItem} disabled={addingItem} className="w-full rounded-full bg-[#ff5a19] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#ff6a2e] disabled:cursor-wait disabled:opacity-50 sm:w-auto">
                  {addingItem ? "Adicionando…" : "+ Adicionar ao cardápio"}
                </button>
                <button type="button" onClick={() => { setSectionFormOpen((value) => !value); setSectionMsg(""); }} aria-expanded={sectionFormOpen} className={`rounded-full border px-4 py-2.5 text-xs font-bold transition ${sectionFormOpen ? "border-[#ff5a19] text-[#ff875c]" : "border-white/20 text-white/80 hover:border-white/40 hover:text-white"}`}>＋ Nova seção</button>
              </div>
              {sectionFormOpen && (
                <form onSubmit={handleCreateSection} className="flex flex-wrap items-center gap-2 rounded-xl border border-white/15 bg-white/[0.03] p-3">
                  <label htmlFor="new-section-name" className="text-xs font-bold text-white/70">Nome da nova seção</label>
                  <input id="new-section-name" type="text" autoFocus value={sectionName} maxLength={40} onChange={(event) => setSectionName(event.target.value)} placeholder="Ex.: Temakis, Sobremesas" className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-white/15 bg-white/[0.06] px-3 text-sm text-white outline-none placeholder:text-white/30 focus:border-[#ff6b32]" />
                  <button type="submit" disabled={sectionBusy || !customSectionsLoaded} className="min-h-[44px] rounded-full bg-[#ff5a19] px-5 text-xs font-bold text-white transition hover:bg-[#ff6a2e] disabled:opacity-50">{sectionBusy ? "Criando…" : "Criar seção"}</button>
                  <button type="button" onClick={() => { setSectionFormOpen(false); setSectionName(""); setSectionMsg(""); }} className="min-h-[44px] rounded-full border border-white/15 px-4 text-xs font-bold text-white/70 transition hover:border-white/35 hover:text-white">Cancelar</button>
                </form>
              )}
              {sectionMsg && <p role="status" className="rounded-xl border border-white/15 bg-white/[0.04] px-4 py-2.5 text-sm font-bold text-white/80">{sectionMsg}</p>}
            </div>
          </div>
        </div>
        {(isDeveloper || CHECKOUT_EXTRAS_FOR_EVERYONE) && <CheckoutExtrasPanel extras={checkoutExtras} onSave={saveCheckoutExtras} />}
        <DeliveryFeePanel config={deliveryFeeConfig} onSave={setDeliveryFeeConfig} zonesOn={zonesActive(deliveryZones ?? null, false)} />
        <div className="mt-10 rounded-2xl border border-white/10 bg-[#171211] p-6">
          <p className="text-xs font-bold uppercase tracking-[.18em] text-[#ff7c50]">Cardápio</p>
          <h2 className="mt-1 font-display text-xl font-extrabold tracking-[-.03em]">Preços e disponibilidade</h2>
          <p className="mt-1.5 text-sm text-white/50">Acabou algum ingrediente? Marca como esgotado que o item some do "Adicionar ao pedido" no site na hora. Preço subiu? Edita direto aqui. Não vende mais esse item? "Excluir do site" tira ele do cardápio sem apagar nada — dá pra restaurar quando quiser.</p>
          <div className="mt-5 space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setOrganizing((value) => !value)} aria-pressed={organizing} className={`min-h-[44px] rounded-full border px-4 text-xs font-bold transition ${organizing ? "border-[#ff5a19] bg-[#ff5a19] text-white" : "border-white/20 text-white/80 hover:border-white/40 hover:text-white"}`}>{organizing ? "✓ Terminei de organizar" : "↕ Organizar o cardápio"}</button>
              {organizing && <button type="button" onClick={handleResetLayout} disabled={menuLayout === null || layoutSaving} className="min-h-[44px] rounded-full border border-white/15 px-4 text-xs font-bold text-white/60 transition hover:border-white/35 hover:text-white disabled:cursor-not-allowed disabled:opacity-40">Voltar à ordem de fábrica</button>}
              {organizing && <p className="basis-full text-xs leading-relaxed text-white/50">Use ▲ ▼ pra subir e descer os itens e as seções. Em "Mover para" você troca o item de seção (yakisoba só vai pra outra seção de yakisoba). Cada toque já vale no site na hora, pra todos os clientes.</p>}
              {layoutError && <p role="alert" className="basis-full rounded-xl border border-red-400/40 bg-red-500/10 px-4 py-2.5 text-sm font-bold text-red-200">{layoutError}</p>}
            </div>
            {arrangedMenuSections.map((section, sectionIndex) => {
              const sectionItems: { id: string; name: string; description?: string; price: number; image?: string }[] = section.items;
              const sectionItemIds = sectionItems.map((item) => item.id);
              const moveTargets = compatibleSectionIds(section.id, arrangedMenuSections.map((other) => other.id), YAKI_SECTION_IDS).map((id) => arrangedMenuSections.find((other) => other.id === id)!);
              const allSoldOut = sectionItemIds.every((id) => soldOutIds.has(id));
              const isTogglingSection = togglingSectionId === section.id;
              return (
              <div key={section.id}>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <p className="text-[10px] font-bold uppercase tracking-[.14em] text-white/45">{section.eyebrow}</p>
                    {organizing && (
                      <>
                        <button type="button" onClick={() => handleMoveSection(section.id, -1)} disabled={sectionIndex === 0} aria-label={`Subir a seção ${section.eyebrow}`} className="grid h-9 w-9 place-items-center rounded-full border border-white/20 text-xs font-bold text-white/80 transition hover:border-white/50 disabled:cursor-not-allowed disabled:opacity-30">▲</button>
                        <button type="button" onClick={() => handleMoveSection(section.id, 1)} disabled={sectionIndex === arrangedMenuSections.length - 1} aria-label={`Descer a seção ${section.eyebrow}`} className="grid h-9 w-9 place-items-center rounded-full border border-white/20 text-xs font-bold text-white/80 transition hover:border-white/50 disabled:cursor-not-allowed disabled:opacity-30">▼</button>
                      </>
                    )}
                    {organizing && customSections.some((custom) => custom.id === section.id) && (renamingSectionId === section.id ? (
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        <input type="text" autoFocus value={renameDraft} maxLength={40} onChange={(event) => setRenameDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") handleRenameSection(section.id); if (event.key === "Escape") setRenamingSectionId(null); }} aria-label={`Novo nome da seção ${section.eyebrow}`} className="min-h-[36px] w-40 rounded-lg border border-white/15 bg-white/[0.06] px-2 text-xs text-white outline-none focus:border-[#ff6b32]" />
                        <button type="button" onClick={() => handleRenameSection(section.id)} disabled={sectionBusy} className="min-h-[36px] rounded-full bg-[#ff5a19] px-3 text-[11px] font-bold text-white disabled:opacity-50">Salvar</button>
                        <button type="button" onClick={() => setRenamingSectionId(null)} className="min-h-[36px] px-2 text-[11px] font-bold text-white/50 hover:text-white">Cancelar</button>
                      </span>
                    ) : (
                      <>
                        <button type="button" onClick={() => { setRenamingSectionId(section.id); setRenameDraft(section.eyebrow); setSectionMsg(""); }} className="text-[10px] font-bold text-[#ff875c] underline decoration-dotted underline-offset-2 hover:text-white">✎ Renomear</button>
                        <button type="button" onClick={() => handleDeleteSection(section.id)} disabled={sectionBusy || addingItem} className="text-[10px] font-bold text-red-400/80 underline decoration-dotted underline-offset-2 hover:text-red-300 disabled:opacity-50">🗑 Excluir seção</button>
                      </>
                    ))}
                  </div>
                  {sectionItems.length > 0 && <button type="button" onClick={() => handleToggleSection(section.id, sectionItemIds, !allSoldOut)} disabled={isTogglingSection} className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-bold transition disabled:cursor-wait disabled:opacity-50 ${allSoldOut ? "border-red-400/40 bg-red-400/10 text-red-300 hover:border-red-400/70" : "border-white/15 text-white/50 hover:border-white/35 hover:text-white"}`}>
                    {isTogglingSection ? "…" : allSoldOut ? "Reativar todos" : "Marcar todos esgotados"}
                  </button>}
                </div>
                <div className="mt-2 divide-y divide-white/10 rounded-xl border border-white/10">
                  {sectionItems.length === 0 && <p className="px-4 py-4 text-xs leading-relaxed text-white/45">Nenhum item nesta seção ainda. Adicione um item nela no formulário "Adicionar item" ou use ↕ Organizar pra mover itens pra cá. Enquanto estiver vazia, ela não aparece no site.</p>}
                  {sectionItems.map((item, itemIndex) => {
                    const isCustom = customItems.some((custom) => custom.id === item.id);
                    const isSoldOut = soldOutIds.has(item.id);
                    const isToggling = togglingItemId === item.id;
                    const isRemoving = removingItemId === item.id;
                    const isHidden = hiddenIds.has(item.id);
                    const isTogglingHidden = togglingHiddenId === item.id;
                    const currentPrice = priceOverrides[item.id] ?? item.price;
                    const currentName = nameOverrides[item.id] ?? item.name;
                    const currentDescription = descriptionOverrides[item.id] ?? item.description ?? "";
                    const currentPhoto = photoOverrides[item.id] ?? item.image;
                    const hasAnyOverride = priceOverrides[item.id] !== undefined || nameOverrides[item.id] !== undefined || descriptionOverrides[item.id] !== undefined || photoOverrides[item.id] !== undefined;
                    const isEditingItem = editingItemId === item.id;
                    const isSavingItem = savingItemId === item.id;

                    if (isEditingItem) {
                      return (
                        <div key={item.id} className="px-4 py-4">
                          <div className="flex items-start gap-3">
                            <div className="flex w-16 shrink-0 flex-col items-center gap-1.5">
                            <label className="relative grid h-16 w-16 cursor-pointer place-items-center overflow-hidden rounded-lg border border-white/15 bg-white/[0.04] text-[9px] font-bold text-white/40 transition hover:border-[#ff6b32]/60">
                              {(photoRemoveDraft ? null : (photoDraftPreview ?? currentPhoto)) ? <img src={(photoDraftPreview ?? currentPhoto) as string} alt={currentName} className="h-full w-full object-cover" /> : "Sem foto"}
                              <span className="absolute inset-0 grid place-items-center bg-black/0 text-transparent transition hover:bg-black/50 hover:text-white">Trocar</span>
                              <input type="file" accept="image/*" onChange={handlePickPhotoDraft} className="hidden" />
                            </label>
                            {photoRemoveDraft ? (
                              <button type="button" onClick={() => setPhotoRemoveDraft(false)} className="text-center text-[10px] font-bold leading-tight text-white/60 underline decoration-dotted underline-offset-2 hover:text-white">↩ Desfazer</button>
                            ) : (photoDraftPreview ?? currentPhoto) ? (
                              <button type="button" onClick={() => { setPhotoRemoveDraft(true); setPhotoDraftFile(null); setPhotoDraftPreview(null); }} className="text-center text-[10px] font-bold leading-tight text-red-400/80 underline decoration-dotted underline-offset-2 hover:text-red-300">🗑 Remover foto</button>
                            ) : null}
                          </div>
                            <div className="min-w-0 flex-1 space-y-2">
                              <input type="text" autoFocus value={nameDraft} onChange={(event) => setNameDraft(event.target.value)} placeholder="Nome" className="w-full rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1.5 text-sm font-bold text-white outline-none focus:border-[#ff6b32]" />
                              <textarea value={descriptionDraft} onChange={(event) => setDescriptionDraft(event.target.value)} placeholder="Descrição (opcional)" rows={2} className="w-full resize-none rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1.5 text-xs text-white/80 outline-none focus:border-[#ff6b32]" />
                              <div className="flex items-center gap-2">
                                <span className="text-xs text-white/50">R$</span>
                                <input type="text" inputMode="decimal" value={priceDraft} onChange={(event) => setPriceDraft(event.target.value)} className="w-24 rounded-lg border border-white/15 bg-white/[0.06] px-2 py-1.5 text-xs text-white outline-none focus:border-[#ff6b32]" />
                              </div>
                            </div>
                          </div>
                          <div className="mt-3 flex flex-wrap items-center gap-3">
                            <button type="button" onClick={() => handleSaveItem(item.id)} disabled={isSavingItem} className="rounded-full bg-[#ff5a19] px-4 py-1.5 text-xs font-bold text-white disabled:opacity-50">{isSavingItem ? "Salvando…" : "Salvar"}</button>
                            <button type="button" onClick={() => setEditingItemId(null)} className="text-xs font-bold text-white/50 hover:text-white">Cancelar</button>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div key={item.id} className={`flex flex-wrap items-center gap-3 px-4 py-3 ${isHidden ? "opacity-50" : ""}`}>
                        <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-white/15 bg-white/[0.04]">
                          {currentPhoto ? <img src={currentPhoto} alt={currentName} className="h-full w-full object-cover" /> : <div className="grid h-full w-full place-items-center text-[9px] font-bold text-white/40">Sem foto</div>}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`text-sm font-bold ${isSoldOut ? "text-white/40 line-through" : "text-white"}`}>{currentName}</span>
                            {isHidden && <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-red-400">Excluído do site</span>}
                            {hasAnyOverride && <span className="rounded-full bg-[#ff5a19]/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#ff875c]">Editado</span>}
                          </div>
                          {currentDescription && <p className="mt-0.5 max-w-md truncate text-xs text-white/40">{currentDescription}</p>}
                          <div className="mt-1 flex flex-wrap items-center gap-2">
                            <span className="text-xs text-white/50">{formatTotal(currentPrice)}</span>
                            <button type="button" onClick={() => startEditItem(item.id, currentName, currentPrice, currentDescription)} className="text-[10px] font-bold text-[#ff875c] underline decoration-dotted underline-offset-2 hover:text-white">Editar</button>
                            {hasAnyOverride && <button type="button" onClick={() => handleResetItemAll(item.id)} disabled={isSavingItem} className="text-[10px] font-bold text-white/40 underline decoration-dotted underline-offset-2 hover:text-white disabled:opacity-50">Restaurar padrão</button>}
                            <button type="button" onClick={() => setExpandedRecipeItemId(expandedRecipeItemId === item.id ? null : item.id)} className={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${recipes[item.id]?.length ? "border-emerald-400/30 text-emerald-300 hover:border-emerald-400/60" : "border-amber-400/40 text-amber-300 hover:border-amber-400/70"}`}>🧂 Ficha técnica{recipes[item.id]?.length ? " ✓" : " (vazia)"}</button>
                          </div>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1.5 max-sm:w-full max-sm:flex-row max-sm:flex-wrap max-sm:items-center max-sm:justify-between">
                          <button type="button" onClick={() => handleToggleSoldOut(item.id, isSoldOut)} disabled={isToggling} className={`rounded-full border px-3 py-1.5 text-[11px] font-bold transition disabled:cursor-wait disabled:opacity-50 ${isSoldOut ? "border-red-400/40 bg-red-400/10 text-red-300 hover:border-red-400/70" : "border-white/15 text-white/60 hover:border-white/35 hover:text-white"}`}>
                            {isToggling ? "…" : isSoldOut ? "Esgotado — reativar" : "Marcar esgotado"}
                          </button>
                          {isCustom ? (
                            <button type="button" onClick={() => handleRemoveCustomItem(item as CustomMenuItem)} disabled={isRemoving} className="text-[10px] font-bold text-red-400/80 underline decoration-dotted underline-offset-2 hover:text-red-300 disabled:opacity-50">{isRemoving ? "Removendo…" : "🗑 Remover item"}</button>
                          ) : (
                            <>
                              <button type="button" onClick={() => handleToggleHidden(item.id, item.name, isHidden)} disabled={isTogglingHidden} className="text-[10px] font-bold text-red-400/80 underline decoration-dotted underline-offset-2 hover:text-red-300 disabled:opacity-50">{isTogglingHidden ? "…" : isHidden ? "↩️ Restaurar no site" : "🗑 Excluir do site"}</button>
                              {isHidden && itemDeleteAllowed && <button type="button" onClick={() => handleDeleteForever(item.id, currentName)} disabled={deletingId === item.id} className="text-[10px] font-bold text-red-300 underline decoration-dotted underline-offset-2 hover:text-red-200 disabled:opacity-50">{deletingId === item.id ? "Deletando…" : "❌ Deletar de vez"}</button>}
                            </>
                          )}
                        </div>
                        {organizing && (
                          <div className="flex w-full flex-wrap items-center gap-2 border-t border-white/10 pt-3">
                            <span className="text-[10px] font-bold uppercase tracking-[.14em] text-white/40">Posição</span>
                            <button type="button" onClick={() => handleMoveItem(section.id, item.id, -1)} disabled={itemIndex === 0} aria-label={`Subir ${currentName}`} className="min-h-[40px] rounded-full border border-white/20 px-3.5 text-xs font-bold text-white/80 transition hover:border-white/50 disabled:cursor-not-allowed disabled:opacity-30">▲ Subir</button>
                            <button type="button" onClick={() => handleMoveItem(section.id, item.id, 1)} disabled={itemIndex === sectionItems.length - 1} aria-label={`Descer ${currentName}`} className="min-h-[40px] rounded-full border border-white/20 px-3.5 text-xs font-bold text-white/80 transition hover:border-white/50 disabled:cursor-not-allowed disabled:opacity-30">▼ Descer</button>
                            {moveTargets.length > 0 && (
                              <label className="ml-auto inline-flex items-center gap-2 text-[11px] font-bold text-white/50">
                                Mover para
                                <select value="" onChange={(event) => { if (event.target.value) handleMoveItemToSection(item.id, event.target.value); }} aria-label={`Mover ${currentName} para outra seção`} className="min-h-[40px] rounded-lg border border-white/15 bg-[#171211] px-2 text-xs font-bold text-white outline-none focus:border-[#ff6b32]">
                                  <option value="">escolher seção…</option>
                                  {moveTargets.map((target) => <option key={target.id} value={target.id}>{target.eyebrow}</option>)}
                                </select>
                              </label>
                            )}
                          </div>
                        )}
                        {expandedRecipeItemId === item.id && <div className="w-full"><RecipeEditor itemId={item.id} itemName={currentName} ingredients={ingredients} recipe={recipes[item.id] ?? []} recipes={recipes} itemCatalog={itemCatalog} onSave={setRecipe} onCreateIngredient={addIngredient} /></div>}
                      </div>
                    );
                  })}
                </div>
              </div>
              );
            })}
          </div>
        </div>

        <div className="mt-10 rounded-2xl border border-white/10 bg-[#171211] p-6">
          <p className="text-xs font-bold uppercase tracking-[.18em] text-[#ff7c50]">Cardápio</p>
          <h2 className="mt-1 font-display text-xl font-extrabold tracking-[-.03em]">Ficha técnica dos adicionais</h2>
          <p className="mt-1.5 text-sm text-white/50">Legumes e carnes extras que entram junto no pedido de yaki. Cadastra a ficha técnica de cada um pra entrar no custo real e sair da lista de "sem ficha técnica".</p>
          <div className="mt-5 space-y-6">
            {addonSections.map((section) => (
              <div key={section.id}>
                <p className="text-[10px] font-bold uppercase tracking-[.14em] text-white/45">{section.eyebrow}</p>
                <div className="mt-2 divide-y divide-white/10 rounded-xl border border-white/10">
                  {section.items.map((item) => (
                    <div key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <span className="text-sm font-bold text-white">{item.name}</span>
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          <button type="button" onClick={() => setExpandedRecipeItemId(expandedRecipeItemId === item.id ? null : item.id)} className={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${recipes[item.id]?.length ? "border-emerald-400/30 text-emerald-300 hover:border-emerald-400/60" : "border-amber-400/40 text-amber-300 hover:border-amber-400/70"}`}>🧂 Ficha técnica{recipes[item.id]?.length ? " ✓" : " (vazia)"}</button>
                        </div>
                      </div>
                      {expandedRecipeItemId === item.id && <div className="w-full"><RecipeEditor itemId={item.id} itemName={item.name} ingredients={ingredients} recipe={recipes[item.id] ?? []} recipes={recipes} itemCatalog={itemCatalog} onSave={setRecipe} onCreateIngredient={addIngredient} /></div>}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
        </>}

        {activeTab === "combos" && <div className="mt-10 rounded-2xl border border-white/10 bg-[#171211] p-6">
          <p className="text-xs font-bold uppercase tracking-[.18em] text-[#ff7c50]">Cardápio</p>
          <h2 className="mt-1 font-display text-xl font-extrabold tracking-[-.03em]">Combos do dia</h2>
          <p className="mt-1.5 text-sm text-white/50">É a seção "Promoção do dia" do site. Escolhe em quais dias da semana cada combo aparece, o preço e a foto. Se dois combos caírem no mesmo dia, o site revezua sozinho entre eles.</p>

          {dailyCombos === null ? (
            <p className="mt-4 text-sm text-white/50">Carregando…</p>
          ) : (
            <>
              {dailyCombos.length === 0 && (
                <div className="mt-4 flex flex-col items-start gap-3 rounded-xl border border-dashed border-white/20 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-xs text-white/50">Nenhum combo cadastrado ainda. Importa os que já estavam no site pra começar a editar.</p>
                  <button type="button" onClick={handleImportDefaultCombos} disabled={importingCombos} className="shrink-0 rounded-full border border-white/15 px-3 py-1.5 text-[11px] font-bold text-white/70 transition hover:border-white/35 hover:text-white disabled:opacity-50">
                    {importingCombos ? "Importando…" : "Importar combos atuais"}
                  </button>
                </div>
              )}
              <div className="mt-5 space-y-4">
                {dailyCombos.map((combo) => {
                  const isEditingComboPrice = editingComboId === combo.id;
                  const isSavingComboPrice = savingComboId === combo.id;
                  const isUploadingComboPhoto = uploadingComboPhotoId === combo.id;
                  const isRemovingCombo = removingComboId === combo.id;
                  return (
                    <div key={combo.id} className="flex flex-col gap-3 rounded-xl border border-white/10 p-4 sm:flex-row sm:flex-wrap sm:items-start">
                      <label className={`relative grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-lg border border-white/15 bg-white/[0.04] text-[9px] font-bold text-white/40 transition hover:border-[#ff6b32]/60 ${isUploadingComboPhoto ? "pointer-events-none opacity-50" : "cursor-pointer"}`}>
                        {combo.image ? <img src={combo.image} alt={combo.name} className="h-full w-full object-cover" /> : "Sem foto"}
                        <span className="absolute inset-0 grid place-items-center bg-black/0 text-transparent transition hover:bg-black/50 hover:text-white">{isUploadingComboPhoto ? "…" : "Trocar"}</span>
                        <input type="file" accept="image/*" onChange={handleChangeComboPhoto(combo.id)} disabled={isUploadingComboPhoto} className="hidden" />
                      </label>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-white">{combo.name}</span>
                          {isEditingComboPrice ? (
                            <>
                              <span className="text-xs text-white/50">R$</span>
                              <input type="text" inputMode="decimal" autoFocus value={comboPriceDraft} onChange={(event) => setComboPriceDraft(event.target.value)} className="w-20 rounded-lg border border-white/15 bg-white/[0.06] px-2 py-1 text-xs text-white outline-none focus:border-[#ff6b32]" />
                              <button type="button" onClick={() => handleSaveComboPrice(combo.id)} disabled={isSavingComboPrice} className="rounded-full bg-[#ff5a19] px-2.5 py-1 text-[10px] font-bold text-white disabled:opacity-50">{isSavingComboPrice ? "…" : "Salvar"}</button>
                              <button type="button" onClick={() => setEditingComboId(null)} className="text-[10px] font-bold text-white/50 hover:text-white">Cancelar</button>
                            </>
                          ) : (
                            <>
                              <span className="text-xs text-white/50">{formatTotal(combo.price)}</span>
                              <button type="button" onClick={() => startEditComboPrice(combo)} className="text-[10px] font-bold text-white/50 underline decoration-dotted underline-offset-2 hover:text-white">Editar preço</button>
                            </>
                          )}
                        </div>
                        {combo.description && <p className="mt-1 text-xs text-white/50">{combo.description}</p>}
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {WEEKDAYS.map((day) => { const active = combo.days.includes(day.value); return (
                            <button key={day.value} type="button" onClick={() => handleToggleComboDay(combo, day.value)} className={`rounded-full border px-2.5 py-1 text-[10px] font-bold transition ${active ? "border-[#ff5a19] bg-[#ff5a19] text-white" : "border-white/15 text-white/50 hover:border-white/35 hover:text-white"}`}>{day.short}</button>
                          ); })}
                        </div>
                        <p className="mt-1.5 text-[11px] text-white/40">{formatDaysLabel(combo.days)}</p>
                        <button type="button" onClick={() => setExpandedRecipeItemId(expandedRecipeItemId === combo.id ? null : combo.id)} className={`mt-2 rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${recipes[combo.id]?.length ? "border-emerald-400/30 text-emerald-300 hover:border-emerald-400/60" : "border-amber-400/40 text-amber-300 hover:border-amber-400/70"}`}>🧂 Ficha técnica{recipes[combo.id]?.length ? " ✓" : " (vazia)"}</button>
                      </div>
                      <button type="button" onClick={() => handleRemoveCombo(combo)} disabled={isRemovingCombo} className="shrink-0 text-[10px] font-bold text-red-400/80 underline decoration-dotted underline-offset-2 hover:text-red-300 disabled:opacity-50 sm:self-start">{isRemovingCombo ? "Removendo…" : "🗑 Remover combo"}</button>
                      {expandedRecipeItemId === combo.id && <div className="w-full"><RecipeEditor itemId={combo.id} itemName={combo.name} ingredients={ingredients} recipe={recipes[combo.id] ?? []} recipes={recipes} itemCatalog={itemCatalog} onSave={setRecipe} onCreateIngredient={addIngredient} /></div>}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          <div className="mt-6 border-t border-white/10 pt-5">
            <p className="text-xs font-bold uppercase tracking-[.18em] text-[#ff7c50]">Novo combo</p>
            <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-[auto_1fr]">
              <label className={`flex h-28 w-28 flex-col items-center justify-center gap-1.5 overflow-hidden rounded-xl border border-dashed border-white/20 text-[11px] font-bold text-white/50 transition hover:border-[#ff5a19]/50 hover:text-white ${addingCombo ? "pointer-events-none opacity-50" : "cursor-pointer"}`}>
                {newComboPhotoPreview ? <img src={newComboPhotoPreview} alt="Prévia do combo novo" className="h-full w-full object-cover" /> : <><PlusIconAdmin /> Foto (opcional)</>}
                <input type="file" accept="image/*" onChange={handlePickNewComboPhoto} disabled={addingCombo} className="hidden" />
              </label>
              <div className="grid min-w-0 gap-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="min-w-0">
                    <label className="text-[10px] font-bold uppercase tracking-[.14em] text-white/45">Nome do combo</label>
                    <input type="text" value={newComboName} onChange={(event) => setNewComboName(event.target.value)} placeholder="Ex: Combo Terça" className="mt-1.5 w-full rounded-lg border border-white/15 bg-white/[0.06] px-3 py-2 text-sm text-white outline-none placeholder:text-white/30 focus:border-[#ff6b32]" />
                  </div>
                  <div className="min-w-0">
                    <label className="text-[10px] font-bold uppercase tracking-[.14em] text-white/45">Preço (R$)</label>
                    <input type="text" inputMode="decimal" value={newComboPrice} onChange={(event) => setNewComboPrice(event.target.value)} placeholder="Ex: 67,90" className="mt-1.5 w-full rounded-lg border border-white/15 bg-white/[0.06] px-3 py-2 text-sm text-white outline-none placeholder:text-white/30 focus:border-[#ff6b32]" />
                  </div>
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase tracking-[.14em] text-white/45">Descrição (opcional)</label>
                  <input type="text" value={newComboDescription} onChange={(event) => setNewComboDescription(event.target.value)} placeholder="Ex: 1 Yakisoba Médio, 1 Hot Roll, 1 Coca lata" className="mt-1.5 w-full rounded-lg border border-white/15 bg-white/[0.06] px-3 py-2 text-sm text-white outline-none placeholder:text-white/30 focus:border-[#ff6b32]" />
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase tracking-[.14em] text-white/45">Dias da semana</label>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {WEEKDAYS.map((day) => { const active = newComboDays.includes(day.value); return (
                      <button key={day.value} type="button" onClick={() => toggleNewComboDay(day.value)} className={`rounded-full border px-2.5 py-1.5 text-[11px] font-bold transition ${active ? "border-[#ff5a19] bg-[#ff5a19] text-white" : "border-white/15 text-white/50 hover:border-white/35 hover:text-white"}`}>{day.short}</button>
                    ); })}
                  </div>
                </div>
                <button type="button" onClick={handleAddCombo} disabled={addingCombo} className="mt-1 w-full rounded-full bg-[#ff5a19] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#ff6a2e] disabled:cursor-wait disabled:opacity-50 sm:w-auto sm:justify-self-start">
                  {addingCombo ? "Adicionando…" : "+ Adicionar combo"}
                </button>
              </div>
            </div>
          </div>
        </div>}
      </div>
    </div>
  );

  if (!sidebarOn) return page;

  return (
    <AdminSidebar
      groups={buildSidebarGroups(ADMIN_TABS, { isDeveloper, developerTabIds: DEVELOPER_TAB_IDS, backupOverdue: isBackupOverdue(lastBackupAt, new Date()) })}
      activeId={activeTab}
      // Sem a barra no topo, dá pra trocar de aba lá do fim da página: a aba nova começa do alto.
      onSelect={(id) => { if (id !== activeTab) window.scrollTo(0, 0); setActiveTab(id); }}
    >
      {page}
    </AdminSidebar>
  );
}

function PlusIconAdmin() { return <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>; }

function PeriodSection({ title, orders, monthLabel }: { title: string; orders: OrderRecord[]; monthLabel?: string }) {
  const revenue = sumRevenue(orders);
  const top5 = bestSellers(orders, 5);
  return (
    <div className="mt-8">
      <h2 className="font-display text-xl font-extrabold tracking-[-.03em]">{title}{monthLabel ? <span className="ml-2 text-sm font-medium text-white/40">({monthLabel})</span> : null}</h2>
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[var(--admin-period-cols,1fr_300px)]">
        <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
          <StatCard label="Faturamento" value={formatTotal(revenue)} />
          <StatCard label="Pedidos" value={String(orders.length)} highlight />
        </div>
        <div className="min-w-0 rounded-2xl border border-white/10 bg-[#171211] p-5">
          <p className="text-[10px] font-bold uppercase tracking-[.14em] text-white/45">Top 5 mais vendidos</p>
          {top5.length === 0 ? (
            <p className="mt-3 text-sm text-white/50">Sem pedidos ainda.</p>
          ) : (
            <div className="mt-3 space-y-2.5">
              {top5.map((item, index) => (
                <div key={item.name} className="flex items-center gap-3">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#ff5a19]/15 text-xs font-extrabold text-[#ff875c]">{index + 1}º</span>
                  <span className="min-w-0 flex-1 truncate text-sm font-bold">{item.name}</span>
                  <span className="shrink-0 text-xs text-white/55">{item.quantity}x</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function StatCard({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={`min-w-0 rounded-2xl border p-5 ${highlight ? "border-[#ff5a19]/40 bg-[#ff5a19]/10" : "border-white/10 bg-[#171211]"}`}>
      <p className="text-[10px] font-bold uppercase tracking-[.14em] text-white/45">{label}</p>
      <p className={`mt-2 font-display text-3xl font-extrabold tracking-[-.03em] ${highlight ? "text-[#ff875c]" : "text-white"}`}>{value}</p>
    </div>
  );
}
