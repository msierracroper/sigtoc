import React from "react";

// Selector de un catálogo administrable (orígenes, transportadoras, formas de pago). Obligatorio salvo required={false}.
export default function CatalogSelect({ id, label, placeholder, missing, empty, value, onChange, items, required = true, disabled }) {
  const active = (items || []).filter((o) => o.active || o.name === value);
  return (
    <div>
      <label className="label" htmlFor={id}>{label} {required && <span className="text-crit">*</span>}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}
        className={`field appearance-none bg-no-repeat bg-[right_12px_center] bg-[length:14px] pr-9 cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 ${value ? "" : "text-ink3"}`}
        style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23616161' stroke-width='2.5'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")" }}>
        <option value="" disabled={required}>{placeholder}</option>
        {active.map((o) => <option key={o.id} value={o.name}>{o.name}</option>)}
      </select>
      {items === null
        ? <p className="text-[12.5px] text-crit mt-1.5">{missing}</p>
        : active.length === 0 && <p className="text-[12.5px] text-ink2 mt-1.5">{empty}</p>}
    </div>
  );
}
