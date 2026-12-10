import { supabase } from "../lib/supabaseClient";

// Catálogos administrables por el admin: orígenes de venta, transportadoras y formas de pago.
// Misma estructura en ambas tablas: { id, name, active }. Devuelve null si falla (p. ej. si el script aún no se corrió).
export const CATALOG_TABLES = { origins: "sale_origins", carriers: "carriers", payments: "payment_methods" };

export async function fetchCatalog(kind) {
  const { data, error } = await supabase.from(CATALOG_TABLES[kind]).select(kind === "payments" ? "id, name, active, requires_confirmation, requires_auth_code" : "id, name, active").order("name", { ascending: true });
  if (error) return null;
  return data || [];
}

export async function createCatalogItem(kind, name, userId) {
  const { error } = await supabase.from(CATALOG_TABLES[kind]).insert({ name: name.trim(), created_by: userId });
  return { error };
}

// Cuántos pedidos usan una opción (busca el nombre en etapas, borradores, versiones anteriores y pagos).
// Debe coincidir con public.catalog_usage() de la base, que es la que finalmente impide eliminar.
const USAGE_FIELD = { origins: ["stages", "origen"], carriers: ["stages", "transportadora"], payments: ["payment", "method"] };
export function catalogUsage(kind, name, orders) {
  const [column, key] = USAGE_FIELD[kind];
  const needle = `"${key}":${JSON.stringify(name)}`;
  return (orders || []).filter((o) => JSON.stringify(o[column] || {}).includes(needle)).length;
}

// Elimina una opción que nunca se usó. La base lo rechaza (IN_USE:n) si aparece en algún pedido.
export async function deleteCatalogItem(kind, id) {
  const { data, error } = await supabase.from(CATALOG_TABLES[kind]).delete().eq("id", id).select("id");
  if (error) {
    const inUse = /IN_USE:(\d+)/.exec(error.message || "");
    return { error, inUse: inUse ? Number(inUse[1]) : null };
  }
  if (!data?.length) return { error: { message: "sin permiso" } }; // RLS: solo admin (o falta el script)
  return { error: null };
}

export async function updateCatalogItem(kind, id, changes) {
  const { data, error } = await supabase.from(CATALOG_TABLES[kind]).update(changes).eq("id", id).select("id");
  if (!error && !data?.length) return { error: { message: "sin permiso" } }; // RLS: solo admin
  return { error };
}
