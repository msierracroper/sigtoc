import { paymentLines, paymentSummary } from "./payment";
import { destinationText } from "../components/orders/stages/DestinationFields";
import { isSeparado, separadoInfo } from "./separado";

// Reportes de negocio (envíos, transportadoras, destinos, pagos, origen de venta, separados).
// Los de envío cuentan pedidos entregados (Despacho finalizado) dentro del período, por la fecha de entrega:
// así el gasto en fletes de un mes es lo que se despachó ese mes. Los de ventas y pagos cuentan los
// pedidos creados en el período. Los cancelados no suman dinero.

const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const byDesc = (key) => (a, b) => b[key] - a[key] || a.name.localeCompare(b.name);

function deliveredIn(o, from, to) {
  const at = o.stages?.[4]?.completedAt;
  if (o.status !== "cerrado" || !at) return false;
  const t = new Date(at).getTime();
  return t >= from && t < to;
}

export function deliveredOrders(orders, from, to) {
  return orders.filter((o) => deliveredIn(o, from, to));
}

const modeOf = (o) => o.stages[4].data?.modo || "guia";

// Envíos con guía agrupados por transportadora: cantidad, gasto en fletes, promedio, contra entrega
export function shippingByCarrier(delivered) {
  const map = new Map();
  for (const o of delivered) {
    if (modeOf(o) !== "guia") continue;
    const d = o.stages[4].data || {};
    const name = d.transportadora || "Sin transportadora";
    const r = map.get(name) || { name, envios: 0, conFlete: 0, flete: 0, contraentrega: 0, recogidoSinGuia: 0, ciudades: new Set() };
    r.envios += 1;
    const f = num(d.flete);
    if (f !== null) { r.conFlete += 1; r.flete += f; }
    if (d.contraentrega) r.contraentrega += 1;
    if (d.recogidoSinGuia) r.recogidoSinGuia += 1;
    if (d.destino?.ciudad) r.ciudades.add(destinationText(d.destino));
    map.set(name, r);
  }
  const rows = [...map.values()].map((r) => ({ ...r, ciudades: r.ciudades.size, promedio: r.conFlete ? r.flete / r.conFlete : null }));
  const totalFlete = rows.reduce((a, r) => a + r.flete, 0);
  const totalEnvios = rows.reduce((a, r) => a + r.envios, 0);
  return {
    rows: rows.map((r) => ({ ...r, share: totalFlete ? (100 * r.flete) / totalFlete : 0 })).sort(byDesc("flete")),
    totalFlete, totalEnvios,
    conFlete: rows.reduce((a, r) => a + r.conFlete, 0),
    contraentrega: rows.reduce((a, r) => a + r.contraentrega, 0),
  };
}

// Pedidos entregados por modo de entrega (guía, tienda, domicilio)
export function deliveryModes(delivered) {
  const counts = { guia: 0, tienda: 0, domicilio: 0 };
  for (const o of delivered) counts[modeOf(o)] = (counts[modeOf(o)] || 0) + 1;
  return counts;
}

// Destinos más frecuentes, con el flete promedio de cada transportadora hacia ese destino
// (sirve para comparar precios por ruta)
export function topDestinations(delivered, limit = 10) {
  const map = new Map();
  for (const o of delivered) {
    if (modeOf(o) !== "guia") continue;
    const d = o.stages[4].data || {};
    if (!d.destino?.ciudad) continue;
    const name = destinationText(d.destino);
    const r = map.get(name) || { name, envios: 0, flete: 0, conFlete: 0, carriers: new Map() };
    r.envios += 1;
    const f = num(d.flete);
    if (f !== null) { r.flete += f; r.conFlete += 1; }
    const cname = d.transportadora || "Sin transportadora";
    const c = r.carriers.get(cname) || { name: cname, envios: 0, flete: 0, conFlete: 0 };
    c.envios += 1;
    if (f !== null) { c.flete += f; c.conFlete += 1; }
    r.carriers.set(cname, c);
    map.set(name, r);
  }
  return [...map.values()].map((r) => ({
    name: r.name, envios: r.envios, flete: r.flete,
    promedio: r.conFlete ? r.flete / r.conFlete : null,
    carriers: [...r.carriers.values()].map((c) => ({ name: c.name, envios: c.envios, promedio: c.conFlete ? c.flete / c.conFlete : null }))
      .sort((a, b) => (a.promedio ?? Infinity) - (b.promedio ?? Infinity)), // la más barata primero
  })).sort(byDesc("envios")).slice(0, limit);
}

// Formas de pago: monto registrado y número de pedidos por forma de pago; cuántos pedidos fueron pago mixto
export function paymentMethodsReport(created) {
  const map = new Map();
  let mixtos = 0, sinMonto = 0, conPago = 0;
  for (const o of created) {
    if (o.status === "cancelado") continue;
    const lines = paymentLines(o.payment);
    if (!lines.length) continue;
    conPago += 1;
    if (new Set(lines.map((l) => l.method)).size > 1) mixtos += 1; // dos o más formas de pago distintas
    const seen = new Set();
    for (const l of lines) {
      const name = l.method || "Sin forma de pago";
      const r = map.get(name) || { name, monto: 0, pagos: 0, pedidos: 0 };
      const a = num(l.amount);
      if (a !== null) r.monto += a; else sinMonto += 1;
      r.pagos += 1;
      if (!seen.has(name)) { r.pedidos += 1; seen.add(name); }
      map.set(name, r);
    }
  }
  const rows = [...map.values()];
  const total = rows.reduce((a, r) => a + r.monto, 0);
  return { rows: rows.map((r) => ({ ...r, share: total ? (100 * r.monto) / total : 0 })).sort(byDesc("monto")), total, mixtos, sinMonto, conPago };
}

// Valor del pedido: el total escrito en Pago o, si no se escribió, la suma de los pagos registrados
export function orderValue(o) {
  const s = paymentSummary(o.payment);
  return s.total ?? (s.sum > 0 ? s.sum : null);
}

// Ventas por origen. Los cancelados NO cuentan como venta: no suman pedidos, valor, ticket ni participación;
// se muestran aparte. seller = correo de quien creó el pedido (vacío = todos).
export function salesByOrigin(created, seller = "") {
  const map = new Map();
  for (const o of created) {
    if (seller && o.created_by_email !== seller) continue;
    const name = o.stages?.[1]?.data?.origen || o.stages?.[1]?.draft?.origen || "Sin origen";
    const r = map.get(name) || { name, pedidos: 0, cancelados: 0, valor: 0, conValor: 0 };
    if (o.status === "cancelado") r.cancelados += 1;
    else { r.pedidos += 1; const v = orderValue(o); if (v !== null) { r.valor += v; r.conValor += 1; } }
    map.set(name, r);
  }
  const rows = [...map.values()];
  const total = rows.reduce((a, r) => a + r.pedidos, 0);
  const valor = rows.reduce((a, r) => a + r.valor, 0);
  const conValor = rows.reduce((a, r) => a + r.conValor, 0);
  return {
    rows: rows.map((r) => ({ ...r, share: total ? (100 * r.pedidos) / total : 0, ticket: r.conValor ? r.valor / r.conValor : null })).sort(byDesc("pedidos")),
    total, valor, ticket: conValor ? valor / conValor : null, cancelados: rows.reduce((a, r) => a + r.cancelados, 0),
  };
}

// Quienes crearon pedidos en el período (para el filtro por usuario)
export function sellersOf(created) {
  return [...new Set(created.map((o) => o.created_by_email).filter(Boolean))];
}

// Separados y preventas. Los separados abiertos se miran todos (no solo los del período): es cartera por cobrar.
export function specialOrdersReport(created, allOrders, now = Date.now()) {
  const openSeparados = allOrders.filter((o) => o.status === "abierto" && isSeparado(o)).map((o) => separadoInfo(o, now));
  return {
    preventas: created.filter((o) => o.stages?.[1]?.data?.preventa).length,
    separados: created.filter(isSeparado).length,
    separadosEntregados: created.filter((o) => isSeparado(o) && o.status === "cerrado").length,
    abiertos: openSeparados.length,
    saldoPendiente: openSeparados.reduce((a, s) => a + (s.paid ? 0 : s.saldo || 0), 0),
    abonado: openSeparados.reduce((a, s) => a + (s.abonado || 0), 0),
    vencidos: openSeparados.filter((s) => s.overdue && !s.paid).length,
    porVencer: openSeparados.filter((s) => s.dueSoon && !s.overdue && !s.paid).length,
  };
}

// ---------- Devoluciones ----------
// Se cuentan por la fecha en que se registró la devolución (no la del pedido).
export function returnsIn(orders, from, to) {
  const out = [];
  for (const o of orders) {
    for (const r of Array.isArray(o.returns) ? o.returns : []) {
      const t = new Date(r.at).getTime();
      if (t >= from && t < to) out.push({ order: o, r });
    }
  }
  return out.sort((a, b) => new Date(b.r.at) - new Date(a.r.at));
}

export function returnsReport(entries) {
  const group = (keyOf) => {
    const map = new Map();
    for (const e of entries) {
      const name = keyOf(e) || "Sin dato";
      const g = map.get(name) || { name, devoluciones: 0, valor: 0 };
      g.devoluciones += 1; g.valor += Number(e.r.valor) || 0;
      map.set(name, g);
    }
    const rows = [...map.values()];
    const totalV = rows.reduce((a, g) => a + g.valor, 0);
    return rows.map((g) => ({ ...g, share: totalV ? (100 * g.valor) / totalV : 0 })).sort(byDesc("valor"));
  };
  // Artículos más devueltos: por referencia (con serial) o por descripción (sin serial)
  const arts = new Map();
  for (const { r } of entries) {
    for (const i of r.items || []) { const k = i.ref || "Sin referencia"; arts.set(k, (arts.get(k) || 0) + 1); }
    for (const x of r.otros || []) { const k = x.descripcion; arts.set(k, (arts.get(k) || 0) + (Number(x.cantidad) || 1)); }
  }
  return {
    count: entries.length,
    valor: entries.reduce((a, e) => a + (Number(e.r.valor) || 0), 0),
    totales: entries.filter((e) => e.r.tipo === "total").length,
    pedidos: new Set(entries.map((e) => e.order.id)).size,
    byReason: group((e) => e.r.motivo?.startsWith("Otro:") ? "Otro" : e.r.motivo),
    byOrigin: group((e) => e.order.stages?.[1]?.data?.origen),
    byCarrier: group((e) => ((e.order.stages?.[4]?.data?.modo || "guia") === "guia" ? e.order.stages?.[4]?.data?.transportadora : "Sin transportadora (tienda / domicilio)")),
    topItems: [...arts.entries()].map(([name, cantidad]) => ({ name, cantidad })).sort((a, b) => b.cantidad - a.cantidad || a.name.localeCompare(b.name)).slice(0, 8),
  };
}
