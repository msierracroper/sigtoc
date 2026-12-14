import React from "react";
import { Plus, X, ScanLine } from "lucide-react";
import Button from "../../ui/Button";

// Números de guía de Despacho: una fila por guía (algunas transportadoras generan una por caja).
// Pensado para lector de código de barras: Enter en una guía abre la fila siguiente.
export default function GuideNumbersEditor({ rows, setRows, idPrefix = "guia" }) {
  const inputs = React.useRef({});
  const pendingFocus = React.useRef(null);

  React.useEffect(() => {
    const i = pendingFocus.current;
    if (i !== null && inputs.current[i]) { inputs.current[i].focus(); pendingFocus.current = null; }
  }, [rows.length]);

  function update(i, v) { setRows(rows.map((r, idx) => (idx === i ? v : r))); }
  function remove(i) { setRows(rows.length > 1 ? rows.filter((_, idx) => idx !== i) : [""]); }
  function add() { pendingFocus.current = rows.length; setRows([...rows, ""]); }
  function onKeyDown(e, i) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (!rows[i]?.trim()) return; // lector: no avanzar con el campo vacío
    if (i === rows.length - 1) add(); else inputs.current[i + 1]?.focus();
  }

  const filled = rows.filter((r) => r.trim()).length;
  return (
    <div className="space-y-2">
      <p className="label mb-0">Números de guía <span className="text-ink3 font-normal">(opcional{filled > 1 ? ` · ${filled} guías` : ""})</span></p>
      {rows.map((r, i) => (
        <div key={i} className="flex gap-2">
          <label className="relative flex-1">
            <ScanLine size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink3 pointer-events-none" />
            <input id={i === 0 ? idPrefix : undefined} ref={(el) => (inputs.current[i] = el)} value={r}
              onChange={(e) => update(i, e.target.value)} onKeyDown={(e) => onKeyDown(e, i)}
              aria-label={`Número de guía ${i + 1}`} placeholder={i === 0 ? "Ej: 700012345678" : "Escanea o escribe"}
              className="field pl-9 num font-medium" />
          </label>
          {rows.length > 1 ? (
            <button type="button" onClick={() => remove(i)} aria-label={`Quitar guía ${i + 1}`}
              className="w-11 sm:w-9 flex-none rounded-lg grid place-items-center text-ink2 shadow-[inset_0_0_0_1px_#E3E3E3] hover:bg-surface2">
              <X size={16} />
            </button>
          ) : null}
        </div>
      ))}
      <Button size="sm" icon={Plus} onClick={add}>Agregar otra guía</Button>
      <p className="text-[12.5px] text-ink2">Si la transportadora generó una guía por caja, agrega cada una. Con lector de código de barras, Enter abre la fila siguiente.</p>
    </div>
  );
}
