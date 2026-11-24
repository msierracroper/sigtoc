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
