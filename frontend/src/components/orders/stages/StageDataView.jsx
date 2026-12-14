import React from "react";
import DocLink from "../../documents/DocLink";
import { orderPdfs, pdfName, guideFiles, guideName, guideNumbers } from "../../../utils/orderFiles";
import { itemsFromData } from "../../../utils/items";
import { fmtShort, shortUser, fmtCOP } from "../../../utils/format";
import { destinationText } from "./DestinationFields";
import { deliveryLabel } from "../../../constants/delivery";
import { fmtYmd } from "../../../utils/separado";

export default function StageDataView({ stageId, data }) {
  if (!data || Object.keys(data).length === 0) return <p className="text-ink2">Sin datos.</p>;
  if (stageId === 1) {
    return (
      <div>
        <p className="py-1.5"><span className="text-ink2">Origen de la venta: </span>{data.origen || "—"}</p>
        {data.preventa && <p className="py-1.5"><span className="text-ink2">Tipo: </span>Preventa</p>}
        {data.separado && <p className="py-1.5"><span className="text-ink2">Separado · fecha límite: </span>{fmtYmd(data.separadoLimite)}</p>}
        {orderPdfs(data).length === 0 ? <DocLink label="PDF del pedido" path={null} />
          : orderPdfs(data).map((f, i, all) => <DocLink key={f.path} label={pdfName(f, all.length > 1 ? i : undefined)} path={f.path} />)}
        <DocLink label="RUT" path={data.rutPath} emptyText="No adjuntado" />
        {data.observaciones && <p className="py-1.5 whitespace-pre-line"><span className="text-ink2">Observaciones: </span>{data.observaciones}</p>}
      </div>
    );
  }
  if (stageId === 2) {
    const items = itemsFromData(data);
    return (
      <div>
        <p className="text-ink2 mb-1.5">Artículos{items.length > 1 ? ` (${items.length})` : ""}</p>
        {items.length === 0 ? (
          <p>{data.seriales || "—"}</p>
        ) : (
          <table className="w-full max-w-md text-[13px] num">
            <thead><tr className="text-left text-[12px] text-ink2">
              <th className="font-semibold bg-surface2 px-2.5 py-1.5 rounded-l-md">Referencia</th>
              <th className="font-semibold bg-surface2 px-2.5 py-1.5 rounded-r-md">Serial</th>
            </tr></thead>
            <tbody>
              {items.map((it, i) => (
                <tr key={i} className="border-b border-line2 last:border-0">
                  <td className="px-2.5 py-1.5 font-semibold uppercase">{it.ref || <span className="text-ink3 font-normal normal-case">—</span>}</td>
                  <td className="px-2.5 py-1.5 font-medium">{it.serial}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    );
  }
  if (stageId === 3) return <p><span className="text-ink2">Factura: </span>{data.factura || "—"}</p>;
  return (
    <div className="space-y-1">
      <p><span className="text-ink2">Modo de entrega: </span>{deliveryLabel(data.modo)}</p>
      {data.modo === "domicilio" && (
        <p className="whitespace-pre-line"><span className="text-ink2">Observación: </span>{data.observacion || "—"}</p>
      )}
      {(data.modo || "guia") === "guia" && (
        <>
          <p><span className="text-ink2">Transportadora: </span>{data.transportadora || "—"}</p>
          {data.recogidoSinGuia && (
            <p className="text-[12.5px] text-ink2 num">Recogido antes de recibir la guía: {fmtShort(data.recogidoSinGuia.at)} · marcado por {shortUser(data.recogidoSinGuia.by)}</p>
          )}
          {(() => { const n = guideNumbers(data).filter((x) => String(x).trim()); return (
            <p><span className="text-ink2">{n.length > 1 ? `Números de guía (${n.length}): ` : "Número de guía: "}</span>{n.length ? n.join(", ") : "—"}</p>
          ); })()}
          {guideFiles(data).length === 0 ? <DocLink label="Guía y rótulo" path={null} />
            : guideFiles(data).map((f, i, all) => <DocLink key={f.path} label={guideName(f, all.length > 1 ? i : undefined)} path={f.path} />)}
          {data.destino && <p><span className="text-ink2">Destino: </span>{destinationText(data.destino)}{data.destino.otraCiudad && <span className="text-ink2"> (no está en la lista del DANE)</span>}</p>}
          {data.flete !== undefined && data.flete !== null && <p className="num"><span className="text-ink2">Flete: </span>{fmtCOP(data.flete)}</p>}
          {data.contraentrega !== undefined && <p><span className="text-ink2">Pago contra entrega: </span>{data.contraentrega ? "Sí" : "No"}</p>}
        </>
      )}
    </div>
  );
}
