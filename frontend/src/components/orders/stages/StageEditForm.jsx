import React, { useState } from "react";
import Button from "../../ui/Button";
import PdfUploader from "../../documents/PdfUploader";
import MultiPdfUploader from "../../documents/MultiPdfUploader";
import { orderPdfs, pdfData } from "../../../utils/orderFiles";
import GuideUploader from "../../documents/GuideUploader";
import SerialListEditor from "./SerialListEditor";
import { DeliveryModePicker, OriginSelect, CarrierSelect, ObservationField } from "./StageForm";
import DestinationFields, { FreightField } from "./DestinationFields";
import SwitchRow from "../../ui/SwitchRow";
import { emptyItem, itemsFromData, stageDataFromItems, firstIncompleteRow, isNoSerial } from "../../../utils/items";
import { isDestinationComplete } from "./DestinationFields";
import { AlertCircle } from "lucide-react";

// Edición de una etapa ya finalizada: se pueden corregir todos sus campos (con las mismas validaciones
// de cuando se finalizó). Cada cambio queda en la auditoría y la versión anterior en el historial.
// En Ingreso también se corrige el nombre del cliente del pedido.
export default function StageEditForm({ orderId, stageId, data, cliente: clienteActual, onSave, onCancel, busy, origins, carriers, currentUser }) {
  const [cliente, setCliente] = useState(clienteActual || "");
  const [observaciones, setObservaciones] = useState(data?.observaciones || "");
  const [separadoLimite, setSeparadoLimite] = useState(data?.separadoLimite || "");
  const [sinSerial, setSinSerial] = useState(() => stageId === 2 && isNoSerial(data));
  const [transportadora, setTransportadora] = useState(data?.transportadora || "");
  const [origen, setOrigen] = useState(data?.origen || "");
  const [pdfFiles, setPdfFiles] = useState(() => orderPdfs(data));
  const [rutPath, setRutPath] = useState(data?.rutPath || null);
  const [items, setItems] = useState(() => { const it = itemsFromData(data); return it.length ? it : [emptyItem()]; });
  const [factura, setFactura] = useState(data?.factura || "");
  const [modo, setModo] = useState(data?.modo || "guia");
  const [guiaNumero, setGuiaNumero] = useState(data?.guiaNumero || "");
  const [guiaFilePath, setGuiaFilePath] = useState(data?.guiaFilePath || null);
  const [observacion, setObservacion] = useState(data?.observacion || "");
  const [destino, setDestino] = useState(data?.destino || null);
  const [flete, setFlete] = useState(data?.flete ?? "");
  const [contraentrega, setContraentrega] = useState(!!data?.contraentrega);

  function save() {
    if (missing) return;
    if (stageId === 1) onSave({ ...data, ...pdfData(pdfFiles), rutPath, origen: origen || null, observaciones: observaciones.trim() || null, ...(data?.separado ? { separadoLimite } : {}) }, { cliente: cliente.trim() });
    else if (stageId === 2) {
      onSave(stageDataFromItems(items, sinSerial));
    }
    else if (stageId === 3) onSave({ factura });
    else {
      const guia = modo === "guia";
      onSave({ ...data, modo, transportadora: guia ? transportadora || null : null, guiaNumero: guia ? guiaNumero.trim() || null : null,
        guiaFilePath: guia ? guiaFilePath : null, observacion: modo === "domicilio" ? observacion.trim() || null : null,
        destino: guia && destino?.dptoCod ? { ...destino, ciudad: (destino.ciudad || "").trim(), otraCiudad: destino.mpioCod === "otro" } : null,
        flete: guia && String(flete ?? "") !== "" ? Number(flete) : null, contraentrega: guia ? contraentrega : false });
    }
  }

  // Mismas reglas que al finalizar la etapa
  const guia = modo === "guia";
  const hasItem = items.some((i) => i.serial.trim());
  const incompleteRow = firstIncompleteRow(items);
  const missing = stageId === 1 ? (!cliente.trim() ? "Escribe el nombre del cliente." : data?.separado && !separadoLimite ? "Pon la fecha límite del separado." : !origen ? "Selecciona el origen de la venta." : !pdfFiles.length ? "El PDF del pedido es obligatorio." : null)
    : stageId === 2 ? (sinSerial ? null : incompleteRow ? `Completa la referencia y el serial de la fila ${incompleteRow}.` : !hasItem ? "Registra al menos un artículo, o marca que el pedido no lleva seriales." : null)
    : stageId === 3 ? (!factura.trim() ? "Escribe el número de factura." : null)
    : guia ? (!transportadora ? "Selecciona la transportadora." : !guiaFilePath ? "La foto o PDF de la guía es obligatoria."
      : !isDestinationComplete(destino) ? "Completa el departamento y la ciudad de destino." : String(flete ?? "") === "" ? "Escribe el valor del flete." : null)
    : null;

  return (
    <div className="space-y-3">
      {stageId === 1 && (
        <div>
          <label className="label" htmlFor="cliente-edit">Cliente <span className="text-crit">*</span></label>
          <input id="cliente-edit" value={cliente} onChange={(e) => setCliente(e.target.value)} className="field" autoComplete="off" />
        </div>
      )}
      {stageId === 1 && <OriginSelect value={origen} onChange={setOrigen} origins={origins} />}
      {stageId === 1 && data?.preventa && <p className="text-[12.5px] text-ink2">Pedido de preventa (no se puede cambiar después de finalizar Ingreso).</p>}
      {stageId === 1 && data?.separado && (
        <div>
          <label className="label" htmlFor="separado-limite-edit">Fecha límite del separado <span className="text-crit">*</span></label>
          <input id="separado-limite-edit" type="date" value={separadoLimite} onChange={(e) => setSeparadoLimite(e.target.value)} className="field sm:w-56 num" />
          <p className="text-[12.5px] text-ink2 mt-1.5">Si el cliente pide más plazo, cámbiala aquí; el cambio queda en la auditoría.</p>
        </div>
      )}
      {stageId === 1 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <MultiPdfUploader orderId={orderId} required files={pdfFiles} onChange={setPdfFiles} currentUser={currentUser}
            onRemove={(f) => setPdfFiles((list) => list.filter((x) => x.path !== f.path))}
            removeConfirm="¿Quitar este PDF? Se eliminará del almacenamiento cuando guardes la nueva versión." />
          <PdfUploader orderId={orderId} kind="rut" label="RUT (opcional)" uploadedPath={rutPath} onUploaded={setRutPath}
            onRemove={() => setRutPath(null)}
            removeConfirm="¿Quitar el RUT? Se eliminará del almacenamiento cuando guardes la nueva versión." />
        </div>
      )}
      {stageId === 1 && data?.rutPath && !rutPath && <p className="text-[12.5px] text-warn">El RUT se eliminará del almacenamiento al guardar la nueva versión.</p>}
      {stageId === 1 && orderPdfs(data).some((f) => !pdfFiles.some((x) => x.path === f.path)) && <p className="text-[12.5px] text-warn">Los PDF quitados se eliminarán del almacenamiento al guardar la nueva versión.</p>}
      {stageId === 1 && <ObservationField id="observaciones-edit" label="Observaciones" optional value={observaciones} onChange={setObservaciones}
        placeholder="Cualquier dato del pedido que el equipo deba saber" />}
      {stageId === 2 && <SerialListEditor items={items} setItems={setItems} disabled={sinSerial} />}
      {stageId === 2 && <SwitchRow label="Este pedido no lleva seriales" checked={sinSerial} onChange={setSinSerial} />}
      {stageId === 3 && (
        <div>
          <label className="label" htmlFor="factura-edit">Número de factura</label>
          <input id="factura-edit" value={factura} onChange={(e) => setFactura(e.target.value)} className="field" />
        </div>
      )}
      {stageId === 4 && (
        <div className="space-y-3">
          <DeliveryModePicker value={modo} onChange={setModo} />
          {modo === "guia" && (
            <>
              <CarrierSelect value={transportadora} onChange={setTransportadora} carriers={carriers} />
              <div>
                <label className="label" htmlFor="guia-edit">Número de guía</label>
                <input id="guia-edit" value={guiaNumero} onChange={(e) => setGuiaNumero(e.target.value)} className="field" />
              </div>
              <GuideUploader orderId={orderId} label="Foto o PDF de la guía" required uploadedPath={guiaFilePath} onUploaded={setGuiaFilePath} />
              <DestinationFields idPrefix="destino-edit" value={destino} onChange={setDestino} />
              <FreightField id="flete-edit" value={flete} onChange={setFlete} />
              <SwitchRow label="Pago contra entrega" checked={contraentrega} onChange={setContraentrega} tone="info" />
            </>
          )}
          {modo === "domicilio" && <ObservationField id="observacion-edit" value={observacion} onChange={setObservacion} />}
        </div>
      )}
      {missing
        ? <p className="flex items-start gap-1.5 text-[13px] font-medium text-crit"><AlertCircle size={15} className="flex-none mt-px text-critBar" />{missing}</p>
        : <p className="text-[12.5px] text-ink2">Los datos actuales se conservan como versión anterior en el historial y el cambio queda en la auditoría.</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={save} busy={busy} disabled={!!missing}>Guardar nueva versión</Button>
        <Button onClick={onCancel}>Cancelar</Button>
      </div>
    </div>
  );
}
