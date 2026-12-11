import React, { useState } from "react";
import { uploadGuideFile, TOO_LARGE_MESSAGE } from "../../services/storage";
import FileSlot from "./FileSlot";

export default function GuideUploader({ orderId, label, required, onUploaded, uploadedPath }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true); setError("");
    const { path, error: err } = await uploadGuideFile(orderId, file);
    setBusy(false);
    if (err) { setError(err.code === "too_large" ? TOO_LARGE_MESSAGE : "No se pudo subir el archivo. Revisa tu conexión e inténtalo de nuevo."); return; }
    onUploaded(path);
  }

  return <FileSlot label={label} required={required} uploadedPath={uploadedPath} busy={busy} error={error}
    accept="application/pdf,image/*" hint="Foto o PDF" onFile={handleFile} onRemove={() => onUploaded(null)}
    removeConfirm="¿Quitar el archivo de la guía? Tendrás que volver a subirlo para cerrar el pedido." />;
}
