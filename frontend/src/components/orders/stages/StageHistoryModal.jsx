import React, { useState } from "react";
import { Pencil } from "lucide-react";
import { fmtShort, shortUser } from "../../../utils/format";
import Modal from "../../ui/Modal";
import Button from "../../ui/Button";
import StageDataView from "./StageDataView";
import StageEditForm from "./StageEditForm";

export default function StageHistoryModal({ orderId, cliente, currentUser, stage, stageData, onClose, onSaveEdit, origins, carriers, canEdit = true }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const history = stageData.editHistory || [];
  const version = history.length + 1;

  return (
    <Modal wide onClose={onClose} title={`Etapa ${stage.id} · ${stage.name}`}
      subtitle={`Completada ${fmtShort(stageData.completedAt)} · versión actual v${version}`}>
      <div className="space-y-5">
        {editing ? (
          <StageEditForm orderId={orderId} cliente={cliente} currentUser={currentUser} stageId={stage.id} data={stageData.data} busy={busy} origins={origins} carriers={carriers}
            onSave={async (newData, orderChanges) => { setBusy(true); const ok = await onSaveEdit(newData, orderChanges); setBusy(false); if (ok !== false) setEditing(false); }}
            onCancel={() => setEditing(false)} />
        ) : (
          <>
            <div className="rounded-xl p-3.5 shadow-[inset_0_0_0_1px_#E3E3E3]">
              <p className="text-[12px] font-semibold text-ink2 mb-1.5">Datos actuales · v{version}</p>
              <StageDataView stageId={stage.id} data={stageData.data} />
            </div>
            {canEdit ? <div>
              <Button icon={Pencil} onClick={() => setEditing(true)}>Editar esta etapa</Button>
              <p className="text-[12.5px] text-ink2 mt-1.5">Se guarda como v{version + 1}; la versión actual queda en el historial y la auditoría registra quién cambió qué.</p>
            </div> : <p className="text-[12.5px] text-ink2">Solo lectura: tu rol solo permite editar la etapa de Facturación.</p>}
          </>
        )}

        {history.length > 0 && (
          <div>
            <p className="text-[12px] font-semibold text-ink2 mb-2">Versiones anteriores</p>
            <ol className="space-y-2">
              {history.slice().reverse().map((h) => (
                <li key={h.version} className="rounded-xl p-3 bg-surface2">
                  <p className="text-[12px] text-ink2 mb-1.5 num">v{h.version} · reemplazada por {shortUser(h.editedBy)} el {fmtShort(h.editedAt)}</p>
                  {h.changes?.length > 0 && (
                    <ul className="text-[12.5px] mb-2 pl-4 list-disc marker:text-ink3">
                      {h.changes.map((c, i) => <li key={i}>{c}</li>)}
                    </ul>
                  )}
                  <StageDataView stageId={stage.id} data={h.data} />
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </Modal>
  );
}
