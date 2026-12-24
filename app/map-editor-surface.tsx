import { useEffectEvent, useLayoutEffect, useRef, useState, type Ref, type ReactNode } from "react";
import { UiIcon } from "./ui-icons";
import styles from "./map-layout-editor.module.css";

export type MapEditorSave = { label: string; disabled: boolean; busy?: boolean; message: string; error?: boolean; onSave: () => void };

/** A non-modal inline dialog becomes modal in place. The editor is never
 * reparented/remounted; native top-layer focus containment also keeps the
 * Organizer's scope controls out of reach until the user returns. */
export function MapEditorSurface({
  children,
  overlay,
  title,
  headerTabs,
  headerActions,
  nextAction,
  save,
  saveButtonRef,
  onCanvasMoved,
}: {
  children: ReactNode;
  overlay?: ReactNode;
  title?: string;
  headerTabs?: ReactNode;
  headerActions?: ReactNode;
  nextAction?: ReactNode;
  save?: MapEditorSave;
  saveButtonRef?: Ref<HTMLButtonElement>;
  /** Opening or leaving the full window moves the canvas on the screen; this
   * says by how much, so the map can stay where the user was looking. */
  onCanvasMoved?: (x: number, y: number) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const wasExpanded = useRef(false);
  const canvasBox = () => dialog.current?.querySelector("#map-layout-editor-canvas")?.getBoundingClientRect();
  const leftFrom = useRef<DOMRect | undefined>(undefined);
  const changeExpanded = (next: boolean) => {
    leftFrom.current = canvasBox();
    setExpanded(next);
  };
  const canvasMoved = useEffectEvent(() => {
    const from = leftFrom.current, to = canvasBox();
    if (from && to) onCanvasMoved?.(from.left - to.left, from.top - to.top);
  });
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node || wasExpanded.current === expanded) return;
    const overflow = document.body.style.overflow;
    if (expanded) document.body.style.overflow = "hidden";
    node.close();
    if (expanded) node.showModal(); else node.show();
    wasExpanded.current = expanded;
    toggle.current?.focus({ preventScroll: true });
    canvasMoved();
    return () => { document.body.style.overflow = overflow; };
  }, [expanded]);
  return <dialog ref={dialog} open className={`${styles.editorSurface} ${expanded ? styles.expanded : ""}`} aria-label="地圖編輯工作區" aria-modal={expanded || undefined} onCancel={event => { event.preventDefault(); if (!overlay) changeExpanded(false); }}>
    <div className={styles.surfaceHeader} inert={Boolean(overlay) || undefined}>
      <div className={styles.surfaceStart}>
        {headerTabs ?? <div className={styles.surfaceTitle}><strong>地圖編輯器</strong>{title && <span>{title}</span>}</div>}
      </div>
      <div className={styles.surfaceEnd}>
        {headerActions}
        {save && <>
          <span role="status" title={save.message} className={save.error ? styles.saveError : styles.saveStatus}>{save.message}</span>
          <button ref={saveButtonRef} type="button" className={styles.savePrimary} disabled={save.disabled || save.busy} onClick={save.onSave}>{save.busy ? "儲存中…" : save.label}</button>
        </>}
        {nextAction}
        <button ref={toggle} type="button" className={styles.expandToggle} aria-expanded={expanded} onClick={() => changeExpanded(!expanded)}>
          <UiIcon name={expanded ? "chevron-left" : "external"} />{expanded ? "退出全視窗" : "全視窗"}
        </button>
      </div>
    </div>
    {children}
    {overlay}
  </dialog>;
}
