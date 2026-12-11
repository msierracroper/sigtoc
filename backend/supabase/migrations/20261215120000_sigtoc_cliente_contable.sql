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
