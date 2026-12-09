-- =====================================================================
-- SIGTOC · Reiniciar los datos (dejar el sistema en cero antes de arrancar)
--
-- ⚠️ BORRA DE FORMA PERMANENTE: todos los pedidos (con sus etapas, auditoría
--    y notificaciones), el registro de Actividad y los clientes guardados.
--    No se puede deshacer. Correrlo solo antes de empezar a usar el sistema.
--
-- CONSERVA: usuarios, roles y nombres; configuración de SLA; orígenes de
--    venta, transportadoras y formas de pago; suscripciones a alertas push.
--
-- NO borra los archivos (PDF, guías, comprobantes): Supabase no permite
-- borrarlos por SQL. Ver el paso final abajo.
-- =====================================================================

-- 1) Antes: cuánto hay
select 'pedidos' as tabla, count(*) as filas from public.orders
union all select 'actividad', count(*) from public.activity_log
union all select 'clientes', count(*) from public.customers;

-- 2) Borrado (todo o nada)
begin;
  truncate table public.orders;
  truncate table public.activity_log restart identity;
  truncate table public.customers;
commit;

-- 3) Después: debe dar 0 en las tres
select 'pedidos' as tabla, count(*) as filas from public.orders
union all select 'actividad', count(*) from public.activity_log
union all select 'clientes', count(*) from public.customers;

-- 4) Archivos de prueba (se hace en el panel, no aquí):
--    Storage → bucket "pedido-pdfs" → menú (⋯) del bucket → "Empty bucket".
--    No borres el bucket, solo vacíalo.
