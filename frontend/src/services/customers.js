import { supabase } from "../lib/supabaseClient";

// Clientes guardados (tabla customers). Devuelve null si falla (p. ej. si el script aún no se corrió).
export async function fetchCustomers() {
  const { data, error } = await supabase.from("customers").select("id, name").order("name", { ascending: true });
  if (error) return null;
  return data || [];
}

// Guarda el cliente si es nuevo. Si ya existe (mismo nombre sin importar mayúsculas), no hace nada.
export async function ensureCustomer(name, userId) {
  const { error } = await supabase.from("customers").insert({ name: name.trim(), created_by: userId });
  if (error && error.code !== "23505") return { error };
  return { error: null };
}
