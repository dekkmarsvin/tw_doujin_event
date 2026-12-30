import { useRef, useState } from "react";
import { deleteOrganizerDraft, type OrganizerEventSummary } from "../organizer-client";
import { useModalFocus } from "../use-modal-focus";
import styles from "../circle-portal/portal.module.css";

/** Deletes a never-published draft from the event list, after a confirmation. */
export function DeleteDraftButton({ item, onDeleted }: { item: OrganizerEventSummary; onDeleted: (id: string) => void }) {
  // The list refreshes itself; what is deleted is the version that was on screen when asked.
  const [target, setTarget] = useState<OrganizerEventSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDivElement>(null);
  const close = () => { if (!busy) { setTarget(null); setError(""); } };
  useModalFocus(!!target, dialog, close);
  const amendment = item.operation === "AMEND";
  const action = amendment ? "刪除修正草稿" : "刪除草稿";
  const submit = async () => {
    if (!target) return;
    setBusy(true); setError("");
    try { await deleteOrganizerDraft(target.id, target.version); onDeleted(target.id); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "操作失敗，請稍後再試。"); setBusy(false); }
  };
  return <>
    <button type="button" className={styles.secondaryButton} onClick={() => setTarget(item)}>{action}</button>
    {target && <div className={styles.previewBackdrop}>
      <div ref={dialog} className={styles.batchDialog} role="dialog" aria-modal="true" aria-labelledby="delete-draft-title" aria-describedby="delete-draft-description" tabIndex={-1}>
        <h2 id="delete-draft-title">刪除「{target.tentativeName}」的{amendment ? "修正草稿" : "草稿"}？</h2>
        <p id="delete-draft-description">{amendment
          ? "這次修正的內容會全部刪除，無法復原。公開中的活動不受影響。"
          : "活動資料、攤位名單、地圖與成員會全部刪除，無法復原。"}</p>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <div className={styles.reviewActions}><button type="button" disabled={busy} onClick={close}>取消</button>
          <button type="button" disabled={busy} onClick={() => { void submit(); }}>{busy ? "刪除中…" : action}</button></div>
      </div>
    </div>}
  </>;
}
