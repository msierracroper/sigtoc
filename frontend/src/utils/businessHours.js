// Horario laboral del SLA: el reloj de cada etapa solo corre dentro del horario (hora de Colombia)
// y no corre en festivos colombianos (se calculan solos cada año).
// La configuración vive en app_settings.business_hours y la edita el admin (Configuración de SLA).
// Debe mantenerse alineado con la copia en backend/supabase/functions/sla-push-check/index.ts.
//
// Formato: { enabled, holidays, days: { "0".."6": { open: "09:00", close: "18:00" } | null } }  (0 = domingo)

export const DEFAULT_BUSINESS_HOURS = {
  enabled: true,
  holidays: true,
  days: {
    0: null,
    1: { open: "09:00", close: "18:00" },
    2: { open: "09:00", close: "18:00" },
    3: { open: "09:00", close: "18:00" },
    4: { open: "09:00", close: "18:00" },
    5: { open: "09:00", close: "18:00" },
    6: { open: "09:00", close: "13:00" },
  },
};

export const DAY_NAMES = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

const TZ_OFFSET_MS = -5 * 3600000; // Colombia: UTC-5 todo el año (sin horario de verano)
const DAY_MS = 86400000;

// Configuración activa (la carga App al leer los ajustes)
let current = DEFAULT_BUSINESS_HOURS;
export function setBusinessHours(cfg) { current = normalize(cfg); }
export function getBusinessHours() { return current; }

export function normalize(cfg) {
  if (!cfg || typeof cfg !== "object") return DEFAULT_BUSINESS_HOURS;
  return { enabled: cfg.enabled !== false, holidays: cfg.holidays !== false, days: { ...DEFAULT_BUSINESS_HOURS.days, ...(cfg.days || {}) } };
}

// ---------- Festivos de Colombia ----------
function easter(year) { // algoritmo anónimo gregoriano → Date UTC del domingo de Pascua
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return Date.UTC(year, month - 1, day);
}
const key = (ms) => new Date(ms).toISOString().slice(0, 10);
const nextMonday = (ms) => { const dow = new Date(ms).getUTCDay(); return dow === 1 ? ms : ms + ((8 - dow) % 7) * DAY_MS; };
const holidayCache = {};
export function colombianHolidays(year) {
  if (holidayCache[year]) return holidayCache[year];
  const d = (m, day) => Date.UTC(year, m - 1, day);
  const e = easter(year);
  const list = [
    d(1, 1), d(5, 1), d(7, 20), d(8, 7), d(12, 8), d(12, 25),                    // fijos
    ...[d(1, 6), d(3, 19), d(6, 29), d(8, 15), d(10, 12), d(11, 1), d(11, 11)].map(nextMonday), // Ley Emiliani
    e - 3 * DAY_MS, e - 2 * DAY_MS,                                               // Jueves y Viernes Santo
    nextMonday(e + 39 * DAY_MS), nextMonday(e + 60 * DAY_MS), nextMonday(e + 68 * DAY_MS), // Ascensión, Corpus, Sagrado Corazón
  ];
  return (holidayCache[year] = new Set(list.map(key)));
}

// ---------- Cálculo ----------
const toMin = (hhmm) => { const [h, m] = String(hhmm || "0:0").split(":").map(Number); return (h || 0) * 60 + (m || 0); };

// Ventana laboral [inicio, fin] en ms (UTC real) del día local que empieza en localDayMs, o null
function windowOf(localDayMs, cfg) {
  const date = new Date(localDayMs);
  const hours = cfg.days[date.getUTCDay()];
  if (!hours) return null;
  if (cfg.holidays && colombianHolidays(date.getUTCFullYear()).has(key(localDayMs))) return null;
  const open = toMin(hours.open), close = toMin(hours.close);
  if (close <= open) return null;
  return [localDayMs + open * 60000 - TZ_OFFSET_MS, localDayMs + close * 60000 - TZ_OFFSET_MS];
}

// Milisegundos laborales entre dos instantes
export function businessMs(startMs, endMs, cfg = current) {
  if (!(endMs > startMs)) return 0;
  if (!cfg.enabled) return endMs - startMs;
  let total = 0;
  let day = Math.floor((startMs + TZ_OFFSET_MS) / DAY_MS) * DAY_MS; // medianoche local (expresada como UTC)
  const lastDay = Math.floor((endMs + TZ_OFFSET_MS) / DAY_MS) * DAY_MS;
  for (; day <= lastDay; day += DAY_MS) {
    const w = windowOf(day, cfg);
    if (w) total += Math.max(0, Math.min(endMs, w[1]) - Math.max(startMs, w[0]));
  }
  return total;
}

// ¿Este instante está dentro del horario laboral?
export function isBusinessTime(ms, cfg = current) {
  if (!cfg.enabled) return true;
  const w = windowOf(Math.floor((ms + TZ_OFFSET_MS) / DAY_MS) * DAY_MS, cfg);
  return !!w && ms >= w[0] && ms < w[1];
}

// Próximo momento en que se reanuda el horario laboral (para "se reanuda el lunes 9:00 a. m.")
export function nextBusinessStart(ms, cfg = current) {
  if (!cfg.enabled) return ms;
  let day = Math.floor((ms + TZ_OFFSET_MS) / DAY_MS) * DAY_MS;
  for (let i = 0; i < 30; i++, day += DAY_MS) {
    const w = windowOf(day, cfg);
    if (w && w[1] > ms) return Math.max(w[0], ms);
  }
  return null;
}

// "lunes 9:00 a. m." / "hoy 9:00 a. m." / "mañana 9:00 a. m."
export function fmtResume(ms, now = Date.now()) {
  if (!ms) return "";
  const d = new Date(ms);
  const dayDiff = Math.round((Math.floor((ms + TZ_OFFSET_MS) / DAY_MS) - Math.floor((now + TZ_OFFSET_MS) / DAY_MS)));
  const time = d.toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit", timeZone: "America/Bogota" });
  const day = dayDiff === 0 ? "hoy" : dayDiff === 1 ? "mañana" : d.toLocaleDateString("es-CO", { weekday: "long", timeZone: "America/Bogota" });
  return `${day} ${time}`;
}

// Resumen legible del horario ("Lun a vie 9:00–18:00 · Sáb 9:00–13:00")
export function scheduleSummary(cfg = current) {
  if (!cfg.enabled) return "24 horas, todos los días";
  const parts = [];
  const short = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
  let i = 1;
  const order = [1, 2, 3, 4, 5, 6, 0];
  while (i <= order.length) {
    const d = order[i - 1], h = cfg.days[d];
    let j = i;
    while (j < order.length && JSON.stringify(cfg.days[order[j]]) === JSON.stringify(h)) j++;
    if (h) parts.push(`${j > i ? `${short[d]} a ${short[order[j - 1]].toLowerCase()}` : short[d]} ${h.open}–${h.close}`);
    i = j + 1;
  }
  return parts.join(" · ") + (cfg.holidays ? " · sin festivos" : "");
}
