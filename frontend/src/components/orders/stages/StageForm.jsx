import React, { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Loader2, AlertCircle, Hand, Unlock } from "lucide-react";
import { fmtShort, shortUser } from "../../../utils/format";
import { emptyItem, itemsFromData, cleanItems, firstIncompleteRow, stageDataFromItems } from "../../../utils/items";
import { STAGES } from "../../../constants/stages";
import Button from "../../ui/Button";
import PdfUploader from "../../documents/PdfUploader";
import MultiPdfUploader from "../../documents/MultiPdfUploader";
import { orderPdfs, pdfData } from "../../../utils/orderFiles";
import { CUSTOMER_PENDING_MESSAGE } from "../../../utils/customers";
import { isSeparado, separadoInfo, todayCO, SEPARADO_UNPAID_MESSAGE } from "../../../utils/separado";
import { paymentSummary } from "../../../utils/payment";
import GuideUploader from "../../documents/GuideUploader";
import SerialListEditor from "./SerialListEditor";
import SwitchRow from "../../ui/SwitchRow";
import PaymentPanel from "../PaymentPanel";
import CatalogSelect from "../CatalogSelect";
import { DELIVERY_MODES } from "../../../constants/delivery";
import { CLAIM_STAGES, isMine } from "../../../utils/claim";
import Banner from "../../ui/Banner";
import DestinationFields, { FreightField, isDestinationComplete } from "./DestinationFields";
import { paymentPendingConfirmation, PENDING_CONFIRMATION_MESSAGE } from "../../../utils/payment";

// Selector de modo de entrega (radio accesible con apariencia de tarjeta)
export function DeliveryModePicker({ value, onChange }) {
  return (
    <div role="radiogroup" aria-label="Modo de entrega" className="grid grid-cols-1 sm:grid-cols-3 gap-2">
      {DELIVERY_MODES.map((o) => {
        const on = value === o.id;
        return (
          <button key={o.id} role="radio" aria-checked={on} onClick={() => onChange(o.id)}
            className={`h-12 sm:h-11 rounded-xl flex items-center gap-2 px-3 font-semibold transition-shadow ${on ? "bg-infoBg text-info shadow-[inset_0_0_0_2px_#005BD3]" : "bg-surface text-ink shadow-[inset_0_0_0_1px_#E3E3E3] hover:bg-surface2"}`}>
            <o.icon size={17} /> {o.label}
          </button>
        );
      })}
    </div>
  );
}

// Tomar / liberar el pedido: evita que dos personas registren datos a la vez y muestra quién lo tiene
function ClaimBar({ claim, mine, isAdmin, onClaim }) {
  const [busy, setBusy] = useState(false);
  async function run(take) { setBusy(true); try { await onClaim(take); } finally { setBusy(false); } }
  if (!claim) return (
    <div className="mb-4">
      <Banner tone="info" action={<Button size="sm" variant="primary" icon={Hand} busy={busy} onClick={() => run(true)} className="mt-1.5">Tomar pedido</Button>}>
        <b className="font-semibold">Nadie está facturando este pedido.</b> Tómalo para registrar la factura; mientras lo tengas, nadie más podrá hacerlo.
      </Banner>
    </div>
  );
  if (mine) return (
    <div className="mb-4">
      <Banner tone="info" action={<Button size="sm" icon={Unlock} busy={busy} onClick={() => run(false)} className="mt-1.5">Liberar</Button>}>
        <b className="font-semibold">Lo tienes tomado tú</b> desde {fmtShort(claim.at)}. Los demás ven que lo estás facturando. Si no puedes terminar, libéralo para que lo tome otra persona.
      </Banner>
    </div>
  );
  return (
    <div className="mb-4">
      <Banner tone="warning" action={isAdmin && <Button size="sm" icon={Unlock} busy={busy} onClick={() => run(false)} className="mt-1.5">Liberar (admin)</Button>}>
        <b className="font-semibold">Tomado por {shortUser(claim.by)}</b> desde {fmtShort(claim.at)}. Solo esa persona puede facturarlo; si no puede terminar, debe liberarlo{isAdmin ? " (o puedes liberarlo tú como administrador)" : ""}.
      </Banner>
    </div>
  );
}

// Campo de observaciones (opcional): entrega a domicilio y observaciones del Ingreso
export function ObservationField({ id = "observacion", value, onChange, label = "Observación general", optional = false,
  placeholder = "Ej: dirección, quién recibe, horario o indicaciones para el domiciliario" }) {
  return (
    <div>
      <label className="label" htmlFor={id}>{label}{optional && <span className="text-ink3 font-normal"> (opcional)</span>}</label>
      <textarea id={id} value={value} onChange={(e) => onChange(e.target.value)} rows={3}
        placeholder={placeholder}
        className="field h-auto py-2.5 resize-y min-h-[84px]" />
    </div>
  );
}

// Barra de acción: fija abajo en el celular (al alcance del pulgar), normal en escritorio
// missing: lo que falta para poder finalizar (rojo, con ícono). note: aviso informativo (gris).
function ActionBar({ children, missing, note }) {
  return (
    <div className="sticky bottom-0 z-10 -mx-4 px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] bg-surface border-t border-line2 sm:static sm:mx-0 sm:px-0 sm:pb-0 sm:border-0 sm:bg-transparent mt-5">
      {children}
      <div aria-live="polite">
        {missing
          ? <p className="flex items-start gap-1.5 mt-2 text-[13px] font-medium text-crit"><AlertCircle size={15} className="flex-none mt-px text-critBar" />{missing}</p>
          : note && <p className="text-[12.5px] text-ink2 mt-2">{note}</p>}
      </div>
    </div>
  );
}

// Origen de la venta (Etapa 1). Opciones en Configuración → Orígenes de venta.
export function OriginSelect({ value, onChange, origins }) {
  return <CatalogSelect id="origen" label="Origen de la venta" placeholder="Selecciona de dónde viene la venta" value={value} onChange={onChange} items={origins}
    missing="No se pudieron cargar los orígenes de venta." empty="Aún no hay orígenes configurados. Un administrador puede agregarlos en Administración → Orígenes de venta." />;
}

// Transportadora (Etapa 4, envío con guía). Opciones en Configuración → Transportadoras.
export function CarrierSelect({ value, onChange, carriers }) {
  return <CatalogSelect id="transportadora" label="Transportadora" placeholder="Selecciona la transportadora" value={value} onChange={onChange} items={carriers}
    missing="No se pudieron cargar las transportadoras." empty="Aún no hay transportadoras configuradas. Un administrador puede agregarlas en Administración → Transportadoras." />;
}

// Estado del guardado automático del borrador
function DraftStatus({ status, savedAt, onRetry }) {
  if (status === "saving") return <p className="flex items-center gap-1.5 text-[12.5px] text-ink2" role="status"><Loader2 size={13} className="animate-spin" /> Guardando…</p>;
  if (status === "error") return (
    <p className="flex items-center gap-2 text-[12.5px] text-crit" role="alert">
      <AlertCircle size={13} /> No se pudo guardar el borrador.
      <Button size="sm" onClick={onRetry}>Reintentar</Button>
    </p>
  );
  if (savedAt) return <p className="flex items-center gap-1.5 text-[12.5px] text-ink2" role="status"><Check size={13} className="text-okBar" /> Borrador guardado · {fmtShort(savedAt)}</p>;
  return <p className="text-[12.5px] text-ink2">Lo que captures se guarda automáticamente hasta que finalices la etapa.</p>;
}

const DRAFT_DELAY_MS = 700;

// "Recogido, pendiente de guía": se guarda al instante y queda en la auditoría (el SLA sigue contando)
function PickupToggle({ pickup, transportadora, onSetPickup }) {
  const [busy, setBusy] = useState(false);
  const pending = !!pickup?.awaitingGuide;
  return (
    <SwitchRow label="Recogido, pendiente de guía" checked={pending} disabled={busy || (!pending && !transportadora)}
      onChange={async (v) => { setBusy(true); await onSetPickup(v, transportadora); setBusy(false); }}
      description={pending
        ? `Recogido por ${pickup.transportadora} · marcado por ${shortUser(pickup.by)} el ${fmtShort(pickup.at)}. Carga la guía cuando llegue para cerrar el pedido.`
        : transportadora ? "Márcalo si la transportadora ya se llevó el pedido y enviará la guía después." : "Selecciona primero la transportadora."} />
  );
}

export default function StageForm({ order, orderId, stageId, onFinalize, origins, carriers, paymentMethods, paymentActions, onClaim, currentUser, isAdmin, onChangeProofs, onSetPickup, onSaveDraft, onRemoveRut, onRemovePdf, customerPending }) {
  // El formulario arranca con el borrador guardado (si alguien ya había empezado esta etapa)
  const d = order?.stages?.[stageId]?.draft || {};
  const [origen, setOrigen] = useState(d.origen ?? "");
  const [preventa, setPreventa] = useState(!!d.preventa);
  const [separado, setSeparado] = useState(!!d.separado);
  const [separadoLimite, setSeparadoLimite] = useState(d.separadoLimite ?? "");
  const [pdfFiles, setPdfFiles] = useState(() => orderPdfs(d));
  const [rutPath, setRutPath] = useState(d.rutPath ?? null);
  const [observaciones, setObservaciones] = useState(d.observaciones ?? "");
  const [items, setItems] = useState(() => { const it = itemsFromData(d); return it.length ? it : [emptyItem()]; });
  const [sinSerial, setSinSerial] = useState(!!d.sinSerial);
  const [factura, setFactura] = useState(d.factura ?? "");
  const [modoEntrega, setModoEntrega] = useState(d.modoEntrega ?? "guia");
  const [transportadora, setTransportadora] = useState(d.transportadora ?? "");
  const [guiaNumero, setGuiaNumero] = useState(d.guiaNumero ?? "");
  const [guiaFilePath, setGuiaFilePath] = useState(d.guiaFilePath ?? null);
  const [observacion, setObservacion] = useState(d.observacion ?? "");
  const [destino, setDestino] = useState(d.destino ?? null);
  const [flete, setFlete] = useState(d.flete ?? "");
  const [contraentrega, setContraentrega] = useState(!!d.contraentrega);
  const [busy, setBusy] = useState(false);
  const [draftStatus, setDraftStatus] = useState("idle"); // idle | saving | saved | error
  const [savedAt, setSavedAt] = useState(d.savedAt ?? null);

  // ---- guardado automático ----
  const draft = stageId === 1 ? { origen, preventa, separado, separadoLimite: separado ? separadoLimite : "", ...pdfData(pdfFiles), rutPath, observaciones }
    : stageId === 2 ? { items, sinSerial }
    : stageId === 3 ? { factura }
    : { modoEntrega, transportadora, guiaNumero, guiaFilePath, observacion, destino, flete, contraentrega };
  const draftKey = JSON.stringify(draft);
  const lastSaved = useRef(draftKey); // en el primer render el formulario es igual a lo guardado
  const pending = useRef(null);
  const finalized = useRef(false);

  async function persist(key) {
    if (!onSaveDraft || finalized.current || key === lastSaved.current) return;
    setDraftStatus("saving");
    const { error } = await onSaveDraft(stageId, JSON.parse(key));
    if (error) { setDraftStatus("error"); return; }
    lastSaved.current = key;
    setDraftStatus("saved");
    setSavedAt(new Date().toISOString());
  }

  useEffect(() => {
    if (draftKey === lastSaved.current) return;
    clearTimeout(pending.current?.timer);
    const timer = setTimeout(() => { pending.current = null; persist(draftKey); }, DRAFT_DELAY_MS);
    pending.current = { timer, key: draftKey };
    return () => clearTimeout(timer);
  }, [draftKey]);

  // Pedido tomado (Facturación): solo quien lo tomó registra datos y finaliza
  const claimable = CLAIM_STAGES.includes(stageId) && !!onClaim;
  const claim = claimable ? order?.stages?.[stageId]?.claim || null : null;
  const mine = isMine(claim, currentUser);
  const canEdit = !claimable || mine;
  // quien no lo tiene ve en vivo lo que va escribiendo quien lo tomó (sin guardar borrador propio)
  const liveFactura = order?.stages?.[3]?.draft?.factura ?? "";
  useEffect(() => {
    if (stageId !== 3 || canEdit) return;
    setFactura(liveFactura);
    lastSaved.current = JSON.stringify({ factura: liveFactura });
  }, [stageId, canEdit, liveFactura]);

  // si se sale de la pantalla con un cambio sin guardar, se guarda en ese momento
  useEffect(() => () => { if (pending.current) persist(pending.current.key); }, []);
  const hasItem = items.some((i) => i.serial.trim());
  const incompleteRow = firstIncompleteRow(items);
  const next = STAGES[stageId]; // etapa siguiente (undefined en la 4)

  async function finalize(data) {
    setBusy(true);
    clearTimeout(pending.current?.timer);
    pending.current = null;
    finalized.current = true; // no volver a guardar borrador sobre una etapa ya finalizada
    try { await onFinalize(data); } finally { setBusy(false); }
  }

  const status = <DraftStatus status={draftStatus} savedAt={savedAt} onRetry={() => persist(draftKey)} />;

  const finishLabel = next ? <>Finalizar {STAGES[stageId - 1].short.toLowerCase()} <ArrowRight size={17} /> {next.short}</> : "Confirmar entrega y cerrar pedido";
  const finishBtn = (disabled, data) => (
    <Button variant="primary" size="lg" className="w-full sm:w-auto" disabled={disabled} busy={busy} onClick={() => finalize(data())}>{finishLabel}</Button>
  );

  if (stageId === 1) {
    return (
      <div className="space-y-4">
        {status}
        <OriginSelect value={origen} onChange={setOrigen} origins={origins} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <MultiPdfUploader orderId={orderId} required files={pdfFiles} onChange={setPdfFiles} currentUser={currentUser}
            onRemove={onRemovePdf && (async (f) => { if (await onRemovePdf(f)) setPdfFiles((list) => list.filter((x) => x.path !== f.path)); })}
            removeConfirm="¿Quitar este PDF? El archivo se elimina del almacenamiento y queda registrado en la auditoría." />
          <PdfUploader orderId={orderId} kind="rut" label="RUT (opcional)" uploadedPath={rutPath} onUploaded={setRutPath}
            onRemove={onRemoveRut && (async () => { if (await onRemoveRut()) setRutPath(null); })}
            removeConfirm="¿Quitar el RUT? El archivo se elimina del almacenamiento y queda registrado en la auditoría." />
        </div>
        <SwitchRow label="Es una preventa" checked={preventa} onChange={setPreventa} tone="info"
          description={preventa ? "Al finalizar Ingreso, el pedido queda en espera de mercancía: Bodega y su SLA arrancan cuando marques que llegó." : "Los productos aún no están en bodega."} />
        <SwitchRow label="Es un separado (el cliente paga con abonos)" checked={separado} tone="info"
          onChange={(v) => { setSeparado(v); if (v && !separadoLimite) setSeparadoLimite(todayCO(Date.now() + 30 * 86400000)); }}
          description={separado ? "Avanza hasta Facturación; después espera en stand by (sin contar SLA) hasta que el cliente termine de pagar. Escribe el valor del pedido y registra cada abono en el panel de Pago." : "El cliente separa el producto y lo va pagando por partes."} />
        {separado && (
          <div>
            <label className="label" htmlFor="separado-limite">Fecha límite para terminar de pagar <span className="text-crit">*</span></label>
            <input id="separado-limite" type="date" value={separadoLimite} min={todayCO()} onChange={(e) => setSeparadoLimite(e.target.value)} className="field sm:w-56 num" />
            <p className="text-[12.5px] text-ink2 mt-1.5">El sistema avisa cuando esté por vencer o vencida.</p>
          </div>
        )}
        {order && paymentActions && (
          <div className="pt-4 border-t border-line2">
            <PaymentPanel order={order} paymentMethods={paymentMethods} actions={paymentActions} onChangeProofs={onChangeProofs} embedded separado={separado} />
          </div>
        )}
        <div className="pt-4 border-t border-line2">
          <ObservationField id="observaciones-ingreso" label="Observaciones" optional value={observaciones} onChange={setObservaciones}
            placeholder="Cualquier dato del pedido que el equipo deba saber" />
        </div>
        <ActionBar missing={!origen ? "Selecciona el origen de la venta para continuar." : !pdfFiles.length ? "Sube el PDF del pedido para continuar."
          : separado && !separadoLimite ? "Pon la fecha límite del separado para continuar."
          : separado && !paymentSummary(order?.payment).total ? "Es un separado: escribe el valor del pedido en el panel de Pago para continuar." : null}
          note={preventa ? "Al finalizar, el pedido quedará en stand by hasta que llegue la mercancía." : null}>
          {finishBtn(!pdfFiles.length || !origen || (separado && (!separadoLimite || !paymentSummary(order?.payment).total)), () => ({ ...pdfData(pdfFiles), rutPath: rutPath || null, origen, preventa,
            ...(separado ? { separado: true, separadoLimite } : {}), observaciones: observaciones.trim() || null }))}
        </ActionBar>
      </div>
    );
  }
  if (stageId === 2) {
    const count = cleanItems(items).filter((i) => i.serial).length;
    return (
      <div>
        <div className="mb-3">{status}</div>
        <p className="label">Artículos{count ? ` · ${count} registrado${count > 1 ? "s" : ""}` : ""}</p>
        <SerialListEditor items={items} setItems={setItems} disabled={sinSerial} />
        <div className="mt-4"><SwitchRow label="Este pedido no lleva seriales" checked={sinSerial} onChange={setSinSerial} /></div>
        <ActionBar missing={sinSerial ? null : incompleteRow ? `Completa la referencia y el serial de la fila ${incompleteRow}.` : !hasItem ? "Registra al menos un artículo (referencia y serial), o marca que el pedido no lleva seriales." : null}>
          {finishBtn(!sinSerial && (!hasItem || incompleteRow > 0), () => stageDataFromItems(items, sinSerial))}
        </ActionBar>
      </div>
    );
  }
  if (stageId === 3) {
    const pendingPayment = paymentPendingConfirmation(order);
    const missing = !canEdit ? (claim ? `Lo tiene tomado ${shortUser(claim.by)}: solo esa persona puede facturarlo.` : "Toma el pedido para registrar la factura.")
      : pendingPayment ? PENDING_CONFIRMATION_MESSAGE
      : customerPending ? CUSTOMER_PENDING_MESSAGE
      : !factura.trim() ? "Escribe el número de factura para continuar." : null;
    return (
      <div>
        {claimable && <ClaimBar claim={claim} mine={mine} isAdmin={isAdmin} onClaim={onClaim} />}
        {canEdit && <div className="mb-3">{status}</div>}
        <label className="label" htmlFor="factura">Número de factura</label>
        <input id="factura" value={factura} onChange={(e) => setFactura(e.target.value)} placeholder="Ej: FE-2026-9041" className="field"
          disabled={!canEdit} title={!canEdit ? "Toma el pedido para escribir la factura" : undefined} />
        <ActionBar missing={missing}>
          {finishBtn(!canEdit || !factura.trim() || pendingPayment || customerPending, () => ({ factura: factura.trim() }))}
        </ActionBar>
      </div>
    );
  }
  const isGuide = modoEntrega === "guia";
  const missingCarrier = isGuide && !transportadora;
  const missingGuide = isGuide && !guiaFilePath; // la foto o PDF de la guía es obligatoria; el número es opcional
  const missingDestination = isGuide && !isDestinationComplete(destino);
  const missingFreight = isGuide && String(flete ?? "") === "";
  const pickup = order?.stages?.[4]?.pickup;
  const separadoUnpaid = isSeparado(order) && !paymentSummary(order?.payment).paid;
  return (
    <div className="space-y-4">
      {status}
      <DeliveryModePicker value={modoEntrega} onChange={setModoEntrega} />
      {isGuide && (
        <div className="space-y-3">
          <CarrierSelect value={transportadora} onChange={setTransportadora} carriers={carriers} />
          {onSetPickup && <PickupToggle pickup={pickup} transportadora={transportadora} onSetPickup={onSetPickup} />}
          <div>
            <label className="label" htmlFor="guia">Número de guía <span className="text-ink3 font-normal">(opcional)</span></label>
            <input id="guia" value={guiaNumero} onChange={(e) => setGuiaNumero(e.target.value)} placeholder="Ej: 700012345678" className="field" />
          </div>
          <GuideUploader orderId={orderId} label="Foto o PDF de la guía" required uploadedPath={guiaFilePath} onUploaded={setGuiaFilePath} />
          <DestinationFields value={destino} onChange={setDestino} />
          <FreightField value={flete} onChange={setFlete} />
          <SwitchRow label="Pago contra entrega" checked={contraentrega} onChange={setContraentrega} tone="info"
            description={contraentrega ? "La transportadora cobra el pedido al cliente cuando lo entrega." : "Márcalo si el cliente paga al recibir el pedido."} />
        </div>
      )}
      {modoEntrega === "domicilio" && <ObservationField value={observacion} onChange={setObservacion} />}
      <ActionBar missing={missingCarrier ? "Selecciona la transportadora para cerrar el pedido." : missingGuide ? (pickup?.awaitingGuide ? "Guía pendiente: cuando llegue, sube la foto o PDF de la guía para cerrar el pedido." : "Sube la foto o PDF de la guía para cerrar el pedido.")
        : missingDestination ? (destino?.mpioCod === "otro" ? "Escribe el nombre del lugar de destino para cerrar el pedido." : "Selecciona el departamento y la ciudad de destino para cerrar el pedido.")
        : missingFreight ? "Escribe el valor del flete para cerrar el pedido."
        : separadoUnpaid ? SEPARADO_UNPAID_MESSAGE : null}>
        {finishBtn(missingCarrier || missingGuide || missingDestination || missingFreight || separadoUnpaid, () => ({ modo: modoEntrega, transportadora: isGuide ? transportadora : null, guiaNumero: isGuide ? guiaNumero.trim() || null : null, guiaFilePath: isGuide ? guiaFilePath : null,
          destino: isGuide ? { ...destino, ciudad: destino.ciudad.trim(), otraCiudad: destino.mpioCod === "otro" } : null,
          flete: isGuide ? Number(flete) : null,
          contraentrega: isGuide ? contraentrega : false,
          observacion: modoEntrega === "domicilio" ? observacion.trim() || null : null,
          ...(isGuide && pickup?.at ? { recogidoSinGuia: { at: pickup.at, by: pickup.by, transportadora: pickup.transportadora } } : {}) }))}
      </ActionBar>
    </div>
  );
}
