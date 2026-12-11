// Cliente creado en el sistema contable: la confirmación vive en la tabla customers (por cliente).
// tracked = false si la función aún no está instalada en la base (no se bloquea nada).
export const CUSTOMER_PENDING_MESSAGE = "El cliente no está confirmado como creado en el sistema contable: alguien debe confirmarlo antes de facturar.";

const norm = (s) => (s || "").trim().toLowerCase();

export function findCustomer(customers, name) {
  return (customers || []).find((c) => norm(c.name) === norm(name)) || null;
}

// { confirmed, by, at } del cliente del pedido, o null si no se puede saber
export function customerStatus(order, customers, tracked) {
  if (!tracked || !Array.isArray(customers) || !order?.cliente) return null;
  const c = findCustomer(customers, order.cliente);
  return c?.accounting_confirmed
    ? { confirmed: true, by: c.accounting_confirmed_by, at: c.accounting_confirmed_at }
    : { confirmed: false };
}

export function customerPending(order, customers, tracked) {
  const s = customerStatus(order, customers, tracked);
  return !!s && !s.confirmed;
}
