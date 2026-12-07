// Pedido "tomado" en su etapa actual (Facturación): { by, at } en stages[etapa].claim.
// La toma/liberación la decide la base (función claim_order) para que dos personas no lo tomen a la vez.
export const CLAIM_STAGES = [3];

export function stageClaim(order) {
  if (!order || order.status !== "abierto") return null;
  return order.stages?.[order.current_stage]?.claim || null;
}

export function isMine(claim, email) {
  return !!(claim?.by && email && claim.by.toLowerCase() === email.toLowerCase());
}
