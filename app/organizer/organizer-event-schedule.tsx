import { EVENT_SCHEDULE_MAX_COUNT, type EventScheduleItem } from "../event-schedule";
import { GuidedField } from "./organizer-field-guidance";
import styles from "./organizer.module.css";

/** 活動時間（選填），草稿表單與已發布活動修正共用。 */
export function EventScheduleField({ items, editable, onChange }: {
  items: readonly EventScheduleItem[]; editable: boolean; onChange: (items: EventScheduleItem[]) => void;
}) {
  const edit = (index: number, patch: Partial<EventScheduleItem>) =>
    onChange(items.map((item, at) => at === index ? { ...item, ...patch } : item));
  return <div className={styles.full} data-organizer-field="event.schedule">
    <div className={styles.panelHead}><h4>活動時間（選填）</h4>
      {/* The next item usually starts when the last one ends. */}
      <button type="button" className={styles.secondary} disabled={!editable || items.length >= EVENT_SCHEDULE_MAX_COUNT}
        onClick={() => onChange([...items, { label: "", start: items.at(-1)?.end ?? "" }])}>新增時間</button></div>
    <small>例如：社團入場 09:30–10:30。各活動日相同；只有一個時間點時，結束留空。</small>
    {items.map((item, index) => <div className={`${styles.inlineFields} ${styles.scheduleFields}`} key={index}>
      <GuidedField target={`event.schedule.${index}`}>項目<input disabled={!editable} aria-label={`時間 ${index + 1} 項目`} value={item.label}
        onChange={(event) => edit(index, { label: event.target.value })} /></GuidedField>
      <label>開始<input type="time" disabled={!editable} aria-label={`時間 ${index + 1} 開始`} value={item.start}
        onChange={(event) => edit(index, { start: event.target.value })} /></label>
      <label>結束（選填）<input type="time" disabled={!editable} aria-label={`時間 ${index + 1} 結束`} value={item.end ?? ""}
        onChange={(event) => edit(index, { end: event.target.value || undefined })} /></label>
      <button type="button" className={styles.dangerText} disabled={!editable} aria-label={`移除時間 ${index + 1}`}
        onClick={() => onChange(items.filter((_, at) => at !== index))}>移除</button>
    </div>)}
  </div>;
}
