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
