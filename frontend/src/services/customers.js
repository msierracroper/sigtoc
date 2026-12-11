import { supabase } from "../lib/supabaseClient";
import { nowIso } from "../utils/format";

// Clientes guardados (tabla customers). Devuelve { items, tracked }:
// items = null si falla; tracked = true si la base ya tiene la confirmación del sistema contable
// (script 20261215120000_sigtoc_cliente_contable.sql).
export async function fetchCustomers() {
  const full = await supabase.from("customers").select("id, name, accounting_confirmed, accounting_confirmed_at, accounting_confirmed_by").order("name", { ascending: true });
  if (!full.error) return { items: full.data || [], tracked: true };
  const basic = await supabase.from("customers").select("id, name").order("name", { ascending: true });
  return { items: basic.error ? null : basic.data || [], tracked: false };
}

// Guarda el cliente si es nuevo. Si ya existe (mismo nombre sin importar mayúsculas), no hace nada.
export async function ensureCustomer(name, userId) {
  const { error } = await supabase.from("customers").insert({ name: name.trim(), created_by: userId });
  if (error && error.code !== "23505") return { error };
  return { error: null };
}

// Confirma (o quita la confirmación de) que el cliente del pedido ya está creado en el sistema contable.
// Queda en Actividad (lo registra la base) y en la auditoría del pedido.
export async function confirmCustomer(order, confirmed, userEmail) {
  const { error } = await supabase.rpc("confirm_customer", { p_name: order.cliente, p_confirmed: confirmed });
  if (error) return { error, notInstalled: error.code === "PGRST202" || /confirm_customer/.test(error.message || "") };
  const ts = nowIso();
  const { data: fresh, error: readError } = await supabase.from("orders").select("audit_log").eq("id", order.id).single();
  if (readError) return { error: null }; // la confirmación ya quedó; solo faltó la línea en el pedido
  const action = confirmed
    ? `Cliente “${order.cliente}” confirmado como creado en el sistema contable.`
    : `Se quitó la confirmación del cliente “${order.cliente}” en el sistema contable.`;
  await supabase.from("orders").update({ audit_log: [...(fresh.audit_log || []), { ts, user: userEmail, action }] }).eq("id", order.id);
  return { error: null };
}
