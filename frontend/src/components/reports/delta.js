// Variación frente al período anterior para las tarjetas KPI: { text, tone: "good" | "bad" | "neutral" }
export function delta(cur, prev, { unit, lowerIsBetter, neutral, pct } = {}) {
  if (cur === null || prev === null || prev === undefined) return null;
  const diff = pct ? (prev ? ((cur - prev) / prev) * 100 : null) : cur - prev;
  if (diff === null || Math.round(diff) === 0) return { text: "sin cambio", tone: "neutral" };
  const sign = diff > 0 ? "+" : "−";
  const good = lowerIsBetter ? diff < 0 : diff > 0;
  return { text: `${sign}${Math.abs(Math.round(diff))}${unit}`, tone: neutral ? "neutral" : good ? "good" : "bad" };
}
