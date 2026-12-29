import { itemsFromData, itemLabel } from "./items";
import { paymentSummary } from "./payment";
import { fmtCOP } from "./format";

// Devoluciones de un pedido entregado (orders.returns). Se registran en un solo paso, con su nota crédito.
// { id, at, by, tipo: "total"|"parcial", items: [{ref, serial}], otros: [{descripcion, cantidad}],
//   motivo, valor, reembolso, ncNumero, ncFiles: [{path, name, at, by}], observaciones }

export const RETURN_REASONS = [
  "Producto defectuoso",
  "Garantía",
  "Cambio por otro producto",
  "El cliente desistió de la compra",
  "Error en el despacho (producto equivocado)",
  "Dañado en el transporte",
  "Otro",
];

export const REFUND_METHODS = ["Efectivo", "Transferencia", "Reversión de tarjeta", "Saldo a favor", "Cambio por otro producto"];

export function orderReturns(order) {
  return Array.isArray(order?.returns) ? order.returns : [];
}

// Valor del pedido: el escrito en Pago o, si no hay, la suma de los pagos
export function saleValue(order) {
  const s = paymentSummary(order?.payment);
  return s.total ?? (s.sum > 0 ? s.sum : null);
}

// Artículos con serial que se registraron en Bodega
export function orderItems(order) {
  return itemsFromData(order?.stages?.[2]?.data).filter((i) => i.serial);
}

export function returnsSummary(order) {
  const list = orderReturns(order);
  const valor = list.reduce((a, r) => a + (Number(r.valor) || 0), 0);
  const total = list.some((r) => r.tipo === "total");
  const returnedSerials = new Set(list.flatMap((r) => (r.items || []).map((i) => i.serial)));
  const sale = saleValue(order);
  return {
    count: list.length, valor, total, partial: list.length > 0 && !total, returnedSerials,
    saleValue: sale, pendingValue: sale != null ? Math.max(0, sale - valor) : null,
  };
}

export function ncNumbers(order) {
  return orderReturns(order).map((r) => r.ncNumero).filter(Boolean);
}

// Texto para la auditoría
export function describeReturn(r) {
  const parts = [`Devolución ${r.tipo === "total" ? "total" : "parcial"} registrada`];
  const arts = [...(r.items || []).map(itemLabel), ...(r.otros || []).map((o) => `${o.cantidad > 1 ? `${o.cantidad} × ` : ""}${o.descripcion}`)];
  if (arts.length) parts.push(`Artículos: ${arts.join(", ")}`);
  parts.push(`Motivo: ${r.motivo}`);
  parts.push(`Valor: ${fmtCOP(r.valor)}`);
  parts.push(`Nota crédito N.º ${r.ncNumero} (${(r.ncFiles || []).length} archivo${(r.ncFiles || []).length !== 1 ? "s" : ""})`);
  if (r.reembolso) parts.push(`Reembolso: ${r.reembolso}`);
  if (r.observaciones) parts.push(`Observaciones: “${r.observaciones}”`);
  return parts.join(". ") + ".";
}
