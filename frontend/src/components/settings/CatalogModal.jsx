import React, { useState } from "react";
import { Plus, Pencil, Eye, EyeOff, Check, X, Trash2 } from "lucide-react";
import Modal from "../ui/Modal";
import Button from "../ui/Button";
import Badge from "../ui/Badge";

// Administración de un catálogo (orígenes de venta, transportadoras, formas de pago).
// Una opción que ya se usó en algún pedido no se borra: se oculta, para no perder el historial.
// Una que nunca se usó (ej. creada dos veces por error) sí se puede eliminar.
export const CATALOGS = {
  origins: {
    title: "Orígenes de venta",
    subtitle: "Opciones del campo “Origen de la venta” en la Etapa 1.",
    newLabel: "Nuevo origen",
    placeholder: "Ej: WhatsApp, Mercado Libre…",
    empty: "Aún no hay orígenes. Agrega el primero arriba.",
    duplicate: "Ya existe un origen con ese nombre.",
    footer: "Los orígenes ocultos no aparecen al crear pedidos, pero se conservan en los pedidos que ya los usan. Renombrar no cambia los pedidos anteriores.",
  },
  carriers: {
    title: "Transportadoras",
    subtitle: "Opciones del campo “Transportadora” en la Etapa 4 (Despacho).",
    newLabel: "Nueva transportadora",
    placeholder: "Ej: Deprisa, TCC…",
    empty: "Aún no hay transportadoras. Agrega la primera arriba.",
    duplicate: "Ya existe una transportadora con ese nombre.",
    footer: "Las transportadoras ocultas no aparecen al despachar, pero se conservan en los pedidos que ya las usan. Renombrar no cambia los pedidos anteriores.",
  },
  payments: {
    title: "Formas de pago",
    subtitle: "Opciones del campo “Forma de pago” del pedido.",
    newLabel: "Nueva forma de pago",
    placeholder: "Ej: Transferencia, Nequi, Sistecrédito…",
    empty: "Aún no hay formas de pago. Agrega la primera arriba.",
    duplicate: "Ya existe una forma de pago con ese nombre.",
    footer: "Las formas de pago ocultas no aparecen al registrar el pago, pero se conservan en los pedidos que ya las usan. Renombrar o cambiar las reglas no cambia los pedidos anteriores.",
    // Reglas por opción (columnas de payment_methods)
    flags: [
      { key: "requires_confirmation", label: "Requiere confirmación", hint: "El pago queda sin confirmar y no deja facturar hasta que alguien lo confirme (ej. transferencia)." },
      { key: "requires_auth_code", label: "Pide código de autorización", hint: "Muestra el campo “Código de autorización” (ej. tarjetas)." },
    ],
  },
};

export default function CatalogModal({ kind, items: origins, onClose, onCreate, onUpdate, onDelete, usage }) {
  const t = CATALOGS[kind];
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null); // { id, name }
  const [confirmDelete, setConfirmDelete] = useState(null); // id
  const [deleting, setDeleting] = useState(false);

  async function remove(o) {
    setDeleting(true);
    const ok = await onDelete(o);
    setDeleting(false);
    if (ok) setConfirmDelete(null);
  }
  const exists = (n, exceptId) => origins.some((o) => o.id !== exceptId && o.name.trim().toLowerCase() === n.trim().toLowerCase());

  async function add(e) {
    e?.preventDefault();
    if (!name.trim() || exists(name)) return;
    setBusy(true);
    const ok = await onCreate(name.trim());
    setBusy(false);
    if (ok) setName("");
  }

  async function saveRename() {
    if (!editing.name.trim() || exists(editing.name, editing.id)) return;
    const ok = await onUpdate(editing.id, { name: editing.name.trim() });
    if (ok) setEditing(null);
  }

  return (
    <Modal title={t.title} subtitle={t.subtitle} onClose={onClose}>
      <form onSubmit={add} className="flex gap-2">
        <label className="sr-only" htmlFor="new-catalog-item">{t.newLabel}</label>
        <input id="new-catalog-item" value={name} onChange={(e) => setName(e.target.value)} placeholder={t.placeholder} className="field flex-1" />
        <Button type="submit" variant="primary" icon={Plus} disabled={!name.trim() || exists(name)} busy={busy}>Agregar</Button>
      </form>
      {name.trim() && exists(name) && <p className="text-[12.5px] text-crit mt-1.5" role="alert">{t.duplicate}</p>}

      <ul className="mt-4 divide-y divide-line2">
        {origins.length === 0 && <li className="py-6 text-center text-ink2">{t.empty}</li>}
        {origins.map((o) => (
          <li key={o.id} className="py-2.5 flex flex-wrap items-center gap-2">
            {editing?.id === o.id ? (
              <>
                <input autoFocus value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  onKeyDown={(e) => { if (e.key === "Enter") saveRename(); if (e.key === "Escape") { e.stopPropagation(); setEditing(null); } }}
                  aria-label={`Nuevo nombre para ${o.name}`} className="field flex-1" />
                <Button size="sm" iconOnly icon={Check} variant="primary" aria-label="Guardar nombre" onClick={saveRename} disabled={!editing.name.trim() || exists(editing.name, o.id)} />
                <Button size="sm" iconOnly icon={X} aria-label="Cancelar" onClick={() => setEditing(null)} />
              </>
            ) : confirmDelete === o.id ? (
              <div className="flex-1 flex flex-wrap items-center gap-2 rounded-lg bg-critBg/60 px-3 py-2">
                <span className="flex-1 text-[13.5px]">¿Eliminar <b className="font-semibold">{o.name}</b>? No se usa en ningún pedido; queda registrado en Actividad.</span>
                <Button size="sm" variant="critical" icon={Trash2} busy={deleting} onClick={() => remove(o)}>Eliminar</Button>
                <Button size="sm" onClick={() => setConfirmDelete(null)}>Cancelar</Button>
              </div>
            ) : (
              <>
                <span className={`flex-1 font-medium ${o.active ? "" : "text-ink3"}`}>{o.name}
                  {usage && (() => { const n = usage(o.name); return <span className="block text-[12px] font-normal text-ink2">{n ? `Usado en ${n} pedido${n > 1 ? "s" : ""}` : "Sin usar en pedidos"}</span>; })()}
                </span>
                {!o.active && <Badge tone="neutral">Oculto</Badge>}
                <Button size="sm" icon={Pencil} onClick={() => setEditing({ id: o.id, name: o.name })} aria-label={`Renombrar ${o.name}`}>Renombrar</Button>
                <Button size="sm" icon={o.active ? EyeOff : Eye} onClick={() => onUpdate(o.id, { active: !o.active })}>{o.active ? "Ocultar" : "Mostrar"}</Button>
                {onDelete && usage && usage(o.name) === 0 && (
                  <Button size="sm" iconOnly icon={Trash2} onClick={() => setConfirmDelete(o.id)} aria-label={`Eliminar ${o.name}`} title="Eliminar (no se usa en ningún pedido)" />
                )}
                {t.flags && (
                  <div className="basis-full flex flex-wrap gap-x-4 gap-y-1 pl-0.5">
                    {t.flags.map((f) => (
                      <label key={f.key} title={f.hint} className="inline-flex items-center gap-1.5 text-[12.5px] text-ink2 cursor-pointer">
                        <input type="checkbox" checked={!!o[f.key]} onChange={(e) => onUpdate(o.id, { [f.key]: e.target.checked })} className="w-4 h-4 accent-[#303030]" />
                        {f.label}
                      </label>
                    ))}
                  </div>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
      {t.flags && (
        <ul className="text-[12.5px] text-ink2 mt-3 space-y-0.5">
          {t.flags.map((f) => <li key={f.key}><b className="font-semibold text-ink">{f.label}:</b> {f.hint}</li>)}
        </ul>
      )}
      <p className="text-[12.5px] text-ink2 mt-3">{t.footer} Solo se pueden eliminar las opciones que no se usan en ningún pedido (por ejemplo, una creada dos veces por error); las demás se ocultan.</p>
    </Modal>
  );
}
