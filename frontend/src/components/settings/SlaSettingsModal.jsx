import React, { useState } from "react";
import { STAGES } from "../../constants/stages";
import Modal from "../ui/Modal";
import Button from "../ui/Button";
import SwitchRow from "../ui/SwitchRow";
import { DAY_NAMES, normalize, scheduleSummary } from "../../utils/businessHours";

const WEEK = [1, 2, 3, 4, 5, 6, 0]; // lunes primero

// Horario laboral: el reloj del SLA solo corre dentro de él (y no en festivos, si está marcado)
function BusinessHoursEditor({ value, onChange, installed }) {
  const setDay = (d, patch) => onChange({ ...value, days: { ...value.days, [d]: patch } });
  return (
    <fieldset disabled={!installed} className="space-y-2 disabled:opacity-70">
      <SwitchRow label="Contar solo el horario laboral" checked={value.enabled} onChange={(v) => onChange({ ...value, enabled: v })} tone="ok"
        description={value.enabled ? "Noches, días no laborales y festivos no suman al tiempo de las etapas." : "El tiempo corre las 24 horas, todos los días."} />
      {value.enabled && (
        <>
          <ul className="rounded-xl shadow-[inset_0_0_0_1px_#E3E3E3] divide-y divide-line2">
            {WEEK.map((d) => {
              const h = value.days[d];
              return (
                <li key={d} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2">
                  <label className="flex items-center gap-2 w-32 cursor-pointer">
                    <input type="checkbox" checked={!!h} onChange={(e) => setDay(d, e.target.checked ? { open: "09:00", close: d === 6 ? "13:00" : "18:00" } : null)} className="w-4 h-4 accent-[#303030]" />
                    <span className="text-[13.5px] font-medium">{DAY_NAMES[d]}</span>
                  </label>
                  {h ? (
                    <span className="flex items-center gap-1.5 text-[13px]">
                      <input type="time" value={h.open} onChange={(e) => setDay(d, { ...h, open: e.target.value })} aria-label={`${DAY_NAMES[d]}: abre`} className="field h-9 w-[7.5rem] num" />
                      <span className="text-ink2">a</span>
                      <input type="time" value={h.close} onChange={(e) => setDay(d, { ...h, close: e.target.value })} aria-label={`${DAY_NAMES[d]}: cierra`} className="field h-9 w-[7.5rem] num" />
                      {h.close <= h.open && <span className="text-crit text-[12.5px]">revisa las horas</span>}
                    </span>
                  ) : <span className="text-[13px] text-ink3">No laboral</span>}
                </li>
              );
            })}
          </ul>
          <SwitchRow label="Festivos de Colombia no laborales" checked={value.holidays} onChange={(v) => onChange({ ...value, holidays: v })}
            description="Se calculan solos cada año (incluye los que se pasan a lunes y Semana Santa)." />
          <p className="text-[12.5px] text-ink2">Resumen: {scheduleSummary(value)}. Hora de Colombia.</p>
        </>
      )}
      {!installed && <p className="text-[12.5px] text-warn">Se está usando el horario por defecto. Para poder cambiarlo, corre en Supabase el script 20261216120000_sigtoc_horario_laboral.sql.</p>}
    </fieldset>
  );
}

export default function SlaSettingsModal({ current, hours: currentHours, hoursInstalled, onClose, onSave }) {
  const [hours, setHours] = useState(() => normalize(currentHours));
  const badHours = hours.enabled && (WEEK.every((d) => !hours.days[d]) || WEEK.some((d) => hours.days[d] && !(hours.days[d].close > hours.days[d].open)));
  const [sla, setSla] = useState(() => Object.fromEntries(STAGES.map((s) => [s.id, String(current[s.id] ?? "")])));
  const [busy, setBusy] = useState(false);
  const invalid = STAGES.filter((s) => !(Number(sla[s.id]) >= 1));

  async function save() {
    if (invalid.length || badHours) return;
    setBusy(true);
    const hoursChanged = JSON.stringify(hours) !== JSON.stringify(normalize(currentHours));
    await onSave(Object.fromEntries(STAGES.map((s) => [s.id, Math.round(Number(sla[s.id]))])), hoursInstalled && hoursChanged ? hours : null);
    setBusy(false);
  }

  return (
    <Modal title="Configuración de SLA" subtitle="Minutos máximos por etapa. Aplica a todos los pedidos abiertos." onClose={onClose}
      footer={<>
        <Button onClick={onClose}>Cancelar</Button>
        <Button variant="primary" onClick={save} disabled={invalid.length > 0 || badHours} busy={busy}>Guardar</Button>
      </>}>
      <div className="space-y-2">
        {STAGES.map((s) => {
          const bad = !(Number(sla[s.id]) >= 1);
          return (
            <div key={s.id} className="flex items-center gap-3">
              <label htmlFor={`sla-${s.id}`} className="flex-1">
                <span className="font-semibold">{s.short}</span>
                <span className="block text-[12.5px] text-ink2">Alerta “por vencer” a los {bad ? "—" : Math.round(Number(sla[s.id]) * 0.75)} min</span>
              </label>
              <div className="relative w-28">
                <input id={`sla-${s.id}`} type="number" inputMode="numeric" min={1} value={sla[s.id]}
                  onChange={(e) => setSla({ ...sla, [s.id]: e.target.value })}
                  aria-invalid={bad} className={`field pr-11 text-right num ${bad ? "!shadow-[inset_0_0_0_2px_#E51C00]" : ""}`} />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-ink2 text-[13px] pointer-events-none">min</span>
              </div>
            </div>
          );
        })}
        {invalid.length > 0 && <p className="text-[12.5px] text-crit pt-1" role="alert">Cada etapa necesita al menos 1 minuto.</p>}
        <p className="text-[12.5px] text-ink2 pt-2">Los reportes históricos usan el límite vigente cuando se creó cada pedido.</p>
      </div>
      <div className="mt-5 pt-4 border-t border-line2">
        <h3 className="font-semibold mb-0.5">Horario laboral</h3>
        <p className="text-[12.5px] text-ink2 mb-3">El tiempo de las etapas solo corre dentro de este horario. Aplica también a los reportes, incluidos los pedidos anteriores.</p>
        <BusinessHoursEditor value={hours} onChange={setHours} installed={hoursInstalled} />
        {badHours && <p className="text-[12.5px] text-crit mt-2" role="alert">Marca al menos un día laboral y revisa que la hora de cierre sea después de la de apertura.</p>}
      </div>
    </Modal>
  );
}
