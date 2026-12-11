import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const VAPID_PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY");
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY");
const SITE_URL = Deno.env.get("SITE_URL") || "";
const CRON_SECRET = Deno.env.get("CRON_SECRET");

const STAGE_NAMES = { 1: "Ingreso de Pedido", 2: "Bodega", 3: "Facturación", 4: "Despacho y Entrega" };

// ---------- Horario laboral (copia de frontend/src/utils/businessHours.js: mantener alineadas) ----------
// El reloj del SLA solo corre dentro del horario laboral (hora de Colombia) y no en festivos colombianos.
const DEFAULT_BUSINESS_HOURS = {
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

const TZ_OFFSET_MS = -5 * 3600000; // Colombia: UTC-5 todo el año (sin horario de verano)
const DAY_MS = 86400000;

function normalize(cfg) {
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
function colombianHolidays(year) {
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
function businessMs(startMs, endMs, cfg) {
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


// Debe mantenerse alineado con slaStatus() de frontend/src/utils/sla.js.
// Solo cuenta el horario laboral; el tiempo en stand by (stages[n].pauses) no cuenta;
// con una pausa abierta el pedido no se evalúa.
function pausedMs(st, untilMs, hours) {
  return (st?.pauses || []).reduce((acc, p) => {
    const start = new Date(p.since).getTime();
    const end = p.until ? new Date(p.until).getTime() : untilMs;
    return acc + businessMs(start, Math.min(end, untilMs), hours);
  }, 0);
}

function slaState(order, globalSla, now, hours) {
  const stage = order.current_stage;
  const st = order.stages?.[stage];
  if (!st?.startedAt) return null;
  const pauses = st.pauses || [];
  if (pauses.length && !pauses[pauses.length - 1].until) return null; // en stand by: SLA congelado, sin alertas
  const limitMin = order.sla_config?.[stage] ?? globalSla?.[stage] ?? 30;
  const elapsedMin = (businessMs(new Date(st.startedAt).getTime(), now, hours) - pausedMs(st, now, hours)) / 60000;
  if (elapsedMin >= limitMin) return "excedido";
  if (elapsedMin >= limitMin * 0.75) return "alerta";
  return "ok";
}

Deno.serve(async (req) => {
  try {
    if (CRON_SECRET && req.headers.get("x-cron-secret") !== CRON_SECRET) {
      return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: { "Content-Type": "application/json" } });
    }

    if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
      return new Response(JSON.stringify({ error: "missing_vapid_keys", VAPID_PUBLIC_KEY: !!VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY: !!VAPID_PRIVATE_KEY }), { status: 500, headers: { "Content-Type": "application/json" } });
    }

    webpush.setVapidDetails("mailto:soporte@sigtoc.app", VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

    const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
    const now = Date.now();

    const { data: settingsRow, error: settingsErr } = await supabase.from("app_settings").select("sla_config").eq("id", true).single();
    if (settingsErr) return new Response(JSON.stringify({ error: "settings_error", detail: settingsErr }), { status: 500, headers: { "Content-Type": "application/json" } });
    const globalSla = settingsRow?.sla_config || { 1: 30, 2: 45, 3: 20, 4: 60 };
    // Horario laboral (si el script aún no está instalado, se usa el horario por defecto)
    const { data: hoursRow } = await supabase.from("app_settings").select("business_hours").eq("id", true).single();
    const hours = normalize(hoursRow?.business_hours);

    const { data: orders, error: ordersErr } = await supabase.from("orders").select("*").eq("status", "abierto");
    if (ordersErr) return new Response(JSON.stringify({ error: "orders_error", detail: ordersErr }), { status: 500, headers: { "Content-Type": "application/json" } });

    const { data: subs, error: subsErr } = await supabase.from("push_subscriptions").select("*");
    if (subsErr) return new Response(JSON.stringify({ error: "subs_error", detail: subsErr }), { status: 500, headers: { "Content-Type": "application/json" } });

    if (!orders?.length || !subs?.length) {
      return new Response(JSON.stringify({ checked: orders?.length || 0, subs: subs?.length || 0, sent: 0 }), { headers: { "Content-Type": "application/json" } });
    }

    let sent = 0;
    const errors = [];

    for (const order of orders) {
      const state = slaState(order, globalSla, now, hours);
      if ((state === "alerta" || state === "excedido") && order.last_notified_state !== state) {
        const stageName = STAGE_NAMES[order.current_stage];
        const title = state === "excedido" ? `SLA excedido · ${order.id}` : `SLA por vencer · ${order.id}`;
        const body = `${order.cliente} está en ${stageName} y ${state === "excedido" ? "superó" : "está por superar"} el tiempo límite.`;
        const payload = JSON.stringify({ title, body, url: `${SITE_URL}/?order=${order.id}`, tag: order.id });

        for (const sub of subs) {
          try {
            await webpush.sendNotification(sub.subscription, payload);
            sent++;
          } catch (err) {
            errors.push({ endpoint: sub.endpoint?.slice(0, 40), message: String(err?.message || err), statusCode: err?.statusCode });
            if (err.statusCode === 404 || err.statusCode === 410) {
              await supabase.from("push_subscriptions").delete().eq("id", sub.id);
            }
          }
        }

        await supabase.from("orders").update({ last_notified_state: state, last_notified_at: new Date().toISOString() }).eq("id", order.id);
      } else if (state === "ok" && order.last_notified_state) {
        await supabase.from("orders").update({ last_notified_state: null }).eq("id", order.id);
      }
    }

    return new Response(JSON.stringify({ checked: orders.length, subs: subs.length, sent, errors }), { headers: { "Content-Type": "application/json" } });
  } catch (err) {
    return new Response(JSON.stringify({ error: "unhandled", message: String(err?.message || err), stack: String(err?.stack || "") }), { status: 500, headers: { "Content-Type": "application/json" } });
  }
});
