// Qué puede hacer cada rol en la pantalla. La regla real está en la base (RLS y triggers);
// aquí solo se decide qué mostrar habilitado. Rol null (cargando) se trata como operador.
//   admin / operador: todo el flujo de pedidos.
//   facturador: ve todo en lectura; solo registra Facturación (etapa 3), confirma pagos y, con el
//   pedido en Facturación, lo pone en stand by, lo reanuda o lo finaliza por anomalía.
export const BILLING_STAGE = 3;

export function permsFor(role) {
  const billing = role === "facturador";
  return {
    billingOnly: billing,
    canCreateOrders: !billing,
    canEditStage: (stageId) => !billing || stageId === BILLING_STAGE,
    canManagePayment: !billing, // forma de pago, código de autorización, comprobante
    canConfirmPayment: true,
    canHandleIssues: (order) => !billing || order?.current_stage === BILLING_STAGE, // stand by / anomalía
  };
}

export const BILLING_ONLY_MESSAGE = "Tu rol de facturador solo permite registrar la etapa de Facturación; esta etapa la completa otra persona.";
