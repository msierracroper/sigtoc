import React, { useEffect, useMemo, useRef, useState } from "react";
import { Maximize, LayoutList, Volume2, VolumeX } from "lucide-react";
import { updateSoundSettings, useAudioLocked, useSoundSettings, playSound } from "../../utils/sounds";
import { STAGES } from "../../constants/stages";
import { sortByRisk } from "../../utils/sla";
import { isBusinessTime, nextBusinessStart, fmtResume } from "../../utils/businessHours";
import { fmtMinutes } from "../../utils/format";
import { isPendingPayment } from "../../utils/payment";
import { isSeparado, separadoInfo } from "../../utils/separado";
import { stageClaim } from "../../utils/claim";
import { shortUser } from "../../utils/format";

/* ============ TABLERO (modo TV) ============
 * Vista de solo lectura para pantallas grandes, estilo tablero de aeropuerto.
 * /tablero                 → solo pedidos en curso (los entregados y cancelados se consultan en Pedidos → Historial)
 * /tablero?etapa=bodega     → solo los pedidos abiertos en esa etapa (una TV por área)
 * Tamaños en vh/vw para que se lea igual en una TV 1080p, 4K o un monitor.
 * Lista fija (sin cambio automático de página): si hay más pedidos de los que caben, se recorre con el scroll del mouse.
 */
const ROW_HEIGHT_VH = 76 / 9; // ~9 filas visibles a la vez

const STAGE_PARAM = { ingreso: 1, bodega: 2, facturacion: 3, "facturación": 3, despacho: 4 };
const STAGE_DOT = { 1: "#7FB0F5", 2: "#F5B700", 3: "#B78CF7", 4: "#5FD3C4" };

const PAL = {
  ground: "#0F1114", header: "#181B1F", row: "#14171B", rowAlt: "#111316", line: "#262A30",
  paint: "#F4F1E8", dim: "#8E949A", amber: "#F5B700", red: "#FF5A4E", green: "#5FD39A",
};

export function boardStageFromUrl() {
  const p = new URLSearchParams(window.location.search).get("etapa");
  if (!p) return null;
  return STAGE_PARAM[p.toLowerCase()] || (Number(p) >= 1 && Number(p) <= 4 ? Number(p) : null);
}

function isToday(iso) {
  if (!iso) return false;
  const d = new Date(iso), n = new Date();
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
}

function rowStatus(o, sla) {
  if (o.status === "cerrado") return { label: "ENTREGADO", color: PAL.dim };
  if (o.status === "cancelado") return { label: "CANCELADO", color: "#C9776F" };
  if (sla?.paused) return { label: sla.pause?.kind === "preventa" ? "PREVENTA" : sla.pause?.kind === "separado" ? "ESPERA PAGO" : "STAND BY", color: "#7FB0F5" };
  if (sla?.state === "excedido") return { label: "EXCEDIDO", color: PAL.red };
  if (sla?.state === "alerta") return { label: "POR VENCER", color: PAL.amber };
  return { label: "A TIEMPO", color: PAL.green };
}

function timeText(o, sla) {
  if (o.status !== "abierto" || !sla) return "—";
  if (sla.paused) return "En pausa";
  if (sla.state === "excedido") return `+${fmtMinutes(-sla.remainingMin)}`;
  return `${fmtMinutes(sla.remainingMin)}`;
}

function useClock(now) {
  const d = new Date(now);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

// Mantiene la pantalla encendida mientras el tablero está visible (si el navegador lo permite)
function useWakeLock() {
  useEffect(() => {
    let lock = null;
    async function request() {
      try { if ("wakeLock" in navigator && document.visibilityState === "visible") lock = await navigator.wakeLock.request("screen"); } catch { /* no soportado */ }
    }
    request();
    document.addEventListener("visibilitychange", request);
    return () => { document.removeEventListener("visibilitychange", request); lock?.release?.().catch(() => {}); };
  }, []);
}

// Oculta cursor y controles cuando nadie mueve el mouse (TV)
function useIdle(ms = 3000) {
  const [idle, setIdle] = useState(true);
  useEffect(() => {
    let t;
    function wake() { setIdle(false); clearTimeout(t); t = setTimeout(() => setIdle(true), ms); }
    window.addEventListener("mousemove", wake);
    window.addEventListener("keydown", wake);
    window.addEventListener("touchstart", wake);
    return () => { clearTimeout(t); window.removeEventListener("mousemove", wake); window.removeEventListener("keydown", wake); window.removeEventListener("touchstart", wake); };
  }, [ms]);
  return idle;
}

export default function BoardView({ orders, slaSettings, now, lastUpdate, onExit }) {
  const stage = useMemo(boardStageFromUrl, []);
  const idle = useIdle();
  const rootRef = useRef(null);
  useWakeLock();

  const rows = useMemo(() => {
    const visible = orders.filter((o) => o.status === "abierto" && (!stage || o.current_stage === stage));
    return sortByRisk(visible, slaSettings, now);
  }, [orders, slaSettings, now, stage]);

  const open = rows.filter((x) => x.o.status === "abierto");
  const over = open.filter((x) => x.sla?.state === "excedido").length;
  const warn = open.filter((x) => x.sla?.state === "alerta").length;
  const unpaid = open.filter((x) => isPendingPayment(x.o)).length;
  const deliveredToday = stage ? 0 : orders.filter((o) => o.status === "cerrado" && isToday(o.stages?.[4]?.completedAt)).length;
  const clock = useClock(now);
  const updated = lastUpdate ? new Date(lastUpdate).toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit", hour12: false }) : "—";

  const sound = useSoundSettings();
  const audioLocked = useAudioLocked();
  function toggleSound() {
    updateSoundSettings({ enabled: !sound.enabled });
    if (!sound.enabled) setTimeout(() => playSound("nuevo", { force: true }), 50);
  }

  function fullscreen() { (rootRef.current || document.documentElement).requestFullscreen?.().catch(() => {}); }

  // con una sola etapa, la columna "Etapa" sobra
  const cols = stage ? "grid-cols-[16vw_1fr_18vw_17vw]" : "grid-cols-[14vw_1fr_17vw_14vw_15vw]";

  return (
    <div ref={rootRef} className={`h-screen w-screen overflow-hidden flex flex-col select-none ${idle ? "cursor-none" : ""}`}
      style={{ background: PAL.ground, color: PAL.paint, fontFamily: "Inter, system-ui, sans-serif", fontVariantNumeric: "tabular-nums" }}>

      {/* Cabecera */}
      <header className="flex items-center gap-[2vw] px-[2.2vw] h-[11vh] flex-none" style={{ background: PAL.header, borderBottom: `1px solid ${PAL.line}` }}>
        <div className="min-w-0">
          <p className="font-bold tracking-[.06em] leading-none text-[3.6vh]">
            {stage ? `PEDIDOS EN ${STAGES[stage - 1].short.toUpperCase()}` : "PEDIDOS EN CURSO"}
          </p>
          <p className="mt-[0.8vh] text-[1.8vh]" style={{ color: PAL.dim }}>
            {open.length} abierto{open.length !== 1 ? "s" : ""}
            {over > 0 && <> · <span style={{ color: PAL.red }}>{over} excedido{over !== 1 ? "s" : ""}</span></>}
            {warn > 0 && <> · <span style={{ color: PAL.amber }}>{warn} por vencer</span></>}
            {unpaid > 0 && <> · <span style={{ color: PAL.amber }}>{unpaid} pago{unpaid !== 1 ? "s" : ""} por confirmar</span></>}
            {deliveredToday > 0 && <> · <span style={{ color: PAL.green }}>{deliveredToday} entregado{deliveredToday !== 1 ? "s" : ""} hoy</span></>}
            {!isBusinessTime(now) && <> · <span style={{ color: "#7FB0F5" }}>Fuera de horario: el tiempo se reanuda {fmtResume(nextBusinessStart(now), now)}</span></>}
          </p>
        </div>
        <div className="ml-auto text-right">
          <p className="font-semibold leading-none text-[6vh] tracking-tight">{clock}</p>
          <p className="mt-[0.6vh] text-[1.6vh]" style={{ color: PAL.dim }}>Actualizado {updated}</p>
        </div>
      </header>

      {/* Encabezados de columna */}
      <div className={`grid ${cols} items-center px-[2.2vw] h-[5vh] flex-none text-[1.6vh] font-semibold tracking-[.14em]`} style={{ color: PAL.dim, borderBottom: `1px solid ${PAL.line}` }}>
        <span>PEDIDO</span><span>CLIENTE</span>{!stage && <span>ETAPA</span>}<span>TIEMPO</span><span>ESTADO</span>
      </div>

      {/* Filas */}
      <main className="board-scroll flex-1 flex flex-col min-h-0 overflow-y-auto overscroll-contain">
        {rows.length === 0 ? (
          <div className="flex-1 grid place-items-center text-center">
            <div>
              <p className="text-[4.5vh] font-semibold">Sin pedidos en curso</p>
              <p className="text-[2.2vh] mt-[1vh]" style={{ color: PAL.dim }}>{stage ? `No hay pedidos esperando en ${STAGES[stage - 1].name}.` : "Los pedidos nuevos aparecerán aquí automáticamente."}</p>
            </div>
          </div>
        ) : (
          rows.map(({ o, sla }, i) => {
            const st = rowStatus(o, sla);
            const closed = o.status !== "abierto";
            return (
              <div key={o.id} className={`grid ${cols} items-center px-[2.2vw] flex-none`}
                style={{ height: `${ROW_HEIGHT_VH}vh`, background: i % 2 ? PAL.rowAlt : PAL.row, borderBottom: `1px solid ${PAL.line}`, opacity: closed ? 0.55 : 1 }}>
                <span className="font-semibold text-[2.6vh] truncate pr-[1vw]">{o.id.replace(/^PED-\d{4}-/, "")}</span>
                <span className="flex items-center gap-[1vw] min-w-0 pr-[1.5vw]">
                  <span className="text-[2.9vh] font-medium truncate">{o.cliente}</span>
                  {isSeparado(o) && (() => { const s = separadoInfo(o, now); const c = s.paid ? PAL.green : s.overdue ? PAL.red : PAL.amber; return (
                    <span className="flex-none text-[1.7vh] font-bold tracking-[.08em] px-[0.7vw] py-[0.4vh] rounded-[0.6vh]" style={{ color: c, boxShadow: `inset 0 0 0 0.25vh ${c}` }}>
                      {s.paid ? "SEPARADO PAGADO" : s.overdue ? "SEPARADO VENCIDO" : "SEPARADO"}
                    </span>); })()}
                  {isPendingPayment(o) && (
                    <span className="flex-none text-[1.7vh] font-bold tracking-[.08em] px-[0.7vw] py-[0.4vh] rounded-[0.6vh]" style={{ color: PAL.amber, boxShadow: `inset 0 0 0 0.25vh ${PAL.amber}` }}>
                      PAGO SIN CONFIRMAR
                    </span>
                  )}
                  {stageClaim(o) && (
                    <span className="flex-none text-[1.7vh] font-semibold px-[0.7vw] py-[0.4vh] rounded-[0.6vh] truncate max-w-[14vw]" style={{ color: "#7FB0F5", boxShadow: "inset 0 0 0 0.25vh #7FB0F5" }}>
                      {shortUser(stageClaim(o).by)}
                    </span>
                  )}
                </span>
                {!stage && <span className="flex items-center gap-[0.8vw] text-[2.6vh] truncate">
                  <span className="w-[1.4vh] h-[1.4vh] rounded-full flex-none" style={{ background: closed ? PAL.dim : STAGE_DOT[o.current_stage] }} />
                  {o.status === "cerrado" ? "Entregado" : STAGES[o.current_stage - 1].short}
                </span>}
                <span className="text-[2.9vh] font-semibold" style={{ color: sla?.state === "excedido" ? PAL.red : sla?.state === "alerta" ? PAL.amber : PAL.paint }}>
                  {timeText(o, sla)}
                </span>
                <span className="text-[2.6vh] font-bold tracking-[.08em]" style={{ color: st.color }}>{st.label}</span>
              </div>
            );
          })
        )}
      </main>

      {/* Pie: total de pedidos en el tablero */}
      <footer className="h-[6vh] flex-none flex items-center gap-[2vw] px-[2.2vw] text-[1.8vh] font-semibold tracking-[.12em]" style={{ background: PAL.header, borderTop: `1px solid ${PAL.line}`, color: PAL.dim }}>
        <span>{rows.length} PEDIDO{rows.length !== 1 ? "S" : ""}</span>
        <span className="ml-auto tracking-normal font-normal">TIEMPO = restante en la etapa · “+” = excedido</span>
      </footer>

      {sound.enabled && audioLocked && (
        <div className="fixed bottom-[8vh] left-1/2 -translate-x-1/2 px-[1.6vw] py-[1.2vh] rounded-[1vh] flex items-center gap-[0.8vw] text-[2vh] font-semibold pointer-events-none"
          style={{ background: PAL.amber, color: "#17191C" }}>
          <Volume2 size={20} /> Toca la pantalla o presiona una tecla para activar el sonido
        </div>
      )}

      {/* Controles: solo aparecen al mover el mouse o tocar la pantalla */}
      <div className={`fixed top-[2vh] right-[2vw] flex gap-2 transition-opacity duration-200 ${idle ? "opacity-0 pointer-events-none" : "opacity-100"}`}>
        <button onClick={toggleSound} className="h-11 px-4 rounded-lg flex items-center gap-2 font-semibold text-[14px]" style={{ background: "#2C3034", color: PAL.paint }}>
          {sound.enabled ? <Volume2 size={16} /> : <VolumeX size={16} />} {sound.enabled ? "Sonido activado" : "Sonido apagado"}
        </button>
        <button onClick={fullscreen} className="h-11 px-4 rounded-lg flex items-center gap-2 font-semibold text-[14px]" style={{ background: PAL.paint, color: "#17191C" }}>
          <Maximize size={16} /> Pantalla completa
        </button>
        <button onClick={onExit} className="h-11 px-4 rounded-lg flex items-center gap-2 font-semibold text-[14px]" style={{ background: "#2C3034", color: PAL.paint }}>
          <LayoutList size={16} /> Ir al panel
        </button>
      </div>
    </div>
  );
}
