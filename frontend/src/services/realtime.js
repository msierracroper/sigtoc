import { supabase } from "../lib/supabaseClient";

// Escucha cambios en orders y app_settings (Supabase Realtime). Devuelve la función para desuscribirse.
// onOrders(payload) recibe el cambio (eventType, new.id / old.id) para refrescar solo ese pedido.
// onReconnect: el canal se volvió a conectar (puede haberse perdido algún cambio mientras tanto).
export function subscribeToChanges({ onOrders, onSettings, onReconnect }) {
  let wasConnected = false;
  const channel = supabase
    .channel("orders-realtime")
    .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, (payload) => onOrders(payload))
    .on("postgres_changes", { event: "*", schema: "public", table: "app_settings" }, () => onSettings())
    .subscribe((status) => {
      if (status === "SUBSCRIBED") { if (wasConnected) onReconnect?.(); wasConnected = true; }
    });
  return () => { supabase.removeChannel(channel); };
}
