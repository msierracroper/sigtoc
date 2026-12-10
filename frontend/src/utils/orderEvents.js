import { activePause, slaStatus } from "./sla";
import { paymentSummary } from "./payment";
import { stageClaim } from "./claim";

// Compara dos versiones de la lista de pedidos y devuelve qué pasó, para las alertas sonoras.
// Cada evento: { type, orderId, stage, actor } — actor = quien hizo el cambio (última entrada nueva de la auditoría).

const RECENT_MS = 15 * 60 * 1000; // un pedido "nuevo" debe haberse creado hace poco

function lastActor(prev, next) {
  const a = next.audit_log || [];
  if (prev && a.length <= (prev.audit_log || []).length) return null;
  return a[a.length - 1]?.user || null;
}

export function diffOrders(prevList, nextList) {
  const events = [];
  const prevById = new Map(prevList.map((o) => [o.id, o]));
  for (const next of nextList) {
    const prev = prevById.get(next.id);
    const push = (type) => events.push({ type, orderId: next.id, stage: next.current_stage, actor: lastActor(prev, next) });
    if (!prev) {
      if (Date.now() - new Date(next.created_at).getTime() < RECENT_MS) push("nuevo");
      continue;
    }
    if (prev.status === "abierto" && next.status === "cerrado") push("entregado");
    else if (prev.status === "abierto" && next.status === "cancelado") push("cancelado");
    else if (next.status === "abierto" && next.current_stage > prev.current_stage) push("etapa");

    if (next.status === "abierto") {
      const wasPaused = !!activePause(prev), isPaused = !!activePause(next);
      if (!wasPaused && isPaused) push("standby");
      else if (wasPaused && !isPaused && next.current_stage === prev.current_stage) push("reanudado");

      if (!stageClaim(prev) !== !stageClaim(next) && next.current_stage === prev.current_stage) push("tomado");
    }

    // Pagos sin confirmar: uno nuevo → "pago"; se confirmó alguno → "pagoOk"
    const pBefore = paymentSummary(prev.payment).pending.length, pAfter = paymentSummary(next.payment).pending.length;
    const confirmedBefore = paymentSummary(prev.payment).lines.filter((l) => l.requiresConfirmation && l.confirmed).length;
    const confirmedAfter = paymentSummary(next.payment).lines.filter((l) => l.requiresConfirmation && l.confirmed).length;
    if (next.status === "abierto" && pAfter > pBefore) push("pago");
    else if (confirmedAfter > confirmedBefore) push("pagoOk");
  }
  return events;
}

// Estado de SLA de cada pedido abierto: { [id]: "etapa:estado" }.
export function slaSnapshot(orders, slaSettings, now) {
  const map = {};
  for (const o of orders) {
    const sla = slaStatus(o, slaSettings, now);
    if (sla) map[o.id] = { stage: o.current_stage, state: sla.state };
  }
  return map;
}

// Cambios de SLA entre dos fotos: ok → alerta, y (ok | alerta) → excedido, dentro de la misma etapa.
export function slaTransitions(prevMap, nextMap) {
  const events = [];
  for (const [id, cur] of Object.entries(nextMap)) {
    const before = prevMap[id];
    if (!before || before.stage !== cur.stage) continue;
    if (cur.state === "excedido" && (before.state === "ok" || before.state === "alerta")) events.push({ type: "slaExcedido", orderId: id, stage: cur.stage, actor: null });
    else if (cur.state === "alerta" && before.state === "ok") events.push({ type: "slaAlerta", orderId: id, stage: cur.stage, actor: null });
  }
  return events;
}
