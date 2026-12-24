import { useRef, useState } from "react";
import { deleteOrganizerDraft, type OrganizerEventDetail } from "../organizer-client";
import { useModalFocus } from "../use-modal-focus";
import { message } from "./organizer-shared";
import styles from "./organizer.module.css";

export function DeleteDraftDialog({ detail, onClose, onDeleted }: {
  detail: OrganizerEventDetail; onClose: () => void; onDeleted: () => Promise<void>;
}) {
  const dialog = useRef<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const close = () => { if (!busy) onClose(); };
  useModalFocus(true, dialog, close);
  const amendment = detail.event.operation === "AMEND";
  return <div className={styles.dialogBackdrop}>
    <section ref={dialog} className={styles.navigationDialog} role="dialog" aria-modal="true" aria-labelledby="delete-draft-title" aria-describedby="delete-draft-description" tabIndex={-1}>
      <h3 id="delete-draft-title">刪除「{detail.draft.event.name || detail.event.tentativeName}」的{amendment ? "修正草稿" : "草稿"}？</h3>
      <p id="delete-draft-description">{amendment
        ? "這次修正的內容會全部刪除，無法復原。公開中的活動不受影響。"
        : "活動資料、攤位名單、地圖與成員會全部刪除，無法復原。"}</p>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.dialogActions}>
        <button type="button" className={styles.ghost} disabled={busy} onClick={close}>取消</button>
        <button type="button" className={styles.dangerText} disabled={busy} onClick={() => {
          setBusy(true); setError("");
          void deleteOrganizerDraft(detail.event.id, detail.event.version).then(onDeleted)
            .catch((reason) => { setError(message(reason)); setBusy(false); });
        }}>{busy ? "刪除中…" : "刪除草稿"}</button>
      </div>
    </section>
  </div>;
}
