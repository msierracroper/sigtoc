import React from "react";
import { uploadGuideFile } from "../../services/storage";
import { guideName } from "../../utils/orderFiles";
import MultiPdfUploader from "./MultiPdfUploader";

// Guía y rótulo de Despacho: uno o varios archivos (fotos o PDF). files = [{ path, name, at, by }]
export default function GuideUploader({ orderId, required, files, onChange, currentUser }) {
  return <MultiPdfUploader orderId={orderId} label="Cargar guía y rótulo" required={required} files={files} onChange={onChange} currentUser={currentUser}
    accept="application/pdf,image/*" upload={uploadGuideFile} fileName={guideName} hint="Fotos o PDF · puedes elegir varios" addLabel="Agregar otro archivo"
    onRemove={(f) => onChange(files.filter((x) => x.path !== f.path))}
    removeConfirm="¿Quitar este archivo de la guía y rótulo? Queda registrado en la auditoría." />;
}
