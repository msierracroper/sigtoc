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
