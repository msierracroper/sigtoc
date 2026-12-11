// PDF del pedido (Etapa 1): puede haber varios archivos.
// Formato: data.pdfFiles = [{ path, name, at, by }]; data.pdfPath = el primero (compatibilidad con
// pedidos y respaldos anteriores, que tenían un solo PDF en {pedido}/pedido.pdf).
export function orderPdfs(data) {
  if (Array.isArray(data?.pdfFiles)) return data.pdfFiles;
  return data?.pdfPath ? [{ path: data.pdfPath, name: null, at: null, by: null }] : [];
}

export function pdfName(f, i) { return f.name || (i === undefined ? "PDF del pedido" : `PDF del pedido ${i + 1}`); }

// Datos a guardar a partir de la lista
export function pdfData(files) {
  return { pdfFiles: files, pdfPath: files[0]?.path || null };
}
