import React, { useEffect, useState } from "react";
import { CreditCard, ShieldCheck } from "lucide-react";
import { uploadPaymentProof, TOO_LARGE_MESSAGE } from "../../services/storage";
import { fmtShort, shortUser } from "../../utils/format";
import Badge from "../ui/Badge";
import Banner from "../ui/Banner";
import Button from "../ui/Button";
import FileSlot from "../documents/FileSlot";
import SwitchRow from "../ui/SwitchRow";
import CatalogSelect from "./CatalogSelect";

// Código de autorización (tarjetas): se guarda al salir del campo o con Enter; cada cambio va a la auditoría.
function AuthCodeField({ orderId, value, onSave, readOnly }) {
  const [code, setCode] = useState(value || "");
  const [busy, setBusy] = useState(false);
  useEffect(() => setCode(value || ""), [value]);
  const dirty = code.trim() !== (value || "");

  async function save() {
    if (!dirty || busy) return;
    setBusy(true);
    const ok = await onSave(code);
    setBusy(false);
    if (ok === false) setCode(value || "");
  }

  return (
    <div>
      <label className="label" htmlFor={`auth-code-${orderId}`}>Código de autorización</label>
      <div className="flex gap-2">
        <input id={`auth-code-${orderId}`} value={code} onChange={(e) => setCode(e.target.value)} onBlur={save}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }}
          placeholder="Ej: 482913" autoComplete="off" inputMode="text" disabled={readOnly || busy} className="field flex-1 num" />
        {dirty && !readOnly && <Button onClick={save} busy={busy}>Guardar</Button>}
      </div>
      {!value && !dirty && <p className="text-[12.5px] text-warn mt-1.5">Falta el código de autorización del datáfono.</p>}
    </div>
  );
}

// Pago del pedido: forma de pago, confirmación y comprobante. Se puede registrar en cualquier etapa;
// cada cambio queda en la auditoría. Las reglas dependen de la forma de pago (Administración → Formas de pago):
// - requiere confirmación (ej. Transferencia): queda "sin confirmar" y no deja facturar hasta que alguien la confirme.
// - pide código de autorización (ej. tarjetas): muestra el campo del código.
export default function PaymentPanel({ order, paymentMethods, onSetPaymentMethod, onSetAuthCode, onSetPaid, onSetProof, readOnly, embedded, confirmOnly }) {
  const payment = order.payment || {};
  const [busy, setBusy] = useState(false);
  const [savingMethod, setSavingMethod] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const needsConfirmation = !!(payment.method && payment.requiresConfirmation);

  async function setPaid(checked) {
    setBusy(true);
    await onSetPaid(checked);
    setBusy(false);
  }

  async function changeMethod(method) {
    setSavingMethod(true);
    await onSetPaymentMethod(method);
    setSavingMethod(false);
  }

  async function handleFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true); setError("");
    const { path, error: err } = await uploadPaymentProof(order.id, file);
    if (err) { setUploading(false); setError(err.code === "too_large" ? TOO_LARGE_MESSAGE : "No se pudo subir el comprobante. Revisa tu conexión e inténtalo de nuevo."); return; }
    await onSetProof(path);
    setUploading(false);
  }

  const badge = payment.paid
    ? <Badge tone="success">{needsConfirmation ? "Confirmado" : "Pagado"}</Badge>
    : needsConfirmation ? <Badge tone="warning">Sin confirmar</Badge> : <Badge tone="neutral">Pendiente</Badge>;

  return (
    <div className={embedded ? "space-y-3" : "card p-4 space-y-3"}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold"><CreditCard size={16} className="text-ink2" /> Pago</h3>
        {badge}
      </div>

      {onSetPaymentMethod && !(readOnly && !payment.method) && (
        <CatalogSelect id={`forma-pago-${order.id}`} label="Forma de pago" placeholder="Sin definir" required={false}
          value={payment.method || ""} onChange={changeMethod} items={paymentMethods} disabled={savingMethod || readOnly || confirmOnly}
          missing="No se pudieron cargar las formas de pago."
          empty="Aún no hay formas de pago configuradas. Un administrador puede agregarlas en Administración → Formas de pago." />
      )}

      {payment.method && payment.requiresAuthCode && onSetAuthCode && (
        <AuthCodeField orderId={order.id} value={payment.authCode} onSave={onSetAuthCode} readOnly={readOnly || confirmOnly} />
      )}

      {needsConfirmation ? (
        payment.paid ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] flex items-center gap-1.5"><ShieldCheck size={15} className="text-ok flex-none" />
              <span>Pago confirmado por <b className="font-semibold">{shortUser(payment.paidBy)}</b> <span className="text-ink2 num">· {fmtShort(payment.paidAt)}</span></span>
            </p>
            {!readOnly && <Button size="sm" onClick={() => setPaid(false)} busy={busy}>Quitar confirmación</Button>}
          </div>
        ) : (
          <Banner tone="warning" action={!readOnly && <Button size="sm" variant="primary" icon={ShieldCheck} onClick={() => setPaid(true)} busy={busy}>Confirmar pago</Button>}>
            <b className="font-semibold">Pago por {payment.method} sin confirmar.</b> No se podrá facturar hasta que alguien verifique que el dinero llegó y lo confirme.
          </Banner>
        )
      ) : (
        <>
          <SwitchRow label="El pedido ya está pagado" checked={payment.paid} onChange={setPaid} disabled={busy || readOnly} tone="ok" />
          {payment.paid && payment.paidBy && (
            <p className="text-[12.5px] text-ink2 -mt-1 num">Confirmado por {shortUser(payment.paidBy)} · {fmtShort(payment.paidAt)}</p>
          )}
        </>
      )}

      {(readOnly || confirmOnly) && !payment.proofPath ? null : (
        <FileSlot label="Comprobante de pago" hint="Foto o PDF (opcional)" accept="application/pdf,image/*"
          uploadedPath={payment.proofPath} busy={uploading} error={error} onFile={readOnly || confirmOnly ? undefined : handleFile}
          onRemove={readOnly || confirmOnly ? undefined : () => onSetProof(null)} />
      )}
      {!embedded && <p className="text-[12.5px] text-ink2">Opcional: puede confirmarse en cualquier etapa.</p>}
    </div>
  );
}
