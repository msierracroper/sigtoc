import { Truck, Store, Home } from "lucide-react";

// Modos de entrega de la Etapa 4 (Despacho). Solo "guia" usa transportadora y guía;
// "domicilio" lleva una observación general (dirección, quién recibe, horario…).
export const DELIVERY_MODES = [
  { id: "guia", label: "Envío con guía", icon: Truck },
  { id: "tienda", label: "Entrega en tienda", icon: Store },
  { id: "domicilio", label: "Entrega a domicilio", icon: Home },
];

export function deliveryLabel(modo) {
  return (DELIVERY_MODES.find((m) => m.id === (modo || "guia")) || DELIVERY_MODES[0]).label;
}
