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
