import React, { useMemo, useState } from "react";
import { Truck, Wallet } from "lucide-react";
import { fmtCOP, shortUser } from "../../utils/format";
import { DELIVERY_MODES } from "../../constants/delivery";
import {
  deliveredOrders, shippingByCarrier, deliveryModes, topDestinations,
  paymentMethodsReport, salesByOrigin, sellersOf, specialOrdersReport,
} from "../../utils/businessReports";
import KpiCard from "./KpiCard";
import ChartCard from "./ChartCard";
import { delta } from "./delta";

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const pct = (v) => `${Math.round(v)} %`;

// Barras horizontales de participación: rows = [{ key, label, share (0–100), value, sub }]
function ShareBars({ rows, empty }) {
  if (!rows.length) return <p className="text-ink2 py-6 text-center">{empty}</p>;
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.key ?? r.label} className="text-[13.5px] sm:text-[13px]">
          <div className="flex items-baseline justify-between gap-3">
            <span className="font-semibold truncate">{r.label}</span>
            <span className="num font-semibold whitespace-nowrap">{r.value}</span>
          </div>
          <span className="block relative h-2.5 rounded-full bg-surface2 mt-1.5" title={`${pct(r.share)} del total`}>
            <span className="absolute inset-y-0 left-0 rounded-full bg-series" style={{ width: `${Math.max(r.share, r.share > 0 ? 1 : 0)}%` }} />
          </span>
          {r.sub && <p className="text-[12px] text-ink2 num mt-1">{r.sub}</p>}
        </li>
      ))}
    </ul>
  );
}

function SectionTitle({ icon: Icon, title, note }) {
  return (
    <div className="flex items-end flex-wrap gap-x-3 gap-y-0.5 pt-4">
      <h2 className="text-[16px] font-bold tracking-tight flex items-center gap-2"><Icon size={18} className="text-ink2" />{title}</h2>
      {note && <p className="text-[12.5px] text-ink2">{note}</p>}
    </div>
  );
}

function Stat({ label, value, tone }) {
  const color = tone === "crit" ? "text-crit" : tone === "warn" ? "text-warn" : "";
  return (
    <div className="rounded-xl bg-surface2 px-3 py-2.5 min-w-0">
      <p className="text-[12px] text-ink2 font-semibold truncate">{label}</p>
      <p className={`text-[18px] font-semibold num mt-0.5 ${color}`}>{value}</p>
    </div>
  );
}

// Reportes de negocio: envíos, transportadoras y destinos (para negociar fletes), formas de pago,
// origen de la venta, separados y preventas.
export default function BusinessReports({ orders, cur, range, showDelta, days, now, more }) {
  const [seller, setSeller] = useState(""); // filtro por usuario del reporte de origen de la venta
  const sellers = useMemo(() => sellersOf(cur).sort((a, b) => shortUser(a).localeCompare(shortUser(b))), [cur]);
  const origins = useMemo(() => salesByOrigin(cur, sellers.includes(seller) ? seller : ""), [cur, seller, sellers]);
  const r = useMemo(() => {
    const delivered = deliveredOrders(orders, range.from, range.to);
    const prevDelivered = deliveredOrders(orders, range.prevFrom, range.prevTo);
    const ship = shippingByCarrier(delivered);
    return {
      ship, prevShip: shippingByCarrier(prevDelivered), hasPrev: prevDelivered.length > 0,
      modes: deliveryModes(delivered), delivered: delivered.length,
      destinations: topDestinations(delivered),
      pay: paymentMethodsReport(cur),
      special: specialOrdersReport(cur, orders, now),
    };
  }, [orders, cur, range, now]);

  const { ship, prevShip, pay, special } = r;
  const avg = ship.conFlete ? ship.totalFlete / ship.conFlete : null;
  const prevAvg = prevShip.conFlete ? prevShip.totalFlete / prevShip.conFlete : null;
  const d = showDelta && r.hasPrev;
  const sinFlete = ship.totalEnvios - ship.conFlete;
  const file = (name) => `sigtoc-${name}-ultimos-${days}-dias.csv`;

  return (
    <>
      <SectionTitle icon={Truck} title="Envíos y transportadoras" note="Pedidos entregados en el período (por fecha de entrega)" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
        <KpiCard label="Envíos con guía" value={ship.totalEnvios}
          help={`${plural(r.delivered, "pedido entregado", "pedidos entregados")} en total`}
          delta={d ? delta(ship.totalEnvios, prevShip.totalEnvios, { unit: " %", pct: true, neutral: true }) : null} />
        <KpiCard label="Gasto en fletes" value={fmtCOP(ship.totalFlete)} help="Suma del flete de los envíos con guía"
          delta={d ? delta(ship.totalFlete, prevShip.totalFlete, { unit: " %", pct: true, neutral: true }) : null} />
        <KpiCard label="Flete promedio por envío" value={avg === null ? "—" : fmtCOP(avg)}
          delta={d && avg !== null && prevAvg !== null ? delta(avg, prevAvg, { unit: " %", pct: true, lowerIsBetter: true }) : null} />
        <KpiCard label="Pago contra entrega" value={ship.totalEnvios ? pct((100 * ship.contraentrega) / ship.totalEnvios) : "—"}
          help={`${plural(ship.contraentrega, "envío", "envíos")} cobrados por la transportadora`} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1.4fr_1fr] gap-3">
        <ChartCard title="Gasto en fletes por transportadora"
          subtitle={`Ordenadas por gasto${sinFlete > 0 ? ` · ${plural(sinFlete, "envío", "envíos")} sin valor de flete (no suman)` : ""}`}
          table={{ head: ["Transportadora", "Envíos", "Gasto", "Promedio", "Participación", "Contra entrega"],
            rows: ship.rows.map((x) => [x.name, x.envios, fmtCOP(x.flete), x.promedio === null ? "—" : fmtCOP(x.promedio), pct(x.share), x.contraentrega]) }}
          csv={{ name: file("fletes-por-transportadora"), head: ["Transportadora", "Envíos", "Envíos con flete", "Gasto en fletes", "Flete promedio", "Participación %", "Contra entrega", "Recogidos sin guía", "Ciudades distintas"],
            rows: ship.rows.map((x) => [x.name, x.envios, x.conFlete, x.flete, x.promedio, x.share, x.contraentrega, x.recogidoSinGuia, x.ciudades]) }}>
          <ShareBars empty="No hubo envíos con guía entregados en este período."
            rows={ship.rows.map((x) => ({
              label: x.name, share: x.share, value: fmtCOP(x.flete),
              sub: [plural(x.envios, "envío", "envíos"), x.promedio !== null && `promedio ${fmtCOP(x.promedio)}`, `${pct(x.share)} del gasto`,
                x.contraentrega && `${x.contraentrega} contra entrega`, x.ciudades && plural(x.ciudades, "ciudad", "ciudades")].filter(Boolean).join(" · "),
            }))} />
        </ChartCard>

        <ChartCard className={more} title="Modo de entrega" subtitle={plural(r.delivered, "pedido entregado", "pedidos entregados")}
          table={{ head: ["Modo", "Pedidos"], rows: DELIVERY_MODES.map((m) => [m.label, r.modes[m.id] || 0]) }}>
          <ShareBars empty="No hubo entregas en este período."
            rows={r.delivered ? DELIVERY_MODES.map((m) => ({ key: m.id, label: m.label, share: (100 * (r.modes[m.id] || 0)) / r.delivered,
              value: `${r.modes[m.id] || 0}`, sub: pct((100 * (r.modes[m.id] || 0)) / r.delivered) })) : []} />
        </ChartCard>
      </div>

      <ChartCard className={more} title="Destinos principales" subtitle="Flete promedio por transportadora en cada destino, la más barata primero · útil para negociar por ruta"
        csv={{ name: file("destinos"), head: ["Destino", "Envíos", "Gasto en fletes", "Flete promedio", "Transportadora", "Envíos de la transportadora", "Flete promedio de la transportadora"],
          rows: r.destinations.flatMap((x) => x.carriers.map((c) => [x.name, x.envios, x.flete, x.promedio, c.name, c.envios, c.promedio])) }}>
        {r.destinations.length === 0 ? (
          <p className="text-ink2 py-6 text-center">No hay envíos con destino registrado en este período.</p>
        ) : (
          <div className="overflow-x-auto -mx-1">
            <table className="w-full text-[13.5px] sm:text-[13px] num">
              <thead><tr className="text-left text-[12px] text-ink2">
                <th className="font-semibold bg-surface2 px-2.5 py-2 border-b border-line2">Destino</th>
                <th className="font-semibold bg-surface2 px-2.5 py-2 border-b border-line2 text-right">Envíos</th>
                <th className="font-semibold bg-surface2 px-2.5 py-2 border-b border-line2 text-right whitespace-nowrap">Flete promedio</th>
                <th className="font-semibold bg-surface2 px-2.5 py-2 border-b border-line2">Por transportadora</th>
              </tr></thead>
              <tbody>
                {r.destinations.map((x) => (
                  <tr key={x.name} className="border-b border-line2 last:border-0 align-top">
                    <td className="px-2.5 py-2.5 font-semibold">{x.name}</td>
                    <td className="px-2.5 py-2.5 text-right">{x.envios}</td>
                    <td className="px-2.5 py-2.5 text-right whitespace-nowrap">{x.promedio === null ? "—" : fmtCOP(x.promedio)}</td>
                    <td className="px-2.5 py-2.5 text-ink2">
                      {x.carriers.map((c, i) => (
                        <span key={c.name} className="inline-block mr-3">
                          <span className={i === 0 && x.carriers.length > 1 && c.promedio !== null ? "text-ok font-semibold" : "text-ink"}>{c.name}</span>{" "}
                          {c.promedio === null ? "sin flete" : fmtCOP(c.promedio)} <span className="text-ink3">({c.envios})</span>
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ChartCard>

      <SectionTitle icon={Wallet} title="Ventas y pagos" note="Pedidos creados en el período · los cancelados no suman valor" />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <ChartCard className={more} title="Formas de pago" subtitle={`${fmtCOP(pay.total)} registrados · ${plural(pay.mixtos, "pedido con pago mixto", "pedidos con pago mixto")}${pay.sinMonto ? ` · ${plural(pay.sinMonto, "pago", "pagos")} sin monto (no suman)` : ""}`}
          table={{ head: ["Forma de pago", "Monto", "Pedidos", "Pagos", "Participación"], rows: pay.rows.map((x) => [x.name, fmtCOP(x.monto), x.pedidos, x.pagos, pct(x.share)]) }}
          csv={{ name: file("formas-de-pago"), head: ["Forma de pago", "Monto", "Pedidos", "Pagos registrados", "Participación %"], rows: pay.rows.map((x) => [x.name, x.monto, x.pedidos, x.pagos, x.share]) }}>
          <ShareBars empty="No hay pagos registrados en este período."
            rows={pay.rows.map((x) => ({ label: x.name, share: x.share, value: fmtCOP(x.monto),
              sub: `${plural(x.pedidos, "pedido", "pedidos")}${x.pagos !== x.pedidos ? ` · ${x.pagos} pagos` : ""} · ${pct(x.share)} del monto` }))} />
        </ChartCard>

        <ChartCard className={more} title="Origen de la venta"
          subtitle={`${plural(origins.total, "pedido", "pedidos")} · ${fmtCOP(origins.valor)}${origins.ticket !== null ? ` · ticket promedio ${fmtCOP(origins.ticket)}` : ""}${origins.cancelados ? ` · ${plural(origins.cancelados, "cancelado", "cancelados")} aparte (no suman)` : ""}`}
          table={{ head: ["Origen", "Pedidos", "Valor", "Ticket promedio", "Cancelados (no suman)"], rows: origins.rows.map((x) => [x.name, x.pedidos, fmtCOP(x.valor), x.ticket === null ? "—" : fmtCOP(x.ticket), x.cancelados]) }}
          csv={{ name: file(`origen-de-venta${seller ? `-${shortUser(seller).toLowerCase().replace(/[^a-z0-9]+/g, "-")}` : ""}`), head: ["Usuario", "Origen", "Pedidos", "Participación %", "Valor", "Ticket promedio", "Cancelados (no suman)"], rows: origins.rows.map((x) => [seller ? shortUser(seller) : "Todos", x.name, x.pedidos, x.share, x.valor, x.ticket, x.cancelados]) }}>
          {sellers.length > 1 && (
            <label className="flex items-center gap-2 mb-3 text-[13px]">
              <span className="text-ink2 font-semibold">Usuario</span>
              <select value={seller} onChange={(e) => setSeller(e.target.value)} aria-label="Filtrar ventas por usuario"
                className="h-9 sm:h-8 rounded-lg px-2.5 bg-surface font-semibold shadow-[inset_0_0_0_1px_#E3E3E3] outline-none cursor-pointer min-w-0 max-w-full">
                <option value="">Todos</option>
                {sellers.map((s) => <option key={s} value={s}>{shortUser(s)}</option>)}
              </select>
            </label>
          )}
          <ShareBars empty={seller ? "Este usuario no tiene ventas en el período." : "Sin pedidos en este período."}
            rows={origins.rows.map((x) => ({ label: x.name, share: x.share, value: plural(x.pedidos, "pedido", "pedidos"),
              sub: [x.valor > 0 && `${fmtCOP(x.valor)} en valor`, x.ticket !== null && `ticket promedio ${fmtCOP(x.ticket)}`, x.cancelados && `${x.cancelados} cancelado${x.cancelados > 1 ? "s" : ""}`].filter(Boolean).join(" · ") || null }))} />
        </ChartCard>
      </div>

      <ChartCard className={more} title="Separados y preventas" subtitle="El saldo por cobrar incluye todos los separados abiertos, no solo los del período">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <Stat label="Preventas creadas" value={special.preventas} />
          <Stat label="Separados creados" value={special.separados} />
          <Stat label="Separados entregados" value={special.separadosEntregados} />
          <Stat label="Separados abiertos" value={special.abiertos} />
          <Stat label="Abonado (abiertos)" value={fmtCOP(special.abonado)} />
          <Stat label="Saldo por cobrar" value={fmtCOP(special.saldoPendiente)} tone={special.saldoPendiente > 0 ? "warn" : undefined} />
          <Stat label="Vencidos" value={special.vencidos} tone={special.vencidos ? "crit" : undefined} />
          <Stat label="Por vencer (≤ 3 días)" value={special.porVencer} tone={special.porVencer ? "warn" : undefined} />
        </div>
      </ChartCard>
    </>
  );
}
