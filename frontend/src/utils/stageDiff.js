import { itemsFromData, itemLabel, isNoSerial } from "./items";
import { deliveryLabel } from "../constants/delivery";
import { fmtCOP } from "./format";
import { destinationText } from "../components/orders/stages/DestinationFields";

// Describe qué cambió al editar una etapa ya finalizada, campo por campo, para la auditoría.
// Devuelve una lista de frases legibles; vacía si no cambió nada.

const shown = (v) => (v === null || v === undefined || v === "" ? "vacío" : `“${v}”`);

function field(out, label, before, after) {
  const a = before ?? "";
  const b = after ?? "";
  if (String(a).trim() !== String(b).trim()) out.push(`${label}: ${shown(a)} → ${shown(b)}`);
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
    file(out, "PDF del pedido", before.pdfPath, after.pdfPath);
    file(out, "RUT", before.rutPath, after.rutPath);
    field(out, "Observaciones", before.observaciones, after.observaciones);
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
    field(out, "Número de guía", before.guiaNumero, after.guiaNumero);
    file(out, "Archivo de guía", before.guiaFilePath, after.guiaFilePath);
    field(out, "Observación", before.observacion, after.observacion);
    field(out, "Destino", destinationText(before.destino), destinationText(after.destino));
    const money = (v) => (v === null || v === undefined || v === "" ? "" : fmtCOP(v));
    field(out, "Flete", money(before.flete), money(after.flete));
    if (!!before.contraentrega !== !!after.contraentrega) out.push(`Pago contra entrega: ${after.contraentrega ? "marcado" : "desmarcado"}`);
  }
  return out;
}
