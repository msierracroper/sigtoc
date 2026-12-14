import React, { useEffect, useState } from "react";
import { CreditCard, ShieldCheck, FileCheck2, ExternalLink, Trash2, Plus, Loader2, Pencil, Check, X } from "lucide-react";
import { uploadPaymentProof, openDocument, TOO_LARGE_MESSAGE } from "../../services/storage";
import { paymentProofs, paymentSummary, isLegacyPayment, lineNeedsConfirmation } from "../../utils/payment";
import { fmtShort, shortUser, fmtCOP } from "../../utils/format";
import Badge from "../ui/Badge";
import Banner from "../ui/Banner";
import Button from "../ui/Button";
import { FilePickButton } from "../documents/FileSlot";
import CatalogSelect from "./CatalogSelect";
import ConfirmRemove from "../ui/ConfirmRemove";
import { isSeparado, separadoInfo, deadlineText, fmtYmd } from "../../utils/separado";

// Campo de pesos: solo números, se muestra con separador de miles ("1.250.000"). value = texto con dígitos.
function MoneyInput({ id, value, onChange, disabled, placeholder = "Ej: 250.000", autoFocus, onKeyDown, onBlur, className = "" }) {
  const digits = String(value ?? "").replace(/\D/g, "");
  return (
    <div className={`relative ${className}`}>
      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-ink2 pointer-events-none">$</span>
      <input id={id} value={digits ? Number(digits).toLocaleString("es-CO") : ""} onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 11))}
        inputMode="numeric" autoComplete="off" placeholder={placeholder} disabled={disabled} autoFocus={autoFocus}
        onKeyDown={onKeyDown} onBlur={onBlur} className="field pl-7 num" />
    </div>
  );
}

// Valor total del pedido (obligatorio para finalizar Ingreso): se guarda al salir del campo o con Enter.
// Con él se calcula cuánto falta por pagar y se muestra en la lista de pedidos. No se puede dejar vacío.
function TotalField({ orderId, total, onSave, readOnly, separado }) {
  const [value, setValue] = useState(total ? String(total) : "");
  const [busy, setBusy] = useState(false);
  useEffect(() => setValue(total ? String(total) : ""), [total]);
  const dirty = (Number(value) || null) !== (total || null);

  async function save() {
    if (!dirty || busy) return;
    if (!Number(value) && total) { setValue(String(total)); return; } // obligatorio: no se borra, se corrige
    setBusy(true);
    const ok = await onSave(Number(value) || null);
    setBusy(false);
    if (ok === false) setValue(total ? String(total) : "");
  }

  if (readOnly) return total ? <p className="text-[13.5px]"><span className="text-ink2">Valor del pedido: </span><b className="font-semibold num">{fmtCOP(total)}</b></p> : null;
  return (
    <div>
      <label className="label" htmlFor={`total-${orderId}`}>Valor del pedido <span className="text-crit">*</span></label>
      <div className="flex gap-2">
        <MoneyInput id={`total-${orderId}`} value={value} onChange={setValue} disabled={busy} className="flex-1" placeholder="Ej: 1.250.000"
          onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }} />
        {dirty && <Button onClick={save} busy={busy}>Guardar</Button>}
      </div>
      {!total && !dirty && <p className="text-[12.5px] text-ink2 mt-1.5">{separado ? "Es un separado: con el valor total el sistema calcula el saldo después de cada abono." : "Obligatorio para finalizar Ingreso. Si el cliente paga con varios medios, el sistema irá indicando cuánto falta por pagar."}</p>}
    </div>
  );
}

// Una forma de pago registrada: método, monto, código (tarjetas) y confirmación (transferencias).
function PaymentLine({ line, onUpdate, onRemove, onConfirm, canEdit, canConfirm }) {
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState(String(line.amount || ""));
  const [code, setCode] = useState(line.authCode || "");
  const [busy, setBusy] = useState(null); // "save" | "remove" | "confirm"
  const [askRemove, setAskRemove] = useState(false);

  function startEdit() { setAmount(String(line.amount || "")); setCode(line.authCode || ""); setEditing(true); }
  async function run(kind, fn) { setBusy(kind); const ok = await fn(); setBusy(null); return ok; }
  async function save() {
    if (!(Number(amount) > 0)) return;
    const ok = await run("save", () => onUpdate(line.id, { amount: Number(amount), authCode: line.requiresAuthCode ? code : undefined }));
    if (ok !== false) setEditing(false);
  }
  const pending = lineNeedsConfirmation(line);
  const noAmount = !(Number(line.amount) > 0);

  if (editing) {
    return (
      <li className="py-2.5 space-y-2">
        <p className="text-[13.5px] font-semibold">{line.method}</p>
        <div className={`grid gap-2 ${line.requiresAuthCode ? "sm:grid-cols-2" : ""}`}>
          <div>
            <label className="label" htmlFor={`amt-${line.id}`}>Monto <span className="text-crit">*</span></label>
            <MoneyInput id={`amt-${line.id}`} value={amount} onChange={setAmount} autoFocus onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }} />
          </div>
          {line.requiresAuthCode && (
            <div>
              <label className="label" htmlFor={`code-${line.id}`}>Código de autorización</label>
              <input id={`code-${line.id}`} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Ej: 482913" autoComplete="off" className="field num" />
            </div>
          )}
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="primary" icon={Check} onClick={save} busy={busy === "save"} disabled={!(Number(amount) > 0)}>Guardar</Button>
          <Button size="sm" icon={X} onClick={() => setEditing(false)}>Cancelar</Button>
        </div>
      </li>
    );
  }

  return (
    <li className="py-2.5">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[14px] sm:text-[13.5px] flex flex-wrap items-baseline gap-x-2">
            <span className="font-semibold">{line.method}</span>
            {noAmount ? <span className="text-warn text-[12.5px]">Monto sin registrar</span> : <span className="num">{fmtCOP(line.amount)}</span>}
          </p>
          {line.addedAt && <p className="text-[12px] text-ink2 num">{fmtShort(line.addedAt)}{line.addedBy && ` · ${shortUser(line.addedBy)}`}</p>}
          {line.requiresAuthCode && (
            <p className={`text-[12.5px] num ${line.authCode ? "text-ink2" : "text-warn"}`}>{line.authCode ? `Código ${line.authCode}` : "Falta el código de autorización del datáfono"}</p>
          )}
          {line.requiresConfirmation && !pending && (
            <p className="text-[12.5px] text-ink2 flex items-center gap-1"><ShieldCheck size={13} className="text-ok flex-none" />
              <span>Confirmado por {shortUser(line.confirmedBy)}{line.confirmedAt && <span className="num"> · {fmtShort(line.confirmedAt)}</span>}</span></p>
          )}
        </div>
        {canEdit && (
          <div className="flex gap-1 flex-none">
            <Button size="sm" iconOnly icon={Pencil} onClick={startEdit} aria-label={`Corregir pago por ${line.method}`} />
            <Button size="sm" iconOnly icon={Trash2} busy={busy === "remove"} onClick={() => setAskRemove(true)} aria-label={`Quitar pago por ${line.method}`} />
          </div>
        )}
      </div>
      {askRemove && (
        <ConfirmRemove className="mt-2" message={`¿Quitar el pago por ${line.method}${noAmount ? "" : ` de ${fmtCOP(line.amount)}`}? Queda registrado en la auditoría.`}
          busy={busy === "remove"} onConfirm={async () => { await run("remove", () => onRemove(line.id)); setAskRemove(false); }} onCancel={() => setAskRemove(false)} />
      )}
      {line.requiresConfirmation && (pending ? (
        <div className="mt-2 rounded-lg bg-warnBg/60 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[13px]"><b className="font-semibold">Sin confirmar.</b> No se puede facturar hasta verificar que el dinero llegó.</span>
          {canConfirm && <Button size="sm" variant="primary" icon={ShieldCheck} onClick={() => run("confirm", () => onConfirm(line.id, true))} busy={busy === "confirm"}>Confirmar pago</Button>}
        </div>
      ) : canConfirm && (
        <button onClick={() => run("confirm", () => onConfirm(line.id, false))} disabled={!!busy} className="mt-1 text-[12.5px] text-link hover:underline">Quitar confirmación</button>
      ))}
    </li>
  );
}

// Formulario para agregar una forma de pago. El monto se propone con lo que falta por pagar.
function AddPaymentForm({ orderId, paymentMethods, suggested, onAdd, onCancel, first, separado }) {
  const [method, setMethod] = useState("");
  const [amount, setAmount] = useState(suggested ? String(suggested) : "");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const rules = (paymentMethods || []).find((m) => m.name === method);
  const valid = method && Number(amount) > 0;

  async function add() {
    if (!valid || busy) return;
    setBusy(true);
    const ok = await onAdd({ method, amount: Number(amount), authCode: code, rules: { requiresConfirmation: !!rules?.requires_confirmation, requiresAuthCode: !!rules?.requires_auth_code } });
    setBusy(false);
    if (ok !== false) { setMethod(""); setAmount(""); setCode(""); onCancel?.(); }
  }

  return (
    <div className="rounded-xl p-3 shadow-[inset_0_0_0_1px_#E3E3E3] space-y-2.5">
      {(!first || separado) && <p className="text-[13.5px] font-semibold">{separado ? "Registrar abono" : "Agregar forma de pago"}</p>}
      <div className="grid gap-2.5 sm:grid-cols-2">
        <CatalogSelect id={`nueva-forma-${orderId}`} label="Forma de pago" placeholder="Elige…" value={method} onChange={setMethod} items={paymentMethods}
          missing="No se pudieron cargar las formas de pago."
          empty="Aún no hay formas de pago configuradas. Un administrador puede agregarlas en Administración → Formas de pago." />
        <div>
          <label className="label" htmlFor={`nuevo-monto-${orderId}`}>Monto <span className="text-crit">*</span></label>
          <MoneyInput id={`nuevo-monto-${orderId}`} value={amount} onChange={setAmount} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
        </div>
      </div>
      {rules?.requires_auth_code && (
        <div>
          <label className="label" htmlFor={`nuevo-codigo-${orderId}`}>Código de autorización</label>
          <input id={`nuevo-codigo-${orderId}`} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Ej: 482913" autoComplete="off" className="field num" />
        </div>
      )}
      {rules?.requires_confirmation && <p className="text-[12.5px] text-warn">Quedará sin confirmar hasta que alguien verifique que el dinero llegó.</p>}
      <div className="flex gap-2">
        <Button size="sm" variant="primary" icon={Plus} onClick={add} busy={busy} disabled={!valid}>{separado ? "Registrar abono" : "Agregar pago"}</Button>
        {onCancel && <Button size="sm" onClick={onCancel}>Cancelar</Button>}
      </div>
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
  const [askRemove, setAskRemove] = useState(null); // path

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
            <li key={p.path} className="py-2">
              <div className="flex items-center gap-2">
              <FileCheck2 size={16} className="text-ok flex-none" />
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] truncate" title={p.name || undefined}>{p.name || `Comprobante ${i + 1}`}</p>
                {(p.by || p.at) && <p className="text-[12px] text-ink2 num truncate">{[p.by && shortUser(p.by), p.at && fmtShort(p.at)].filter(Boolean).join(" · ")}</p>}
              </div>
              <Button size="sm" icon={ExternalLink} onClick={() => openDocument(p.path)} aria-label={`Ver ${p.name || `comprobante ${i + 1}`}`}>Ver</Button>
              {!readOnly && <Button size="sm" iconOnly icon={Trash2} busy={removing === p.path} onClick={() => setAskRemove(p.path)} aria-label={`Quitar ${p.name || `comprobante ${i + 1}`}`} />}
              </div>
              {askRemove === p.path && <ConfirmRemove className="mt-2" message={`¿Quitar el comprobante “${p.name || `Comprobante ${i + 1}`}”? Queda registrado en la auditoría.`}
                busy={removing === p.path} onConfirm={async () => { await remove(p); setAskRemove(null); }} onCancel={() => setAskRemove(null)} />}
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

// Pago del pedido. Puede ser mixto: varias formas de pago, cada una con su monto (ej. efectivo + tarjeta + Addi).
// Se puede registrar en cualquier etapa y cada cambio queda en la auditoría. Las reglas dependen de la forma de pago
// (Administración → Formas de pago):
// - requiere confirmación (ej. Transferencia): queda "sin confirmar" y no deja facturar hasta que alguien la confirme.
// - pide código de autorización (ej. tarjetas): muestra el campo del código.
// Con el valor del pedido, avisa cuánto falta por pagar (no bloquea).
// confirmOnly: el rol solo puede confirmar pagos (facturador).
export default function PaymentPanel({ order, paymentMethods, actions, onChangeProofs, readOnly, embedded, confirmOnly, separado: separadoProp }) {
  const payment = order.payment || {};
  const sum = paymentSummary(payment);
  const separado = separadoProp ?? isSeparado(order);
  const sep = separado ? separadoInfo(order) : null;
  const legacy = isLegacyPayment(payment);
  const canEdit = !readOnly && !confirmOnly && !!actions;
  const canConfirm = !readOnly && !!actions;
  const [adding, setAdding] = useState(false);

  const badge = sum.paid ? <Badge tone="success">Pagado</Badge>
    : sum.pending.length ? <Badge tone="warning">Sin confirmar</Badge>
    : sum.missing ? <Badge tone="warning">{separado ? "Saldo" : "Faltan"} {fmtCOP(sum.missing)}</Badge>
    : <Badge tone="neutral">Pendiente</Badge>;

  const showForm = canEdit && (adding || sum.lines.length === 0);

  return (
    <div className={embedded ? "space-y-3" : "card p-4 space-y-3"}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold"><CreditCard size={16} className="text-ink2" /> Pago</h3>
        {badge}
      </div>

      {separado && (
        <div className={`rounded-xl px-3 py-2.5 text-[13px] ${sep?.overdue ? "bg-critBg/60" : sep?.dueSoon ? "bg-warnBg/70" : "bg-infoBg/60"}`}>
          <b className="font-semibold">Separado</b>{sep?.limite && <> · fecha límite {fmtYmd(sep.limite)} <span className={sep.overdue ? "text-crit font-semibold" : ""}>({deadlineText(sep)})</span></>}
          <span className="block text-[12.5px] text-ink2 mt-0.5">Se despacha cuando los abonos completen el valor del pedido y estén confirmados.</span>
        </div>
      )}
      {(canEdit || sum.total) && <TotalField orderId={order.id} total={sum.total} onSave={actions?.setTotal} readOnly={!canEdit} separado={separado} />}

      {sum.lines.length > 0 && (
        <div>
          <p className="label">{separado ? `Abonos (${sum.lines.length})` : <>Formas de pago{sum.lines.length > 1 && <span className="text-ink2 font-normal"> · pago mixto</span>}</>}</p>
          <ul className="divide-y divide-line2 rounded-xl shadow-[inset_0_0_0_1px_#E3E3E3] px-3">
            {sum.lines.map((l) => (
              <PaymentLine key={l.id} line={l} canEdit={canEdit} canConfirm={canConfirm}
                onUpdate={actions?.update} onRemove={actions?.remove} onConfirm={actions?.confirm} />
            ))}
          </ul>
          {(sum.sum > 0 || sum.total) && <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[13.5px]">
            <span><span className="text-ink2">{separado ? "Abonado" : "Pagado"}: </span><b className="font-semibold num">{fmtCOP(sum.sum)}</b>{sum.total && <span className="text-ink2 num"> de {fmtCOP(sum.total)}</span>}</span>
            {sum.missing > 0 && <span className="text-warn font-semibold num">{separado ? "Saldo" : "Faltan"} {fmtCOP(sum.missing)}</span>}
            {sum.over > 0 && <span className="text-ink2 num">Supera el valor en {fmtCOP(sum.over)}</span>}
          </div>}
        </div>
      )}

      {legacy && sum.lines.length === 0 && payment.paid && (
        <p className="text-[13px] flex items-center gap-1.5"><ShieldCheck size={15} className="text-ok flex-none" />
          <span>Marcado como pagado{payment.paidBy && <> por <b className="font-semibold">{shortUser(payment.paidBy)}</b></>}{payment.paidAt && <span className="text-ink2 num"> · {fmtShort(payment.paidAt)}</span>} (registro anterior, sin forma de pago).</span>
        </p>
      )}

      {sum.pending.length > 0 && !canConfirm && (
        <Banner tone="warning"><b className="font-semibold">Hay un pago sin confirmar.</b> No se podrá facturar hasta que alguien lo confirme.</Banner>
      )}

      {showForm && (
        <AddPaymentForm orderId={order.id} paymentMethods={paymentMethods} suggested={separado ? null : sum.missing || null} first={sum.lines.length === 0} separado={separado}
          onAdd={actions.add} onCancel={sum.lines.length ? () => setAdding(false) : null} />
      )}
      {canEdit && !showForm && (
        <Button size="sm" icon={Plus} onClick={() => setAdding(true)}>{separado ? (sum.missing > 0 ? `Registrar abono (saldo ${fmtCOP(sum.missing)})` : "Registrar abono") : sum.missing > 0 ? `Agregar otra forma de pago (faltan ${fmtCOP(sum.missing)})` : "Agregar otra forma de pago"}</Button>
      )}

      {onChangeProofs && <ProofsList order={order} onChangeProofs={onChangeProofs} readOnly={readOnly || confirmOnly} />}
      {!embedded && <p className="text-[12.5px] text-ink2">Las formas de pago se pueden registrar en cualquier etapa. Si el cliente paga con varios medios, agrega cada uno con su monto.</p>}
    </div>
  );
}
