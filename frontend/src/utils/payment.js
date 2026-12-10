// Pago del pedido. Un pedido puede pagarse con varias formas a la vez (pago mixto):
//   payment = {
//     total: 1000000 | null,            // valor del pedido (para avisar cuánto falta)
//     lines: [{ id, method, amount, requiresConfirmation, requiresAuthCode, authCode,
//               confirmed, confirmedBy, confirmedAt, addedBy, addedAt }],
//     paid, paidBy, paidAt,             // resumen calculado: todo pagado y confirmado
//     proofs: [...]                     // comprobantes
//   }
// Las reglas de cada forma de pago se copian a la línea al agregarla: renombrar o cambiar la
// configuración después no altera los pedidos que ya la usan.
//
// Pedidos anteriores (una sola forma de pago: method / requiresConfirmation / authCode / paid)
// se leen como una lista de una línea, sin monto.

export const LEGACY_LINE_ID = "legacy";

export function isLegacyPayment(payment) {
  return !Array.isArray(payment?.lines);
}

export function paymentLines(payment) {
  const p = payment || {};
  if (Array.isArray(p.lines)) return p.lines;
  if (!p.method) return [];
  return [{
    id: LEGACY_LINE_ID, method: p.method, amount: null,
    requiresConfirmation: !!p.requiresConfirmation, requiresAuthCode: !!p.requiresAuthCode, authCode: p.authCode || null,
    confirmed: !!p.paid, confirmedBy: p.paidBy || null, confirmedAt: p.paidAt || null,
  }];
}

export function lineNeedsConfirmation(line) {
  return !!(line.requiresConfirmation && !line.confirmed);
}

// Resumen del pago: total del pedido, cuánto se ha registrado, cuánto falta, líneas sin confirmar y si está pagado.
export function paymentSummary(payment) {
  const p = payment || {};
  const lines = paymentLines(p);
  const total = Number.isFinite(p.total) && p.total > 0 ? p.total : null;
  const sum = lines.reduce((acc, l) => acc + (Number(l.amount) || 0), 0);
  const pending = lines.filter(lineNeedsConfirmation);
  const missing = total != null ? Math.max(0, total - sum) : null;
  const over = total != null ? Math.max(0, sum - total) : 0;
  const missingAmounts = lines.some((l) => !(Number(l.amount) > 0));
  let paid;
  if (isLegacyPayment(p)) paid = !!p.paid; // formato anterior: se respeta lo que se marcó
  else paid = lines.length > 0 && pending.length === 0 && !missingAmounts && (total == null || sum >= total);
  return { lines, total, sum, pending, missing, over, missingAmounts, paid };
}

// Hay pagos que requieren confirmación (ej. transferencia) sin confirmar: no se puede facturar
export function paymentPendingConfirmation(order) {
  return paymentSummary(order?.payment).pending.length > 0;
}

export const PENDING_CONFIRMATION_MESSAGE = "Hay un pago sin confirmar: alguien debe confirmarlo en el panel de Pago antes de facturar.";

// Pedido abierto con pagos sin confirmar (para alertas del panel y del tablero)
export function isPendingPayment(order) {
  return order?.status === "abierto" && paymentPendingConfirmation(order);
}

// Formas de pago sin confirmar, para los avisos ("Transferencia", "Transferencia y Consignación")
export function pendingMethodsText(order) {
  const names = [...new Set(paymentSummary(order?.payment).pending.map((l) => l.method))];
  return names.length <= 1 ? names[0] || "" : `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
}

// Comprobantes de pago del pedido: lista [{ path, name, at, by }].
// Los pedidos anteriores tenían uno solo (proofPath / proofBy / proofAt): se leen como lista de uno.
export function paymentProofs(payment) {
  const p = payment || {};
  if (Array.isArray(p.proofs)) return p.proofs;
  return p.proofPath ? [{ path: p.proofPath, name: null, at: p.proofAt || null, by: p.proofBy || null }] : [];
}
