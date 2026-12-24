/** 活動時間：主辦選填的當日時程，例如「社團入場 09:30–10:30」。
 *
 * One list for the whole event. Like aliases, a definition without any carries
 * no `schedule` key, so artifacts approved before the field existed rebuild
 * byte-for-byte. The draft and the published definition share these rules.
 */
export type EventScheduleItem = {
  label: string;
  /** Taiwan wall-clock `HH:MM`. */
  start: string;
  /** Absent for a moment rather than a period, e.g. 活動結束. */
  end?: string;
};

export const EVENT_SCHEDULE_MAX_COUNT = 12;
export const EVENT_SCHEDULE_LABEL_MAX_LENGTH = 40;

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;
const text = (value: string) => value.normalize("NFKC").trim();

/** Trims every row and drops the ones left blank; null when it is not a list of rows. */
export function parseEventSchedule(value: unknown): EventScheduleItem[] | null {
  if (!Array.isArray(value)) return null;
  const items: EventScheduleItem[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object" || Object.keys(row).some((key) => !["label", "start", "end"].includes(key))) return null;
    const { label, start, end = "" } = row as Record<string, unknown>;
    if (typeof label !== "string" || typeof start !== "string" || typeof end !== "string") return null;
    const item = { label: text(label), start: text(start), ...(text(end) ? { end: text(end) } : {}) };
    if (item.label || item.start || item.end) items.push(item);
  }
  return items;
}

/** Why a row cannot be published, or null when it can. */
export function eventScheduleItemProblem({ label, start, end }: EventScheduleItem): string | null {
  if (!label) return "請填寫項目名稱。";
  if ([...label].length > EVENT_SCHEDULE_LABEL_MAX_LENGTH) return `項目名稱最多 ${EVENT_SCHEDULE_LABEL_MAX_LENGTH} 個字。`;
  if (!TIME.test(start)) return "請填寫開始時間。";
  if (end !== undefined && (!TIME.test(end) || end <= start)) return "結束時間必須晚於開始時間。";
  return null;
}

export const eventScheduleTime = ({ start, end }: EventScheduleItem) => end ? `${start}–${end}` : start;
