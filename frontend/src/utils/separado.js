import { paymentSummary } from "./payment";
import { fmtCOP } from "./format";

// Separado: el cliente va pagando el pedido con abonos hasta una fecha límite.
// El pedido avanza normal hasta Facturación; al terminarla, si queda saldo, entra a Despacho en
// stand by automático (el SLA no corre) y sale solo cuando el pago queda completo y confirmado.
// Se marca en el Ingreso: stages[1].data.separado = true, separadoLimite = "AAAA-MM-DD".

export const SEPARADO_DUE_SOON_DAYS = 3; // "por vencer" cuando faltan 3 días o menos

export function separadoReason(saldo) {
  return `Separado: esperando pago completo${saldo > 0 ? ` (saldo ${fmtCOP(saldo)})` : ""}`;
}

function ingreso(order) {
  const st = order?.stages?.[1] || {};
  return order?.current_stage === 1 && order?.status === "abierto" ? { ...st.data, ...st.draft } : st.data || {};
}

export function isSeparado(order) { return !!ingreso(order).separado; }

// Fecha de hoy en Colombia ("AAAA-MM-DD")
export function todayCO(now = Date.now()) { return new Date(now - 5 * 3600000).toISOString().slice(0, 10); }

function daysBetween(fromYmd, toYmd) {
  return Math.round((Date.parse(`${toYmd}T00:00:00Z`) - Date.parse(`${fromYmd}T00:00:00Z`)) / 86400000);
}

// Estado del separado, o null si el pedido no es separado
export function separadoInfo(order, now = Date.now()) {
  if (!isSeparado(order)) return null;
  const d = ingreso(order);
  const s = paymentSummary(order.payment);
  const limite = d.separadoLimite || null;
  const daysLeft = limite ? daysBetween(todayCO(now), limite) : null;
  const lastPaymentAt = s.lines.reduce((acc, l) => (l.addedAt && (!acc || l.addedAt > acc) ? l.addedAt : acc), null);
  const open = order.status === "abierto";
  const paid = s.paid;
  return {
    limite, daysLeft, total: s.total, abonado: s.sum, saldo: s.total != null ? Math.max(0, s.total - s.sum) : null,
    pendingConfirmation: s.pending.length > 0, paid, lastPaymentAt,
    overdue: open && !paid && daysLeft != null && daysLeft < 0,
    dueSoon: open && !paid && daysLeft != null && daysLeft >= 0 && daysLeft <= SEPARADO_DUE_SOON_DAYS,
  };
}

// "vence hoy" / "vence mañana" / "vence en 5 días" / "vencido hace 2 días"
export function deadlineText(info) {
  if (!info?.limite) return "sin fecha límite";
  const n = info.daysLeft;
  if (n < 0) return `vencido hace ${-n} día${n === -1 ? "" : "s"}`;
  if (n === 0) return "vence hoy";
  if (n === 1) return "vence mañana";
  return `vence en ${n} días`;
}

export function fmtYmd(ymd) {
  if (!ymd) return "—";
  return new Date(`${ymd}T12:00:00Z`).toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export const SEPARADO_UNPAID_MESSAGE = "Es un separado con saldo pendiente: solo se puede despachar cuando el pago esté completo y confirmado.";
