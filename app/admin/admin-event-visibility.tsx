import { useRef, useState } from "react";
import { setEventPublic } from "../circle-editor-client";
import { useModalFocus } from "../use-modal-focus";
import styles from "../circle-portal/portal.module.css";

/** Stops or resumes an event's public pages, after a confirmation. */
export function EventVisibilityButton({ eventId, name, restore }: { eventId: string; name: string; restore: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDivElement>(null);
  const close = () => { if (!busy) { setConfirming(false); setError(""); } };
  useModalFocus(confirming, dialog, close);
  const action = restore ? "恢復公開" : "停止公開";
  const submit = async () => {
    setBusy(true); setError("");
    // The public events are part of the page itself, so the list is reloaded with it.
    try { await setEventPublic(eventId, restore); window.location.reload(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "操作失敗，請稍後再試。"); setBusy(false); }
  };
  return <>
    <button type="button" className={styles.secondaryButton} onClick={() => setConfirming(true)}>{action}</button>
    {confirming && <div className={styles.previewBackdrop}>
      <div ref={dialog} className={styles.batchDialog} role="dialog" aria-modal="true" aria-labelledby="visibility-title" aria-describedby="visibility-description" tabIndex={-1}>
        <h2 id="visibility-title">{action}「{name}」？</h2>
        <p id="visibility-description">{restore
          ? "活動頁、地圖與社團補充資料會重新公開。"
          : "讀者將看不到活動頁、地圖與社團頁，既有連結與分享清單也無法開啟；社團暫時不能認領或編輯。資料會保留，之後可以恢復公開。"}</p>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <div className={styles.reviewActions}><button type="button" disabled={busy} onClick={close}>取消</button>
          <button type="button" disabled={busy} onClick={() => { void submit(); }}>{busy ? "處理中…" : action}</button></div>
      </div>
    </div>}
  </>;
}
