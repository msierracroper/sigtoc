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
