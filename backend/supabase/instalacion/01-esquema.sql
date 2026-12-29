-- =====================================================================
-- SIGTOC · Instalación en un proyecto de Supabase NUEVO (paso 1 de 2)
-- Pegar completo en Supabase → SQL Editor → Run.
-- Reúne, en orden, todas las migraciones de backend/supabase/migrations
-- excepto el cron de alertas (ese va en 02-cron-alertas.sql, después de
-- desplegar la Edge Function). Se puede correr más de una vez sin dañar nada.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 20260804194754_sigtoc_init_schema.sql
-- ---------------------------------------------------------------------

-- Tabla principal de pedidos (SIGTOC)
create table if not exists public.orders (
  id text primary key,
  cliente text not null default 'Cliente sin nombre',
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  created_by_email text,
  status text not null default 'abierto',
  current_stage int not null default 1,
  sla_config jsonb not null default '{"1":30,"2":45,"3":20,"4":60}',
  stages jsonb not null default '{}',
  audit_log jsonb not null default '[]',
  whatsapp_log jsonb not null default '[]',
  updated_at timestamptz not null default now()
);

-- Mantener updated_at al día
create or replace function public.set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_orders_updated_at on public.orders;
create trigger trg_orders_updated_at
  before update on public.orders
  for each row execute function public.set_updated_at();

-- Seguridad a nivel de fila: cualquier usuario autenticado (equipo de SIGTOC)
-- puede leer y escribir todos los pedidos (single-tenant, un solo rol por ahora)
alter table public.orders enable row level security;

drop policy if exists "authenticated_full_access" on public.orders;
create policy "authenticated_full_access"
  on public.orders
  for all
  to authenticated
  using (true)
  with check (true);

-- ---------------------------------------------------------------------
-- 20260804194806_sigtoc_storage_bucket.sql
-- ---------------------------------------------------------------------

-- Bucket privado para los PDF de pedidos (pedido + RUT)
insert into storage.buckets (id, name, public)
values ('pedido-pdfs', 'pedido-pdfs', false)
on conflict (id) do nothing;

-- Solo usuarios autenticados pueden subir y leer los PDFs
drop policy if exists "pdfs_authenticated_read" on storage.objects;
create policy "pdfs_authenticated_read"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'pedido-pdfs');

drop policy if exists "pdfs_authenticated_insert" on storage.objects;
create policy "pdfs_authenticated_insert"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'pedido-pdfs');

drop policy if exists "pdfs_authenticated_update" on storage.objects;
create policy "pdfs_authenticated_update"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'pedido-pdfs');

-- ---------------------------------------------------------------------
-- 20260805005944_sigtoc_cancel_and_settings.sql
-- ---------------------------------------------------------------------

-- Campo para registrar cancelaciones anómalas del flujo (quién, cuándo, por qué)
alter table public.orders
  add column if not exists cancel_info jsonb default null;

-- Tabla de configuración global de SLA (una sola fila).
-- Pensada para en el futuro exponerse en un módulo de administración.
create table if not exists public.app_settings (
  id boolean primary key default true,
  sla_config jsonb not null default '{"1":30,"2":45,"3":20,"4":60}',
  updated_at timestamptz not null default now(),
  constraint single_row check (id)
);

insert into public.app_settings (id, sla_config)
values (true, '{"1":30,"2":45,"3":20,"4":60}')
on conflict (id) do nothing;

alter table public.app_settings enable row level security;

drop policy if exists "authenticated_read_settings" on public.app_settings;
create policy "authenticated_read_settings"
  on public.app_settings for select to authenticated using (true);

drop policy if exists "authenticated_write_settings" on public.app_settings;
create policy "authenticated_write_settings"
  on public.app_settings for update to authenticated using (true) with check (true);

-- ---------------------------------------------------------------------
-- 20260805205306_sigtoc_push_notifications.sql
-- ---------------------------------------------------------------------

-- Suscripciones push por usuario/dispositivo
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id),
  endpoint text unique not null,
  subscription jsonb not null,
  created_at timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;

drop policy if exists "own_subscriptions_all" on public.push_subscriptions;
create policy "own_subscriptions_all"
  on public.push_subscriptions for all
  to authenticated
  using (true)
  with check (true);

-- Control de qué estado de SLA ya se notificó por pedido/etapa,
-- para no enviar el mismo aviso repetidamente.
alter table public.orders
  add column if not exists last_notified_state text default null,
  add column if not exists last_notified_at timestamptz default null;

-- ---------------------------------------------------------------------
-- 20261010120000_sigtoc_origins_payment.sql
-- ---------------------------------------------------------------------

-- Orígenes de venta (Shopify, Instagram, Facebook...). Se administran desde
-- Configuración en la app; un origen que ya no se usa se oculta (active = false)
-- en lugar de borrarse, para no romper los pedidos que lo referencian.
create table if not exists public.sale_origins (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);

create unique index if not exists sale_origins_name_key on public.sale_origins (lower(name));

alter table public.sale_origins enable row level security;

drop policy if exists "authenticated_full_access" on public.sale_origins;
create policy "authenticated_full_access"
  on public.sale_origins
  for all
  to authenticated
  using (true)
  with check (true);

insert into public.sale_origins (name) values ('Shopify'), ('Instagram'), ('Facebook')
on conflict do nothing;

-- Pago del pedido (se puede marcar en cualquier etapa; la auditoría guarda quién y cuándo):
--   { paid, paidBy, paidAt, proofPath, proofBy, proofAt }
-- (El stand by y la preventa no necesitan columnas: viven en stages[n].pauses.)
alter table public.orders
  add column if not exists payment jsonb default null;

-- ---------------------------------------------------------------------
-- 20261011120000_sigtoc_carriers.sql
-- ---------------------------------------------------------------------

-- Transportadoras (Etapa 4 · Despacho). Se administran desde Configuración en la app,
-- igual que los orígenes de venta: una transportadora que ya no se usa se oculta
-- (active = false) en lugar de borrarse, para no romper los pedidos que la referencian.
create table if not exists public.carriers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);

create unique index if not exists carriers_name_key on public.carriers (lower(name));

alter table public.carriers enable row level security;

drop policy if exists "authenticated_full_access" on public.carriers;
create policy "authenticated_full_access"
  on public.carriers
  for all
  to authenticated
  using (true)
  with check (true);

-- Opciones iniciales (se pueden renombrar u ocultar desde la app)
insert into public.carriers (name)
values ('Servientrega'), ('Coordinadora'), ('Interrapidísimo'), ('Envía')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Realtime: los cambios de un dispositivo aparecen en los demás sin recargar
-- (sin esto la app funciona, pero el tablero de TV depende de su recarga cada 30 s)
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'orders') then
    alter publication supabase_realtime add table public.orders;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'app_settings') then
    alter publication supabase_realtime add table public.app_settings;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 20261124120000_sigtoc_roles_activity.sql
-- ---------------------------------------------------------------------
-- =====================================================================
-- Roles (admin / operador) y registro de actividad de configuración
--
-- admin:    todo, incluida la configuración (SLA, orígenes de venta,
--           transportadoras) y los roles de los usuarios.
-- operador: todo el flujo de pedidos, sin tocar la configuración.
-- Las restricciones viven aquí (RLS), no solo en la pantalla.
--
-- La actividad de configuración la escriben triggers de la base: nadie
-- puede saltársela ni borrarla desde la app. La auditoría de cada pedido
-- sigue en orders.audit_log.
-- =====================================================================

-- ---------- roles ----------
create table if not exists public.user_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  role text not null default 'operador' check (role in ('admin', 'operador')),
  created_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.user_roles where user_id = auth.uid() and role = 'admin');
$$;

-- Todo usuario nuevo entra como operador
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.user_roles (user_id, email) values (new.id, new.email)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_role on auth.users;
create trigger on_auth_user_created_role
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Usuarios que ya existían: quedan como admin (así nadie pierde acceso al instalar esto).
-- En una instalación nueva no hay usuarios todavía y esto no hace nada.
insert into public.user_roles (user_id, email, role)
select id, email, 'admin' from auth.users
on conflict (user_id) do nothing;

-- Nunca quedarse sin administradores
create or replace function public.keep_one_admin()
returns trigger
language plpgsql set search_path = public
as $$
begin
  if old.role = 'admin' and (tg_op = 'DELETE' or new.role <> 'admin')
     and not exists (select 1 from public.user_roles where role = 'admin' and user_id <> old.user_id) then
    raise exception 'Debe quedar al menos un administrador.';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_keep_one_admin on public.user_roles;
create trigger trg_keep_one_admin
  before update or delete on public.user_roles
  for each row execute function public.keep_one_admin();

alter table public.user_roles enable row level security;

drop policy if exists "roles_read" on public.user_roles;
create policy "roles_read" on public.user_roles for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "roles_admin_update" on public.user_roles;
create policy "roles_admin_update" on public.user_roles for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---------- configuración: lectura para todos, cambios solo admin ----------
drop policy if exists "authenticated_write_settings" on public.app_settings;
drop policy if exists "admin_write_settings" on public.app_settings;
create policy "admin_write_settings" on public.app_settings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "authenticated_full_access" on public.sale_origins;
drop policy if exists "catalog_read" on public.sale_origins;
drop policy if exists "catalog_admin_insert" on public.sale_origins;
drop policy if exists "catalog_admin_update" on public.sale_origins;
create policy "catalog_read" on public.sale_origins for select to authenticated using (true);
create policy "catalog_admin_insert" on public.sale_origins for insert to authenticated with check (public.is_admin());
create policy "catalog_admin_update" on public.sale_origins for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "authenticated_full_access" on public.carriers;
drop policy if exists "catalog_read" on public.carriers;
drop policy if exists "catalog_admin_insert" on public.carriers;
drop policy if exists "catalog_admin_update" on public.carriers;
create policy "catalog_read" on public.carriers for select to authenticated using (true);
create policy "catalog_admin_insert" on public.carriers for insert to authenticated with check (public.is_admin());
create policy "catalog_admin_update" on public.carriers for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------- registro de actividad ----------
create table if not exists public.activity_log (
  id bigint generated always as identity primary key,
  ts timestamptz not null default now(),
  user_id uuid,
  user_email text,
  entity text not null,      -- 'sla' | 'sale_origins' | 'carriers' | 'user_roles'
  entity_id text,
  action text not null,      -- texto legible
  details jsonb
);
create index if not exists activity_log_ts_idx on public.activity_log (ts desc);

alter table public.activity_log enable row level security;

-- Solo los admin la leen. No hay políticas de insert/update/delete: solo escriben los triggers.
drop policy if exists "activity_admin_read" on public.activity_log;
create policy "activity_admin_read" on public.activity_log for select to authenticated using (public.is_admin());

create or replace function public.log_activity(p_entity text, p_entity_id text, p_action text, p_details jsonb)
returns void
language sql security definer set search_path = public
as $$
  insert into public.activity_log (user_id, user_email, entity, entity_id, action, details)
  values (auth.uid(), coalesce(auth.jwt() ->> 'email', 'sistema'), p_entity, p_entity_id, p_action, p_details);
$$;
revoke execute on function public.log_activity(text, text, text, jsonb) from public, anon, authenticated;

create or replace function public.audit_sla()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.sla_config is distinct from old.sla_config then
    perform public.log_activity('sla', null, 'Configuración de SLA actualizada.',
      jsonb_build_object('antes', old.sla_config, 'despues', new.sla_config));
  end if;
  return new;
end;
$$;

drop trigger if exists trg_audit_sla on public.app_settings;
create trigger trg_audit_sla after update on public.app_settings
  for each row execute function public.audit_sla();

create or replace function public.audit_catalog()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  label text := case tg_table_name when 'sale_origins' then 'Origen de venta' else 'Transportadora' end;
begin
  if tg_op = 'INSERT' then
    perform public.log_activity(tg_table_name, new.id::text, format('%s creado: %s.', label, new.name), null);
  else
    if new.name is distinct from old.name then
      perform public.log_activity(tg_table_name, new.id::text, format('%s renombrado: %s → %s.', label, old.name, new.name), null);
    end if;
    if new.active is distinct from old.active then
      perform public.log_activity(tg_table_name, new.id::text,
        format('%s %s: %s.', label, case when new.active then 'reactivado' else 'ocultado' end, new.name), null);
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_audit_origins on public.sale_origins;
create trigger trg_audit_origins after insert or update on public.sale_origins
  for each row execute function public.audit_catalog();

drop trigger if exists trg_audit_carriers on public.carriers;
create trigger trg_audit_carriers after insert or update on public.carriers
  for each row execute function public.audit_catalog();

create or replace function public.audit_roles()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    perform public.log_activity('user_roles', new.user_id::text, format('Usuario %s registrado como %s.', new.email, new.role), null);
  elsif new.role is distinct from old.role then
    perform public.log_activity('user_roles', new.user_id::text, format('Rol de %s cambiado: %s → %s.', new.email, old.role, new.role), null);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_audit_roles on public.user_roles;
create trigger trg_audit_roles after insert or update on public.user_roles
  for each row execute function public.audit_roles();

-- ---------------------------------------------------------------------
-- 20261125120000_sigtoc_admin_users.sql
-- ---------------------------------------------------------------------
-- =====================================================================
-- Módulo de usuarios (crear, editar, restablecer contraseña, desactivar, eliminar)
--
-- Las cuentas las administra la Edge Function admin-users (solo admin).
-- Aquí: nombre visible en user_roles y que eliminar una cuenta no choque con
-- lo que esa persona registró. La historia no se pierde: los pedidos y su
-- auditoría guardan el correo de quien hizo cada cosa (created_by_email,
-- audit_log.user), solo se suelta el enlace interno a la cuenta borrada.
-- =====================================================================

alter table public.user_roles add column if not exists nombre text;

alter table public.orders drop constraint if exists orders_created_by_fkey;
alter table public.orders add constraint orders_created_by_fkey
  foreign key (created_by) references auth.users(id) on delete set null;

alter table public.sale_origins drop constraint if exists sale_origins_created_by_fkey;
alter table public.sale_origins add constraint sale_origins_created_by_fkey
  foreign key (created_by) references auth.users(id) on delete set null;

alter table public.carriers drop constraint if exists carriers_created_by_fkey;
alter table public.carriers add constraint carriers_created_by_fkey
  foreign key (created_by) references auth.users(id) on delete set null;

alter table public.push_subscriptions drop constraint if exists push_subscriptions_user_id_fkey;
alter table public.push_subscriptions add constraint push_subscriptions_user_id_fkey
  foreign key (user_id) references auth.users(id) on delete cascade;

-- ---------------------------------------------------------------------
-- 20261126120000_sigtoc_customers.sql
-- ---------------------------------------------------------------------
-- =====================================================================
-- Clientes guardados: al crear un pedido se busca el cliente en vez de
-- escribirlo cada vez. Un cliente nuevo se guarda solo al crear su primer
-- pedido. El pedido sigue guardando el nombre (orders.cliente), así los
-- pedidos viejos y los cortes anuales no dependen de esta tabla.
-- =====================================================================

create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

-- Sin duplicados por mayúsculas o espacios ("distribuidora andina " = "Distribuidora Andina")
create unique index if not exists customers_name_key on public.customers (lower(btrim(name)));

alter table public.customers enable row level security;

-- Todos los ven y cualquiera los crea (al crear pedidos); renombrar o borrar, solo admin
drop policy if exists "customers_read" on public.customers;
create policy "customers_read" on public.customers for select to authenticated using (true);
drop policy if exists "customers_insert" on public.customers;
create policy "customers_insert" on public.customers for insert to authenticated with check (true);
drop policy if exists "customers_admin_update" on public.customers;
create policy "customers_admin_update" on public.customers for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "customers_admin_delete" on public.customers;
create policy "customers_admin_delete" on public.customers for delete to authenticated using (public.is_admin());

-- Clientes que ya aparecen en pedidos (se toma la forma más reciente de cada nombre)
insert into public.customers (name, created_at)
select distinct on (lower(btrim(cliente))) btrim(cliente), created_at
from public.orders
where btrim(coalesce(cliente, '')) <> '' and cliente <> 'Cliente sin nombre'
order by lower(btrim(cliente)), created_at desc
on conflict do nothing;

-- Registro en Actividad
create or replace function public.audit_customers()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    perform public.log_activity('customers', new.id::text, format('Cliente creado: %s.', new.name), null);
  elsif tg_op = 'UPDATE' and new.name is distinct from old.name then
    perform public.log_activity('customers', new.id::text, format('Cliente renombrado: %s → %s.', old.name, new.name), null);
  elsif tg_op = 'DELETE' then
    perform public.log_activity('customers', old.id::text, format('Cliente eliminado: %s.', old.name), null);
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_audit_customers on public.customers;
create trigger trg_audit_customers after insert or update or delete on public.customers
  for each row execute function public.audit_customers();

-- ---------------------------------------------------------------------
-- 20261207120000_sigtoc_payment_methods.sql
-- ---------------------------------------------------------------------
-- =====================================================================
-- Formas de pago: catálogo administrable por el admin (como orígenes de
-- venta y transportadoras). El pedido guarda el nombre elegido en
-- orders.payment->>'method', así renombrar u ocultar una forma de pago no
-- cambia los pedidos anteriores. Se puede correr más de una vez.
-- =====================================================================

create table if not exists public.payment_methods (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

create unique index if not exists payment_methods_name_key on public.payment_methods (lower(name));

alter table public.payment_methods enable row level security;

-- Todos las ven; crear, renombrar u ocultar, solo admin
drop policy if exists "catalog_read" on public.payment_methods;
drop policy if exists "catalog_admin_insert" on public.payment_methods;
drop policy if exists "catalog_admin_update" on public.payment_methods;
create policy "catalog_read" on public.payment_methods for select to authenticated using (true);
create policy "catalog_admin_insert" on public.payment_methods for insert to authenticated with check (public.is_admin());
create policy "catalog_admin_update" on public.payment_methods for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- Opciones iniciales (se pueden renombrar u ocultar desde la app)
insert into public.payment_methods (name)
values ('Efectivo'), ('Tarjeta'), ('Addi')
on conflict do nothing;

-- Registro en Actividad (misma función que los otros catálogos, con su etiqueta)
create or replace function public.audit_catalog()
returns trigger
language plpgsql security definer set search_path = public
as $
declare
  label text := case tg_table_name
    when 'sale_origins' then 'Origen de venta'
    when 'payment_methods' then 'Forma de pago'
    else 'Transportadora' end;
  o text := case tg_table_name when 'sale_origins' then 'o' else 'a' end; -- concordancia: creado/creada
begin
  if tg_op = 'INSERT' then
    perform public.log_activity(tg_table_name, new.id::text, format('%s cread%s: %s.', label, o, new.name), null);
  else
    if new.name is distinct from old.name then
      perform public.log_activity(tg_table_name, new.id::text, format('%s renombrad%s: %s → %s.', label, o, old.name, new.name), null);
    end if;
    if new.active is distinct from old.active then
      perform public.log_activity(tg_table_name, new.id::text,
        format('%s %s: %s.', label, case when new.active then 'reactivad' else 'ocultad' end || o, new.name), null);
    end if;
  end if;
  return new;
end;
$;

drop trigger if exists trg_audit_payment_methods on public.payment_methods;
create trigger trg_audit_payment_methods after insert or update on public.payment_methods
  for each row execute function public.audit_catalog();

-- Permisos de la API (los proyectos nuevos de Supabase no los dan solos)
grant select, insert, update on public.payment_methods to authenticated;
grant all on public.payment_methods to service_role;


-- ---------------------------------------------------------------------
-- 20261208120000_sigtoc_payment_rules.sql
-- ---------------------------------------------------------------------
-- =====================================================================
-- Reglas por forma de pago (las marca el admin en Administración → Formas de pago):
--   requires_confirmation: el pago queda "sin confirmar" hasta que un usuario
--                          lo confirme, y sin esa confirmación no se puede
--                          finalizar Facturación (ej. Transferencia).
--   requires_auth_code:    pide el "Código de autorización" (ej. tarjetas).
-- Necesita 20261207120000_sigtoc_payment_methods.sql. Se puede correr más de una vez.
-- =====================================================================

alter table public.payment_methods
  add column if not exists requires_confirmation boolean not null default false,
  add column if not exists requires_auth_code boolean not null default false;

-- Opciones con reglas (si ya existen con ese nombre, solo se les ponen las reglas)
insert into public.payment_methods (name, requires_confirmation, requires_auth_code)
values ('Transferencia', true, false), ('Tarjeta débito', false, true), ('Tarjeta crédito', false, true)
on conflict (lower(name)) do update
  set requires_confirmation = excluded.requires_confirmation,
      requires_auth_code = excluded.requires_auth_code;

-- "Tarjeta" genérica queda reemplazada por débito y crédito: se oculta
-- (los pedidos que ya la usaron la conservan)
update public.payment_methods set active = false where lower(name) = 'tarjeta' and active;

-- Actividad: también registra los cambios de reglas de las formas de pago
create or replace function public.audit_catalog()
returns trigger
language plpgsql security definer set search_path = public
as $
declare
  label text := case tg_table_name
    when 'sale_origins' then 'Origen de venta'
    when 'payment_methods' then 'Forma de pago'
    else 'Transportadora' end;
  o text := case tg_table_name when 'sale_origins' then 'o' else 'a' end; -- concordancia: creado/creada
begin
  if tg_op = 'INSERT' then
    perform public.log_activity(tg_table_name, new.id::text, format('%s cread%s: %s.', label, o, new.name), null);
  else
    if new.name is distinct from old.name then
      perform public.log_activity(tg_table_name, new.id::text, format('%s renombrad%s: %s → %s.', label, o, old.name, new.name), null);
    end if;
    if new.active is distinct from old.active then
      perform public.log_activity(tg_table_name, new.id::text,
        format('%s %s: %s.', label, case when new.active then 'reactivad' else 'ocultad' end || o, new.name), null);
    end if;
    if tg_table_name = 'payment_methods' then
      if new.requires_confirmation is distinct from old.requires_confirmation then
        perform public.log_activity(tg_table_name, new.id::text,
          format('Forma de pago %s: %s.', new.name, case when new.requires_confirmation then 'ahora requiere confirmación del pago' else 'ya no requiere confirmación del pago' end), null);
      end if;
      if new.requires_auth_code is distinct from old.requires_auth_code then
        perform public.log_activity(tg_table_name, new.id::text,
          format('Forma de pago %s: %s.', new.name, case when new.requires_auth_code then 'ahora pide código de autorización' else 'ya no pide código de autorización' end), null);
      end if;
    end if;
  end if;
  return new;
end;
$;


-- ---------------------------------------------------------------------
-- 20261209120000_sigtoc_user_names.sql
-- ---------------------------------------------------------------------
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
as $
  select email, nombre from public.user_roles
  where nombre is not null and btrim(nombre) <> '';
$;

revoke execute on function public.user_names() from public, anon;
grant execute on function public.user_names() to authenticated;


-- ---------------------------------------------------------------------
-- 20261210120000_sigtoc_claim_order.sql
-- ---------------------------------------------------------------------
-- =====================================================================
-- Tomar / liberar un pedido en su etapa actual (se usa en Facturación):
-- quien lo toma queda como responsable y los demás no pueden registrar datos
-- ni finalizar la etapa hasta que lo libere. La decisión se toma aquí, con la
-- fila bloqueada (for update), así dos personas no pueden tomarlo a la vez.
-- Lo puede liberar quien lo tomó o un administrador. Todo queda en la auditoría.
-- Se guarda en orders.stages -> '<etapa>' -> 'claim' = { by, at }.
-- Se puede correr más de una vez.
-- =====================================================================

create or replace function public.claim_order(p_order_id text, p_take boolean)
returns jsonb
language plpgsql security invoker set search_path = public
as $
declare
  me text := auth.jwt() ->> 'email';
  o public.orders%rowtype;
  st text;
  stage_name text;
  cur jsonb;
  holder text;
  msg text;
  new_stages jsonb;
begin
  if me is null then raise exception 'NO_SESSION'; end if;

  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if o.status <> 'abierto' then raise exception 'NOT_OPEN'; end if;

  st := o.current_stage::text;
  stage_name := case st when '1' then 'Ingreso' when '2' then 'Bodega' when '3' then 'Facturación' else 'Despacho' end;
  cur := coalesce(o.stages -> st, '{}'::jsonb);
  holder := cur -> 'claim' ->> 'by';

  if p_take then
    if holder is not null and holder <> me then raise exception 'TAKEN_BY:%', holder; end if;
    if holder = me then return o.stages; end if; -- ya era suyo
    cur := cur || jsonb_build_object('claim', jsonb_build_object('by', me, 'at', now()));
    msg := format('Pedido tomado en %s: queda bloqueado para los demás hasta que se libere o se finalice.', stage_name);
  else
    if holder is null then return o.stages; end if; -- nadie lo tenía
    if holder <> me and not public.is_admin() then raise exception 'NOT_HOLDER:%', holder; end if;
    cur := cur - 'claim';
    msg := case when holder = me
      then format('Pedido liberado en %s: ya lo puede tomar otra persona.', stage_name)
      else format('Pedido liberado en %s por un administrador (lo tenía %s).', stage_name, holder) end;
  end if;

  new_stages := jsonb_set(o.stages, array[st], cur, true);
  update public.orders
     set stages = new_stages,
         audit_log = coalesce(o.audit_log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('ts', now(), 'user', me, 'action', msg))
   where id = p_order_id;
  return new_stages;
end;
$;

revoke execute on function public.claim_order(text, boolean) from public, anon;
grant execute on function public.claim_order(text, boolean) to authenticated;


-- ---------------------------------------------------------------------
-- 20261211120000_sigtoc_role_facturador.sql
-- ---------------------------------------------------------------------
-- =====================================================================
-- Rol "facturador": ve todo en modo lectura y solo registra Facturación.
-- Puede: tomar/liberar el pedido en Facturación, escribir y finalizar la
-- factura, corregir la factura ya registrada, confirmar (o quitar la
-- confirmación de) pagos, y poner en stand by / reanudar / finalizar por
-- anomalía un pedido que está en Facturación.
-- No puede: crear o borrar pedidos, ni cambiar nada de las otras etapas, ni la
-- forma de pago, el código de autorización o el comprobante.
-- La regla se aplica en la base (trigger), no solo en la pantalla.
-- Necesita los scripts anteriores (roles, pagos). Se puede correr más de una vez.
-- =====================================================================

-- 1) El rol existe
alter table public.user_roles drop constraint if exists user_roles_role_check;
alter table public.user_roles add constraint user_roles_role_check
  check (role in ('admin', 'operador', 'facturador'));

-- Rol del usuario con sesión (null para la llave de servicio y procesos del sistema)
create or replace function public.my_role()
returns text
language sql stable security definer set search_path = public
as $
  select role from public.user_roles where user_id = auth.uid();
$;
revoke execute on function public.my_role() from public, anon;
grant execute on function public.my_role() to authenticated;

-- 2) Qué puede cambiar un facturador en un pedido
create or replace function public.guard_facturador_orders()
returns trigger
language plpgsql security definer set search_path = public
as $
declare
  fixed_keys text[] := array['stages', 'payment', 'current_stage', 'status', 'cancel_info',
                             'audit_log', 'whatsapp_log', 'updated_at', 'last_notified_state', 'last_notified_at'];
  pay_keys text[] := array['paid', 'paidBy', 'paidAt'];
  k text;
  finishing_billing boolean;
begin
  if public.my_role() is distinct from 'facturador' then
    return coalesce(new, old);
  end if;

  if tg_op = 'INSERT' then raise exception 'FACTURADOR: tu rol no permite crear pedidos.'; end if;
  if tg_op = 'DELETE' then raise exception 'FACTURADOR: tu rol no permite borrar pedidos.'; end if;

  -- Datos del pedido que nunca cambia (cliente, creador, SLA…)
  if (to_jsonb(new) - fixed_keys) is distinct from (to_jsonb(old) - fixed_keys) then
    raise exception 'FACTURADOR: tu rol solo permite registrar Facturación.';
  end if;

  -- Pago: solo confirmar o quitar la confirmación
  if (coalesce(new.payment, '{}'::jsonb) - pay_keys) is distinct from (coalesce(old.payment, '{}'::jsonb) - pay_keys) then
    raise exception 'FACTURADOR: solo puedes confirmar pagos, no cambiar la forma de pago, el código ni el comprobante.';
  end if;

  -- Avanzar de etapa: solo Facturación → Despacho
  finishing_billing := old.current_stage = 3 and new.current_stage = 4 and old.status = 'abierto' and new.status = 'abierto';
  if new.current_stage is distinct from old.current_stage and not finishing_billing then
    raise exception 'FACTURADOR: solo puedes finalizar la etapa de Facturación.';
  end if;

  -- Estado: solo finalizar por anomalía un pedido que está en Facturación
  if new.status is distinct from old.status
     and not (old.status = 'abierto' and new.status = 'cancelado' and old.current_stage = 3) then
    raise exception 'FACTURADOR: solo puedes finalizar por anomalía un pedido que está en Facturación.';
  end if;
  if new.cancel_info is distinct from old.cancel_info and new.status is distinct from 'cancelado' then
    raise exception 'FACTURADOR: tu rol solo permite registrar Facturación.';
  end if;

  -- Etapas: la 3 (Facturación) se puede cambiar; la 4 solo nace al finalizar Facturación; el resto, nada
  for k in select jsonb_object_keys(coalesce(new.stages, '{}'::jsonb) || coalesce(old.stages, '{}'::jsonb)) loop
    continue when k = '3';
    continue when k = '4' and finishing_billing;
    if (new.stages -> k) is distinct from (old.stages -> k) then
      raise exception 'FACTURADOR: tu rol solo permite registrar Facturación (no la etapa %).', k;
    end if;
  end loop;

  -- La auditoría y las notificaciones solo crecen
  if jsonb_array_length(coalesce(new.audit_log, '[]'::jsonb)) < jsonb_array_length(coalesce(old.audit_log, '[]'::jsonb))
     or jsonb_array_length(coalesce(new.whatsapp_log, '[]'::jsonb)) < jsonb_array_length(coalesce(old.whatsapp_log, '[]'::jsonb)) then
    raise exception 'FACTURADOR: la auditoría no se puede borrar.';
  end if;

  return new;
end;
$;

drop trigger if exists trg_guard_facturador_orders on public.orders;
create trigger trg_guard_facturador_orders
  before insert or update or delete on public.orders
  for each row execute function public.guard_facturador_orders();


-- ---------------------------------------------------------------------
-- 20261212120000_sigtoc_pago_mixto.sql
-- ---------------------------------------------------------------------
-- =====================================================================
-- Pago mixto: un pedido puede pagarse con varias formas de pago, cada una
-- con su monto (payment.lines) y el valor total del pedido (payment.total).
-- Este script actualiza la regla del rol facturador para que pueda confirmar
-- cada pago de la lista (ej. una transferencia) sin poder cambiar nada más:
-- ni agregar o quitar formas de pago, ni montos, códigos o comprobantes.
-- No cambia tablas ni datos. Necesita 20261211120000_sigtoc_role_facturador.sql.
-- Se puede correr más de una vez.
-- =====================================================================

-- El pago sin los datos de confirmación (paid/paidBy/paidAt y, en cada línea,
-- confirmed/confirmedBy/confirmedAt). Si esto no cambia, solo se confirmó o desconfirmó.
create or replace function public.payment_without_confirmation(p jsonb)
returns jsonb
language sql immutable
as $$
  select case
    when p is null then '{}'::jsonb
    when jsonb_typeof(p -> 'lines') = 'array' then
      (p - array['paid', 'paidBy', 'paidAt']) || jsonb_build_object('lines', (
        select coalesce(jsonb_agg(l - array['confirmed', 'confirmedBy', 'confirmedAt'] order by i), '[]'::jsonb)
        from jsonb_array_elements(p -> 'lines') with ordinality as t(l, i)))
    else p - array['paid', 'paidBy', 'paidAt']
  end;
$$;

create or replace function public.guard_facturador_orders()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  fixed_keys text[] := array['stages', 'payment', 'current_stage', 'status', 'cancel_info',
                             'audit_log', 'whatsapp_log', 'updated_at', 'last_notified_state', 'last_notified_at'];
  k text;
  finishing_billing boolean;
begin
  if public.my_role() is distinct from 'facturador' then
    return coalesce(new, old);
  end if;

  if tg_op = 'INSERT' then raise exception 'FACTURADOR: tu rol no permite crear pedidos.'; end if;
  if tg_op = 'DELETE' then raise exception 'FACTURADOR: tu rol no permite borrar pedidos.'; end if;

  -- Datos del pedido que nunca cambia (cliente, creador, SLA…)
  if (to_jsonb(new) - fixed_keys) is distinct from (to_jsonb(old) - fixed_keys) then
    raise exception 'FACTURADOR: tu rol solo permite registrar Facturación.';
  end if;

  -- Pago: solo confirmar o quitar la confirmación (del pago único anterior o de cada línea del pago mixto)
  if public.payment_without_confirmation(new.payment) is distinct from public.payment_without_confirmation(old.payment) then
    raise exception 'FACTURADOR: solo puedes confirmar pagos, no agregar, quitar ni cambiar formas de pago, montos, códigos ni comprobantes.';
  end if;

  -- Avanzar de etapa: solo Facturación → Despacho
  finishing_billing := old.current_stage = 3 and new.current_stage = 4 and old.status = 'abierto' and new.status = 'abierto';
  if new.current_stage is distinct from old.current_stage and not finishing_billing then
    raise exception 'FACTURADOR: solo puedes finalizar la etapa de Facturación.';
  end if;

  -- Estado: solo finalizar por anomalía un pedido que está en Facturación
  if new.status is distinct from old.status
     and not (old.status = 'abierto' and new.status = 'cancelado' and old.current_stage = 3) then
    raise exception 'FACTURADOR: solo puedes finalizar por anomalía un pedido que está en Facturación.';
  end if;
  if new.cancel_info is distinct from old.cancel_info and new.status is distinct from 'cancelado' then
    raise exception 'FACTURADOR: tu rol solo permite registrar Facturación.';
  end if;

  -- Etapas: la 3 (Facturación) se puede cambiar; la 4 solo nace al finalizar Facturación; el resto, nada
  for k in select jsonb_object_keys(coalesce(new.stages, '{}'::jsonb) || coalesce(old.stages, '{}'::jsonb)) loop
    continue when k = '3';
    continue when k = '4' and finishing_billing;
    if (new.stages -> k) is distinct from (old.stages -> k) then
      raise exception 'FACTURADOR: tu rol solo permite registrar Facturación (no la etapa %).', k;
    end if;
  end loop;

  -- La auditoría y las notificaciones solo crecen
  if jsonb_array_length(coalesce(new.audit_log, '[]'::jsonb)) < jsonb_array_length(coalesce(old.audit_log, '[]'::jsonb))
     or jsonb_array_length(coalesce(new.whatsapp_log, '[]'::jsonb)) < jsonb_array_length(coalesce(old.whatsapp_log, '[]'::jsonb)) then
    raise exception 'FACTURADOR: la auditoría no se puede borrar.';
  end if;

  return new;
end;
$$;


-- ---------------------------------------------------------------------
-- 20261213120000_sigtoc_catalog_delete.sql
-- ---------------------------------------------------------------------
-- =====================================================================
-- Eliminar opciones de los catálogos (orígenes de venta, transportadoras,
-- formas de pago) que nunca se usaron, ej. una forma de pago duplicada por error.
-- - Solo un administrador puede eliminar.
-- - La base no deja eliminar una opción que aparezca en algún pedido (datos,
--   borradores o versiones anteriores de las etapas, o pagos): esa se oculta.
-- - La eliminación queda en Administración → Actividad.
-- No cambia datos. Se puede correr más de una vez.
-- =====================================================================

-- Cuántos pedidos usan una opción. Los pedidos guardan el nombre (no el id), así que se
-- busca el par "campo": "nombre" en el JSON de las etapas o del pago.
create or replace function public.catalog_usage(p_table text, p_name text)
returns integer
language sql stable security definer set search_path = public
as $$
  select count(*)::integer from public.orders o
  where case p_table
    when 'sale_origins' then position(('"origen": ' || to_jsonb(p_name)::text) in o.stages::text) > 0
    when 'carriers' then position(('"transportadora": ' || to_jsonb(p_name)::text) in o.stages::text) > 0
    when 'payment_methods' then position(('"method": ' || to_jsonb(p_name)::text) in coalesce(o.payment, '{}'::jsonb)::text) > 0
    else false
  end;
$$;
revoke execute on function public.catalog_usage(text, text) from public, anon;
grant execute on function public.catalog_usage(text, text) to authenticated;

-- Antes de eliminar: si se usa en algún pedido, no se deja (mensaje IN_USE:<n> para la app)
create or replace function public.guard_catalog_delete()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  n integer := public.catalog_usage(tg_table_name, old.name);
begin
  if n > 0 then
    raise exception 'IN_USE:%', n using hint = 'La opción se usa en pedidos: ocúltala en lugar de eliminarla.';
  end if;
  return old;
end;
$$;

-- Solo administradores pueden eliminar
drop policy if exists "catalog_admin_delete" on public.sale_origins;
create policy "catalog_admin_delete" on public.sale_origins for delete to authenticated using (public.is_admin());
drop policy if exists "catalog_admin_delete" on public.carriers;
create policy "catalog_admin_delete" on public.carriers for delete to authenticated using (public.is_admin());
drop policy if exists "catalog_admin_delete" on public.payment_methods;
create policy "catalog_admin_delete" on public.payment_methods for delete to authenticated using (public.is_admin());
grant delete on public.sale_origins, public.carriers, public.payment_methods to authenticated;

drop trigger if exists trg_guard_delete_origins on public.sale_origins;
create trigger trg_guard_delete_origins before delete on public.sale_origins
  for each row execute function public.guard_catalog_delete();
drop trigger if exists trg_guard_delete_carriers on public.carriers;
create trigger trg_guard_delete_carriers before delete on public.carriers
  for each row execute function public.guard_catalog_delete();
drop trigger if exists trg_guard_delete_payment_methods on public.payment_methods;
create trigger trg_guard_delete_payment_methods before delete on public.payment_methods
  for each row execute function public.guard_catalog_delete();

-- Auditoría de los catálogos: ahora también registra las eliminaciones
create or replace function public.audit_catalog()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  label text := case tg_table_name
    when 'sale_origins' then 'Origen de venta'
    when 'payment_methods' then 'Forma de pago'
    else 'Transportadora' end;
  o text := case tg_table_name when 'sale_origins' then 'o' else 'a' end; -- concordancia: creado/creada
begin
  if tg_op = 'INSERT' then
    perform public.log_activity(tg_table_name, new.id::text, format('%s cread%s: %s.', label, o, new.name), null);
  elsif tg_op = 'DELETE' then
    perform public.log_activity(tg_table_name, old.id::text, format('%s eliminad%s: %s (no se usaba en ningún pedido).', label, o, old.name), null);
    return old;
  else
    if new.name is distinct from old.name then
      perform public.log_activity(tg_table_name, new.id::text, format('%s renombrad%s: %s → %s.', label, o, old.name, new.name), null);
    end if;
    if new.active is distinct from old.active then
      perform public.log_activity(tg_table_name, new.id::text,
        format('%s %s: %s.', label, case when new.active then 'reactivad' else 'ocultad' end || o, new.name), null);
    end if;
    if tg_table_name = 'payment_methods' then
      if new.requires_confirmation is distinct from old.requires_confirmation then
        perform public.log_activity(tg_table_name, new.id::text,
          format('Forma de pago %s: %s.', new.name, case when new.requires_confirmation then 'ahora requiere confirmación del pago' else 'ya no requiere confirmación del pago' end), null);
      end if;
      if new.requires_auth_code is distinct from old.requires_auth_code then
        perform public.log_activity(tg_table_name, new.id::text,
          format('Forma de pago %s: %s.', new.name, case when new.requires_auth_code then 'ahora pide código de autorización' else 'ya no pide código de autorización' end), null);
      end if;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_audit_origins on public.sale_origins;
create trigger trg_audit_origins after insert or update or delete on public.sale_origins
  for each row execute function public.audit_catalog();
drop trigger if exists trg_audit_carriers on public.carriers;
create trigger trg_audit_carriers after insert or update or delete on public.carriers
  for each row execute function public.audit_catalog();
drop trigger if exists trg_audit_payment_methods on public.payment_methods;
create trigger trg_audit_payment_methods after insert or update or delete on public.payment_methods
  for each row execute function public.audit_catalog();


-- ---------------------------------------------------------------------
-- 20261214120000_sigtoc_delete_rut.sql
-- ---------------------------------------------------------------------
-- =====================================================================
-- Quitar el RUT de un pedido y eliminarlo del almacenamiento.
-- El RUT es opcional: si lo suben y no se necesita, se puede quitar.
-- La regla solo permite borrar archivos RUT ({pedido}/rut.pdf), y solo a
-- administradores y operadores. El PDF del pedido, las guías y los
-- comprobantes no se pueden borrar. Cada eliminación queda en la auditoría
-- del pedido (la registra la app).
-- Necesita 20261211120000_sigtoc_role_facturador.sql (función my_role).
-- Se puede correr más de una vez.
-- =====================================================================

drop policy if exists "pdfs_delete_rut" on storage.objects;
create policy "pdfs_delete_rut"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'pedido-pdfs'
    and name like '%/rut.pdf'
    and public.my_role() in ('admin', 'operador')
  );


-- ---------------------------------------------------------------------
-- 20261215120000_sigtoc_cliente_contable.sql
-- ---------------------------------------------------------------------
-- =====================================================================
-- 1) Cliente creado en el sistema contable
--    Contabilidad crea el cliente en su sistema y lo confirma en SIGTOC, para
--    que nadie lo vuelva a crear (duplicado). La confirmación es del cliente,
--    no del pedido: se hace una sola vez y vale para todos sus pedidos.
--    Mientras no esté confirmado, el pedido no se puede facturar (lo controla la app).
--    Cualquier usuario con rol (admin, operador, facturador) puede confirmar
--    o quitar la confirmación; queda en Administración → Actividad y en la
--    auditoría del pedido.
-- 2) PDF del pedido con varios archivos: permite quitar (y borrar del
--    almacenamiento) los PDF del pedido además del RUT, solo a administradores
--    y operadores.
-- Necesita 20261126120000_sigtoc_customers.sql y 20261211120000_sigtoc_role_facturador.sql.
-- Se puede correr más de una vez.
-- =====================================================================

-- 1) Confirmación del cliente
alter table public.customers add column if not exists accounting_confirmed boolean not null default false;
alter table public.customers add column if not exists accounting_confirmed_at timestamptz;
alter table public.customers add column if not exists accounting_confirmed_by text;

-- Confirma (o quita la confirmación de) un cliente por su nombre. Si el cliente aún no está
-- guardado (pedidos anteriores a la lista de clientes), lo guarda.
create or replace function public.confirm_customer(p_name text, p_confirmed boolean)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_email text := coalesce(auth.jwt() ->> 'email', 'sistema');
  v_row public.customers;
begin
  if public.my_role() is null then
    raise exception 'Tu usuario no tiene un rol asignado.';
  end if;
  if btrim(coalesce(p_name, '')) = '' then
    raise exception 'El pedido no tiene cliente.';
  end if;

  insert into public.customers (name, created_by)
  values (btrim(p_name), auth.uid())
  on conflict ((lower(btrim(name)))) do nothing;

  update public.customers
     set accounting_confirmed = p_confirmed,
         accounting_confirmed_at = case when p_confirmed then now() else null end,
         accounting_confirmed_by = case when p_confirmed then v_email else null end
   where lower(btrim(name)) = lower(btrim(p_name))
  returning * into v_row;

  perform public.log_activity('customers', v_row.id::text,
    case when p_confirmed then format('Cliente confirmado como creado en el sistema contable: %s.', v_row.name)
         else format('Se quitó la confirmación del cliente en el sistema contable: %s.', v_row.name) end, null);

  return to_jsonb(v_row);
end;
$$;
revoke execute on function public.confirm_customer(text, boolean) from public, anon;
grant execute on function public.confirm_customer(text, boolean) to authenticated;

-- 2) Quitar archivos del Ingreso: RUT y PDF del pedido (antes solo el RUT)
drop policy if exists "pdfs_delete_rut" on storage.objects;
drop policy if exists "pdfs_delete_ingreso" on storage.objects;
create policy "pdfs_delete_ingreso"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'pedido-pdfs'
    and (name like '%/rut.pdf' or name like '%/pedido.pdf' or name like '%/pedido-%.pdf')
    and public.my_role() in ('admin', 'operador')
  );


-- ---------------------------------------------------------------------
-- 20261216120000_sigtoc_horario_laboral.sql
-- ---------------------------------------------------------------------
-- =====================================================================
-- Horario laboral del SLA: el reloj de cada etapa solo corre dentro del
-- horario (hora de Colombia) y no corre en festivos colombianos (los calcula
-- la app y la función de alertas). El admin lo edita en Configuración de SLA.
-- Por defecto: lunes a viernes 9:00–18:00 y sábados 9:00–13:00, sin festivos.
-- Los cambios quedan en Administración → Actividad.
-- Después de correr este script, vuelve a desplegar la función sla-push-check.
-- Se puede correr más de una vez.
-- =====================================================================

alter table public.app_settings add column if not exists business_hours jsonb not null default '{
  "enabled": true,
  "holidays": true,
  "days": {
    "0": null,
    "1": {"open": "09:00", "close": "18:00"},
    "2": {"open": "09:00", "close": "18:00"},
    "3": {"open": "09:00", "close": "18:00"},
    "4": {"open": "09:00", "close": "18:00"},
    "5": {"open": "09:00", "close": "18:00"},
    "6": {"open": "09:00", "close": "13:00"}
  }
}'::jsonb;

-- Auditoría de la configuración: límites de SLA y horario laboral
create or replace function public.audit_sla()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.sla_config is distinct from old.sla_config then
    perform public.log_activity('sla', null, 'Configuración de SLA actualizada.',
      jsonb_build_object('antes', old.sla_config, 'despues', new.sla_config));
  end if;
  if new.business_hours is distinct from old.business_hours then
    perform public.log_activity('sla', null, 'Horario laboral del SLA actualizado.',
      jsonb_build_object('antes', old.business_hours, 'despues', new.business_hours));
  end if;
  return new;
end;
$$;


-- ---------------------------------------------------------------------
-- 20261217120000_sigtoc_separados.sql
-- ---------------------------------------------------------------------
-- =====================================================================
-- Separados: el cliente va pagando el pedido con abonos hasta una fecha límite.
-- El pedido avanza hasta Facturación; al terminarla, si queda saldo, entra a
-- Despacho en stand by automático (el SLA no corre). Cuando el pago queda
-- completo y confirmado, la función resume_separado lo saca del stand by
-- (sin importar el rol de quien registró el último abono o confirmó el pago)
-- y lo deja en la auditoría.
-- Actualiza la regla del facturador para permitir ese cambio automático.
-- Necesita 20261212120000_sigtoc_pago_mixto.sql. Se puede correr más de una vez.
-- =====================================================================

create or replace function public.resume_separado(p_order_id text)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  o public.orders;
  pauses jsonb;
  n integer;
  last_pause jsonb;
  ts text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  who text := coalesce(auth.jwt() ->> 'email', 'sistema');
begin
  if public.my_role() is null then
    raise exception 'Tu usuario no tiene un rol asignado.';
  end if;

  select * into o from public.orders where id = p_order_id for update;
  if not found or o.status <> 'abierto' or o.current_stage <> 4 then return false; end if;
  if coalesce((o.payment ->> 'paid')::boolean, false) is not true then return false; end if;

  pauses := coalesce(o.stages -> '4' -> 'pauses', '[]'::jsonb);
  n := jsonb_array_length(pauses);
  if n = 0 then return false; end if;
  last_pause := pauses -> (n - 1);
  if (last_pause ->> 'until') is not null or (last_pause ->> 'kind') is distinct from 'separado' then return false; end if;

  perform set_config('sigtoc.system', 'on', true);
  update public.orders
     set stages = jsonb_set(jsonb_set(stages, array['4', 'pauses', (n - 1)::text, 'until'], to_jsonb(ts)),
                            array['4', 'pauses', (n - 1)::text, 'resumedBy'], to_jsonb(who)),
         audit_log = coalesce(audit_log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
           'ts', ts, 'user', who, 'action', 'Separado pagado completo: sale de stand by y queda listo para Despacho.')),
         whatsapp_log = coalesce(whatsapp_log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
           'ts', ts, 'text', format('Separado %s pagado completo: listo para despachar.', o.id)))
   where id = p_order_id;
  perform set_config('sigtoc.system', 'off', true);
  return true;
end;
$$;
revoke execute on function public.resume_separado(text) from public, anon;
grant execute on function public.resume_separado(text) to authenticated;

-- Regla del facturador: igual que antes, pero deja pasar los cambios automáticos del sistema
create or replace function public.guard_facturador_orders()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  fixed_keys text[] := array['stages', 'payment', 'current_stage', 'status', 'cancel_info',
                             'audit_log', 'whatsapp_log', 'updated_at', 'last_notified_state', 'last_notified_at'];
  k text;
  finishing_billing boolean;
begin
  -- Cambios automáticos del sistema (ej. un separado que sale de stand by al completar el pago)
  if current_setting('sigtoc.system', true) = 'on' then
    return coalesce(new, old);
  end if;

  if public.my_role() is distinct from 'facturador' then
    return coalesce(new, old);
  end if;

  if tg_op = 'INSERT' then raise exception 'FACTURADOR: tu rol no permite crear pedidos.'; end if;
  if tg_op = 'DELETE' then raise exception 'FACTURADOR: tu rol no permite borrar pedidos.'; end if;

  -- Datos del pedido que nunca cambia (cliente, creador, SLA…)
  if (to_jsonb(new) - fixed_keys) is distinct from (to_jsonb(old) - fixed_keys) then
    raise exception 'FACTURADOR: tu rol solo permite registrar Facturación.';
  end if;

  -- Pago: solo confirmar o quitar la confirmación (del pago único anterior o de cada línea del pago mixto)
  if public.payment_without_confirmation(new.payment) is distinct from public.payment_without_confirmation(old.payment) then
    raise exception 'FACTURADOR: solo puedes confirmar pagos, no agregar, quitar ni cambiar formas de pago, montos, códigos ni comprobantes.';
  end if;

  -- Avanzar de etapa: solo Facturación → Despacho
  finishing_billing := old.current_stage = 3 and new.current_stage = 4 and old.status = 'abierto' and new.status = 'abierto';
  if new.current_stage is distinct from old.current_stage and not finishing_billing then
    raise exception 'FACTURADOR: solo puedes finalizar la etapa de Facturación.';
  end if;

  -- Estado: solo finalizar por anomalía un pedido que está en Facturación
  if new.status is distinct from old.status
     and not (old.status = 'abierto' and new.status = 'cancelado' and old.current_stage = 3) then
    raise exception 'FACTURADOR: solo puedes finalizar por anomalía un pedido que está en Facturación.';
  end if;
  if new.cancel_info is distinct from old.cancel_info and new.status is distinct from 'cancelado' then
    raise exception 'FACTURADOR: tu rol solo permite registrar Facturación.';
  end if;

  -- Etapas: la 3 (Facturación) se puede cambiar; la 4 solo nace al finalizar Facturación; el resto, nada
  for k in select jsonb_object_keys(coalesce(new.stages, '{}'::jsonb) || coalesce(old.stages, '{}'::jsonb)) loop
    continue when k = '3';
    continue when k = '4' and finishing_billing;
    if (new.stages -> k) is distinct from (old.stages -> k) then
      raise exception 'FACTURADOR: tu rol solo permite registrar Facturación (no la etapa %).', k;
    end if;
  end loop;

  -- La auditoría y las notificaciones solo crecen
  if jsonb_array_length(coalesce(new.audit_log, '[]'::jsonb)) < jsonb_array_length(coalesce(old.audit_log, '[]'::jsonb))
     or jsonb_array_length(coalesce(new.whatsapp_log, '[]'::jsonb)) < jsonb_array_length(coalesce(old.whatsapp_log, '[]'::jsonb)) then
    raise exception 'FACTURADOR: la auditoría no se puede borrar.';
  end if;

  return new;
end;
$$;


-- ============================================================================
-- SIGTOC · Proteger etapas finalizadas + reparar pedidos afectados
-- ----------------------------------------------------------------------------
-- Problema: el guardado automático del borrador de una etapa podía llegar a la base
-- justo después de "Finalizar" y reescribir la etapa sin su fecha de cierre ni sus datos.
-- Se veía como un pedido "Entregado" con Despacho "Pendiente" y sin poder ver la guía
-- ni los archivos cargados.
--
-- 1) Trigger: ninguna escritura puede quitar una etapa ya finalizada (completedAt).
--    Si llega una así, se conserva la versión finalizada de esa etapa.
-- 2) Reparación: los pedidos cerrados cuyo Despacho quedó sin finalizar recuperan
--    la fecha y los datos desde el borrador que quedó guardado. Queda en la auditoría.
--
-- Se puede correr más de una vez.
-- ============================================================================

-- 1) Protección --------------------------------------------------------------
create or replace function public.protect_completed_stages()
returns trigger
language plpgsql
as $
declare
  k text;
begin
  if old.stages is null or new.stages is null then
    return new;
  end if;
  foreach k in array array['1', '2', '3', '4'] loop
    if (old.stages -> k ->> 'completedAt') is not null
       and (new.stages -> k ->> 'completedAt') is null then
      new.stages := jsonb_set(new.stages, array[k], old.stages -> k);
    end if;
  end loop;
  return new;
end;
$;

drop trigger if exists protect_completed_stages on public.orders;
create trigger protect_completed_stages
  before update of stages on public.orders
  for each row execute function public.protect_completed_stages();

-- ============================================================================
-- SIGTOC · Devoluciones (parciales y totales) con nota crédito
-- ----------------------------------------------------------------------------
-- Cada pedido entregado puede tener una o varias devoluciones en orders.returns:
--   [{ id, at, by, tipo: "total"|"parcial", items: [{ref, serial}], otros: [{descripcion, cantidad}],
--      motivo, valor, reembolso, ncNumero, ncFiles: [{path, name, at, by}], observaciones }]
-- Los archivos de la nota crédito van al mismo bucket del pedido ({pedido}/nc-….pdf).
-- La regla del facturador se actualiza para que contabilidad pueda registrar devoluciones
-- (solo agregar, en pedidos entregados).
--
-- Necesita los scripts anteriores (en especial 20261217120000_sigtoc_separados.sql).
-- Se puede correr más de una vez.
-- ============================================================================

alter table public.orders
  add column if not exists returns jsonb not null default '[]';

create or replace function public.guard_facturador_orders()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  fixed_keys text[] := array['stages', 'payment', 'current_stage', 'status', 'cancel_info',
                             'audit_log', 'whatsapp_log', 'updated_at', 'last_notified_state', 'last_notified_at', 'returns'];
  k text;
  finishing_billing boolean;
begin
  -- Cambios automáticos del sistema (ej. un separado que sale de stand by al completar el pago)
  if current_setting('sigtoc.system', true) = 'on' then
    return coalesce(new, old);
  end if;

  if public.my_role() is distinct from 'facturador' then
    return coalesce(new, old);
  end if;

  if tg_op = 'INSERT' then raise exception 'FACTURADOR: tu rol no permite crear pedidos.'; end if;
  if tg_op = 'DELETE' then raise exception 'FACTURADOR: tu rol no permite borrar pedidos.'; end if;

  -- Datos del pedido que nunca cambia (cliente, creador, SLA…)
  if (to_jsonb(new) - fixed_keys) is distinct from (to_jsonb(old) - fixed_keys) then
    raise exception 'FACTURADOR: tu rol solo permite registrar Facturación.';
  end if;

  -- Pago: solo confirmar o quitar la confirmación (del pago único anterior o de cada línea del pago mixto)
  if public.payment_without_confirmation(new.payment) is distinct from public.payment_without_confirmation(old.payment) then
    raise exception 'FACTURADOR: solo puedes confirmar pagos, no agregar, quitar ni cambiar formas de pago, montos, códigos ni comprobantes.';
  end if;

  -- Avanzar de etapa: solo Facturación → Despacho
  finishing_billing := old.current_stage = 3 and new.current_stage = 4 and old.status = 'abierto' and new.status = 'abierto';
  if new.current_stage is distinct from old.current_stage and not finishing_billing then
    raise exception 'FACTURADOR: solo puedes finalizar la etapa de Facturación.';
  end if;

  -- Estado: solo finalizar por anomalía un pedido que está en Facturación
  if new.status is distinct from old.status
     and not (old.status = 'abierto' and new.status = 'cancelado' and old.current_stage = 3) then
    raise exception 'FACTURADOR: solo puedes finalizar por anomalía un pedido que está en Facturación.';
  end if;
  if new.cancel_info is distinct from old.cancel_info and new.status is distinct from 'cancelado' then
    raise exception 'FACTURADOR: tu rol solo permite registrar Facturación.';
  end if;

  -- Etapas: la 3 (Facturación) se puede cambiar; la 4 solo nace al finalizar Facturación; el resto, nada
  for k in select jsonb_object_keys(coalesce(new.stages, '{}'::jsonb) || coalesce(old.stages, '{}'::jsonb)) loop
    continue when k = '3';
    continue when k = '4' and finishing_billing;
    if (new.stages -> k) is distinct from (old.stages -> k) then
      raise exception 'FACTURADOR: tu rol solo permite registrar Facturación (no la etapa %).', k;
    end if;
  end loop;

  -- Devoluciones: el facturador (contabilidad, que emite la nota crédito) puede registrar devoluciones
  -- en pedidos entregados, solo agregando; no puede cambiar ni borrar las que ya existen.
  if new.returns is distinct from old.returns then
    if old.status is distinct from 'cerrado'
       or jsonb_array_length(coalesce(new.returns, '[]'::jsonb)) < jsonb_array_length(coalesce(old.returns, '[]'::jsonb))
       or not (coalesce(new.returns, '[]'::jsonb) @> coalesce(old.returns, '[]'::jsonb)) then
      raise exception 'FACTURADOR: solo puedes registrar devoluciones nuevas en pedidos entregados.';
    end if;
  end if;

  -- La auditoría y las notificaciones solo crecen
  if jsonb_array_length(coalesce(new.audit_log, '[]'::jsonb)) < jsonb_array_length(coalesce(old.audit_log, '[]'::jsonb))
     or jsonb_array_length(coalesce(new.whatsapp_log, '[]'::jsonb)) < jsonb_array_length(coalesce(old.whatsapp_log, '[]'::jsonb)) then
    raise exception 'FACTURADOR: la auditoría no se puede borrar.';
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 03-permisos.sql (también se puede correr solo)
-- ---------------------------------------------------------------------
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
