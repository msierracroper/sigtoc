import React, { useEffect, useState } from "react";
import { CreditCard, ShieldCheck, FileCheck2, ExternalLink, Trash2, Plus, Loader2 } from "lucide-react";
import { uploadPaymentProof, openDocument, TOO_LARGE_MESSAGE } from "../../services/storage";
import { paymentProofs } from "../../utils/payment";
import { fmtShort, shortUser } from "../../utils/format";
import Badge from "../ui/Badge";
import Banner from "../ui/Banner";
import Button from "../ui/Button";
import { FilePickButton } from "../documents/FileSlot";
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

// Comprobantes de pago: pueden ser varios (ej. dos transferencias de bancos distintos).
// Se pueden elegir varios archivos a la vez; cada uno se sube y queda en la auditoría.
function ProofsList({ order, onChangeProofs, readOnly }) {
  const proofs = paymentProofs(order.payment);
  const [uploading, setUploading] = useState(""); // "2 de 3" mientras sube
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(null);

  async function handleFiles(e) {
    const files = [...(e.target.files || [])];
    e.target.value = "";
    if (!files.length) return;
    setError("");
    let failed = 0;
    let message = "";
    for (let i = 0; i < files.length; i++) {
      setUploading(files.length > 1 ? `${i + 1} de ${files.length}` : "1");
      const { path, error: err } = await uploadPaymentProof(order.id, files[i]);
      if (err) { failed++; if (err.code === "too_large") message = `${files[i].name}: ${TOO_LARGE_MESSAGE}`; continue; }
      const ok = await onChangeProofs({ add: true, path, name: files[i].name });
      if (!ok) failed++;
    }
    setUploading("");
    if (message) setError(message);
    else if (failed) setError(failed === files.length ? "No se pudo subir el comprobante. Revisa tu conexión e inténtalo de nuevo." : `${failed} de ${files.length} comprobantes no se pudieron subir. Inténtalo de nuevo con esos.`);
  }

  async function remove(p) {
    setRemoving(p.path);
    await onChangeProofs({ add: false, path: p.path, name: p.name });
    setRemoving(null);
  }

  if (readOnly && proofs.length === 0) return null;
  return (
    <div className={`rounded-xl p-3 ${proofs.length ? "bg-okBg/40 shadow-[inset_0_0_0_1px_#B7E4C9]" : "shadow-[inset_0_0_0_1px_#E3E3E3]"}`}>
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold text-[14px] sm:text-[13.5px]">Comprobantes de pago {proofs.length > 0 && <span className="text-ink2 font-normal num">({proofs.length})</span>}</p>
        {!proofs.length && <span className="text-[12.5px] text-ink2">Foto o PDF (opcional)</span>}
      </div>
      {proofs.length > 0 && (
        <ul className="mt-2 divide-y divide-line2">
          {proofs.map((p, i) => (
            <li key={p.path} className="py-2 flex items-center gap-2">
              <FileCheck2 size={16} className="text-ok flex-none" />
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] truncate" title={p.name || undefined}>{p.name || `Comprobante ${i + 1}`}</p>
                {(p.by || p.at) && <p className="text-[12px] text-ink2 num truncate">{[p.by && shortUser(p.by), p.at && fmtShort(p.at)].filter(Boolean).join(" · ")}</p>}
              </div>
              <Button size="sm" icon={ExternalLink} onClick={() => openDocument(p.path)} aria-label={`Ver ${p.name || `comprobante ${i + 1}`}`}>Ver</Button>
              {!readOnly && <Button size="sm" iconOnly icon={Trash2} busy={removing === p.path} onClick={() => remove(p)} aria-label={`Quitar ${p.name || `comprobante ${i + 1}`}`} />}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <FilePickButton accept="application/pdf,image/*" onFile={handleFiles} disabled={!!uploading} variant="secondary" icon={uploading ? Loader2 : Plus} multiple>
            {uploading ? (uploading === "1" ? "Subiendo…" : `Subiendo ${uploading}…`) : proofs.length ? "Agregar otro" : "Agregar comprobante"}
          </FilePickButton>
          {proofs.length === 0 && <span className="text-[12.5px] text-ink2">Puedes elegir varios a la vez.</span>}
        </div>
      )}
      {error && <p className="text-[12.5px] text-crit mt-1.5" role="alert">{error}</p>}
    </div>
  );
}

// Pago del pedido: forma de pago, confirmación y comprobante. Se puede registrar en cualquier etapa;
// cada cambio queda en la auditoría. Las reglas dependen de la forma de pago (Administración → Formas de pago):
// - requiere confirmación (ej. Transferencia): queda "sin confirmar" y no deja facturar hasta que alguien la confirme.
// - pide código de autorización (ej. tarjetas): muestra el campo del código.
export default function PaymentPanel({ order, paymentMethods, onSetPaymentMethod, onSetAuthCode, onSetPaid, onChangeProofs, readOnly, embedded, confirmOnly }) {
  const payment = order.payment || {};
  const [busy, setBusy] = useState(false);
  const [savingMethod, setSavingMethod] = useState(false);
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

      {onChangeProofs && <ProofsList order={order} onChangeProofs={onChangeProofs} readOnly={readOnly || confirmOnly} />}
      {!embedded && <p className="text-[12.5px] text-ink2">Opcional: puede confirmarse en cualquier etapa.</p>}
    </div>
  );
}
