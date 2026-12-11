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
