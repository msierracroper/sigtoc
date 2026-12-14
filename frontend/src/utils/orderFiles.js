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

// Guía y rótulo (Etapa 4, envío con guía): pueden ser varios archivos (foto o PDF).
// Formato: data.guiaFiles = [{ path, name, at, by }]; data.guiaFilePath = el primero (pedidos anteriores
// tenían un solo archivo de guía).
export function guideFiles(data) {
  if (Array.isArray(data?.guiaFiles)) return data.guiaFiles;
  return data?.guiaFilePath ? [{ path: data.guiaFilePath, name: null, at: null, by: null }] : [];
}

export function guideName(f, i) { return f.name || (i === undefined ? "Guía y rótulo" : `Guía y rótulo ${i + 1}`); }

export function guideData(files) {
  return { guiaFiles: files, guiaFilePath: files[0]?.path || null };
}

// Números de guía (Despacho): una transportadora puede generar varias guías (una por caja).
// Formato: data.guiaNumeros = ["700…", "700…"]; data.guiaNumero = los mismos unidos con ", "
// (compatibilidad con pedidos anteriores, que tenían un solo número).
export function guideNumbers(data) {
  if (Array.isArray(data?.guiaNumeros)) return data.guiaNumeros;
  return data?.guiaNumero ? [data.guiaNumero] : [];
}

export function guideNumbersData(rows) {
  const list = (rows || []).map((n) => String(n || "").trim()).filter(Boolean);
  return { guiaNumeros: list, guiaNumero: list.join(", ") || null };
}
