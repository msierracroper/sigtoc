-- =====================================================================
-- Reglas por forma de pago (las marca el admin en Administración → Formas de pago):
--   requires_confirmation: el pago queda "sin confirmar" hasta que un usuario
--                          lo confirme, y sin esa confirmación no se puede
--                          finalizar Facturación (ej. Transferencia).
--   requires_auth_code:    pide el "Código de autorización" (ej. tarjetas).
-- Necesita 20261207120000_sigtoc_payment_methods.sql. Se puede correr más de una vez.
-- =====================================================================

alter table public.payment_methods
  add column if not exists requires_confirmation boolean not null default false,
  add column if not exists requires_auth_code boolean not null default false;

-- Opciones con reglas (si ya existen con ese nombre, solo se les ponen las reglas)
insert into public.payment_methods (name, requires_confirmation, requires_auth_code)
values ('Transferencia', true, false), ('Tarjeta débito', false, true), ('Tarjeta crédito', false, true)
on conflict (lower(name)) do update
  set requires_confirmation = excluded.requires_confirmation,
      requires_auth_code = excluded.requires_auth_code;

-- "Tarjeta" genérica queda reemplazada por débito y crédito: se oculta
-- (los pedidos que ya la usaron la conservan)
update public.payment_methods set active = false where lower(name) = 'tarjeta' and active;

-- Actividad: también registra los cambios de reglas de las formas de pago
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
