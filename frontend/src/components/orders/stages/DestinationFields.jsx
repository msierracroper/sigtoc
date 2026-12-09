import React, { useEffect, useState } from "react";

// Destino del envío (Despacho · envío con guía): departamento → ciudad, con la lista DIVIPOLA del DANE.
// La ciudad depende del departamento. Si el lugar no aparece (vereda, corregimiento…), "Otro" deja escribirlo.
// value = { dptoCod, dpto, mpioCod, ciudad } — mpioCod "otro" cuando la ciudad se escribió a mano.

export const OTHER_CITY = "otro";

const selectCls = (value) =>
  `field appearance-none bg-no-repeat bg-[right_12px_center] bg-[length:14px] pr-9 cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 ${value ? "" : "text-ink3"}`;
const chevron = { backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23616161' stroke-width='2.5'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")" };

// La lista (≈26 KB) se carga solo cuando se necesita
let cache = null;
function useDivipola() {
  const [data, setData] = useState(cache);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (cache) return;
    import("../../../constants/divipola").then((m) => { cache = m.DIVIPOLA; setData(cache); }).catch(() => setFailed(true));
  }, []);
  return { data, failed };
}

export function destinationText(d) {
  if (!d?.ciudad) return "";
  return d.dpto && d.dpto !== d.ciudad && !d.ciudad.startsWith("Bogotá") ? `${d.ciudad}, ${d.dpto}` : d.ciudad;
}

export function isDestinationComplete(d) {
  return !!(d?.dptoCod && d?.ciudad?.trim());
}

export default function DestinationFields({ idPrefix = "destino", value, onChange, disabled }) {
  const { data, failed } = useDivipola();
  const v = value || {};
  const dep = data?.find((x) => x[0] === v.dptoCod);
  const isOther = v.mpioCod === OTHER_CITY;

  function pickDept(cod) {
    const d = data.find((x) => x[0] === cod);
    // Bogotá D.C. tiene un solo municipio: se elige solo
    const only = d && d[2].length === 1 ? d[2][0] : null;
    onChange({ dptoCod: cod, dpto: d ? d[1] : "", mpioCod: only ? only[0] : "", ciudad: only ? only[1] : "" });
  }

  function pickCity(cod) {
    if (cod === OTHER_CITY) { onChange({ ...v, mpioCod: OTHER_CITY, ciudad: "" }); return; }
    const m = dep?.[2].find((x) => x[0] === cod);
    onChange({ ...v, mpioCod: cod, ciudad: m ? m[1] : "" });
  }

  if (failed) return <p className="text-[12.5px] text-crit">No se pudo cargar la lista de departamentos y ciudades. Recarga la página.</p>;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor={`${idPrefix}-dpto`}>Departamento de destino <span className="text-crit">*</span></label>
          <select id={`${idPrefix}-dpto`} value={v.dptoCod || ""} onChange={(e) => pickDept(e.target.value)}
            disabled={disabled || !data} className={selectCls(v.dptoCod)} style={chevron}>
            <option value="" disabled>{data ? "Selecciona el departamento" : "Cargando…"}</option>
            {data?.map(([cod, name]) => <option key={cod} value={cod}>{name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`${idPrefix}-ciudad`}>Ciudad o municipio <span className="text-crit">*</span></label>
          <select id={`${idPrefix}-ciudad`} value={v.mpioCod || ""} onChange={(e) => pickCity(e.target.value)}
            disabled={disabled || !dep} className={selectCls(v.mpioCod)} style={chevron}>
            <option value="" disabled>{dep ? "Selecciona la ciudad" : "Primero el departamento"}</option>
            {dep?.[2].map(([cod, name]) => <option key={cod} value={cod}>{name}</option>)}
            {dep && <option value={OTHER_CITY}>Otro (no está en la lista)</option>}
          </select>
        </div>
      </div>
      {isOther && (
        <div>
          <label className="label" htmlFor={`${idPrefix}-otra`}>¿Cuál? <span className="text-crit">*</span></label>
          <input id={`${idPrefix}-otra`} value={v.ciudad || ""} onChange={(e) => onChange({ ...v, ciudad: e.target.value })}
            placeholder={`Pueblo, corregimiento o vereda en ${v.dpto || "el departamento"}`} disabled={disabled} className="field" />
        </div>
      )}
    </div>
  );
}

// Valor del flete en pesos: se escribe solo con números y se muestra con separador de miles ("18.000").
// value es el texto con dígitos ("18000"); "" = sin escribir.
export function FreightField({ id = "flete", value, onChange, disabled }) {
  const digits = String(value ?? "").replace(/\D/g, "");
  const shown = digits ? Number(digits).toLocaleString("es-CO") : "";
  return (
    <div>
      <label className="label" htmlFor={id}>Valor del flete <span className="text-crit">*</span></label>
      <div className="relative">
        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-ink2 pointer-events-none">$</span>
        <input id={id} value={shown} onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 9))}
          inputMode="numeric" autoComplete="off" placeholder="Ej: 18.000" disabled={disabled} className="field pl-7 num" />
      </div>
      <p className="text-[12.5px] text-ink2 mt-1.5">En pesos colombianos. Si el envío no tiene costo, escribe 0.</p>
    </div>
  );
}
