-- =====================================================================
-- SIGTOC · Permisos de la API sobre las tablas
-- Los proyectos nuevos de Supabase ya no dan permisos automáticos a las
-- tablas creadas por SQL ("permission denied for table ..."). Esto los da
-- explícitamente. La seguridad real sigue en las reglas RLS de cada tabla:
-- estos permisos solo dejan pasar la consulta para que RLS la evalúe.
-- Se puede correr más de una vez.
-- =====================================================================

-- Usuarios con sesión iniciada (la app): RLS decide qué ve y cambia cada rol
grant usage on schema public to authenticated, service_role;

grant select, insert, update, delete on
  public.orders,
  public.app_settings,
  public.push_subscriptions,
  public.sale_origins,
  public.carriers,
  public.user_roles,
  public.customers,
  public.payment_methods
to authenticated;

-- Actividad: solo lectura (la escriben los triggers del sistema)
grant select on public.activity_log to authenticated;

-- Funciones que usan las reglas RLS
grant execute on function public.is_admin() to authenticated;

-- Llave de servicio (Edge Functions, respaldo, corte, crear usuarios): todo
grant all on all tables in schema public to service_role;

-- Visitantes sin sesión (anon): ningún permiso sobre las tablas
revoke all on all tables in schema public from anon;
