-- =====================================================================
-- Quitar el RUT de un pedido y eliminarlo del almacenamiento.
-- El RUT es opcional: si lo suben y no se necesita, se puede quitar.
-- La regla solo permite borrar archivos RUT ({pedido}/rut.pdf), y solo a
-- administradores y operadores. El PDF del pedido, las guías y los
-- comprobantes no se pueden borrar. Cada eliminación queda en la auditoría
-- del pedido (la registra la app).
-- Necesita 20261211120000_sigtoc_role_facturador.sql (función my_role).
-- Se puede correr más de una vez.
-- =====================================================================

drop policy if exists "pdfs_delete_rut" on storage.objects;
create policy "pdfs_delete_rut"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'pedido-pdfs'
    and name like '%/rut.pdf'
    and public.my_role() in ('admin', 'operador')
  );
