import React, { useState, useEffect, useCallback, useRef } from "react";
import { DEFAULT_SLA, STAGES } from "./constants/stages";
import { slaStatus, isAtRisk, activePause } from "./utils/sla";
import * as auth from "./services/auth";
import * as ordersApi from "./services/orders";
import { uploadOrderPdfFile } from "./services/storage";
import { pdfData } from "./utils/orderFiles";
import { fetchSlaSettings, saveSlaSettings, fetchBusinessHours, saveBusinessHours } from "./services/settings";
import { setBusinessHours, getBusinessHours } from "./utils/businessHours";
import { subscribeToChanges } from "./services/realtime";
import { fetchCatalog, createCatalogItem, updateCatalogItem, deleteCatalogItem, catalogUsage } from "./services/catalogs";
import { paymentPendingConfirmation, paymentSummary, PENDING_CONFIRMATION_MESSAGE } from "./utils/payment";
import { fetchMyRole, fetchUserNames } from "./services/roles";
import { setUserNames, shortUser } from "./utils/format";
import { stageClaim, isMine, CLAIM_STAGES } from "./utils/claim";
import { permsFor } from "./utils/permissions";
import { fetchCustomers, ensureCustomer, confirmCustomer } from "./services/customers";
import { customerStatus, customerPending, CUSTOMER_PENDING_MESSAGE } from "./utils/customers";
import { isPushSupported, registerServiceWorker, getPushSubscription, subscribePush, unsubscribePush } from "./services/push";
import LoginScreen from "./components/auth/LoginScreen";
import AppShell from "./components/layout/AppShell";
import OrdersPage from "./components/orders/OrdersPage";
import OrderDetail from "./components/orders/OrderDetail";
import NewOrderModal from "./components/orders/NewOrderModal";
import ReportsView from "./components/reports/ReportsView";
import SlaSettingsModal from "./components/settings/SlaSettingsModal";
import CatalogModal from "./components/settings/CatalogModal";
import Toast from "./components/ui/Toast";
import BoardView, { boardStageFromUrl } from "./components/board/BoardView";
import useOrderSounds from "./hooks/useOrderSounds";
import { installAudioUnlock } from "./utils/sounds";
import { isSeparado, SEPARADO_UNPAID_MESSAGE } from "./utils/separado";
import ActivityPage from "./components/admin/ActivityPage";
import UsersPage from "./components/admin/UsersPage";
import ChangePasswordModal from "./components/auth/ChangePasswordModal";

// Modo tablero (TV): /tablero o /tablero?etapa=bodega
const IS_BOARD = window.location.pathname.replace(/\/+$/, "") === "/tablero";
const BOARD_REFRESH_MS = 30 * 60000; // respaldo: la TV recarga todo cada 30 min por si Realtime perdió algún cambio (los cambios llegan en vivo)

// Esqueleto mientras se valida la sesión: misma estructura que la app, sin saltos al cargar
function LoadingShell() {
  return (
    <div className="min-h-screen" aria-busy="true" aria-label="Cargando SIGTOC">
      <div className="h-14 bg-topbar" />
      <div className="flex">
        <div className="hidden lg:block w-[240px] bg-nav h-[calc(100vh-56px)]" />
        <div className="flex-1 max-w-[1200px] mx-auto px-3 sm:px-8 py-6 space-y-4 animate-pulse">
          <div className="h-7 w-40 rounded-lg bg-line" />
          <div className="hidden md:grid grid-cols-4 gap-3">{[0, 1, 2, 3].map((i) => <div key={i} className="h-[86px] card" />)}</div>
          <div className="card p-3 space-y-3">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="h-10 rounded-lg bg-surface2" />)}</div>
        </div>
      </div>
    </div>
  );
}

const SAVE_ERROR = "No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.";

installAudioUnlock(); // el primer clic/tecla/toque habilita el audio (regla de los navegadores)

export default function App() {
  const [session, setSession] = useState(undefined);
  const [orders, setOrders] = useState([]);
  const [slaSettings, setSlaSettings] = useState(DEFAULT_SLA);
  const [page, setPage] = useState("orders"); // "orders" | "reports" | "users" | "activity"
  const [role, setRole] = useState(null); // "admin" | "operador"; null mientras carga (se trata como operador)
  const isAdmin = role === "admin";
  const perms = permsFor(role);
  const [ordersTab, setOrdersTab] = useState("todos");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const [showNewOrder, setShowNewOrder] = useState(false);
  const [showSlaSettings, setShowSlaSettings] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [catalogModal, setCatalogModal] = useState(null); // "origins" | "carriers" | "payments" | null
  const [origins, setOrigins] = useState([]); // null = no se pudieron cargar
  const [carriers, setCarriers] = useState([]);
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [hoursInstalled, setHoursInstalled] = useState(false); // la base ya guarda el horario laboral
  const [, setHoursVersion] = useState(0); // re-render al cambiar el horario laboral
  const [customerTracking, setCustomerTracking] = useState(false); // la base ya tiene "cliente creado en el sistema contable"
  const [, setNamesLoaded] = useState(0); // re-render al cargar los nombres de usuario // null = no se pudieron cargar (la búsqueda queda vacía)
  const [pushEnabled, setPushEnabled] = useState(false);
  const [toast, setToast] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [lastUpdate, setLastUpdate] = useState(null);
  const ordersRef = useRef(orders); // versión más reciente, para guardados en segundo plano (borradores)
  ordersRef.current = orders;

  const notify = useCallback((message, tone = "success") => setToast({ message, tone, id: Date.now() }), []);
  const closeToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    auth.getSession().then(setSession);
    const unsubscribeAuth = auth.onAuthChange(setSession);
    const t = setInterval(() => setNow(Date.now()), 1000);
    registerServiceWorker(setPushEnabled);
    return () => { unsubscribeAuth(); clearInterval(t); };
  }, []);

  // Deep link: si la notificación push trae ?order=ID, abre ese pedido directo.
  useEffect(() => {
    if (!session || orders.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const orderId = params.get("order");
    if (orderId && orders.some((o) => o.id === orderId)) {
      openOrder(orderId);
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, [session, orders]);

  async function togglePush() {
    if (!isPushSupported()) {
      notify("Este navegador no soporta alertas push. Instala SIGTOC desde Chrome en Android o Safari 16.4+ en iPhone.", "error");
      return;
    }
    try {
      const existing = await getPushSubscription();
      if (pushEnabled && existing) {
        await unsubscribePush(existing);
        setPushEnabled(false);
        notify("Alertas push desactivadas en este dispositivo.");
        return;
      }
      const granted = await subscribePush(session.user.id);
      if (!granted) { notify("Acepta el permiso de notificaciones del navegador para activarlas.", "error"); return; }
      setPushEnabled(true);
      notify("Alertas push activadas: te avisaremos cuando un pedido esté en riesgo.");
    } catch (e) {
      console.error("Alertas push:", e);
      notify(`No se pudieron configurar las alertas push. ${e?.message || ""}`.trim(), "error");
    }
  }

  // Carga completa: solo al entrar, al reconectar y como respaldo. Para los cambios del día a día se
  // refresca únicamente el pedido que cambió (refreshOrders): traer todos los pedidos con su auditoría
  // en cada cambio gastaba mucha transferencia del plan de Supabase y hacía lenta la app.
  async function loadOrders() {
    const data = await ordersApi.fetchOrders();
    if (data) { setOrders(data); setLastUpdate(Date.now()); }
  }

  async function refreshOrders(ids) {
    const list = [...new Set(ids.filter(Boolean))];
    if (!list.length) return;
    const rows = await ordersApi.fetchOrdersByIds(list);
    if (!rows) return;
    // si en esos pedidos se confirmó (o desconfirmó) un cliente en el sistema contable, se recargan los clientes
    const prevById = new Map(ordersRef.current.map((o) => [o.id, o]));
    const customerChanged = rows.some((r) => (r.audit_log || []).slice((prevById.get(r.id)?.audit_log || []).length)
      .some((e) => /sistema contable/.test(e.action || "")));
    if (customerChanged && !IS_BOARD) loadCustomers();
    setOrders((prev) => {
      const byId = new Map(rows.map((r) => [r.id, r]));
      const merged = prev.map((o) => byId.get(o.id) || o);
      for (const r of rows) if (!prev.some((o) => o.id === r.id)) merged.push(r);
      return merged.sort((x, y) => new Date(x.created_at) - new Date(y.created_at));
    });
    setLastUpdate(Date.now());
  }
  const refreshOrder = (id) => refreshOrders([id]);

  // Cambios en vivo: se juntan los de un instante (ej. guardados del borrador) y se trae solo esos pedidos
  const changedIds = useRef(new Set());
  const changeTimer = useRef(null);
  function onOrderChange(payload) {
    if (payload?.eventType === "DELETE") { const id = payload.old?.id; if (id) setOrders((prev) => prev.filter((o) => o.id !== id)); return; }
    const id = payload?.new?.id;
    if (!id) { loadOrders(); return; }
    if (payload.eventType === "INSERT" && !IS_BOARD) loadCustomers(); // un pedido nuevo puede traer un cliente nuevo
    changedIds.current.add(id);
    clearTimeout(changeTimer.current);
    changeTimer.current = setTimeout(() => { const ids = [...changedIds.current]; changedIds.current.clear(); refreshOrders(ids); }, 400);
  }

  async function loadCustomers() {
    const { items, tracked } = await fetchCustomers();
    setCustomers(items);
    setCustomerTracking(tracked);
  }

  async function loadCatalog(kind) {
    const items = await fetchCatalog(kind);
    ({ origins: setOrigins, carriers: setCarriers, payments: setPaymentMethods })[kind](items);
  }

  async function loadSlaSettings() {
    const [sla, hours] = await Promise.all([fetchSlaSettings(), fetchBusinessHours()]);
    if (sla) setSlaSettings(sla);
    setBusinessHours(hours); // null → horario por defecto (lun–vie 9–18, sáb 9–13, sin festivos)
    setHoursInstalled(!!hours);
    setHoursVersion((v) => v + 1);
  }

  useEffect(() => {
    if (!session) return;
    loadOrders();
    loadSlaSettings();
    if (!IS_BOARD) { loadCatalog("origins"); loadCatalog("carriers"); loadCatalog("payments"); setRole(null); fetchMyRole(session.user.id).then(setRole); loadCustomers(); }
    fetchUserNames().then((m) => { setUserNames(m); setNamesLoaded((n) => n + 1); });
    const unsubscribe = subscribeToChanges({ onOrders: onOrderChange, onSettings: loadSlaSettings, onReconnect: () => { loadOrders(); if (!IS_BOARD) loadCustomers(); } });
    const poll = IS_BOARD ? setInterval(() => { loadOrders(); loadSlaSettings(); }, BOARD_REFRESH_MS) : null;
    // al volver a la pestaña después de un rato (computador suspendido, otra ventana) se recarga todo una vez
    let hiddenAt = null;
    function onVisibility() {
      if (document.hidden) { hiddenAt = Date.now(); return; }
      if (hiddenAt && Date.now() - hiddenAt > 2 * 60000) loadOrders();
      hiddenAt = null;
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => { unsubscribe(); if (poll) clearInterval(poll); clearTimeout(changeTimer.current); document.removeEventListener("visibilitychange", onVisibility); };
  }, [session]);

  useOrderSounds({ orders, slaSettings, now, me: session?.user?.email, stage: IS_BOARD ? boardStageFromUrl() : null, loaded: !!session && lastUpdate !== null });

  function openOrder(id) { setPage("orders"); setSelectedId(id); window.scrollTo(0, 0); }
  function navigate(p, view) {
    setPage(p);
    setSelectedId(null);
    if (view) setOrdersTab(view);
    window.scrollTo(0, 0);
  }

  async function handleSaveSlaSettings(newSla, newHours) {
    const { error } = await saveSlaSettings(newSla);
    if (error) { notify(SAVE_ERROR, "error"); return; }
    if (newHours) {
      const { error: hoursError } = await saveBusinessHours(newHours);
      if (hoursError) { notify("Se guardaron los minutos, pero no el horario laboral: falta correr en Supabase el script 20261216120000_sigtoc_horario_laboral.sql.", "error"); return; }
      setBusinessHours(newHours); setHoursVersion((v) => v + 1);
    }
    setSlaSettings(newSla); setShowSlaSettings(false);
    notify("Configuración de SLA guardada.");
  }

  async function handleCreate(cliente, isNewCustomer, pdfs = []) {
    const { id, error } = await ordersApi.createOrder({ cliente, user: session.user, slaSettings, existingCount: orders.length });
    if (error) { notify(SAVE_ERROR, "error"); return; }
    // El cliente nuevo queda guardado para los próximos pedidos (si falla, el pedido ya está creado)
    if (isNewCustomer) ensureCustomer(cliente, session.user.id).then(loadCustomers);
    // PDF del pedido elegidos al crear: se suben y quedan en el Ingreso (con su línea en la auditoría)
    const uploaded = [];
    let failed = 0;
    for (const f of pdfs) {
      const { path, error: upError } = await uploadOrderPdfFile(id, f);
      if (upError) failed += 1;
      else uploaded.push({ path, name: f.name, at: new Date().toISOString(), by: session.user.email });
    }
    if (uploaded.length) await ordersApi.saveStageDraft({ id }, 1, pdfData(uploaded), session.user.email);
    await refreshOrder(id); setShowNewOrder(false); openOrder(id);
    if (failed) notify(`Pedido ${id} creado, pero ${failed === pdfs.length ? "no se pudo subir el PDF" : `no se pudieron subir ${failed} PDF`}. Súbelo en Ingreso.`, "error");
    else notify(`Pedido ${id} creado con ${uploaded.length > 1 ? `${uploaded.length} PDF` : "su PDF"}.`);
  }

  // Devolución (parcial o total) de un pedido entregado, con su nota crédito
  async function handleAddReturn(ret) {
    const order = ordersRef.current.find((o) => o.id === selectedId);
    if (!order) return false;
    const { error } = await ordersApi.addReturn(order, ret, session.user.email);
    if (error) { notify(error.code === "not_delivered" ? error.message : /FACTURADOR: /.test(error.message || "") ? error.message.replace(/^.*FACTURADOR: /, "") : SAVE_ERROR, "error"); return false; }
    await refreshOrder(selectedId);
    notify(`Devolución ${ret.tipo} registrada en ${order.id} con la nota crédito ${ret.ncNumero}.`);
    return true;
  }

  async function handleCancelOrder(reason) {
    const order = orders.find((o) => o.id === selectedId);
    if (!order) return;
    const { error } = await ordersApi.cancelOrder(order, reason, session.user.email);
    if (error) { notify(SAVE_ERROR, "error"); return; }
    await refreshOrder(selectedId);
    notify(`Pedido ${order.id} cancelado.`);
  }

  async function handleEditStage(stageId, newData, orderChanges) {
    const order = orders.find((o) => o.id === selectedId);
    if (!order) return;
    const { error, unchanged, version, fileError } = await ordersApi.editStage(order, stageId, newData, session.user.email, orderChanges);
    if (error) { notify(SAVE_ERROR, "error"); return false; }
    if (unchanged) { notify("No hay cambios que guardar."); return true; }
    await refreshOrder(selectedId);
    if (fileError) notify(`${STAGES[stageId - 1].name} editada (v${version}), pero un archivo quitado no se pudo eliminar del almacenamiento${fileError.code === "not_allowed" ? ": falta correr el script 20261215120000_sigtoc_cliente_contable.sql" : ""}.`, "error");
    else notify(`${STAGES[stageId - 1].name} editada: ahora en v${version}. El cambio quedó en la auditoría.`);
    return true;
  }

  // Cliente creado en el sistema contable (confirmación del cliente, vale para todos sus pedidos)
  async function handleConfirmCustomer(confirmed) {
    const order = ordersRef.current.find((o) => o.id === selectedId);
    if (!order) return false;
    const { error, notInstalled } = await confirmCustomer(order, confirmed, session.user.email);
    if (error) { notify(notInstalled ? "Falta correr en Supabase el script 20261215120000_sigtoc_cliente_contable.sql." : SAVE_ERROR, "error"); return false; }
    await Promise.all([loadCustomers(), refreshOrder(selectedId)]);
    notify(confirmed ? `Cliente “${order.cliente}” confirmado: ya está creado en el sistema contable.` : `Se quitó la confirmación del cliente “${order.cliente}”.`);
    return true;
  }

  // Quitar un PDF del pedido en el Ingreso en curso (se elimina del almacenamiento)
  async function handleRemovePdf(file) {
    const order = ordersRef.current.find((o) => o.id === selectedId);
    if (!order) return false;
    const { error } = await ordersApi.removeOrderPdf(order, file, session.user.email);
    if (error) {
      notify(error.code === "not_allowed" ? "No se pudo eliminar el PDF: falta correr en Supabase el script 20261215120000_sigtoc_cliente_contable.sql (o tu rol no lo permite)." : SAVE_ERROR, "error");
      return false;
    }
    await refreshOrder(selectedId);
    notify("PDF quitado y eliminado del almacenamiento.");
    return true;
  }

  // Quitar el RUT del Ingreso en curso (se elimina del almacenamiento)
  async function handleRemoveRut() {
    const order = ordersRef.current.find((o) => o.id === selectedId);
    if (!order) return false;
    const { error } = await ordersApi.removeRut(order, session.user.email);
    if (error) {
      notify(error.code === "not_allowed" ? "No se pudo eliminar el RUT: falta correr en Supabase el script 20261214120000_sigtoc_delete_rut.sql (o tu rol no lo permite)." : SAVE_ERROR, "error");
      return false;
    }
    await refreshOrder(selectedId);
    notify("RUT quitado y eliminado del almacenamiento.");
    return true;
  }

  // Catálogos de Configuración: orígenes de venta y transportadoras
  async function handleCreateCatalogItem(kind, name) {
    const { error } = await createCatalogItem(kind, name, session.user.id);
    if (error) { notify(error.code === "23505" ? "Ya existe una opción con ese nombre." : SAVE_ERROR, "error"); return false; }
    await loadCatalog(kind);
    notify(`“${name}” agregado.`);
    return true;
  }

  async function handleDeleteCatalogItem(kind, item) {
    const { error, inUse } = await deleteCatalogItem(kind, item.id);
    if (error) {
      notify(inUse ? `No se puede eliminar “${item.name}”: se usa en ${inUse} pedido${inUse > 1 ? "s" : ""}. Ocúltala en su lugar.`
        : error.message === "sin permiso" ? "No se pudo eliminar: falta correr en Supabase el script 20261213120000_sigtoc_catalog_delete.sql." : SAVE_ERROR, "error");
      return false;
    }
    await loadCatalog(kind);
    notify(`“${item.name}” eliminado.`);
    return true;
  }

  async function handleUpdateCatalogItem(kind, id, changes) {
    const { error } = await updateCatalogItem(kind, id, changes);
    if (error) { notify(error.code === "23505" ? "Ya existe una opción con ese nombre." : SAVE_ERROR, "error"); return false; }
    await loadCatalog(kind);
    return true;
  }

  // Despacho: recogido por la transportadora, pendiente de guía (el SLA sigue contando)
  async function handleSetPickup(pending, transportadora) {
    const order = orders.find((o) => o.id === selectedId);
    if (!order) return;
    const { error } = await ordersApi.setPickupPending(order, pending, transportadora, session.user.email);
    if (error) { notify(SAVE_ERROR, "error"); return; }
    await refreshOrder(selectedId);
    notify(pending ? `Registrado: ${order.id} recogido por ${transportadora}, guía pendiente.` : `Se desmarcó "recogido, pendiente de guía" en ${order.id}.`);
  }

  // Borrador de la etapa activa (guardado automático, sin aviso; solo avisa si falla)
  // Guardados de borrador en curso: al finalizar una etapa se espera a que terminen (si no, un borrador que
  // llega tarde podría pisar la etapa recién finalizada).
  const draftSaves = useRef(new Set());
  async function handleSaveDraft(orderId, stageId, draft) {
    const order = ordersRef.current.find((o) => o.id === orderId);
    if (!order || order.status !== "abierto" || order.current_stage !== stageId) return { error: null };
    const job = ordersApi.saveStageDraft(order, stageId, draft, session.user.email);
    draftSaves.current.add(job);
    let result;
    try { result = await job; } finally { draftSaves.current.delete(job); }
    const { error, stages, audit_log, skipped } = result;
    if (skipped) return { error: null };
    if (!error) setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, stages, ...(audit_log ? { audit_log } : {}) } : o)));
    return { error };
  }

  // Pago (cualquier etapa; puede ser mixto). Cada acción devuelve true/false para el formulario.
  async function runPayment(fn, okMessage) {
    const order = ordersRef.current.find((o) => o.id === selectedId);
    if (!order) return false;
    const { error, payment } = await fn(order);
    if (error?.unchanged) return true;
    if (error) { notify(error.message && !error.code ? error.message : SAVE_ERROR, "error"); return false; }
    await refreshOrder(selectedId);
    const summary = paymentSummary(payment);
    const message = typeof okMessage === "function" ? okMessage(order) : okMessage;
    // Separado en espera de pago: si el pago quedó completo, sale del stand by de Despacho
    if (summary.paid && isSeparado(order) && order.current_stage === 4 && activePause(order)?.kind === "separado") {
      const { resumed } = await ordersApi.resumeSeparado(order.id);
      if (resumed) { await refreshOrder(selectedId); notify(`${message} Separado ${order.id} pagado completo: ya se puede despachar.`); return true; }
    }
    notify(summary.paid && !paymentSummary(order.payment).paid ? `${message} Pago de ${order.id} completo.` : message);
    return true;
  }
  const paymentActions = {
    add: (line) => runPayment((o) => ordersApi.addPaymentLine(o, line, session.user.email),
      line.rules.requiresConfirmation ? `Pago por ${line.method} agregado. Queda sin confirmar hasta que alguien lo confirme.` : `Pago por ${line.method} agregado.`),
    update: (lineId, changes) => runPayment((o) => ordersApi.updatePaymentLine(o, lineId, changes, session.user.email), "Pago corregido."),
    remove: (lineId) => runPayment((o) => ordersApi.removePaymentLine(o, lineId, session.user.email), "Forma de pago quitada."),
    confirm: (lineId, confirmed) => runPayment((o) => ordersApi.confirmPaymentLine(o, lineId, confirmed, session.user.email),
      (o) => confirmed ? `Pago confirmado en ${o.id}.` : `Se quitó la confirmación del pago de ${o.id}.`),
    setTotal: (total) => runPayment((o) => ordersApi.setPaymentTotal(o, total, session.user.email), total ? "Valor del pedido guardado." : "Se quitó el valor del pedido."),
  };

  // Tomar / liberar el pedido en Facturación (bloquea a los demás mientras alguien lo tiene)
  async function handleClaim(take) {
    const order = orders.find((o) => o.id === selectedId);
    if (!order) return;
    const { error, takenBy, notInstalled } = await ordersApi.claimOrder(order.id, take);
    await refreshOrder(selectedId);
    if (error) {
      notify(takenBy
        ? (take ? `No se pudo tomar: ${shortUser(takenBy)} lo tomó primero.` : `Solo ${shortUser(takenBy)} o un administrador pueden liberarlo.`)
        : notInstalled ? "Falta instalar en la base la función para tomar pedidos (script 20261210120000_sigtoc_claim_order.sql)." : SAVE_ERROR, "error");
      return;
    }
    notify(take ? `Tomaste ${order.id}: nadie más puede facturarlo mientras lo tengas.` : `Liberaste ${order.id}: ya lo puede tomar otra persona.`);
  }

  // Comprobantes de pago: agregar ({ add: true, path, name }) o quitar ({ add: false, path })
  async function handleChangeProofs(change) {
    const order = ordersRef.current.find((o) => o.id === selectedId);
    if (!order) return false;
    const { error } = await ordersApi.changePaymentProofs(order, change, session.user.email);
    if (error) { notify(SAVE_ERROR, "error"); return false; }
    await refreshOrder(selectedId);
    return true;
  }

  // Stand by: congela el SLA hasta reanudar (la preventa es un stand by automático)
  async function handlePause(reason) {
    const order = orders.find((o) => o.id === selectedId);
    if (!order) return;
    const { error } = await ordersApi.pauseOrder(order, reason, session.user.email);
    if (error) { notify(SAVE_ERROR, "error"); return; }
    await refreshOrder(selectedId);
    notify(`Pedido ${order.id} en stand by: su SLA quedó congelado.`);
  }

  async function handleResume() {
    const order = orders.find((o) => o.id === selectedId);
    if (!order) return;
    if (activePause(order)?.kind === "separado" && !paymentSummary(order.payment).paid) { notify(SEPARADO_UNPAID_MESSAGE, "error"); return; }
    const { error } = await ordersApi.resumeOrder(order, session.user.email);
    if (error) { notify(SAVE_ERROR, "error"); return; }
    await refreshOrder(selectedId);
    notify(`Pedido ${order.id} reanudado: el SLA de ${STAGES[order.current_stage - 1].short} sigue desde donde quedó.`);
  }

  async function handleFinalizeStage(stageId, data) {
    const order = orders.find((o) => o.id === selectedId);
    if (!order) return;
    if (stageId === 1 && !paymentSummary(order.payment).total) { notify("Escribe el valor del pedido en el panel de Pago para continuar.", "error"); return; }
    if (stageId === 3 && paymentPendingConfirmation(order)) { notify(PENDING_CONFIRMATION_MESSAGE, "error"); return; }
    if (stageId === 3 && customerPending(order, customers, customerTracking)) { notify(CUSTOMER_PENDING_MESSAGE, "error"); return; }
    if (stageId === 4 && isSeparado(order) && !paymentSummary(order.payment).paid) { notify(SEPARADO_UNPAID_MESSAGE, "error"); return; }
    if (CLAIM_STAGES.includes(stageId)) {
      const claim = stageClaim(order);
      if (!isMine(claim, session.user.email)) {
        notify(claim ? `Este pedido lo tiene tomado ${shortUser(claim.by)}: solo esa persona puede finalizarlo.` : "Toma el pedido antes de finalizar la etapa.", "error");
        return;
      }
    }
    await Promise.allSettled([...draftSaves.current]); // que termine cualquier borrador en vuelo
    const { error } = await ordersApi.finalizeStage(order, stageId, data, session.user.email);
    if (error) { notify(error.code === "stale" ? error.message : SAVE_ERROR, "error"); await refreshOrder(selectedId); return; }
    await refreshOrder(selectedId);
    notify(stageId === 1 && data.preventa
      ? `Etapa Ingreso finalizada: ${order.id} queda en stand by hasta que llegue la mercancía (preventa).`
      : stageId === 3 && isSeparado(order) && !paymentSummary(order.payment).paid ? `Facturación finalizada: el separado ${order.id} queda en espera hasta que el cliente termine de pagar.`
      : stageId < 4 ? `Etapa ${STAGES[stageId - 1].short} finalizada: ${order.id} pasó a ${STAGES[stageId].short}.` : `Pedido ${order.id} entregado y cerrado.`);
  }

  if (session === undefined) {
    return <LoadingShell />;
  }

  if (!session) {
    return <LoginScreen onAuthed={setSession} />;
  }

  if (IS_BOARD) {
    return <BoardView orders={orders} slaSettings={slaSettings} now={now} lastUpdate={lastUpdate}
      onExit={() => { window.location.href = "/"; }} />;
  }

  const selected = orders.find((o) => o.id === selectedId);
  const alertsCount = orders.filter((o) => isAtRisk(slaStatus(o, slaSettings, now))).length;

  return (
    <>
      <AppShell
        email={session.user.email} isAdmin={isAdmin} page={page} ordersView={ordersTab} alertsCount={alertsCount}
        orders={orders} slaSettings={slaSettings} now={now} search={search} onSearch={setSearch}
        onNavigate={navigate} onOpenOrder={openOrder} onOpenSla={() => setShowSlaSettings(true)} onOpenOrigins={() => setCatalogModal("origins")} onOpenCarriers={() => setCatalogModal("carriers")} onOpenPayments={() => setCatalogModal("payments")}
        pushEnabled={pushEnabled} onTogglePush={togglePush} onLogout={() => auth.signOut()} onChangePassword={() => setShowPassword(true)}>
        {page === "reports" && isAdmin ? (
          <ReportsView orders={orders} slaSettings={slaSettings} now={now} onOpenOrder={openOrder} />
        ) : page === "users" && isAdmin ? (
          <UsersPage myId={session.user.id} notify={notify} />
        ) : page === "activity" && isAdmin ? (
          <ActivityPage orders={orders} onOpenOrder={openOrder} />
        ) : selected ? (
          <OrderDetail order={selected} now={now} slaSettings={slaSettings} origins={origins} carriers={carriers} paymentMethods={paymentMethods} paymentActions={paymentActions} onClaim={handleClaim} currentUser={session.user.email} isAdmin={isAdmin} perms={perms} onSetPickup={handleSetPickup} onBack={() => setSelectedId(null)}
            onFinalizeStage={handleFinalizeStage} onCancelOrder={handleCancelOrder} onEditStage={handleEditStage}
            onChangeProofs={handleChangeProofs} onPause={handlePause} onResume={handleResume}
            onSaveDraft={(stageId, draft) => handleSaveDraft(selected.id, stageId, draft)} onRemoveRut={handleRemoveRut} onRemovePdf={handleRemovePdf} onAddReturn={handleAddReturn}
            customer={customerStatus(selected, customers, customerTracking)} onConfirmCustomer={handleConfirmCustomer} />
        ) : (
          <OrdersPage orders={orders} now={now} slaSettings={slaSettings} tab={ordersTab} onTabChange={setOrdersTab}
            search={search} onSearch={setSearch} onOpen={openOrder} isCustomerPending={(o) => customerPending(o, customers, customerTracking)} onNew={perms.canCreateOrders ? () => setShowNewOrder(true) : null} />
        )}
      </AppShell>

      {showNewOrder && perms.canCreateOrders && <NewOrderModal customers={customers} onClose={() => setShowNewOrder(false)} onCreate={handleCreate} />}
      {catalogModal && isAdmin && (
        <CatalogModal kind={catalogModal} items={({ origins, carriers, payments: paymentMethods })[catalogModal] || []} onClose={() => setCatalogModal(null)}
          onCreate={(name) => handleCreateCatalogItem(catalogModal, name)} onUpdate={(id, changes) => handleUpdateCatalogItem(catalogModal, id, changes)}
          onDelete={(item) => handleDeleteCatalogItem(catalogModal, item)} usage={(name) => catalogUsage(catalogModal, name, orders)} />
      )}
      {showSlaSettings && isAdmin && <SlaSettingsModal current={slaSettings} hours={getBusinessHours()} hoursInstalled={hoursInstalled} onClose={() => setShowSlaSettings(false)} onSave={handleSaveSlaSettings} />}
      {showPassword && <ChangePasswordModal onClose={() => setShowPassword(false)} notify={notify} />}
      <Toast toast={toast} onClose={closeToast} />
    </>
  );
}
