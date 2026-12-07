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
$$;

drop trigger if exists trg_audit_payment_methods on public.payment_methods;
create trigger trg_audit_payment_methods after insert or update on public.payment_methods
  for each row execute function public.audit_catalog();

-- Permisos de la API (los proyectos nuevos de Supabase no los dan solos)
grant select, insert, update on public.payment_methods to authenticated;
grant all on public.payment_methods to service_role;
