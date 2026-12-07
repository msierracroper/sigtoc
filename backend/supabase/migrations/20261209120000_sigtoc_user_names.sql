-- =====================================================================
-- Nombres de usuario para la auditoría: la auditoría guarda el correo de
-- quien hizo cada cosa; esta función deja que cualquier usuario con sesión
-- vea el nombre que corresponde a cada correo (solo correo y nombre: ni roles
-- ni nada más). user_roles sigue protegida por RLS.
-- Necesita 20261125120000_sigtoc_admin_users.sql (columna nombre). Se puede correr más de una vez.
-- =====================================================================

create or replace function public.user_names()
returns table (email text, nombre text)
language sql stable security definer set search_path = public
as $$
  select email, nombre from public.user_roles
  where nombre is not null and btrim(nombre) <> '';
$$;

revoke execute on function public.user_names() from public, anon;
grant execute on function public.user_names() to authenticated;
