import { useSyncExternalStore } from "react";

// Alertas sonoras: cada tipo de evento tiene su propio sonido, sintetizado con Web Audio
// (no hay archivos de audio que cargar). La configuración es por dispositivo (localStorage):
// cada persona decide en su equipo qué suena; la TV del tablero tiene la suya.
//
// Los navegadores no dejan reproducir audio hasta que la persona toca la página una vez;
// por eso el audio se "desbloquea" con el primer clic, tecla o toque.

// Notas: [frecuencia Hz, inicio s, duración s, forma de onda, volumen relativo]
const N = { G4: 392, A4: 440, C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880, B5: 987.77, C6: 1046.5, E6: 1318.5, A6: 1760 };

export const SOUND_EVENTS = [
  { id: "nuevo", label: "Pedido nuevo", description: "Alguien creó un pedido.", priority: 6,
    notes: [[N.A5, 0, 0.14, "sine", 1], [N.E6, 0.14, 0.3, "sine", 1]] },
  { id: "etapa", label: "Pedido avanzó de etapa", description: "Pasó a Bodega, Facturación o Despacho.", priority: 2,
    notes: [[N.G5, 0, 0.07, "triangle", 0.8], [N.C6, 0.08, 0.12, "triangle", 0.8]] },
  { id: "entregado", label: "Pedido entregado", description: "Se finalizó el despacho.", priority: 4,
    notes: [[N.C5, 0, 0.12, "sine", 0.9], [N.E5, 0.11, 0.12, "sine", 0.9], [N.G5, 0.22, 0.12, "sine", 0.9], [N.C6, 0.33, 0.35, "sine", 0.9]] },
  { id: "slaAlerta", label: "SLA por vencer", description: "Un pedido llegó al 75 % del tiempo de su etapa.", priority: 7,
    notes: [[N.A5, 0, 0.25, "triangle", 1], [N.F5, 0.3, 0.38, "triangle", 1]] },
  { id: "slaExcedido", label: "SLA excedido", description: "Un pedido superó el tiempo límite de su etapa.", priority: 9,
    notes: [0, 0.36, 0.72].flatMap((t) => [[N.C6, t, 0.12, "square", 0.35], [N.G5, t + 0.14, 0.12, "square", 0.35]]) },
  { id: "pago", label: "Pago por confirmar", description: "Un pedido quedó con pago sin confirmar (ej. transferencia).", priority: 5,
    notes: [[N.B5, 0, 0.08, "square", 0.3], [N.B5, 0.13, 0.08, "square", 0.3], [N.E6, 0.26, 0.22, "sine", 0.9]] },
  { id: "pagoOk", label: "Pago confirmado", description: "Alguien confirmó un pago pendiente.", priority: 3,
    notes: [[N.E6, 0, 0.08, "sine", 0.9], [N.A6, 0.09, 0.3, "sine", 0.8]] },
  { id: "standby", label: "Pedido en stand by", description: "Un pedido se detuvo.", priority: 5,
    notes: [[N.D5, 0, 0.2, "sine", 1], [N.A4, 0.22, 0.34, "sine", 1]] },
  { id: "reanudado", label: "Pedido reanudado", description: "Un pedido salió de stand by.", priority: 3,
    notes: [[N.A4, 0, 0.15, "sine", 1], [N.D5, 0.16, 0.26, "sine", 1]] },
  { id: "tomado", label: "Pedido tomado en Facturación", description: "Alguien tomó o liberó un pedido para facturarlo.", priority: 1,
    notes: [[N.F5, 0, 0.06, "triangle", 0.7], [N.F5, 0.11, 0.06, "triangle", 0.7]] },
  { id: "cancelado", label: "Pedido cancelado", description: "Un pedido se canceló.", priority: 8,
    notes: [[N.E5, 0, 0.16, "triangle", 1], [N.C5, 0.17, 0.16, "triangle", 1], [N.G4, 0.34, 0.4, "triangle", 1]] },
];
const BY_ID = Object.fromEntries(SOUND_EVENTS.map((e) => [e.id, e]));

// ---------- Configuración (por dispositivo) ----------
const KEY = "sigtoc.sonidos";
const DEFAULTS = { enabled: true, volume: 0.7, own: false, types: Object.fromEntries(SOUND_EVENTS.map((e) => [e.id, true])) };
let settings = load();
const listeners = new Set();

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || "null");
    return s ? { ...DEFAULTS, ...s, types: { ...DEFAULTS.types, ...(s.types || {}) } } : DEFAULTS;
  } catch { return DEFAULTS; }
}
function emit() { listeners.forEach((l) => l()); }
export function getSoundSettings() { return settings; }
export function updateSoundSettings(patch) {
  settings = { ...settings, ...patch, types: { ...settings.types, ...(patch.types || {}) } };
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* modo privado: solo en memoria */ }
  emit();
}
function subscribe(l) { listeners.add(l); return () => listeners.delete(l); }
export function useSoundSettings() { return useSyncExternalStore(subscribe, getSoundSettings); }

// ---------- Audio ----------
let ctx = null;
let unlocked = false;
export function isAudioLocked() { return !unlocked; }
export function useAudioLocked() { return useSyncExternalStore(subscribe, isAudioLocked); }

function ensureContext() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  return ctx;
}

// Se llama una vez al iniciar la app: el primer gesto de la persona desbloquea el audio.
export function installAudioUnlock() {
  const events = ["pointerdown", "keydown", "touchstart"];
  async function unlock() {
    const c = ensureContext();
    if (!c) return;
    try { await c.resume(); } catch { return; }
    if (c.state === "running") {
      unlocked = true;
      events.forEach((ev) => window.removeEventListener(ev, unlock, true));
      emit();
    }
  }
  events.forEach((ev) => window.addEventListener(ev, unlock, true));
}

function tone(c, out, [freq, start, dur, type, level]) {
  const t0 = c.currentTime + 0.02 + start;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), t0 + 0.012); // ataque corto, sin "clic"
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(out);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

function durationOf(ev) { return Math.max(...ev.notes.map(([, s, d]) => s + d)); }

// Reproduce el sonido de un tipo. `force` lo hace sonar aunque esté desactivado (botón "Probar").
export function playSound(id, { force = false } = {}) {
  const ev = BY_ID[id];
  if (!ev) return 0;
  if (!force && (!settings.enabled || !settings.types[id])) return 0;
  const c = ensureContext();
  if (!c) return 0;
  if (c.state !== "running") c.resume().catch(() => {});
  const out = c.createGain();
  out.gain.value = 0.35 * settings.volume;
  out.connect(c.destination);
  ev.notes.forEach((n) => tone(c, out, n));
  return durationOf(ev);
}

// Varios eventos a la vez (ej. llegaron juntos por tiempo real): suena cada tipo una sola vez,
// del más importante al menos, uno detrás de otro y como máximo 3.
let queue = Promise.resolve();
export function playEvents(ids) {
  const s = settings;
  const unique = [...new Set(ids)].filter((id) => BY_ID[id] && s.enabled && s.types[id])
    .sort((a, b) => BY_ID[b].priority - BY_ID[a].priority).slice(0, 3);
  unique.forEach((id) => {
    queue = queue.then(() => new Promise((resolve) => {
      const d = playSound(id);
      setTimeout(resolve, (d + 0.25) * 1000);
    }));
  });
}
