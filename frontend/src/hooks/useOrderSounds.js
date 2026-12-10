import { useEffect, useRef } from "react";
import { diffOrders, slaSnapshot, slaTransitions } from "../utils/orderEvents";
import { getSoundSettings, playEvents } from "../utils/sounds";

const SLA_CHECK_MS = 5000;

// Hace sonar las alertas cuando cambian los pedidos (tiempo real) o cuando un SLA cambia de estado.
// - La primera carga solo toma la foto inicial: no suena nada al abrir la app.
// - Por defecto no suenan las acciones que hizo la misma persona (se puede activar en la configuración).
// - stage: en el tablero de una sola etapa (/tablero?etapa=...) solo suena lo de esa etapa.
export default function useOrderSounds({ orders, slaSettings, now, me, stage = null, loaded }) {
  const prevOrders = useRef(null);
  const prevSla = useRef(null);
  const lastSlaCheck = useRef(0);

  function relevant(events) {
    const own = getSoundSettings().own;
    return events
      .filter((e) => own || !e.actor || e.actor !== me)
      .filter((e) => !stage || e.stage === stage)
      .map((e) => e.type);
  }

  // Cambios en los pedidos
  useEffect(() => {
    if (!loaded) return;
    if (prevOrders.current) playEvents(relevant(diffOrders(prevOrders.current, orders)));
    prevOrders.current = orders;
  }, [orders, loaded]);

  // SLA: se revisa cada pocos segundos con el reloj de la app
  useEffect(() => {
    if (!loaded || now - lastSlaCheck.current < SLA_CHECK_MS) return;
    lastSlaCheck.current = now;
    const snap = slaSnapshot(orders, slaSettings, now);
    if (prevSla.current) playEvents(relevant(slaTransitions(prevSla.current, snap)));
    prevSla.current = snap;
  }, [now, orders, slaSettings, loaded]);
}
