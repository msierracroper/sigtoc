// Texto comparable: sin tildes, minúsculas y espacios simples ("Ferretería  El" → "ferreteria el")
export function normalize(text) {
  return String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}
