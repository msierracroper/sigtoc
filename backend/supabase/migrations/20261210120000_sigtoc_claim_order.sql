-- =====================================================================
-- Tomar / liberar un pedido en su etapa actual (se usa en Facturación):
-- quien lo toma queda como responsable y los demás no pueden registrar datos
-- ni finalizar la etapa hasta que lo libere. La decisión se toma aquí, con la
-- fila bloqueada (for update), así dos personas no pueden tomarlo a la vez.
-- Lo puede liberar quien lo tomó o un administrador. Todo queda en la auditoría.
-- Se guarda en orders.stages -> '<etapa>' -> 'claim' = { by, at }.
-- Se puede correr más de una vez.
-- =====================================================================

create or replace function public.claim_order(p_order_id text, p_take boolean)
returns jsonb
language plpgsql security invoker set search_path = public
as $$
declare
  me text := auth.jwt() ->> 'email';
  o public.orders%rowtype;
  st text;
  stage_name text;
  cur jsonb;
  holder text;
  msg text;
  new_stages jsonb;
begin
  if me is null then raise exception 'NO_SESSION'; end if;

  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if o.status <> 'abierto' then raise exception 'NOT_OPEN'; end if;

  st := o.current_stage::text;
  stage_name := case st when '1' then 'Ingreso' when '2' then 'Bodega' when '3' then 'Facturación' else 'Despacho' end;
  cur := coalesce(o.stages -> st, '{}'::jsonb);
  holder := cur -> 'claim' ->> 'by';

  if p_take then
    if holder is not null and holder <> me then raise exception 'TAKEN_BY:%', holder; end if;
    if holder = me then return o.stages; end if; -- ya era suyo
    cur := cur || jsonb_build_object('claim', jsonb_build_object('by', me, 'at', now()));
    msg := format('Pedido tomado en %s: queda bloqueado para los demás hasta que se libere o se finalice.', stage_name);
  else
    if holder is null then return o.stages; end if; -- nadie lo tenía
    if holder <> me and not public.is_admin() then raise exception 'NOT_HOLDER:%', holder; end if;
    cur := cur - 'claim';
    msg := case when holder = me
      then format('Pedido liberado en %s: ya lo puede tomar otra persona.', stage_name)
      else format('Pedido liberado en %s por un administrador (lo tenía %s).', stage_name, holder) end;
  end if;

  new_stages := jsonb_set(o.stages, array[st], cur, true);
  update public.orders
     set stages = new_stages,
         audit_log = coalesce(o.audit_log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('ts', now(), 'user', me, 'action', msg))
   where id = p_order_id;
  return new_stages;
end;
$$;

revoke execute on function public.claim_order(text, boolean) from public, anon;
grant execute on function public.claim_order(text, boolean) to authenticated;
