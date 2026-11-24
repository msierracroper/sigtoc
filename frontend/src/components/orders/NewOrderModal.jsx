import React, { useId, useMemo, useState } from "react";
import { Building2, Plus } from "lucide-react";
import { normalize } from "../../utils/search";
import Modal from "../ui/Modal";
import Button from "../ui/Button";

const MAX_RESULTS = 8;

// Cliente del pedido con búsqueda en los clientes guardados (combobox accesible: flechas, Enter, Esc).
// Si el texto no coincide con ninguno, es un cliente nuevo y se guarda al crear el pedido.
function CustomerCombobox({ value, onChange, customers, onEnterWithoutList }) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const q = normalize(value);

  const results = useMemo(() => {
    if (!q || !customers?.length) return [];
    return customers
      .map((c) => ({ ...c, n: normalize(c.name) }))
      .filter((c) => c.n.includes(q))
      .sort((a, b) => (b.n.startsWith(q) - a.n.startsWith(q)) || a.n.localeCompare(b.n))
      .slice(0, MAX_RESULTS);
  }, [q, customers]);

  const exact = customers?.find((c) => normalize(c.name) === q);
  const showList = open && results.length > 0 && !(results.length === 1 && exact);

  function pick(c) { onChange(c.name); setOpen(false); }

  function onKeyDown(e) {
    if (e.key === "ArrowDown" && results.length) { e.preventDefault(); setOpen(true); setActive((i) => (showList ? (i + 1) % results.length : 0)); }
    else if (e.key === "ArrowUp" && showList) { e.preventDefault(); setActive((i) => (i - 1 + results.length) % results.length); }
    else if (e.key === "Enter") {
      e.preventDefault();
      if (showList) pick(results[active]); else onEnterWithoutList();
    }
    else if (e.key === "Escape" && showList) { e.stopPropagation(); setOpen(false); }
  }

  return (
    <div className="relative">
      <label className="label" htmlFor="cliente">Cliente</label>
      <input id="cliente" autoFocus autoComplete="off" value={value} placeholder="Escribe para buscar o agregar un cliente"
        role="combobox" aria-expanded={showList} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={showList ? `${listId}-${active}` : undefined}
        onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(0); }}
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 120)} onKeyDown={onKeyDown}
        className="field" />
      {showList && (
        <ul id={listId} role="listbox" className="absolute z-10 left-0 right-0 mt-1 card shadow-pop p-1 max-h-64 overflow-y-auto">
          {results.map((c, i) => (
            <li key={c.id} id={`${listId}-${i}`} role="option" aria-selected={i === active}
              onMouseDown={(e) => { e.preventDefault(); pick(c); }} onMouseEnter={() => setActive(i)}
              className={`flex items-center gap-2 h-10 sm:h-9 px-2.5 rounded-lg cursor-pointer text-[14px] sm:text-[13.5px] ${i === active ? "bg-surface2" : ""}`}>
              <Building2 size={15} className="text-ink2 flex-none" />
              <span className="truncate">{c.name}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[12.5px] text-ink2 mt-2 min-h-[18px]" aria-live="polite">
        {!q ? (customers?.length ? `${customers.length} clientes guardados.` : "Los clientes se guardan solos al crear su primer pedido.")
          : exact ? "Cliente guardado."
          : <span className="inline-flex items-center gap-1"><Plus size={13} /> Cliente nuevo: se guardará al crear el pedido.</span>}
      </p>
    </div>
  );
}

export default function NewOrderModal({ onClose, onCreate, customers }) {
  const [cliente, setCliente] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e?.preventDefault();
    const typed = cliente.replace(/\s+/g, " ").trim();
    if (!typed) return;
    // Si ya existe (aunque se haya escrito con otras mayúsculas o sin tildes), se usa el nombre guardado
    const existing = customers?.find((c) => normalize(c.name) === normalize(typed));
    setBusy(true);
    await onCreate(existing ? existing.name : typed, !existing);
    setBusy(false);
  }

  return (
    <Modal title="Crear pedido" onClose={onClose}
      footer={<>
        <Button onClick={onClose}>Cancelar</Button>
        <Button variant="primary" onClick={submit} disabled={!cliente.trim()} busy={busy}>Crear pedido</Button>
      </>}>
      <form onSubmit={submit}>
        <CustomerCombobox value={cliente} onChange={setCliente} customers={customers} onEnterWithoutList={submit} />
        <p className="text-[12.5px] text-ink2 mt-3">El pedido empieza en Ingreso y su SLA corre desde ahora, con los límites de la configuración global.</p>
      </form>
    </Modal>
  );
}
