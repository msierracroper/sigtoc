import { supabase, PDF_BUCKET } from "../lib/supabaseClient";
import { compressImage, MAX_UPLOAD_MB } from "../utils/image";

export const TOO_LARGE_MESSAGE = `El archivo pesa más de ${MAX_UPLOAD_MB} MB. Sube uno más liviano.`;
const tooLarge = (file) => file.size > MAX_UPLOAD_MB * 1024 * 1024;

// PDF del pedido o RUT de la Etapa 1 -> {orderId}/{kind}.pdf
export async function uploadOrderPdf(orderId, kind, file) {
  const path = `${orderId}/${kind}.pdf`;
  if (tooLarge(file)) return { path, error: { code: "too_large" } };
  const { error } = await supabase.storage.from(PDF_BUCKET).upload(path, file, { upsert: true, contentType: "application/pdf" });
  return { path, error };
}

// PDF del pedido (pueden ser varios) -> {orderId}/pedido-{timestamp}.pdf
export async function uploadOrderPdfFile(orderId, file) {
  const path = `${orderId}/pedido-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.pdf`;
  if (tooLarge(file)) return { path: null, error: { code: "too_large" } };
  const { error } = await supabase.storage.from(PDF_BUCKET).upload(path, file, { upsert: true, contentType: "application/pdf" });
  return { path, error };
}

// Archivo libre (PDF o imagen) -> {orderId}/{prefix}-{timestamp}.{ext}
// Las fotos se comprimen antes de subir (ver utils/image.js); los PDF se suben tal cual.
async function uploadOrderFile(orderId, prefix, original) {
  const file = await compressImage(original);
  if (tooLarge(file)) return { path: null, error: { code: "too_large" } };
  const ext = (file.name.split(".").pop() || "pdf").toLowerCase().replace(/[^a-z0-9]/g, "") || "pdf";
  const path = `${orderId}/${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
  const { error } = await supabase.storage.from(PDF_BUCKET).upload(path, file, { upsert: true, contentType: file.type || "application/octet-stream" });
  return { path, error };
}

// Guía de envío de la Etapa 4
export function uploadGuideFile(orderId, file) { return uploadOrderFile(orderId, "guia", file); }

// Nota crédito de una devolución (foto o PDF)
export function uploadCreditNote(orderId, file) { return uploadOrderFile(orderId, "nc", file); }

// Comprobante de pago (foto o PDF)
export function uploadPaymentProof(orderId, file) { return uploadOrderFile(orderId, "pago", file); }

// Elimina un archivo del almacenamiento. La base solo deja borrar el RUT (script 20261214120000_sigtoc_delete_rut.sql).
export async function deleteDocument(path) {
  const { data, error } = await supabase.storage.from(PDF_BUCKET).remove([path]);
  if (error) return { error };
  if (!data?.length) return { error: { code: "not_allowed" } }; // sin permiso o falta el script
  return { error: null };
}

// Abre el documento en una pestaña nueva con una URL firmada de 60 s (el bucket es privado)
export async function openDocument(path) {
  const { data } = await supabase.storage.from(PDF_BUCKET).createSignedUrl(path, 60);
  if (data?.signedUrl) window.open(data.signedUrl, "_blank");
}
