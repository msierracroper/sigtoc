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
as $$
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
$$;

drop trigger if exists protect_completed_stages on public.orders;
create trigger protect_completed_stages
  before update of stages on public.orders
  for each row execute function public.protect_completed_stages();

-- 2) Reparación --------------------------------------------------------------
-- Para revisar antes cuáles se van a reparar:
--   select id, cliente, updated_at from public.orders
--   where status = 'cerrado' and (stages -> '4' ->> 'completedAt') is null;
begin;
select set_config('sigtoc.system', 'on', true); -- cambio del sistema (no lo frena la regla del facturador)

with broken as (
  select id, stages, updated_at,
         coalesce(stages -> '4' -> 'draft', '{}'::jsonb) as d,
         stages -> '4' -> 'pickup' as pickup
  from public.orders
  where status = 'cerrado' and (stages -> '4' ->> 'completedAt') is null
), fixed as (
  select b.id,
    (b.stages -> '4') - 'draft' - 'claim'
    || jsonb_build_object(
         'completedAt', to_jsonb(coalesce(nullif(b.d ->> 'savedAt', ''), to_char(b.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))),
         'data', jsonb_strip_nulls(jsonb_build_object(
            'modo', coalesce(nullif(b.d ->> 'modoEntrega', ''), 'guia'),
            'transportadora', nullif(b.d ->> 'transportadora', ''),
            'guiaNumero', nullif(b.d ->> 'guiaNumero', ''),
            'guiaNumeros', b.d -> 'guiaNumeros',
            'guiaFiles', b.d -> 'guiaFiles',
            'guiaFilePath', b.d -> 'guiaFilePath',
            'destino', case when b.d -> 'destino' is not null and b.d -> 'destino' <> 'null'::jsonb then b.d -> 'destino' end,
            'flete', case when coalesce(b.d ->> 'flete', '') ~ '^[0-9]+(\.[0-9]+)?$' then to_jsonb((b.d ->> 'flete')::numeric) end,
            'contraentrega', to_jsonb(coalesce((b.d ->> 'contraentrega')::boolean, false)),
            'observacion', nullif(trim(coalesce(b.d ->> 'observacion', '')), ''),
            'recogidoSinGuia', case when b.pickup ->> 'at' is not null
              then jsonb_build_object('at', b.pickup -> 'at', 'by', b.pickup -> 'by', 'transportadora', b.pickup -> 'transportadora') end
         ))
       ) as s4
  from broken b
)
update public.orders o
set stages = jsonb_set(o.stages, '{4}', f.s4),
    audit_log = coalesce(o.audit_log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'ts', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'user', 'sistema',
      'action', 'Corrección: se recuperaron los datos de Despacho (guías, archivos y destino) desde el borrador; un guardado simultáneo había borrado el cierre de la etapa.'))
from fixed f
where o.id = f.id;

commit;
