import React, { useEffect, useRef, useState } from "react";
import { Volume2, VolumeX, Play } from "lucide-react";
import { SOUND_EVENTS, playSound, updateSoundSettings, useSoundSettings } from "../../utils/sounds";
import SwitchRow from "../ui/SwitchRow";

// Configuración de las alertas sonoras de este dispositivo: activar/silenciar, volumen,
// qué tipos suenan (cada uno con su botón para escucharlo) y si suenan las acciones propias.
export default function SoundMenu() {
  const s = useSoundSettings();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    function onDown(e) { if (ref.current && !ref.current.contains(e.target)) setOpen(false); }
    function onKey(e) { if (e.key === "Escape") setOpen(false); }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, []);

  const Icon = s.enabled ? Volume2 : VolumeX;
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((v) => !v)} aria-label={s.enabled ? "Sonidos activados" : "Sonidos silenciados"} aria-expanded={open}
        title={s.enabled ? "Sonidos activados" : "Sonidos silenciados"}
        className="w-11 h-11 lg:w-[34px] lg:h-[34px] rounded-[9px] grid place-items-center text-[#E3E3E3] hover:bg-white/10">
        <Icon size={18} />
      </button>

      {open && (
        <div className="fixed left-2 right-2 top-14 sm:absolute sm:left-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-[380px] card shadow-pop z-50 text-ink flex flex-col max-h-[calc(100vh-72px)]">
          <div className="px-4 pt-3 pb-2">
            <p className="text-[13.5px] font-semibold">Alertas sonoras</p>
            <p className="text-[12.5px] text-ink2">Se guardan en este dispositivo. Cada persona elige las suyas.</p>
          </div>
          <div className="px-3 pb-3 space-y-2 overflow-y-auto">
            <SwitchRow label="Activar sonidos" checked={s.enabled} onChange={(v) => updateSoundSettings({ enabled: v })} tone="ok" />
            <label className={`flex items-center gap-3 px-3 h-10 ${s.enabled ? "" : "opacity-50"}`}>
              <span className="text-[13px] text-ink2 w-16">Volumen</span>
              <input type="range" min="0.1" max="1" step="0.1" value={s.volume} disabled={!s.enabled}
                onChange={(e) => updateSoundSettings({ volume: Number(e.target.value) })}
                onPointerUp={() => playSound("nuevo", { force: true })} onKeyUp={() => playSound("nuevo", { force: true })}
                className="flex-1 accent-[#303030]" aria-label="Volumen" />
              <span className="text-[12.5px] text-ink2 w-9 text-right num">{Math.round(s.volume * 100)} %</span>
            </label>

            <ul className={`rounded-xl shadow-[inset_0_0_0_1px_#E3E3E3] divide-y divide-line2 ${s.enabled ? "" : "opacity-50"}`}>
              {SOUND_EVENTS.map((ev) => (
                <li key={ev.id} className="flex items-center gap-2 pl-3 pr-2 py-1.5">
                  <label className="flex-1 flex items-center gap-2.5 min-w-0 cursor-pointer py-1">
                    <input type="checkbox" checked={!!s.types[ev.id]} disabled={!s.enabled}
                      onChange={(e) => updateSoundSettings({ types: { [ev.id]: e.target.checked } })} className="w-4 h-4 accent-[#303030] flex-none" />
                    <span className="min-w-0">
                      <span className="block text-[13.5px] leading-tight">{ev.label}</span>
                      <span className="block text-[12px] text-ink2 leading-tight mt-0.5">{ev.description}</span>
                    </span>
                  </label>
                  <button onClick={() => playSound(ev.id, { force: true })} aria-label={`Escuchar: ${ev.label}`} title="Escuchar"
                    className="w-9 h-9 rounded-lg grid place-items-center text-ink2 hover:bg-surface2 hover:text-ink flex-none">
                    <Play size={15} />
                  </button>
                </li>
              ))}
            </ul>

            <SwitchRow label="Sonar también con mis acciones" description="Si está apagado, no suena lo que tú mismo haces (ej. crear un pedido)."
              checked={s.own} onChange={(v) => updateSoundSettings({ own: v })} disabled={!s.enabled} />
          </div>
        </div>
      )}
    </div>
  );
}
