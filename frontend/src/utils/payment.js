// Reglas del pago según la forma de pago elegida. Las reglas se copian al pedido al elegir la forma
// de pago (payment.requiresConfirmation / payment.requiresAuthCode), así renombrar o cambiar la
// configuración después no altera los pedidos que ya la usan.

// Transferencia (o cualquier forma que requiera confirmación) sin confirmar: no se puede facturar
export function paymentPendingConfirmation(order) {
  const p = order?.payment || {};
  return !!(p.method && p.requiresConfirmation && !p.paid);
}

export const PENDING_CONFIRMATION_MESSAGE = "El pago no está confirmado: alguien debe confirmarlo en el panel de Pago antes de facturar.";

// Pedido abierto con el pago sin confirmar (para alertas del panel y del tablero)
export function isPendingPayment(order) {
  return order?.status === "abierto" && paymentPendingConfirmation(order);
}

// Comprobantes de pago del pedido: lista [{ path, name, at, by }].
// Los pedidos anteriores tenían uno solo (proofPath / proofBy / proofAt): se leen como lista de uno.
export function paymentProofs(payment) {
  const p = payment || {};
  if (Array.isArray(p.proofs)) return p.proofs;
  return p.proofPath ? [{ path: p.proofPath, name: null, at: p.proofAt || null, by: p.proofBy || null }] : [];
}
