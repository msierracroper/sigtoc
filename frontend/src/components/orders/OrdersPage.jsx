import React, { useEffect, useMemo, useState } from "react";
import { Plus, Search, ArrowUpDown, Package, AlertCircle, AlertTriangle, SlidersHorizontal, ChevronRight, Banknote, Hand, UserPlus, PiggyBank, History, Calculator, RotateCcw } from "lucide-react";

// Cotizador de la tienda (se abre en otra pestaña)
const COTIZADOR_URL = "https://cycsonido.com/pages/cotizador";
import { isPendingPayment, pendingMethodsText, paymentSummary } from "../../utils/payment";
import { isSeparado, separadoInfo, deadlineText, fmtYmd } from "../../utils/separado";
import { orderReturns, returnsSummary, ncNumbers } from "../../utils/returns";
import { stageClaim } from "../../utils/claim";
import { STAGES } from "../../constants/stages";
import { sortByRisk, isAtRisk } from "../../utils/sla";
import { fmtShort, fmtMinutes, fmtElapsed, shortUser, fmtCOP } from "../../utils/format";
import Button from "../ui/Button";
import Badge, { OrderStatusBadge } from "../ui/Badge";
import Banner from "../ui/Banner";
import { SlaMeter, StageTrack } from "../ui/Meter";

// El tablero principal muestra solo pedidos activos. Entregados y cancelados quedan en el Historial
// (pestañas aparte); al buscar desde "Activos" también aparecen, para encontrar cualquier pedido.
export const ORDER_TABS = [
  { id: "todos", label: "Activos" },
  { id: "riesgo", label: "En riesgo" },
  { id: "pagos", label: "Pago por confirmar" }, // solo aparece si hay alguno
  { id: "separados", label: "Separados" }, // solo aparece si hay alguno
  { id: "entregados", label: "Entregados", history: true },
  { id: "anomalias", label: "Cancelados", history: true },
  { id: "devoluciones", label: "Con devolución", history: true }, // solo aparece si hay alguno
];
const HISTORY_TABS = ["entregados", "anomalias", "devoluciones"];

// Quién tiene tomado el pedido en su etapa (Facturación): los demás no pueden registrar datos
function ClaimBadge({ order }) {
  const claim = stageClaim(order);
  if (!claim) return null;
  return <Badge tone="info" icon={Hand} title={`Tomado desde ${fmtShort(claim.at)}`}>Tomado por {shortUser(claim.by)}</Badge>;
}

// Etiqueta visible en la fila: el pago (ej. transferencia) espera confirmación y bloquea la facturación
function PendingPaymentBadge({ order }) {
  if (!isPendingPayment(order)) return null;
  return <Badge tone="warning" icon={Banknote} title={`Pago por ${pendingMethodsText(order)} sin confirmar: no se puede facturar hasta confirmarlo`}>Pago sin confirmar</Badge>;
}

// Separado: saldo y fecha límite (rojo si venció, ámbar si está por vencer)
// Devoluciones del pedido entregado
function ReturnBadge({ order }) {
  const s = returnsSummary(order);
  if (!s.count) return null;
  return <Badge tone={s.total ? "critical" : "warning"} icon={RotateCcw} title={`${s.count} devolución(es) · ${fmtCOP(s.valor)}`}>{s.total ? "Devuelto total" : "Devolución parcial"} · {fmtCOP(s.valor)}</Badge>;
}

function SeparadoBadge({ order }) {
  const s = separadoInfo(order);
  if (!s || order.status !== "abierto") return null;
  const tone = s.paid ? "success" : s.overdue ? "critical" : s.dueSoon ? "warning" : "info";
  const text = s.paid ? "Separado pagado" : `Separado · saldo ${fmtCOP(s.saldo)} · ${deadlineText(s)}`;
  return <Badge tone={tone} icon={PiggyBank} title={`Abonado ${fmtCOP(s.abonado)} de ${fmtCOP(s.total)}${s.limite ? ` · fecha límite ${fmtYmd(s.limite)}` : ""}`}>{text}</Badge>;
}

const STAGE_FILTER_KEY = "sigtoc.stageFilter";

function readStageFilter() {
  try { return localStorage.getItem(STAGE_FILTER_KEY) || ""; } catch { return ""; }
}

function matchesSearch(o, q) {
  if (!q) return true;
  const seriales = o.stages?.[2]?.data?.seriales || o.stages?.[2]?.data?.serialesList?.join(" ") || ""; // incluye referencias ("BOC 7012…")
  const origen = o.stages?.[1]?.data?.origen || "";
  const guias = o.stages?.[4]?.data?.guiaNumero || o.stages?.[4]?.draft?.guiaNumero || "";
  const factura = o.stages?.[3]?.data?.factura || o.stages?.[3]?.draft?.factura || "";
  const notasCredito = ncNumbers(o).join(" ");
  return `${o.id} ${o.cliente} ${seriales} ${origen} ${guias} ${factura} ${notasCredito}`.toLowerCase().includes(q.toLowerCase());
}

function inTab(o, sla, tab, searching = false) {
  if (tab === "todos") return searching || o.status === "abierto";
  if (tab === "riesgo") return isAtRisk(sla);
  if (tab === "entregados") return o.status === "cerrado";
  if (tab === "devoluciones") return orderReturns(o).length > 0;
  if (tab === "anomalias") return o.status === "cancelado";
  if (tab === "pagos") return isPendingPayment(o);
  if (tab === "separados") return o.status === "abierto" && isSeparado(o);
  return true;
}

// Valor del pedido (el escrito en Pago; si falta, la suma de los pagos) y cuánto falta por pagar
function ValueCell({ order, compact }) {
  const s = paymentSummary(order.payment);
  const value = s.total ?? (s.sum > 0 ? s.sum : null);
  if (value === null) return <span className="text-ink3" title="Aún no se ha escrito el valor del pedido">—</span>;
  const missing = s.total && s.lines.length && s.missing > 0 && order.status === "abierto" ? s.missing : 0;
  if (compact) return <b className="font-semibold text-ink whitespace-nowrap">{fmtCOP(value)}</b>;
  return (
    <div className="flex flex-col">
      <span className="font-semibold text-ink">{fmtCOP(value)}</span>
      {missing > 0 && <span className="text-[12px] text-ink2">falta {fmtCOP(missing)}</span>}
    </div>
  );
}

function TimeCell({ order, sla }) {
  if (order.status === "cerrado") {
    const start = order.stages[1]?.startedAt, end = order.stages[4]?.completedAt;
    return <span className="text-ink2">{start && end ? `Flujo completo en ${fmtMinutes((new Date(end) - new Date(start)) / 60000)}` : "—"}</span>;
  }
  if (order.status === "cancelado") return <span className="text-ink2 line-clamp-1">{order.cancel_info?.reason || "Pedido cancelado"}</span>;
  if (!sla) return <span className="text-ink3">—</span>;
  const awaitingGuide = order.current_stage === 4 && order.stages?.[4]?.pickup?.awaitingGuide;
  if (sla.paused) return (
    <div className="flex flex-col gap-1 w-[150px]" title={sla.pause.reason}>
      <span className="text-ink2 truncate">Congelado en {fmtElapsed(sla.elapsedMin)} de {sla.limitMin} min</span>
      <span className="text-[12px] text-ink3 truncate">{sla.pause.reason}</span>
    </div>
  );
  return (
    <div className="flex flex-col gap-1.5 w-[120px]">
      {awaitingGuide && <span className="text-[12px] font-semibold text-info">Recogido · guía pendiente</span>}
      <span><b className={`font-semibold ${sla.state === "excedido" ? "text-crit" : ""}`}>{fmtElapsed(sla.elapsedMin)}</b> de {sla.limitMin} min</span>
      <SlaMeter sla={sla} />
    </div>
  );
}

// Resumen corto para el celular: "1 excedido en Facturación, 1 vence en 7 min en Bodega"
function riskSummary(atRisk) {
  const over = atRisk.filter((x) => x.sla.state === "excedido");
  const warn = atRisk.filter((x) => x.sla.state === "alerta");
  const parts = [];
  if (over.length === 1) parts.push(`1 excedido en ${STAGES[over[0].o.current_stage - 1].short}`);
  else if (over.length > 1) parts.push(`${over.length} excedidos`);
  if (warn.length === 1) parts.push(`1 vence en ${fmtMinutes(warn[0].sla.remainingMin)} en ${STAGES[warn[0].o.current_stage - 1].short}`);
  else if (warn.length > 1) parts.push(`${warn.length} por vencer`);
  return parts.join(", ");
}

function stageLabel(o) {
  if (o.status === "cerrado") return "Entregado";
  if (o.status === "cancelado") return `Detenido en ${STAGES[o.current_stage - 1].short}`;
  return STAGES[o.current_stage - 1].short;
}

export default function OrdersPage({ orders, now, slaSettings, tab, onTabChange, search, onSearch, onOpen, onNew, isCustomerPending = () => false }) {
  const customerBadge = (o) => o.status === "abierto" && isCustomerPending(o)
    ? <Badge tone="warning" icon={UserPlus} title="El cliente aún no está confirmado como creado en el sistema contable: no se puede facturar hasta confirmarlo">Cliente por crear</Badge> : null;
  const [stageFilter, setStageFilter] = useState(readStageFilter);
  const [slaFilter, setSlaFilter] = useState("");
  const [creatorFilter, setCreatorFilter] = useState("");
  const [sort, setSort] = useState("riesgo");
  const [showFilters, setShowFilters] = useState(false); // móvil: filtros secundarios plegados

  useEffect(() => { try { localStorage.setItem(STAGE_FILTER_KEY, stageFilter); } catch { /* sin almacenamiento */ } }, [stageFilter]);

  const ranked = useMemo(() => sortByRisk(orders, slaSettings, now), [orders, slaSettings, now]);
  const atRisk = ranked.filter((x) => isAtRisk(x.sla));
  const pendingPay = ranked.filter((x) => isPendingPayment(x.o));
  const separadosAlert = ranked.map((x) => ({ o: x.o, s: separadoInfo(x.o, now) })).filter(({ s }) => s && (s.overdue || s.dueSoon));
  const creators = useMemo(() => [...new Set(orders.map((o) => o.created_by_email).filter(Boolean))], [orders]);

  const stageStats = STAGES.map((s) => {
    const open = ranked.filter((x) => x.o.status === "abierto" && x.o.current_stage === s.id);
    return {
      ...s, open: open.length,
      over: open.filter((x) => x.sla?.state === "excedido").length,
      warn: open.filter((x) => x.sla?.state === "alerta").length,
      waiting: open.filter((x) => x.sla?.paused).length,
    };
  });

  // Entregados (despachados): total y cuántos se cerraron hoy
  const delivered = ranked.filter((x) => x.o.status === "cerrado");
  const today = new Date().toDateString();
  const deliveredToday = delivered.filter((x) => x.o.stages?.[4]?.completedAt && new Date(x.o.stages[4].completedAt).toDateString() === today).length;
  const deliveredOn = tab === "entregados";
  function toggleDelivered() { setStageFilter(""); onTabChange(deliveredOn ? "todos" : "entregados"); }
  // al filtrar por etapa (pedidos abiertos) se sale de las pestañas de cerrados
  function pickStage(id) {
    if (HISTORY_TABS.includes(tab)) onTabChange("todos");
    setStageFilter(id);
  }

  const tabCounts = Object.fromEntries(ORDER_TABS.map((t) => [t.id, ranked.filter((x) => inTab(x.o, x.sla, t.id)).length]));

  const searchAll = tab === "todos" && !!search.trim(); // buscando desde Activos: también entregados y cancelados
  let rows = ranked.filter((x) =>
    inTab(x.o, x.sla, tab, searchAll) && matchesSearch(x.o, search) &&
    (!stageFilter || (x.o.status === "abierto" && x.o.current_stage === Number(stageFilter))) &&
    (!slaFilter || x.sla?.state === slaFilter) &&
    (!creatorFilter || x.o.created_by_email === creatorFilter));
  if (sort === "recientes") rows = [...rows].sort((a, b) => new Date(b.o.created_at) - new Date(a.o.created_at));
  if (sort === "antiguos") rows = [...rows].sort((a, b) => new Date(a.o.created_at) - new Date(b.o.created_at));

  const filtersOn = stageFilter || slaFilter || creatorFilter || search;
  function clearFilters() { setStageFilter(""); setSlaFilter(""); setCreatorFilter(""); onSearch(""); }

  const selectCls = (on) => `h-11 sm:h-7 rounded-full px-3 pr-7 text-[13.5px] sm:text-[12.5px] font-semibold appearance-none bg-no-repeat bg-[right_8px_center] bg-[length:12px] outline-none cursor-pointer ${on ? "bg-surface2 text-ink shadow-[inset_0_0_0_1px_#E3E3E3]" : "bg-surface text-ink2 shadow-[inset_0_0_0_1px_#C9C9C9]"}`;
  const chevron = { backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23616161' stroke-width='2.5'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")" };

  return (
    <div className="max-w-[1200px] mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-4">
      <div className="flex items-center gap-3">
        <h1 className="text-[20px] font-bold tracking-tight">Pedidos</h1>
        <div className="ml-auto flex items-center gap-2">
          <Button icon={Calculator} onClick={() => window.open(COTIZADOR_URL, "_blank", "noopener")}>
            <span className="sm:hidden">Cotizador</span><span className="hidden sm:inline">Ir a cotizador</span>
          </Button>
          {onNew && (
            <Button variant="primary" icon={Plus} onClick={onNew}>
              <span className="sm:hidden">Crear</span><span className="hidden sm:inline">Crear pedido</span>
            </Button>
          )}
        </div>
      </div>

      {atRisk.length > 0 && (
        <Banner tone="critical" action={<Button size="sm" iconRight={ChevronRight} onClick={() => onTabChange("riesgo")} className="mt-1.5">Ver pedidos en riesgo</Button>}>
          {/* Escritorio: detalle completo · Celular: resumen corto */}
          <span className="hidden md:inline">
            <b className="font-semibold">{atRisk.length} pedido{atRisk.length > 1 ? "s necesitan" : " necesita"} atención.</b>{" "}
            {atRisk.slice(0, 2).map(({ o, sla }, i) => (
              <span key={o.id}>{i > 0 && " y "}{o.id} {sla.state === "excedido"
                ? `superó el SLA de ${STAGES[o.current_stage - 1].short} por ${fmtMinutes(-sla.remainingMin)}`
                : `vence en ${fmtMinutes(sla.remainingMin)} en ${STAGES[o.current_stage - 1].short}`}</span>
            ))}
            {atRisk.length > 2 && ` y ${atRisk.length - 2} más`}.
          </span>
          <span className="md:hidden">
            <b className="font-semibold">{atRisk.length} pedido{atRisk.length > 1 ? "s" : ""} en riesgo.</b>{" "}
            {riskSummary(atRisk)}.
          </span>
        </Banner>
      )}

      {pendingPay.length > 0 && (
        <Banner tone="warning" action={tab !== "pagos" && <Button size="sm" iconRight={ChevronRight} onClick={() => onTabChange("pagos")} className="mt-1.5">Ver pagos por confirmar</Button>}>
          <b className="font-semibold">{pendingPay.length === 1 ? "1 pago por confirmar." : `${pendingPay.length} pagos por confirmar.`}</b>{" "}
          <span className="hidden md:inline">
            {pendingPay.slice(0, 2).map(({ o }, i) => <span key={o.id}>{i > 0 && " y "}{o.id} ({pendingMethodsText(o)}, {o.cliente})</span>)}
            {pendingPay.length > 2 && ` y ${pendingPay.length - 2} más`}.{" "}
          </span>
          No se pueden facturar hasta que alguien confirme que el dinero llegó.
        </Banner>
      )}

      {separadosAlert.length > 0 && (
        <Banner tone={separadosAlert.some(({ s }) => s.overdue) ? "critical" : "warning"} action={tab !== "separados" && <Button size="sm" iconRight={ChevronRight} onClick={() => onTabChange("separados")} className="mt-1.5">Ver separados</Button>}>
          <b className="font-semibold">{separadosAlert.length === 1 ? "1 separado" : `${separadosAlert.length} separados`} con la fecha límite vencida o por vencer.</b>{" "}
          <span className="hidden md:inline">
            {separadosAlert.slice(0, 2).map(({ o, s }, i) => <span key={o.id}>{i > 0 && " y "}{o.cliente} ({deadlineText(s)}, saldo {fmtCOP(s.saldo)})</span>)}
            {separadosAlert.length > 2 && ` y ${separadosAlert.length - 2} más`}.{" "}
          </span>
          Contacta al cliente para que termine de pagar.
        </Banner>
      )}

      {/* Etapas: resumen + filtro rápido (tarjetas en escritorio) */}
      <div className="hidden md:grid md:grid-cols-3 xl:grid-cols-5 gap-3">
        {stageStats.map((s) => {
          const on = !deliveredOn && stageFilter === String(s.id);
          return (
            <button key={s.id} onClick={() => pickStage(on ? "" : String(s.id))} aria-pressed={on}
              className={`card text-left px-4 py-3.5 flex flex-col gap-1.5 min-w-0 transition-shadow ${on ? "shadow-[0_0_0_2px_#005BD3,0_1px_3px_rgba(26,26,26,.08)]" : "hover:shadow-[0_0_0_1px_#C9C9C9,0_1px_3px_rgba(26,26,26,.08)]"}`}>
              <div className="flex items-center justify-between gap-2 text-ink2 font-semibold text-[13.5px]">
                {s.short}
                {s.over > 0 ? <Badge tone="critical" icon={AlertCircle}>{s.over} excedido{s.over > 1 ? "s" : ""}</Badge>
                  : s.warn > 0 ? <Badge tone="warning" icon={AlertTriangle}>{s.warn} por vencer</Badge>
                  : s.waiting > 0 ? <Badge tone="info">{s.waiting} en stand by</Badge>
                  : <Badge tone={s.open ? "success" : "neutral"}>{s.open ? "En tiempo" : "Libre"}</Badge>}
              </div>
              <div className="num"><span className="text-[22px] font-semibold tracking-tight">{s.open}</span>
                <span className="text-[13px] text-ink2 ml-1.5">{s.open === 1 ? "abierto" : "abiertos"} · límite {slaSettings[s.id]} min</span></div>
            </button>
          );
        })}
        <button onClick={toggleDelivered} aria-pressed={deliveredOn}
          className={`card text-left px-4 py-3.5 flex flex-col gap-1.5 min-w-0 transition-shadow ${deliveredOn ? "shadow-[0_0_0_2px_#005BD3,0_1px_3px_rgba(26,26,26,.08)]" : "hover:shadow-[0_0_0_1px_#C9C9C9,0_1px_3px_rgba(26,26,26,.08)]"}`}>
          <div className="flex items-center justify-between gap-2 text-ink2 font-semibold text-[13.5px]">
            Entregados
            <Badge tone={deliveredToday ? "success" : "neutral"}>{deliveredToday} hoy</Badge>
          </div>
          <div className="num"><span className="text-[22px] font-semibold tracking-tight">{delivered.length}</span>
            <span className="text-[13px] text-ink2 ml-1.5">{delivered.length === 1 ? "despachado" : "despachados"} en total</span></div>
        </button>
      </div>

      {/* Etapas en el celular: chips con conteo (el filtro se recuerda en el dispositivo) */}
      <div className="md:hidden flex gap-1.5 overflow-x-auto -mx-3 px-3 pb-0.5" role="group" aria-label="Filtrar por etapa">
        {[{ id: "", short: "Todas", open: null }, ...stageStats].map((s) => {
          const on = !deliveredOn && stageFilter === String(s.id);
          const risk = s.over > 0 || s.warn > 0;
          return (
            <button key={s.id || "all"} onClick={() => pickStage(String(s.id))} aria-pressed={on}
              className={`h-10 px-3.5 rounded-full flex-none flex items-center gap-1.5 font-semibold text-[14px] ${on ? "bg-ink text-white" : "bg-surface text-ink2 shadow-[inset_0_0_0_1px_#E3E3E3]"}`}>
              {s.short}
              {s.open !== null && <span className={`num text-[12.5px] ${on ? "text-white/75" : risk ? "text-crit" : "text-ink3"}`}>{s.open}</span>}
            </button>
          );
        })}
        <button onClick={toggleDelivered} aria-pressed={deliveredOn}
          className={`h-10 px-3.5 rounded-full flex-none flex items-center gap-1.5 font-semibold text-[14px] ${deliveredOn ? "bg-ink text-white" : "bg-surface text-ink2 shadow-[inset_0_0_0_1px_#E3E3E3]"}`}>
          Entregados <span className={`num text-[12.5px] ${deliveredOn ? "text-white/75" : "text-ink3"}`}>{delivered.length}</span>
        </button>
      </div>

      <div className="card overflow-hidden">
        <div className="flex gap-0.5 px-2 pt-2 border-b border-line2 overflow-x-auto" role="tablist">
          {ORDER_TABS.filter((t) => (t.id !== "pagos" || tabCounts.pagos > 0 || tab === "pagos") && (t.id !== "separados" || tabCounts.separados > 0 || tab === "separados") && (t.id !== "devoluciones" || tabCounts.devoluciones > 0 || tab === "devoluciones")).map((t) => (
            <React.Fragment key={t.id}>
            {t.id === HISTORY_TABS[0] && (
              <span className="flex items-center gap-1.5 pl-3 ml-1 mr-0.5 border-l border-line2 my-2 text-[12px] font-semibold uppercase tracking-wide text-ink3 whitespace-nowrap">
                <History size={13} /> Historial
              </span>
            )}
            <button role="tab" aria-selected={tab === t.id} onClick={() => onTabChange(t.id)}
              className={`relative h-11 sm:h-8 px-3 flex items-center gap-1.5 font-semibold whitespace-nowrap ${tab === t.id ? "text-ink after:absolute after:left-2 after:right-2 after:-bottom-px after:h-0.5 after:bg-ink after:rounded" : "text-ink2 hover:text-ink"}`}>
              {t.label}<span className="text-[12px] bg-surface2 rounded-md px-1.5 text-ink2 num">{tabCounts[t.id]}</span>
            </button>
            </React.Fragment>
          ))}
        </div>

        <div className="flex flex-wrap gap-2 px-3 py-2.5 border-b border-line2 items-center">
          <label className="flex-1 min-w-0 md:max-w-[420px] h-11 sm:h-8 rounded-lg flex items-center gap-2 px-2.5 text-ink3 shadow-[inset_0_0_0_1px_#E3E3E3] focus-within:shadow-[inset_0_0_0_2px_#005BD3]">
            <Search size={16} className="flex-none" />
            <input value={search} onChange={(e) => onSearch(e.target.value)} placeholder="Buscar o escanear pedido"
              aria-label="Buscar por pedido, cliente, serial, guía, factura o nota crédito" title="Busca por número de pedido, cliente, serial, número de guía, factura o nota crédito"
              className="flex-1 bg-transparent outline-none text-ink placeholder:text-ink3 min-w-0" />
          </label>
          <button onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters}
            className={`md:hidden h-11 px-3 rounded-lg flex items-center gap-1.5 font-semibold ${slaFilter || creatorFilter || sort !== "riesgo" ? "bg-surface2 text-ink shadow-[inset_0_0_0_1px_#E3E3E3]" : "text-ink2 shadow-[inset_0_0_0_1px_#C9C9C9]"}`}>
            <SlidersHorizontal size={16} /> Filtros
          </button>
          <div className={`${showFilters ? "flex" : "hidden"} md:flex flex-wrap gap-2 items-center w-full md:w-auto md:flex-1`}>
            <select value={stageFilter} onChange={(e) => setStageFilter(e.target.value)} className={`${selectCls(stageFilter)} hidden md:block`} style={chevron} aria-label="Filtrar por etapa">
              <option value="">Etapa: todas</option>
              {STAGES.map((s) => <option key={s.id} value={s.id}>Etapa: {s.short}</option>)}
            </select>
            <select value={slaFilter} onChange={(e) => setSlaFilter(e.target.value)} className={selectCls(slaFilter)} style={chevron} aria-label="Filtrar por estado de SLA">
              <option value="">Estado de SLA: todos</option>
              <option value="excedido">Excedido</option>
              <option value="alerta">Por vencer</option>
              <option value="ok">En tiempo</option>
            </select>
            {creators.length > 1 && (
              <select value={creatorFilter} onChange={(e) => setCreatorFilter(e.target.value)} className={selectCls(creatorFilter)} style={chevron} aria-label="Filtrar por creador">
                <option value="">Creado por: todos</option>
                {creators.map((c) => <option key={c} value={c}>{shortUser(c)}</option>)}
              </select>
            )}
            <label className="md:ml-auto h-11 md:h-8 flex items-center gap-1.5 text-ink2 font-semibold">
              <ArrowUpDown size={15} />
              <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Ordenar" className="h-full bg-transparent outline-none cursor-pointer font-semibold">
                <option value="riesgo">Mayor riesgo primero</option>
                <option value="recientes">Más recientes</option>
                <option value="antiguos">Más antiguos</option>
              </select>
            </label>
          </div>
        </div>
        {orders.length === 0 ? (
          <div className="text-center py-14 px-6">
            <Package size={30} className="mx-auto mb-3 text-ink3" />
            <p className="text-[15px] font-semibold">Aún no hay pedidos</p>
            <p className="text-ink2 mt-1 mb-4">{onNew ? "Crea el primero: el SLA empieza a contar desde el ingreso." : "Aparecerán aquí cuando los creen en Ingreso."}</p>
            {onNew && <Button variant="primary" icon={Plus} onClick={onNew}>Crear pedido</Button>}
          </div>
        ) : rows.length === 0 ? (
          <div className="text-center py-12 px-6">
            <p className="text-[15px] font-semibold">{tab === "todos" && !filtersOn ? "No hay pedidos activos" : tab === "riesgo" && !filtersOn ? "Ningún pedido en riesgo" : tab === "pagos" && !filtersOn ? "No hay pagos por confirmar" : "Ningún pedido coincide"}</p>
            <p className="text-ink2 mt-1 mb-4">{tab === "todos" && !filtersOn ? "Todos los pedidos están entregados o cancelados. Puedes consultarlos en el Historial." : tab === "riesgo" && !filtersOn ? "Todos los pedidos abiertos van por debajo del 75 % de su límite de SLA." : tab === "pagos" && !filtersOn ? "Todos los pagos que requerían confirmación ya fueron confirmados." : "Prueba con otra búsqueda o quita los filtros."}</p>
            {filtersOn && <Button onClick={clearFilters}>Quitar filtros</Button>}
          </div>
        ) : (
          <>
            {/* Escritorio: tabla */}
            <div className="hidden md:block overflow-x-auto">
            <table className="w-full num">
              <thead>
                <tr className="text-left text-[12px] font-semibold text-ink2 bg-surface2">
                  {["Pedido", "Valor", "Etapa actual", "Tiempo en la etapa", "SLA"].map((h) => (
                    <th key={h} className="px-3 py-2.5 border-b border-line2 font-semibold whitespace-nowrap">{h}</th>
                  ))}
                  <th className="hidden lg:table-cell px-3 py-2.5 border-b border-line2 font-semibold whitespace-nowrap">Creado</th>
                  <th className="pr-3 py-2.5 border-b border-line2"><span className="sr-only">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ o, sla }) => {
                  const closed = o.status !== "abierto";
                  return (
                    <tr key={o.id} onClick={() => onOpen(o.id)} className={`cursor-pointer border-b border-line2 last:border-0 hover:bg-surface2 ${closed ? "text-ink2" : ""}`}>
                      <td className="px-3 py-3 min-w-0">
                        <span className="font-semibold text-ink whitespace-nowrap">{o.id}</span>
                        <div className="text-[12.5px] text-ink2 truncate max-w-[220px]" title={o.cliente}>{o.cliente}{o.stages?.[1]?.data?.origen ? ` · ${o.stages[1].data.origen}` : ""}</div>
                        {(isPendingPayment(o) || stageClaim(o) || customerBadge(o) || isSeparado(o) || orderReturns(o).length > 0) && <div className="mt-1 flex flex-wrap gap-1"><ReturnBadge order={o} /><SeparadoBadge order={o} /><PendingPaymentBadge order={o} />{customerBadge(o)}<ClaimBadge order={o} /></div>}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap"><ValueCell order={o} /></td>
                      <td className="px-3 py-3 whitespace-nowrap"><div className="flex flex-col gap-1.5">{stageLabel(o)}<StageTrack order={o} sla={sla} className="w-24" /></div></td>
                      <td className="px-3 py-3"><TimeCell order={o} sla={sla} /></td>
                      <td className="px-3 py-3 whitespace-nowrap"><OrderStatusBadge order={o} sla={sla} /></td>
                      <td className="hidden lg:table-cell px-3 py-3">
                        <div className="whitespace-nowrap">{fmtShort(o.created_at)}</div>
                        <div className="text-[12px] text-ink2 truncate max-w-[150px]" title={shortUser(o.created_by_email)}>{shortUser(o.created_by_email)}</div>
                      </td>
                      <td className="pr-3 py-3 text-right">
                        <Button size="sm" iconOnly icon={ChevronRight} aria-label={`Abrir pedido ${o.id}`}
                          onClick={(e) => { e.stopPropagation(); onOpen(o.id); }} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>

            {/* Celular: tarjetas táctiles */}
            <ul className="md:hidden num">
              {rows.map(({ o, sla }) => (
                <li key={o.id} className="border-b border-line2 last:border-0">
                  <button onClick={() => onOpen(o.id)} className="w-full text-left p-3.5 grid grid-cols-[1fr_auto] gap-x-2.5 gap-y-1 active:bg-surface2">
                    <span className="font-semibold text-[15px] truncate">{o.id}</span>
                    <OrderStatusBadge order={o} sla={sla} />
                    <span className="col-span-2 flex justify-between gap-2 text-[13.5px] text-ink2"><span className="truncate">{o.cliente}{o.stages?.[1]?.data?.origen ? ` · ${o.stages[1].data.origen}` : ""}</span><ValueCell order={o} compact /></span>
                    {(isPendingPayment(o) || stageClaim(o) || customerBadge(o) || isSeparado(o) || orderReturns(o).length > 0) && <span className="col-span-2 flex flex-wrap gap-1"><ReturnBadge order={o} /><SeparadoBadge order={o} /><PendingPaymentBadge order={o} />{customerBadge(o)}<ClaimBadge order={o} /></span>}
                    <span className="col-span-2 flex justify-between items-center mt-1.5 text-[13.5px] text-ink2">
                      <span>{stageLabel(o)}{o.current_stage === 4 && o.status === "abierto" && o.stages?.[4]?.pickup?.awaitingGuide ? " · guía pendiente" : ""}</span>
                      {sla && <span>{sla.paused ? "Congelado · " : ""}<b className={`font-semibold ${sla.state === "excedido" ? "text-crit" : "text-ink"}`}>{fmtElapsed(sla.elapsedMin)}</b> de {sla.limitMin} min</span>}
                    </span>
                    {sla && <SlaMeter sla={sla} className="col-span-2 mt-0.5" />}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        {rows.length > 0 && (
          <div className="flex justify-between gap-3 px-3.5 py-2.5 border-t border-line2 text-[12.5px] text-ink2">
            <span>{rows.length} pedido{rows.length !== 1 ? "s" : ""}{sort === "riesgo" ? " · ordenados por riesgo de SLA" : ""}{searchAll ? " · la búsqueda incluye entregados y cancelados" : ""}</span>
            {stageFilter && <span className="hidden sm:inline">Filtro de etapa guardado en este dispositivo</span>}
          </div>
        )}
      </div>
    </div>
  );
}
