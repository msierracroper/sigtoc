import React from "react";
import { Trash2 } from "lucide-react";
import Button from "./Button";

// Confirmación en línea antes de quitar algo (archivos, comprobantes, formas de pago).
// Evita quitar por error con un solo clic.
export default function ConfirmRemove({ message, confirmLabel = "Sí, quitar", busy, onConfirm, onCancel, className = "" }) {
  return (
    <div className={`rounded-lg bg-critBg/60 px-3 py-2 space-y-2 ${className}`} role="alertdialog" aria-label={message}>
      <p className="text-[13px]">{message}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="critical" icon={Trash2} busy={busy} onClick={onConfirm}>{confirmLabel}</Button>
        <Button size="sm" onClick={onCancel} disabled={busy} autoFocus>Cancelar</Button>
      </div>
    </div>
  );
}
