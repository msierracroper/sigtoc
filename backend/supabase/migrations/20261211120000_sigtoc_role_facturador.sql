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
as $$
  select role from public.user_roles where user_id = auth.uid();
$$;
revoke execute on function public.my_role() from public, anon;
grant execute on function public.my_role() to authenticated;

-- 2) Qué puede cambiar un facturador en un pedido
create or replace function public.guard_facturador_orders()
returns trigger
language plpgsql security definer set search_path = public
as $$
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
$$;

drop trigger if exists trg_guard_facturador_orders on public.orders;
create trigger trg_guard_facturador_orders
  before insert or update or delete on public.orders
  for each row execute function public.guard_facturador_orders();
