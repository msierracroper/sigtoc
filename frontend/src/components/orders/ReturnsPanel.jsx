import React, { useState } from "react";
import { RotateCcw, Plus, X, AlertCircle } from "lucide-react";
import Button from "../ui/Button";
import Badge from "../ui/Badge";
import Banner from "../ui/Banner";
import DocLink from "../documents/DocLink";
import MultiPdfUploader from "../documents/MultiPdfUploader";
import { uploadCreditNote } from "../../services/storage";
import { fmtCOP, fmtShort, shortUser } from "../../utils/format";
import { itemLabel } from "../../utils/items";
import { RETURN_REASONS, REFUND_METHODS, orderReturns, orderItems, returnsSummary } from "../../utils/returns";

const ncName = (f, i) => f.name || (i === undefined ? "Nota crédito" : `Nota crédito ${i + 1}`);

function MoneyField({ id, value, onChange }) {
  return (
    <div className="relative">
      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-ink2 pointer-events-none">$</span>
      <input id={id} value={value ? Number(value).toLocaleString("es-CO") : ""} inputMode="numeric" autoComplete="off" placeholder="Ej: 350.000"
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 11))} className="field pl-7 num" />
    </div>
  );
}

// Una devolución ya registrada
function ReturnCard({ r }) {
  const arts = [...(r.items || []).map(itemLabel), ...(r.otros || []).map((o) => `${o.cantidad > 1 ? `${o.cantidad} × ` : ""}${o.descripcion}`)];
  return (
    <li className="rounded-xl p-3.5 shadow-[inset_0_0_0_1px_#E3E3E3] text-[13.5px]">
      <div className="flex flex-wrap items-center gap-2 justify-between">
        <Badge tone={r.tipo === "total" ? "critical" : "warning"}>{r.tipo === "total" ? "Devolución total" : "Devolución parcial"}</Badge>
        <span className="text-[12px] text-ink2 num">{fmtShort(r.at)} · {shortUser(r.by)}</span>
      </div>
      <p className="mt-2"><span className="text-ink2">Valor: </span><b className="font-semibold num">{fmtCOP(r.valor)}</b></p>
      <p><span className="text-ink2">Motivo: </span>{r.motivo}</p>
      {arts.length > 0 && <p><span className="text-ink2">Artículos: </span>{arts.join(", ")}</p>}
      {r.reembolso && <p><span className="text-ink2">Reembolso: </span>{r.reembolso}</p>}
      {r.observaciones && <p className="whitespace-pre-line"><span className="text-ink2">Observaciones: </span>{r.observaciones}</p>}
      <p className="mt-1"><span className="text-ink2">Nota crédito N.º </span><b className="font-semibold num">{r.ncNumero}</b></p>
      {(r.ncFiles || []).map((f, i, all) => <DocLink key={f.path} label={ncName(f, all.length > 1 ? i : undefined)} path={f.path} />)}
    </li>
  );
}

// Formulario: todo en un solo paso (artículos, motivo, valor, nota crédito)
function ReturnForm({ order, summary, onSubmit, onCancel, currentUser }) {
  const items = orderItems(order).filter((i) => !summary.returnedSerials.has(i.serial));
  const [tipo, setTipo] = useState("parcial");
  const [picked, setPicked] = useState(() => new Set());
  const [otros, setOtros] = useState([]);
  const [motivo, setMotivo] = useState("");
  const [motivoOtro, setMotivoOtro] = useState("");
  const [valor, setValor] = useState("");
  const [ncNumero, setNcNumero] = useState("");
  const [ncFiles, setNcFiles] = useState([]);
  const [reembolso, setReembolso] = useState("");
  const [observaciones, setObservaciones] = useState("");
  const [busy, setBusy] = useState(false);

  const total = tipo === "total";
  function chooseTipo(t) {
    setTipo(t);
    if (t === "total" && !valor && summary.pendingValue) setValor(String(Math.round(summary.pendingValue)));
  }
  function toggle(serial) { const next = new Set(picked); next.has(serial) ? next.delete(serial) : next.add(serial); setPicked(next); }
  const cleanOtros = otros.map((o) => ({ descripcion: o.descripcion.trim(), cantidad: Math.max(1, Number(o.cantidad) || 1) })).filter((o) => o.descripcion);
  const chosenItems = total ? items : items.filter((i) => picked.has(i.serial));
  const value = Number(valor) || 0;

  const missing = !total && !chosenItems.length && !cleanOtros.length ? "Marca los artículos devueltos o escribe los que no tienen serial."
    : !motivo ? "Selecciona el motivo."
    : motivo === "Otro" && !motivoOtro.trim() ? "Escribe el motivo."
    : !value ? "Escribe el valor de la nota crédito."
    : summary.pendingValue != null && value > summary.pendingValue ? `El valor no puede superar lo que queda del pedido (${fmtCOP(summary.pendingValue)}).`
    : !ncNumero.trim() ? "Escribe el número de la nota crédito."
    : !ncFiles.length ? "Sube la nota crédito (PDF o foto)."
    : null;

  async function submit() {
    if (missing) return;
    setBusy(true);
    try {
      await onSubmit({
        tipo, items: chosenItems, otros: cleanOtros,
        motivo: motivo === "Otro" ? `Otro: ${motivoOtro.trim()}` : motivo,
        valor: value, ncNumero: ncNumero.trim(), ncFiles,
        reembolso: reembolso || null, observaciones: observaciones.trim() || null,
      });
    } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4 rounded-xl p-4 shadow-[inset_0_0_0_1px_#E3E3E3]">
      <div>
        <p className="label">Tipo de devolución</p>
        <div className="inline-flex rounded-lg p-0.5 bg-surface2">
          {[["parcial", "Parcial"], ["total", summary.count ? "Total (todo lo que queda)" : "Total"]].map(([id, label]) => (
            <button key={id} type="button" onClick={() => chooseTipo(id)} aria-pressed={tipo === id}
              className={`h-10 sm:h-8 px-3.5 rounded-md font-semibold text-[13.5px] ${tipo === id ? "bg-surface text-ink shadow-[0_1px_2px_rgba(0,0,0,.08)]" : "text-ink2"}`}>{label}</button>
          ))}
        </div>
      </div>

      <div>
        <p className="label">Artículos devueltos{total ? " (todos)" : ""}</p>
        {items.length > 0 ? (
          <ul className="space-y-1.5">
            {items.map((i) => (
              <li key={i.serial}>
                <label className={`flex items-center gap-2.5 text-[13.5px] ${total ? "opacity-70" : "cursor-pointer"}`}>
                  <input type="checkbox" checked={total || picked.has(i.serial)} disabled={total} onChange={() => toggle(i.serial)} className="w-4 h-4" />
                  <span className="num">{itemLabel(i)}</span>
                </label>
              </li>
            ))}
          </ul>
        ) : <p className="text-[12.5px] text-ink2">{orderItems(order).length ? "Todos los artículos con serial ya fueron devueltos." : "Este pedido no tiene artículos con serial."}</p>}

        <p className="text-[12.5px] font-semibold text-ink2 mt-3 mb-1.5">Artículos sin serial</p>
        {otros.map((o, idx) => (
          <div key={idx} className="flex gap-2 mb-2">
            <input value={o.descripcion} onChange={(e) => setOtros(otros.map((x, j) => (j === idx ? { ...x, descripcion: e.target.value } : x)))}
              placeholder="Qué se devolvió (ej: cable HDMI 2 m)" aria-label={`Artículo sin serial ${idx + 1}`} className="field flex-1 min-w-0" />
            <input value={o.cantidad} onChange={(e) => setOtros(otros.map((x, j) => (j === idx ? { ...x, cantidad: e.target.value.replace(/\D/g, "").slice(0, 4) } : x)))}
              inputMode="numeric" aria-label={`Cantidad ${idx + 1}`} className="field w-20 num" />
            <button type="button" onClick={() => setOtros(otros.filter((_, j) => j !== idx))} aria-label={`Quitar artículo sin serial ${idx + 1}`}
              className="w-11 sm:w-9 flex-none rounded-lg grid place-items-center text-ink2 shadow-[inset_0_0_0_1px_#E3E3E3] hover:bg-surface2"><X size={16} /></button>
          </div>
        ))}
        <Button size="sm" icon={Plus} onClick={() => setOtros([...otros, { descripcion: "", cantidad: "1" }])}>Agregar artículo sin serial</Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="dev-motivo">Motivo <span className="text-crit">*</span></label>
          <select id="dev-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} className="field">
            <option value="">Selecciona…</option>
            {RETURN_REASONS.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          {motivo === "Otro" && <input value={motivoOtro} onChange={(e) => setMotivoOtro(e.target.value)} placeholder="Escribe el motivo" aria-label="Otro motivo" className="field mt-2" />}
        </div>
        <div>
          <label className="label" htmlFor="dev-valor">Valor de la nota crédito <span className="text-crit">*</span></label>
          <MoneyField id="dev-valor" value={valor} onChange={setValor} />
          {summary.saleValue != null && <p className="text-[12px] text-ink2 mt-1 num">Valor del pedido {fmtCOP(summary.saleValue)}{summary.valor ? ` · ya devuelto ${fmtCOP(summary.valor)}` : ""}</p>}
        </div>
        <div>
          <label className="label" htmlFor="dev-nc">Número de nota crédito <span className="text-crit">*</span></label>
          <input id="dev-nc" value={ncNumero} onChange={(e) => setNcNumero(e.target.value)} placeholder="Ej: NC-2026-0123" className="field num" />
        </div>
        <div>
          <label className="label" htmlFor="dev-reembolso">Cómo se devolvió el dinero <span className="text-ink3 font-normal">(opcional)</span></label>
          <select id="dev-reembolso" value={reembolso} onChange={(e) => setReembolso(e.target.value)} className="field">
            <option value="">Sin indicar</option>
            {REFUND_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>
      </div>

      <MultiPdfUploader orderId={order.id} label="Nota crédito" required files={ncFiles} onChange={setNcFiles} currentUser={currentUser}
        accept="application/pdf,image/*" upload={uploadCreditNote} fileName={ncName} hint="PDF o foto · puedes elegir varios" addLabel="Agregar otro archivo"
        onRemove={(f) => setNcFiles(ncFiles.filter((x) => x.path !== f.path))} removeConfirm="¿Quitar este archivo de la nota crédito?" />

      <div>
        <label className="label" htmlFor="dev-obs">Observaciones <span className="text-ink3 font-normal">(opcional)</span></label>
        <textarea id="dev-obs" value={observaciones} onChange={(e) => setObservaciones(e.target.value)} rows={2} className="field py-2 h-auto" />
      </div>

      {missing && <p className="flex items-start gap-1.5 text-[13px] font-medium text-crit"><AlertCircle size={15} className="flex-none mt-px text-critBar" />{missing}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={submit} busy={busy} disabled={!!missing}>Registrar devolución</Button>
        <Button onClick={onCancel}>Cancelar</Button>
      </div>
    </div>
  );
}

// Devoluciones de un pedido entregado: lista y registro (en un solo paso, con la nota crédito)
export default function ReturnsPanel({ order, available, onAdd, currentUser }) {
  const [adding, setAdding] = useState(false);
  const list = orderReturns(order);
  const summary = returnsSummary(order);
  const canAdd = available && !summary.total && (summary.pendingValue == null || summary.pendingValue > 0);

  return (
    <div className="px-4 sm:px-5 pb-5 space-y-3">
      <div className="flex flex-wrap items-center gap-2 justify-between border-t border-line2 pt-4">
        <h3 className="font-semibold flex items-center gap-2"><RotateCcw size={16} className="text-ink2" /> Devoluciones
          {summary.count > 0 && <span className="text-[12.5px] font-normal text-ink2 num">· {summary.count} · {fmtCOP(summary.valor)}</span>}
        </h3>
        {canAdd && !adding && <Button size="sm" icon={RotateCcw} onClick={() => setAdding(true)}>Registrar devolución</Button>}
      </div>
      {!available && <Banner tone="info">Para registrar devoluciones falta correr en Supabase el script 20261229120000_sigtoc_devoluciones.sql.</Banner>}
      {available && list.length === 0 && !adding && <p className="text-[13px] text-ink2">Este pedido no tiene devoluciones.</p>}
      {summary.total && <p className="text-[13px] text-ink2">El pedido fue devuelto en su totalidad.</p>}
      {adding && <ReturnForm order={order} summary={summary} currentUser={currentUser} onCancel={() => setAdding(false)}
        onSubmit={async (ret) => { if (await onAdd(ret)) setAdding(false); }} />}
      {list.length > 0 && <ul className="space-y-2.5">{list.slice().reverse().map((r) => <ReturnCard key={r.id} r={r} />)}</ul>}
    </div>
  );
}
