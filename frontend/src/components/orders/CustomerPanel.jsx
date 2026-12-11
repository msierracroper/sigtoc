import React, { useState } from "react";
import { UserCheck, ShieldCheck } from "lucide-react";
import { fmtShort, shortUser } from "../../utils/format";
import Badge from "../ui/Badge";
import Banner from "../ui/Banner";
import Button from "../ui/Button";

// Cliente creado en el sistema contable. Contabilidad lo crea en su sistema y lo confirma aquí,
// así nadie lo vuelve a crear. La confirmación es del cliente: vale para todos sus pedidos.
// Mientras no esté confirmado, el pedido no se puede facturar.
export default function CustomerPanel({ order, status, onConfirm, readOnly }) {
  const [busy, setBusy] = useState(false);
  if (!status) return null;
  async function run(confirmed) { setBusy(true); try { await onConfirm(confirmed); } finally { setBusy(false); } }

  return (
    <div className="card p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold"><UserCheck size={16} className="text-ink2" /> Cliente en el sistema contable</h3>
        {status.confirmed ? <Badge tone="success">Creado</Badge> : <Badge tone="warning">Por crear</Badge>}
      </div>
      {status.confirmed ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[13px] flex items-start gap-1.5"><ShieldCheck size={15} className="text-ok flex-none mt-px" />
            <span><b className="font-semibold">{order.cliente}</b> ya está creado. Confirmado por <b className="font-semibold">{shortUser(status.by)}</b>{status.at && <span className="text-ink2 num"> · {fmtShort(status.at)}</span>}</span>
          </p>
          {!readOnly && <button onClick={() => run(false)} disabled={busy} className="text-[12.5px] text-link hover:underline">Quitar confirmación</button>}
        </div>
      ) : (
        <Banner tone="warning" action={!readOnly && <Button size="sm" variant="primary" icon={ShieldCheck} onClick={() => run(true)} busy={busy} className="mt-1.5">Confirmar cliente creado</Button>}>
          <b className="font-semibold">{order.cliente}</b> aún no está confirmado en el sistema contable. Cuando contabilidad lo cree, confírmalo aquí para que nadie lo duplique. No se podrá facturar hasta confirmarlo.
        </Banner>
      )}
      <p className="text-[12.5px] text-ink2">La confirmación es del cliente: sus próximos pedidos ya salen confirmados.</p>
    </div>
  );
}
