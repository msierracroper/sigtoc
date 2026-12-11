import React, { useState } from "react";
import { FileCheck2, ExternalLink, Trash2, Plus, Loader2, Upload } from "lucide-react";
import { uploadOrderPdfFile, openDocument, TOO_LARGE_MESSAGE } from "../../services/storage";
import { pdfName } from "../../utils/orderFiles";
import { fmtShort, shortUser } from "../../utils/format";
import Button from "../ui/Button";
import { FilePickButton } from "./FileSlot";
import ConfirmRemove from "../ui/ConfirmRemove";

// Varios archivos de un pedido (PDF del pedido en Ingreso; guía y rótulo en Despacho). Se pueden elegir varios a la vez.
// files = [{ path, name, at, by }]; onChange(nuevaLista) al agregar; onRemove(file) al quitar
// (siempre pide confirmación antes; removeConfirm = texto de la pregunta).
// accept / upload(orderId, file) / fileName(f, i) / hint / addLabel permiten usarlo con fotos además de PDF.
export default function MultiPdfUploader({ orderId, label = "PDF del pedido", required, files, onChange, onRemove, removeConfirm, currentUser,
  accept = "application/pdf", upload = uploadOrderPdfFile, fileName = pdfName, hint = "PDF · puedes elegir varios", addLabel = "Agregar otro PDF" }) {
  const onlyPdf = accept === "application/pdf";
  const [uploading, setUploading] = useState("");
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(null); // path
  const [removing, setRemoving] = useState(null);

  async function handleFiles(e) {
    const picked = [...(e.target.files || [])];
    e.target.value = "";
    if (!picked.length) return;
    setError("");
    const added = [];
    let message = "";
    for (let i = 0; i < picked.length; i++) {
      const f = picked[i];
      if (onlyPdf && f.type && f.type !== "application/pdf") { message = `${f.name}: el archivo debe ser PDF.`; continue; }
      setUploading(picked.length > 1 ? `${i + 1} de ${picked.length}` : "1");
      const { path, error: err } = await upload(orderId, f);
      if (err) { message = err.code === "too_large" ? `${f.name}: ${TOO_LARGE_MESSAGE}` : `${f.name}: no se pudo subir. Revisa tu conexión e inténtalo de nuevo.`; continue; }
      added.push({ path, name: f.name, at: new Date().toISOString(), by: currentUser || null });
    }
    setUploading("");
    if (added.length) onChange([...files, ...added]);
    if (message) setError(message);
  }

  async function remove(f) {
    setRemoving(f.path);
    try { await onRemove(f); } finally { setRemoving(null); setConfirming(null); }
  }

  const has = files.length > 0;
  return (
    <div className={`rounded-xl p-3 ${has ? "bg-okBg/40 shadow-[inset_0_0_0_1px_#B7E4C9]" : "shadow-[inset_0_0_0_1px_#E3E3E3]"}`}>
      <div className="flex items-center gap-2.5">
        <span className={`w-9 h-9 rounded-lg grid place-items-center flex-none ${has ? "bg-okBg text-ok" : "bg-surface2 text-ink2"}`}>
          {uploading ? <Loader2 size={17} className="animate-spin" /> : has ? <FileCheck2 size={17} /> : <Upload size={17} />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-[14px] sm:text-[13.5px] truncate">{label}{required && <span className="text-crit"> *</span>}</p>
          <p className="text-[12.5px] text-ink2">{uploading ? (uploading === "1" ? "Subiendo…" : `Subiendo ${uploading}…`) : has ? `${files.length} archivo${files.length > 1 ? "s" : ""}` : hint}</p>
        </div>
      </div>

      {has && (
        <ul className="mt-2 divide-y divide-line2">
          {files.map((f, i) => (
            <li key={f.path} className="py-2">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-[13.5px] truncate" title={f.name || undefined}>{fileName(f, files.length > 1 ? i : undefined)}</p>
                  {(f.by || f.at) && <p className="text-[12px] text-ink2 num truncate">{[f.by && shortUser(f.by), f.at && fmtShort(f.at)].filter(Boolean).join(" · ")}</p>}
                </div>
                <Button size="sm" icon={ExternalLink} onClick={() => openDocument(f.path)} aria-label={`Ver ${fileName(f, i)}`}>Ver</Button>
                {onRemove && confirming !== f.path && (
                  <Button size="sm" iconOnly icon={Trash2} busy={removing === f.path} aria-label={`Quitar ${fileName(f, i)}`}
                    onClick={() => setConfirming(f.path)} />
                )}
              </div>
              {confirming === f.path && <ConfirmRemove className="mt-2" message={removeConfirm || `¿Quitar “${fileName(f, i)}”?`} confirmLabel="Quitar archivo"
                busy={removing === f.path} onConfirm={() => remove(f)} onCancel={() => setConfirming(null)} />}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-2.5">
        <FilePickButton accept={accept} onFile={handleFiles} disabled={!!uploading} variant="secondary" icon={has ? Plus : Upload} multiple>
          {has ? addLabel : "Elegir archivos"}
        </FilePickButton>
      </div>
      {error && <p className="text-[12.5px] text-crit mt-1.5" role="alert">{error}</p>}
    </div>
  );
}
