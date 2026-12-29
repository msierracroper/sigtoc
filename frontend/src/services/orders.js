import { supabase } from "../lib/supabaseClient";
import { STAGES } from "../constants/stages";
import { nowIso, fmtMinutes, fmtCOP } from "../utils/format";
import { describeStageChanges, describeDraftChanges, describeStageData } from "../utils/stageDiff";
import { deleteDocument } from "./storage";
import { orderPdfs, pdfData } from "../utils/orderFiles";
import { isSeparado, separadoReason } from "../utils/separado";
import { describeReturn } from "../utils/returns";
import { paymentProofs, paymentLines, paymentSummary, isLegacyPayment, LEGACY_LINE_ID } from "../utils/payment";

export const PREORDER_REASON = "Preventa: esperando la llegada de la mercancía";

function makeOrderId(existingCount) {
  const year = new Date().getFullYear();
  const rand = Math.random().toString(36).slice(2, 5).toUpperCase();
  return `PED-${year}-${String(existingCount + 1).padStart(4, "0")}-${rand}`;
}

// Devuelve null si falla
// Columnas que usa la lista de pedidos. No incluye whatsapp_log (el centro de notificaciones de cada pedido):
// solo se ve en el detalle y se descarga al abrirlo (fetchWhatsappLog). Ahorra transferencia del plan de Supabase.
const BASE_COLUMNS = "id, cliente, created_at, created_by, created_by_email, status, current_stage, sla_config, stages, audit_log, updated_at, cancel_info, payment";
// "returns" (devoluciones) existe solo después del script 20261229120000_sigtoc_devoluciones.sql.
// Si aún no se corrió, se carga sin esa columna para que la app no se caiga.
let returnsInstalled = true;
const listColumns = () => (returnsInstalled ? `${BASE_COLUMNS}, returns` : BASE_COLUMNS);
export function returnsAvailable() { return returnsInstalled; }
const missingColumn = (error) => error && (error.code === "42703" || /returns/.test(error.message || ""));
async function selectOrders(build) {
  let { data, error } = await build(listColumns());
  if (missingColumn(error) && returnsInstalled) { returnsInstalled = false; ({ data, error } = await build(listColumns())); }
  return { data, error };
}

export async function fetchWhatsappLog(orderId) {
  const { data, error } = await supabase.from("orders").select("whatsapp_log").eq("id", orderId).single();
  if (error) return null;
  return data?.whatsapp_log || [];
}

// Auditoría y notificaciones guardadas, para agregar una línea sin pisar lo que otros acaban de escribir
async function freshLogs(orderId) {
  const { data, error } = await supabase.from("orders").select("audit_log, whatsapp_log").eq("id", orderId).single();
  if (error) return { error };
  return { audit_log: data.audit_log || [], whatsapp_log: data.whatsapp_log || [] };
}

export async function fetchOrders() {
  const { data, error } = await selectOrders((cols) => supabase.from("orders").select(cols).order("created_at", { ascending: true }));
  if (error) return null;
  return data || [];
}

// Solo algunos pedidos (los que cambiaron): mucho más liviano que volver a traerlos todos
export async function fetchOrdersByIds(ids) {
  const { data, error } = await selectOrders((cols) => supabase.from("orders").select(cols).in("id", ids));
  if (error) return null;
  return data || [];
}

// Devolución (parcial o total) de un pedido entregado, con su nota crédito. Se agrega a lo guardado en la base.
export async function addReturn(order, ret, userEmail) {
  const ts = nowIso();
  const { data: fresh, error: readError } = await supabase.from("orders").select("returns, audit_log, status").eq("id", order.id).single();
  if (readError) return { error: readError };
  if (fresh.status !== "cerrado") return { error: { code: "not_delivered", message: "Solo se pueden registrar devoluciones en pedidos entregados." } };
  const entry = { ...ret, id: `dev-${Date.now().toString(36)}`, at: ts, by: userEmail };
  const returns = [...(fresh.returns || []), entry];
  const audit_log = [...(fresh.audit_log || []), { ts, user: userEmail, action: describeReturn(entry) }];
  const { error } = await supabase.from("orders").update({ returns, audit_log }).eq("id", order.id);
  return { error };
}

export async function createOrder({ cliente, user, slaSettings, existingCount }) {
  const ts = nowIso();
  const id = makeOrderId(existingCount);
  const newOrder = {
    id,
    cliente: cliente || "Cliente sin nombre",
    created_by: user.id,
    created_by_email: user.email,
    status: "abierto",
    current_stage: 1,
    sla_config: slaSettings,
    stages: {
      1: { startedAt: ts, completedAt: null, data: {} },
      2: { startedAt: null, completedAt: null, data: {} },
      3: { startedAt: null, completedAt: null, data: {} },
      4: { startedAt: null, completedAt: null, data: {} },
    },
    audit_log: [{ ts, user: user.email, action: "Pedido creado. Registro de auditoría iniciado." }],
    whatsapp_log: [{ ts, text: "Pedido registrado. Auditoría en curso." }],
  };
  const { error } = await supabase.from("orders").insert(newOrder);
  return { id, error };
}

// Cancelar pedido (motivo obligatorio)
export async function cancelOrder(order, reason, userEmail) {
  const ts = nowIso();
  const cancel_info = { reason, by: userEmail, at: ts };
  // si estaba en stand by, la pausa se cierra con la cancelación
  const n = order.current_stage;
  const pauses = order.stages[n]?.pauses;
  const stages = pauses?.length && !pauses[pauses.length - 1].until
    ? { ...order.stages, [n]: { ...order.stages[n], pauses: [...pauses.slice(0, -1), { ...pauses[pauses.length - 1], until: ts, resumedBy: userEmail }] } }
    : order.stages;
  const logs = await freshLogs(order.id);
  if (logs.error) return { error: logs.error };
  const audit_log = [...logs.audit_log, {
    ts, user: userEmail,
    action: `Pedido cancelado en etapa ${order.current_stage} (${STAGES[order.current_stage - 1].name}). Motivo: ${reason}`,
  }];
  const whatsapp_log = [...logs.whatsapp_log, { ts, text: `Pedido ${order.id} cancelado: ${reason}` }];
  const { error } = await supabase.from("orders")
    .update({ status: "cancelado", cancel_info, audit_log, whatsapp_log, stages })
    .eq("id", order.id);
  return { error };
}

// Edita una etapa ya completada: el dato anterior se guarda en editHistory (v1, v2...)
// Edita una etapa ya finalizada: la versión anterior queda en el historial y la auditoría dice quién cambió qué.
// Si no cambió nada, no guarda (unchanged: true).
// orderChanges = { cliente } (solo en Ingreso): datos del pedido que se corrigen junto con la etapa.
export async function editStage(order, stageId, newData, userEmail, orderChanges = {}) {
  const ts = nowIso();
  const currentStage = order.stages[stageId];
  const changes = [];
  const newCliente = stageId === 1 && orderChanges.cliente && orderChanges.cliente !== order.cliente ? orderChanges.cliente : null;
  if (newCliente) changes.push(`Cliente: “${order.cliente}” → “${newCliente}”`);
  // El RUT quitado al editar Ingreso se elimina también del almacenamiento
  const rutRemoved = stageId === 1 && currentStage.data?.rutPath && !newData.rutPath ? currentStage.data.rutPath : null;
  const pdfsRemoved = stageId === 1 ? orderPdfs(currentStage.data).filter((f) => !orderPdfs(newData).some((n) => n.path === f.path)) : [];
  changes.push(...describeStageChanges(stageId, currentStage.data, newData).map((c) => (rutRemoved && c === "RUT: quitado" ? "RUT: quitado y eliminado del almacenamiento" : c)));
  if (!changes.length) return { error: null, unchanged: true };
  const editHistory = [
    ...(currentStage.editHistory || []),
    { data: currentStage.data, editedAt: ts, editedBy: userEmail, version: (currentStage.editHistory?.length || 0) + 1, changes },
  ];
  const stages = { ...order.stages, [stageId]: { ...currentStage, data: newData, editHistory } };
  const newVersion = editHistory.length + 1;
  const audit_log = [...order.audit_log, {
    ts, user: userEmail,
    action: `Etapa ${stageId} (${STAGES[stageId - 1].name}) editada (v${newVersion}). ${changes.join(". ")}.`,
  }];
  const { error } = await supabase.from("orders").update({ stages, audit_log, ...(newCliente ? { cliente: newCliente } : {}) }).eq("id", order.id);
  let fileError = null;
  if (!error && rutRemoved) fileError = (await deleteDocument(rutRemoved)).error;
  for (const f of error ? [] : pdfsRemoved) fileError = (await deleteDocument(f.path)).error || fileError;
  return { error, version: newVersion, fileError };
}

// Quita un PDF del pedido en el Ingreso en curso: lo elimina del almacenamiento y lo registra en la auditoría
export async function removeOrderPdf(order, file, userEmail) {
  const ts = nowIso();
  const { data: fresh, error: readError } = await supabase.from("orders").select("stages, audit_log").eq("id", order.id).single();
  if (readError) return { error: readError };
  const { error: fileError } = await deleteDocument(file.path);
  if (fileError) return { error: fileError };
  const st1 = fresh.stages?.[1] || {};
  const strip = (d) => { const files = orderPdfs(d).filter((f) => f.path !== file.path); return { ...d, ...pdfData(files) }; };
  const stages = { ...fresh.stages, 1: { ...st1, ...(st1.draft ? { draft: strip(st1.draft) } : {}), ...(orderPdfs(st1.data).length ? { data: strip(st1.data) } : {}) } };
  const audit_log = [...(fresh.audit_log || []), { ts, user: userEmail, action: `PDF del pedido quitado y eliminado del almacenamiento${file.name ? ` (${file.name})` : ""}.` }];
  const { error } = await supabase.from("orders").update({ stages, audit_log }).eq("id", order.id);
  return { error };
}

// Quita el RUT del Ingreso en curso: lo elimina del almacenamiento y lo registra en la auditoría
export async function removeRut(order, userEmail) {
  const ts = nowIso();
  const { data: fresh, error: readError } = await supabase.from("orders").select("stages, audit_log").eq("id", order.id).single();
  if (readError) return { error: readError };
  const st1 = fresh.stages?.[1] || {};
  const path = st1.draft?.rutPath || st1.data?.rutPath || `${order.id}/rut.pdf`;
  const { error: fileError } = await deleteDocument(path);
  if (fileError) return { error: fileError };
  const stages = { ...fresh.stages, 1: { ...st1, ...(st1.draft ? { draft: { ...st1.draft, rutPath: null } } : {}), ...(st1.data?.rutPath ? { data: { ...st1.data, rutPath: null } } : {}) } };
  const audit_log = [...(fresh.audit_log || []), { ts, user: userEmail, action: "RUT quitado y eliminado del almacenamiento." }];
  const { error } = await supabase.from("orders").update({ stages, audit_log }).eq("id", order.id);
  return { error };
}

// Completa la etapa activa y arranca la siguiente (o cierra el pedido en la etapa 4).
// Parte de lo guardado en la base (no de la copia en pantalla), para no pisar borradores, pagos o
// auditoría que se hayan guardado un instante antes.
export async function finalizeStage(staleOrder, stageId, data, userEmail) {
  const ts = nowIso();
  const { data: fresh, error: readError } = await supabase.from("orders")
    .select("stages, audit_log, whatsapp_log, status, current_stage, payment").eq("id", staleOrder.id).single();
  if (readError) return { error: readError };
  if (fresh.status !== "abierto" || fresh.current_stage !== stageId || fresh.stages?.[stageId]?.completedAt) {
    return { error: { code: "stale", message: "Esta etapa ya fue finalizada o el pedido cambió. Actualiza la página." } };
  }
  const order = { ...staleOrder, ...fresh, audit_log: fresh.audit_log || [], whatsapp_log: fresh.whatsapp_log || [] };
  const stageRest = { ...order.stages[stageId] };
  delete stageRest.draft; // el borrador ya no hace falta al finalizar
  delete stageRest.claim; // al finalizar, el pedido deja de estar tomado
  const stages = { ...order.stages, [stageId]: { ...stageRest, completedAt: ts, data } };
  let current_stage = order.current_stage;
  let status = order.status;
  const audit_log = [...order.audit_log];
  const whatsapp_log = [...order.whatsapp_log];
  // Preventa: al terminar Ingreso el pedido pasa a Bodega pero queda en stand by hasta que llegue la mercancía
  const holdForPreorder = stageId === 1 && !!data.preventa;
  // Separado: al terminar Facturación, si queda saldo, pasa a Despacho en stand by hasta que el pago esté completo
  const paySummary = paymentSummary(order.payment);
  const holdForSeparado = stageId === 3 && isSeparado(order) && !paySummary.paid;

  const messages = {
    1: `Pedido ${order.id} creado. Archivos PDF y RUT cargados correctamente.`,
    2: `Seriales de ${order.id} adjuntados: ${data.seriales}.`,
    3: `Pedido ${order.id} facturado. Factura N.º ${data.factura}.`,
    4: `Pedido ${order.id} entregado. Proceso cerrado y auditado.`,
  };
  const details = describeStageData(stageId, data);
  audit_log.push({ ts, user: userEmail, action: `Etapa ${stageId} (${STAGES[stageId - 1].name}) finalizada.` + (details.length ? ` ${details.join(". ")}.` : "") });
  whatsapp_log.push({ ts, text: messages[stageId] });

  if (holdForPreorder) {
    current_stage = 2;
    stages[2] = { ...stages[2], startedAt: ts, pauses: [{ since: ts, until: null, reason: PREORDER_REASON, kind: "preventa", by: userEmail }] };
    audit_log.push({ ts, user: userEmail, action: `Pedido en stand by en etapa 2 (Bodega). Motivo: ${PREORDER_REASON}` });
    whatsapp_log.push({ ts, text: `Pedido ${order.id} en espera: preventa, se procesará cuando llegue la mercancía.` });
  } else if (holdForSeparado) {
    current_stage = 4;
    const saldo = paySummary.total != null ? Math.max(0, paySummary.total - paySummary.sum) : 0;
    const reason = separadoReason(saldo);
    stages[4] = { ...stages[4], startedAt: ts, pauses: [{ since: ts, until: null, reason, kind: "separado", by: userEmail }] };
    audit_log.push({ ts, user: userEmail, action: `Pedido en stand by en etapa 4 (Despacho). Motivo: ${reason}` });
    whatsapp_log.push({ ts, text: `Separado ${order.id} facturado: se despacha cuando el cliente termine de pagar.` });
  } else if (stageId < 4) {
    current_stage = stageId + 1;
    stages[current_stage] = { ...stages[current_stage], startedAt: ts };
  } else {
    status = "cerrado";
  }

  const { error } = await supabase.from("orders")
    .update({ stages, current_stage, status, audit_log, whatsapp_log })
    .eq("id", order.id);
  return { error };
}

// Borrador de la etapa activa: lo que se lleva capturado antes de "Finalizar" (se guarda solo).
// Vive en stages[n].draft. Los cambios puntuales (seriales, archivos, selecciones) quedan en la auditoría
// al guardarse; el texto libre queda completo al finalizar la etapa.
// Tomar (take = true) o liberar el pedido en su etapa actual. Lo decide la base, con la fila bloqueada.
// takenBy: quién lo tiene, si otro lo tomó primero (o si no se puede liberar porque es de otro).
export async function claimOrder(orderId, take) {
  const { error } = await supabase.rpc("claim_order", { p_order_id: orderId, p_take: take });
  if (!error) return { error: null };
  const msg = `${error.code || ""} ${error.message || ""}`;
  const m = /(?:TAKEN_BY|NOT_HOLDER):(\S+)/.exec(msg);
  return { error, takenBy: m ? m[1] : null, notInstalled: /PGRST202|claim_order/.test(msg) && !m && !/NOT_OPEN|NOT_FOUND/.test(msg) };
}

// Siempre parte de lo guardado en la base: si la etapa ya se finalizó (o el pedido se cerró) no escribe nada,
// para que un borrador que llega tarde no borre la etapa finalizada.
export async function saveStageDraft(order, stageId, draft, userEmail) {
  const ts = nowIso();
  const { data: fresh, error: readError } = await supabase.from("orders")
    .select("stages, audit_log, status, current_stage").eq("id", order.id).single();
  if (readError) return { error: readError };
  if (fresh.status !== "abierto" || fresh.current_stage !== stageId || fresh.stages?.[stageId]?.completedAt) return { error: null, skipped: true };
  const stages = { ...fresh.stages, [stageId]: { ...fresh.stages[stageId], draft: { ...draft, savedAt: ts } } };
  const changes = userEmail ? describeDraftChanges(stageId, fresh.stages[stageId]?.draft, draft) : [];
  if (!changes.length) {
    const { error } = await supabase.from("orders").update({ stages }).eq("id", order.id);
    return { error, stages };
  }
  const text = changes.join("; ");
  const audit_log = [...(fresh.audit_log || []), { ts, user: userEmail, action: `${STAGES[stageId - 1].name} (en curso): ${text.charAt(0).toUpperCase()}${text.slice(1)}.` }];
  const { error } = await supabase.from("orders").update({ stages, audit_log }).eq("id", order.id);
  return { error, stages, audit_log };
}

// Despacho: la transportadora ya recogió el pedido pero la guía llega después (el SLA sigue contando).
// Queda en stages[4].pickup y en la auditoría.
export async function setPickupPending(order, pending, transportadora, userEmail) {
  const ts = nowIso();
  const prev = order.stages[4]?.pickup || {};
  const pickup = pending
    ? { awaitingGuide: true, at: ts, by: userEmail, transportadora }
    : { ...prev, awaitingGuide: false, clearedAt: ts, clearedBy: userEmail };
  const stages = { ...order.stages, 4: { ...order.stages[4], pickup } };
  const logs = await freshLogs(order.id);
  if (logs.error) return { error: logs.error };
  const audit_log = [...logs.audit_log, { ts, user: userEmail, action: pending
    ? `Pedido recogido por ${transportadora}; pendiente de recibir la guía.`
    : "Se desmarcó \"Recogido, pendiente de guía\"." }];
  const whatsapp_log = pending ? [...logs.whatsapp_log, { ts, text: `Pedido ${order.id} recogido por ${transportadora}. Guía pendiente.` }] : logs.whatsapp_log;
  const { error } = await supabase.from("orders").update({ stages, audit_log, whatsapp_log }).eq("id", order.id);
  return { error };
}

// Stand by: congela el SLA de la etapa activa hasta que se reanude. Motivo obligatorio.
export async function pauseOrder(order, reason, userEmail) {
  const ts = nowIso();
  const n = order.current_stage;
  const stage = order.stages[n];
  const stages = { ...order.stages, [n]: { ...stage, pauses: [...(stage.pauses || []), { since: ts, until: null, reason, kind: "manual", by: userEmail }] } };
  const logs = await freshLogs(order.id);
  if (logs.error) return { error: logs.error };
  const audit_log = [...logs.audit_log, { ts, user: userEmail, action: `Pedido en stand by en etapa ${n} (${STAGES[n - 1].name}). Motivo: ${reason}` }];
  const whatsapp_log = [...logs.whatsapp_log, { ts, text: `Pedido ${order.id} en stand by: ${reason}` }];
  const { error } = await supabase.from("orders").update({ stages, audit_log, whatsapp_log }).eq("id", order.id);
  return { error };
}

// Reanuda el flujo: cierra la pausa abierta; el SLA sigue desde donde quedó
export async function resumeOrder(order, userEmail) {
  const ts = nowIso();
  const n = order.current_stage;
  const stage = order.stages[n];
  const pauses = [...(stage.pauses || [])];
  const open = pauses[pauses.length - 1];
  if (!open || open.until) return { error: null };
  pauses[pauses.length - 1] = { ...open, until: ts, resumedBy: userEmail };
  const minutes = (new Date(ts) - new Date(open.since)) / 60000;
  const stages = { ...order.stages, [n]: { ...stage, pauses } };
  const what = open.kind === "preventa" ? "Llegó la mercancía de preventa; se reanuda Bodega" : "Pedido reanudado";
  const logs = await freshLogs(order.id);
  if (logs.error) return { error: logs.error };
  const audit_log = [...logs.audit_log, { ts, user: userEmail, action: `${what}. Estuvo en stand by ${fmtMinutes(minutes)}.` }];
  const whatsapp_log = [...logs.whatsapp_log, { ts, text: open.kind === "preventa" ? `Llegó la mercancía del pedido ${order.id}. Pasa a Bodega.` : `Pedido ${order.id} reanudado.` }];
  const { error } = await supabase.from("orders").update({ stages, audit_log, whatsapp_log }).eq("id", order.id);
  return { error };
}

// ---------- Pago (puede ser mixto: varias formas de pago con su monto) ----------
// Todas las operaciones leen el pago guardado más reciente antes de cambiarlo (dos personas pueden
// estar registrando pagos a la vez) y recalculan el resumen "pagado". Cada cambio queda en la auditoría.

function newLineId() {
  return (crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`).slice(0, 12);
}

// Pasa un pago del formato anterior (una sola forma de pago) a la lista de pagos
function toLinesFormat(prev) {
  if (!isLegacyPayment(prev)) return { ...prev };
  const { method, requiresConfirmation, requiresAuthCode, authCode, ...rest } = prev || {};
  return { ...rest, lines: paymentLines(prev).map((l) => ({ ...l, id: newLineId() })) };
}

// Recalcula paid / paidBy / paidAt según las líneas y el total
function withPaidSummary(payment, prevPaid, userEmail, ts) {
  const { paid } = paymentSummary(payment);
  if (paid === !!prevPaid) return { ...payment, paid };
  return { ...payment, paid, paidBy: paid ? userEmail : null, paidAt: paid ? ts : null };
}

async function mutatePayment(order, userEmail, change) {
  const ts = nowIso();
  const { data: fresh, error: readError } = await supabase.from("orders").select("payment, audit_log, whatsapp_log").eq("id", order.id).single();
  if (readError) return { error: readError };
  const prev = fresh.payment || {};
  const result = change(prev, ts);
  if (result.error) return { error: result.error };
  const payment = result.payment;
  const summaryBefore = paymentSummary(prev), summaryAfter = paymentSummary(payment);
  const actions = [result.action];
  if (summaryAfter.paid && !summaryBefore.paid) actions.push("Pago completo.");
  const audit_log = [...(fresh.audit_log || []), { ts, user: userEmail, action: actions.join(" ") }];
  const whatsapp_log = summaryAfter.paid && !summaryBefore.paid
    ? [...(fresh.whatsapp_log || []), { ts, text: `Pago del pedido ${order.id} completo.` }] : fresh.whatsapp_log || [];
  const { error } = await supabase.from("orders").update({ payment, audit_log, whatsapp_log }).eq("id", order.id);
  return { error, payment };
}

function lineLabel(l) { return `${l.method}${Number(l.amount) > 0 ? ` por ${fmtCOP(l.amount)}` : ""}`; }

// Agrega una forma de pago. rules = { requiresConfirmation, requiresAuthCode } de la forma elegida (se copian a la línea).
export async function addPaymentLine(order, { method, amount, authCode, rules }, userEmail) {
  return mutatePayment(order, userEmail, (prev, ts) => {
    const base = toLinesFormat(prev);
    const line = {
      id: newLineId(), method, amount: Number(amount) || 0,
      requiresConfirmation: !!rules?.requiresConfirmation, requiresAuthCode: !!rules?.requiresAuthCode,
      authCode: rules?.requiresAuthCode ? (authCode || "").trim() || null : null,
      confirmed: false, confirmedBy: null, confirmedAt: null, addedBy: userEmail, addedAt: ts,
    };
    const payment = withPaidSummary({ ...base, lines: [...base.lines, line] }, prev.paid, userEmail, ts);
    const action = `Pago agregado: ${lineLabel(line)}${line.authCode ? ` (código ${line.authCode})` : ""}${line.requiresConfirmation ? " — sin confirmar" : ""}.`;
    return { payment, action };
  });
}

// Corrige el monto o el código de autorización de una forma de pago
export async function updatePaymentLine(order, lineId, { amount, authCode }, userEmail) {
  return mutatePayment(order, userEmail, (prev, ts) => {
    const base = toLinesFormat(prev);
    const idx = lineId === LEGACY_LINE_ID ? 0 : base.lines.findIndex((l) => l.id === lineId);
    const old = base.lines[idx];
    if (!old) return { error: { message: "La forma de pago ya no existe." } };
    const next = { ...old };
    const changes = [];
    if (amount !== undefined && Number(amount) !== Number(old.amount)) {
      next.amount = Number(amount) || 0;
      changes.push(`monto ${Number(old.amount) > 0 ? fmtCOP(old.amount) : "sin registrar"} → ${fmtCOP(next.amount)}`);
    }
    if (authCode !== undefined && (authCode.trim() || null) !== (old.authCode || null)) {
      next.authCode = authCode.trim() || null;
      changes.push(next.authCode ? `código ${old.authCode ? `${old.authCode} → ` : ""}${next.authCode}` : "se quitó el código");
    }
    if (!changes.length) return { error: { unchanged: true } };
    const lines = base.lines.map((l, i) => (i === idx ? next : l));
    return { payment: withPaidSummary({ ...base, lines }, prev.paid, userEmail, ts), action: `Pago por ${old.method} corregido: ${changes.join(", ")}.` };
  });
}

// Quita una forma de pago
export async function removePaymentLine(order, lineId, userEmail) {
  return mutatePayment(order, userEmail, (prev, ts) => {
    const base = toLinesFormat(prev);
    const idx = lineId === LEGACY_LINE_ID ? 0 : base.lines.findIndex((l) => l.id === lineId);
    const old = base.lines[idx];
    if (!old) return { error: { message: "La forma de pago ya no existe." } };
    const lines = base.lines.filter((_, i) => i !== idx);
    return { payment: withPaidSummary({ ...base, lines }, prev.paid, userEmail, ts), action: `Pago quitado: ${lineLabel(old)}.` };
  });
}

// Confirma (o quita la confirmación de) un pago que la requiere, ej. una transferencia.
// En pedidos del formato anterior solo cambia paid / paidBy / paidAt (lo único que puede tocar el facturador).
export async function confirmPaymentLine(order, lineId, confirmed, userEmail) {
  return mutatePayment(order, userEmail, (prev, ts) => {
    if (isLegacyPayment(prev)) {
      const payment = { ...prev, paid: confirmed, paidBy: confirmed ? userEmail : null, paidAt: confirmed ? ts : null };
      return { payment, action: confirmed ? `Pago por ${prev.method || "—"} confirmado.` : `Se quitó la confirmación del pago por ${prev.method || "—"}.` };
    }
    const old = prev.lines.find((l) => l.id === lineId);
    if (!old) return { error: { message: "La forma de pago ya no existe." } };
    const lines = prev.lines.map((l) => (l.id === lineId ? { ...l, confirmed, confirmedBy: confirmed ? userEmail : null, confirmedAt: confirmed ? ts : null } : l));
    const payment = withPaidSummary({ ...prev, lines }, prev.paid, userEmail, ts);
    return { payment, action: confirmed ? `Pago confirmado: ${lineLabel(old)}.` : `Se quitó la confirmación del pago: ${lineLabel(old)}.` };
  });
}

// Separado pagado completo: lo saca del stand by de Despacho (lo decide la base, para cualquier rol)
export async function resumeSeparado(orderId) {
  const { data, error } = await supabase.rpc("resume_separado", { p_order_id: orderId });
  return { resumed: !!data, error };
}

// Valor total del pedido (null = sin definir)
export async function setPaymentTotal(order, total, userEmail) {
  return mutatePayment(order, userEmail, (prev, ts) => {
    const base = toLinesFormat(prev);
    const value = Number(total) > 0 ? Number(total) : null;
    if (value === (base.total ?? null)) return { error: { unchanged: true } };
    const action = value == null ? "Se quitó el valor del pedido."
      : base.total ? `Valor del pedido cambiado: ${fmtCOP(base.total)} → ${fmtCOP(value)}.` : `Valor del pedido: ${fmtCOP(value)}.`;
    return { payment: withPaidSummary({ ...base, total: value }, prev.paid, userEmail, ts), action };
  });
}

// (anterior) Marcar pagado sin forma de pago — se conserva para pedidos del formato anterior
export async function setPaid(order, paid, userEmail) {
  return mutatePayment(order, userEmail, (prev, ts) => ({
    payment: { ...prev, paid, paidBy: paid ? userEmail : null, paidAt: paid ? ts : null },
    action: paid ? "Pedido marcado como pagado." : "Se desmarcó el pago del pedido.",
  }));
}

// Comprobantes de pago (puede haber varios, ej. dos transferencias de bancos distintos).
// add = true agrega el archivo; add = false lo quita de la lista. Cada cambio queda en la auditoría.
export async function changePaymentProofs(order, { add, path, name }, userEmail) {
  const ts = nowIso();
  // Se lee lo último guardado: al subir varios archivos seguidos, cada uno parte de la lista ya actualizada.
  const { data: fresh, error: readError } = await supabase.from("orders").select("payment, audit_log").eq("id", order.id).single();
  if (readError) return { error: readError };
  const prev = fresh.payment || {};
  const current = paymentProofs(prev);
  const proofs = add ? [...current, { path, name: name || null, at: ts, by: userEmail }] : current.filter((p) => p.path !== path);
  const payment = { ...prev, proofs };
  delete payment.proofPath; delete payment.proofBy; delete payment.proofAt; // formato anterior (uno solo)
  const n = proofs.length;
  const action = `${add ? "Comprobante de pago agregado" : "Comprobante de pago quitado"}${name ? ` (${name})` : ""}. ${n === 0 ? "Sin comprobantes." : n === 1 ? "1 comprobante en total." : `${n} comprobantes en total.`}`;
  const audit_log = [...(fresh.audit_log || []), { ts, user: userEmail, action }];
  const { error } = await supabase.from("orders").update({ payment, audit_log }).eq("id", order.id);
  return { error };
}

// (anterior) Guarda o quita un único comprobante — se conserva por compatibilidad
export async function setPaymentProof(order, path, userEmail) {
  const ts = nowIso();
  const payment = { ...(order.payment || {}), proofPath: path, proofBy: path ? userEmail : null, proofAt: path ? ts : null };
  const audit_log = [...order.audit_log, { ts, user: userEmail, action: path ? "Comprobante de pago cargado." : "Se quitó el comprobante de pago." }];
  const { error } = await supabase.from("orders").update({ payment, audit_log }).eq("id", order.id);
  return { error };
}
