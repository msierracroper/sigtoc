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

export async function updateCatalogItem(kind, id, changes) {
  const { data, error } = await supabase.from(CATALOG_TABLES[kind]).update(changes).eq("id", id).select("id");
  if (!error && !data?.length) return { error: { message: "sin permiso" } }; // RLS: solo admin
  return { error };
}
