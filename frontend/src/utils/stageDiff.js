import { itemsFromData, itemLabel, isNoSerial } from "./items";
import { deliveryLabel } from "../constants/delivery";
import { fmtCOP } from "./format";
import { orderPdfs, pdfName, guideFiles, guideName, guideNumbers } from "./orderFiles";
import { destinationText } from "../components/orders/stages/DestinationFields";

// Describe qué cambió al editar una etapa ya finalizada, campo por campo, para la auditoría.
// Devuelve una lista de frases legibles; vacía si no cambió nada.

const shown = (v) => (v === null || v === undefined || v === "" ? "vacío" : `“${v}”`);

function field(out, label, before, after) {
  const a = before ?? "";
  const b = after ?? "";
  if (String(a).trim() !== String(b).trim()) out.push(`${label}: ${shown(a)} → ${shown(b)}`);
}

// Lista de PDF del pedido: agregados y quitados (por archivo)
function pdfList(out, before, after, removedSuffix = "") {
  const prev = orderPdfs(before), next = orderPdfs(after);
  const added = next.filter((f) => !prev.some((p) => p.path === f.path));
  const removed = prev.filter((f) => !next.some((n) => n.path === f.path));
  if (added.length) out.push(`PDF del pedido agregado: ${added.map((f) => pdfName(f)).join(", ")}`);
  if (removed.length) out.push(`PDF del pedido quitado${removedSuffix}: ${removed.map((f) => pdfName(f)).join(", ")}`);
}

// Guía y rótulo (Despacho): agregados y quitados (por archivo)
function guideList(out, before, after, cap) {
  const prev = guideFiles(before), next = guideFiles(after);
  const added = next.filter((f) => !prev.some((p) => p.path === f.path));
  const removed = prev.filter((f) => !next.some((n) => n.path === f.path));
  const label = cap ? "Guía y rótulo" : "guía y rótulo";
  if (added.length) out.push(`${label} agregado: ${added.map((f) => guideName(f)).join(", ")}`);
  if (removed.length) out.push(`${label} quitado: ${removed.map((f) => guideName(f)).join(", ")}`);
}

function file(out, label, before, after) {
  if ((before || null) === (after || null)) return;
  if (!before) out.push(`${label}: adjuntado`);
  else if (!after) out.push(`${label}: quitado`);
  else out.push(`${label}: reemplazado`);
}

export function describeStageChanges(stageId, before = {}, after = {}) {
  const out = [];
  before = before || {};
  after = after || {};

  if (stageId === 1) {
    field(out, "Origen de la venta", before.origen, after.origen);
    pdfList(out, before, after, " y eliminado del almacenamiento");
    file(out, "RUT", before.rutPath, after.rutPath);
    field(out, "Observaciones", before.observaciones, after.observaciones);
    field(out, "Fecha límite del separado", before.separadoLimite, after.separadoLimite);
  } else if (stageId === 2) {
    const prev = itemsFromData(before).map(itemLabel);
    const next = itemsFromData(after).map(itemLabel);
    const removed = prev.filter((x) => !next.includes(x));
    const added = next.filter((x) => !prev.includes(x));
    if (removed.length) out.push(`Artículos quitados: ${removed.join(", ")}`);
    if (added.length) out.push(`Artículos agregados: ${added.join(", ")}`);
    if (isNoSerial(before) !== isNoSerial(after)) out.push(isNoSerial(after) ? "Marcado como pedido sin seriales" : "Ya no está marcado como pedido sin seriales");
  } else if (stageId === 3) {
    field(out, "Factura", before.factura, after.factura);
  } else if (stageId === 4) {
    if ((before.modo || "guia") !== (after.modo || "guia")) out.push(`Modo de entrega: ${shown(deliveryLabel(before.modo))} → ${shown(deliveryLabel(after.modo))}`);
    field(out, "Transportadora", before.transportadora, after.transportadora);
    const bn = guideNumbers(before).map((n) => String(n).trim()).filter(Boolean), an = guideNumbers(after).map((n) => String(n).trim()).filter(Boolean);
    const addedN = an.filter((n) => !bn.includes(n)), removedN = bn.filter((n) => !an.includes(n));
    if (addedN.length) out.push(`${addedN.length > 1 ? "Guías agregadas" : "Guía agregada"}: ${addedN.join(", ")}`);
    if (removedN.length) out.push(`${removedN.length > 1 ? "Guías quitadas" : "Guía quitada"}: ${removedN.join(", ")}`);
    guideList(out, before, after, true);
    field(out, "Observación", before.observacion, after.observacion);
    field(out, "Destino", destinationText(before.destino), destinationText(after.destino));
    const money = (v) => (v === null || v === undefined || v === "" ? "" : fmtCOP(v));
    field(out, "Flete", money(before.flete), money(after.flete));
    if (!!before.contraentrega !== !!after.contraentrega) out.push(`Pago contra entrega: ${after.contraentrega ? "marcado" : "desmarcado"}`);
  }
  return out;
}

// ---------- Etapa en curso (borrador) ----------
// Cambios puntuales mientras se captura la etapa, para la auditoría: seriales agregados/quitados,
// archivos, selecciones e interruptores. El texto libre (observaciones, factura, número de guía, flete)
// no se registra letra por letra: queda completo en la auditoría al finalizar la etapa.

// En Bodega, la última fila es la que se está escribiendo (o la fila vacía que deja el lector):
// cuenta cuando se pasa a la siguiente o al finalizar.
function settledItems(draft) {
  const rows = draft?.items || [];
  return cleanItemsOf(rows.slice(0, -1)).map(itemLabel);
}
function cleanItemsOf(rows) {
  return rows.map((i) => ({ ref: (i.ref || "").trim(), serial: (i.serial || "").trim() })).filter((i) => i.serial);
}

export function describeDraftChanges(stageId, before = {}, after = {}) {
  const out = [];
  before = before || {};
  after = after || {};
  if (stageId === 1) {
    if ((before.origen || "") !== (after.origen || "") && after.origen) out.push(`origen de la venta: ${after.origen}`);
    if (!!before.preventa !== !!after.preventa) out.push(after.preventa ? "marcado como preventa" : "ya no es preventa");
    if (!!before.separado !== !!after.separado) out.push(after.separado ? "marcado como separado" : "ya no es separado");
    if (after.separado && (before.separadoLimite || "") !== (after.separadoLimite || "") && after.separadoLimite) out.push(`fecha límite del separado: ${after.separadoLimite}`);
    pdfList(out, before, after);
    file(out, "RUT", before.rutPath, after.rutPath);
  } else if (stageId === 2) {
    const prev = settledItems(before), next = settledItems(after);
    const added = next.filter((x) => !prev.includes(x));
    const removed = prev.filter((x) => !next.includes(x));
    if (added.length) out.push(`${added.length > 1 ? "seriales agregados" : "serial agregado"}: ${added.join(", ")}`);
    if (removed.length) out.push(`${removed.length > 1 ? "seriales quitados" : "serial quitado"}: ${removed.join(", ")}`);
    if (!!before.sinSerial !== !!after.sinSerial) out.push(after.sinSerial ? "marcado como pedido sin seriales" : "ya no está marcado como pedido sin seriales");
  } else if (stageId === 4) {
    const bm = before.modoEntrega || "guia", am = after.modoEntrega || "guia";
    if (bm !== am) out.push(`modo de entrega: ${deliveryLabel(am)}`);
    if ((before.transportadora || "") !== (after.transportadora || "") && after.transportadora) out.push(`transportadora: ${after.transportadora}`);
    guideList(out, before, after, false);
    // números de guía ya completos (la última fila es la que se está escribiendo/escaneando)
    const settled = (d) => (Array.isArray(d?.guiaNumeros) ? d.guiaNumeros.slice(0, -1) : []).map((n) => String(n || "").trim()).filter(Boolean);
    const sb = settled(before), sa = settled(after);
    const gAdd = sa.filter((n) => !sb.includes(n)), gRem = sb.filter((n) => !sa.includes(n));
    if (gAdd.length) out.push(`${gAdd.length > 1 ? "guías agregadas" : "guía agregada"}: ${gAdd.join(", ")}`);
    if (gRem.length) out.push(`${gRem.length > 1 ? "guías quitadas" : "guía quitada"}: ${gRem.join(", ")}`);
    const dest = (d) => (d?.dptoCod && d?.mpioCod && d.mpioCod !== "otro" ? destinationText(d) : "");
    if (dest(before.destino) !== dest(after.destino) && dest(after.destino)) out.push(`destino: ${dest(after.destino)}`);
    if (!!before.contraentrega !== !!after.contraentrega) out.push(after.contraentrega ? "marcado pago contra entrega" : "desmarcado pago contra entrega");
  }
  return out;
}

// ---------- Etapa finalizada ----------
// Todo lo que quedó registrado al finalizar la etapa, para la auditoría.
export function describeStageData(stageId, d = {}) {
  d = d || {};
  const out = [];
  const text = (v) => `“${String(v).trim()}”`;
  if (stageId === 1) {
    if (d.origen) out.push(`Origen: ${d.origen}`);
    if (d.preventa) out.push("Preventa");
    if (d.separado) out.push(`Separado con fecha límite ${d.separadoLimite || "—"}`);
    const pdfs = orderPdfs(d);
    out.push(pdfs.length ? `PDF del pedido (${pdfs.length}): ${pdfs.map((f, i) => pdfName(f, i)).join(", ")}` : "Sin PDF del pedido");
    out.push(d.rutPath ? "RUT adjunto" : "Sin RUT");
    if (d.observaciones) out.push(`Observaciones: ${text(d.observaciones)}`);
  } else if (stageId === 2) {
    const items = itemsFromData(d).map(itemLabel);
    out.push(isNoSerial(d) || !items.length ? "Pedido sin seriales" : `Artículos (${items.length}): ${items.join(", ")}`);
  } else if (stageId === 3) {
    if (d.factura) out.push(`Factura: ${d.factura}`);
  } else if (stageId === 4) {
    out.push(`Modo de entrega: ${deliveryLabel(d.modo)}`);
    if ((d.modo || "guia") === "guia") {
      if (d.transportadora) out.push(`Transportadora: ${d.transportadora}`);
      const nums = guideNumbers(d).filter((n) => String(n).trim());
      if (nums.length) out.push(nums.length > 1 ? `Guías (${nums.length}): ${nums.join(", ")}` : `Guía: ${nums[0]}`);
      const guias = guideFiles(d);
      out.push(guias.length ? `Guía y rótulo (${guias.length}): ${guias.map((f, i) => guideName(f, i)).join(", ")}` : "Sin guía y rótulo");
      if (d.destino) out.push(`Destino: ${destinationText(d.destino)}`);
      if (d.flete !== null && d.flete !== undefined && d.flete !== "") out.push(`Flete: ${fmtCOP(d.flete)}`);
      out.push(`Pago contra entrega: ${d.contraentrega ? "sí" : "no"}`);
    }
    if (d.observacion) out.push(`Observación: ${text(d.observacion)}`);
  }
  return out;
}
