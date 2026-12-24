import { EVENT_ALIAS_MAX_COUNT, EVENT_ALIAS_MAX_LENGTH, eventAliasProblems } from "./event-aliases";
import { EVENT_SCHEDULE_MAX_COUNT, eventScheduleItemProblem, parseEventSchedule, type EventScheduleItem } from "./event-schedule";
import { parseEventImage, type EventImage } from "./event-image";

/** An event member; every member has the same rights (#546). */
export type OrganizerRole = "owner";

export type OrganizerCandidateStatus =
  | "draft"
  | "changes_requested"
  | "submitted"
  | "approved"
  | "publishing"
  | "published"
  | "failed"
  | "abandoned";

export type OrganizerValidationIssue = {
  severity: "error" | "warning";
  step: "event" | "venue" | "import" | "map" | "preview";
  code: string;
  row?: number;
  target?: string;
  boothCodes?: string[];
  message: string;
};

type OrganizerEventDay = { id: string; label: string; date: string };
type OrganizerVenueAssignment = {
  venueId: string;
  venueSpaceId: string;
  areaIds: string[];
  /** Display names keyed by internal area identity; absent on legacy drafts. */
  areaLabels?: Record<string, string>;
  mapTemplate: string;
  /** Event-specific. The catalog only supplies a default for a new assignment. */
  areaMode?: "imported" | "none";
};

export type OrganizerEventDraft = {
  schema: "organizer-event-draft/1";
  event: {
    id: string | null;
    name: string;
    /** 活動別稱. Absent when there are none, so older drafts stay byte-identical. */
    aliases?: string[];
    /** 活動圖片 (#396). Absent when there is none, for the same reason. */
    image?: EventImage;
    days: OrganizerEventDay[];
    /** 活動時間. Absent when there is none, for the same reason. */
    schedule?: EventScheduleItem[];
  };
  venue: {
    assignments: OrganizerVenueAssignment[];
  };
  officialSource: {
    label: string;
    url: string | null;
  };
  references?: {
    organizerAssignments: Array<{ organizerId: string; role: "lead" | "co-organizer" | "partner" }>;
    categoryCatalog: { id: string; organizerId: string; revision: string } | null;
  };
};

const ID = /^[a-z0-9][a-z0-9-]*$/u;
const AREA_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown) {
  return typeof value === "string" ? value.normalize("NFKC").trim() : "";
}

function httpsUrl(value: string | null) {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname !== "";
  } catch {
    return false;
  }
}

/** What a source is called when the organizer names it nothing (#397). The
 * address is what identifies it; a name is only a courtesy. */
export const ORGANIZER_DEFAULT_SOURCE_LABEL = "活動官方來源";

export function organizerSourceLabel(source: OrganizerEventDraft["officialSource"]) {
  return source.label || ORGANIZER_DEFAULT_SOURCE_LABEL;
}

export function createEmptyOrganizerEventDraft(tentativeName: string): OrganizerEventDraft {
  return {
    schema: "organizer-event-draft/1",
    event: { id: null, name: text(tentativeName), days: [] },
    venue: { assignments: [] },
    officialSource: { label: "", url: null },
  };
}

function localDate(now: Date) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** A new day continues the run: the day after the last dated day, or the
 * author's own today when the draft has no dated day yet. */
/** 第一天、第二天 rather than 第 1 日: the organizer is answering "which days
 * is the event on", and the ordinal is a name for the day, not a field they
 * are being asked to understand (#221 2.2). */
const DAY_ORDINALS = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
function dayOrdinalLabel(ordinal: number) {
  return `第${DAY_ORDINALS[ordinal - 1] ?? ordinal}天`;
}

export function nextOrganizerEventDay(days: readonly OrganizerEventDay[], now: Date): OrganizerEventDay {
  const taken = new Set(days.map((day) => day.id));
  let ordinal = 1;
  while (taken.has(String(ordinal))) ordinal += 1;
  const last = days.filter((day) => DATE.test(day.date) && !Number.isNaN(Date.parse(`${day.date}T00:00:00Z`))).at(-1);
  /* The very first day is a question, not an assumption. Filling it with
   * today made an unanswered field look answered, and the step counted itself
   * complete on a date nobody had chosen. Later days still follow the last
   * dated one, and fall back to today only because something is already there
   * to follow (#221 2.2). */
  const date = last
    ? new Date(Date.parse(`${last.date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)
    : days.length === 0 ? "" : localDate(now);
  return { id: String(ordinal), label: dayOrdinalLabel(ordinal), date };
}

/** Areas are a fact of the booth list, not something to type before the list
 * exists. The import derives them per venue space so the organizer checks a
 * result instead of guessing ids, and the import API keeps refusing any row
 * whose area was never declared — it is declared from the same rows.
 *
 * Import is replace semantics, so this is a replacement too: a configured space
 * the new file never mentions loses its areas rather than keeping the ones an
 * older file left behind. Keeping them would leave the space looking covered
 * while its booth rows are gone, and the prerequisite check — which reads an
 * empty area list as "the import never reached this space" — would stay
 * silent. */
export function withOrganizerImportedAreaIds(
  draft: OrganizerEventDraft,
  rows: readonly { venueSpaceId: string; areaId: string }[],
  labels: Record<string, Record<string, string>> = {},
  undividedSpaces: readonly string[] = [],
): OrganizerEventDraft {
  const autoUndivided = new Set(undividedSpaces);
  const bySpace = new Map<string, Set<string>>();
  for (const row of rows) {
    const areas = bySpace.get(row.venueSpaceId) ?? new Set<string>();
    areas.add(row.areaId);
    bySpace.set(row.venueSpaceId, areas);
  }
  return {
    ...draft,
    venue: {
      assignments: draft.venue.assignments.map((assignment) => {
        const markUndivided = assignment.areaMode === "none" || autoUndivided.has(assignment.venueSpaceId);
        const areaIds = markUndivided
          ? ["ALL"]
          : [...(bySpace.get(assignment.venueSpaceId) ?? [])].sort((a, b) => a.localeCompare(b, "en"));
        const areaLabels = markUndivided ? {} : Object.fromEntries(areaIds.flatMap((id) => {
          const supplied = Object.hasOwn(labels, assignment.venueSpaceId) ? labels[assignment.venueSpaceId] : undefined;
          const label = (supplied && Object.hasOwn(supplied, id) ? supplied[id]
            : assignment.areaLabels && Object.hasOwn(assignment.areaLabels, id) ? assignment.areaLabels[id] : "").trim();
          return label ? [[id, label]] : [];
        }));
        const rest = { ...assignment };
        delete rest.areaLabels;
        return {
          ...rest,
          ...(markUndivided ? { areaMode: "none" as const } : {}),
          areaIds,
          ...(Object.keys(areaLabels).length ? { areaLabels } : {}),
        };
      }),
    },
  };
}

/** Area ids reach public URLs, so a derived value still has to be url-safe.
 * The import preview flags the ones that are not instead of failing later. */
export function isOrganizerAreaId(value: string) {
  return AREA_ID.test(value);
}

export function normalizeOrganizerAreaName(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ");
}

/** A draft keys areas per 場地, so every undivided space stores `ALL`, while a
 * published event lists areas event-wide and each one names exactly one 場地.
 * An id that more than one space uses is published as `<id>-<venueSpaceId>`;
 * an id only one space uses is published unchanged, so events that were already
 * publishable keep their bytes. `draftOf` reads a published id back. */
export function organizerPublishedAreaIds(assignments: readonly Pick<OrganizerVenueAssignment, "venueSpaceId" | "areaIds">[]) {
  const spaces = new Map<string, Set<string>>();
  for (const assignment of assignments) for (const id of assignment.areaIds) {
    spaces.set(id, (spaces.get(id) ?? new Set()).add(assignment.venueSpaceId));
  }
  const publish = (venueSpaceId: string, areaId: string) =>
    (spaces.get(areaId)?.size ?? 0) > 1 ? `${areaId}-${venueSpaceId}` : areaId;
  return {
    publish,
    draftOf(publishedId: string) {
      for (const { venueSpaceId, areaIds } of assignments) for (const areaId of areaIds) {
        if (publish(venueSpaceId, areaId) === publishedId) return { venueSpaceId, areaId };
      }
      return null;
    },
  };
}

/** Keep names separate from placement IDs. The candidate version namespaces
 * new numbers so a later import cannot reuse a removed area's map identity. */
export function createOrganizerAreaNames(
  assignments: readonly Pick<OrganizerVenueAssignment, "venueSpaceId" | "areaIds" | "areaLabels">[],
  generation: number,
  mode: "import" | "edit",
) {
  const spaces = new Map<string, Map<string, string>>();
  const used = new Set(assignments.flatMap(assignment => assignment.areaIds));
  const idCounts = new Map<string, number>();
  for (const assignment of assignments) for (const id of assignment.areaIds) idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
  let next = 1;
  const labels = new Map<string, Map<string, string>>();
  for (const assignment of assignments) {
    const names = new Map<string, string>();
    for (const id of [...assignment.areaIds].sort()) {
      // Historical per-space codes can collide. New imports must not carry
      // that collision into the event-wide area list used by publication.
      if (mode === "import" && idCounts.get(id) !== 1) continue;
      const name = normalizeOrganizerAreaName(assignment.areaLabels && Object.hasOwn(assignment.areaLabels, id) ? assignment.areaLabels[id] || id : id);
      if (!names.has(name)) names.set(name, id);
    }
    spaces.set(assignment.venueSpaceId, names);
  }
  return {
    resolve(venueSpaceId: string, value: string) {
      const name = normalizeOrganizerAreaName(value);
      if (!name) return "";
      const space = spaces.get(venueSpaceId) ?? new Map<string, string>();
      spaces.set(venueSpaceId, space);
      let id = space.get(name);
      if (!id) {
        do { id = `area-${generation}-${next++}`; } while (used.has(id));
        space.set(name, id); used.add(id);
      }
      const names = labels.get(venueSpaceId) ?? new Map<string, string>();
      names.set(id, name); labels.set(venueSpaceId, names);
      return id;
    },
    labels: () => Object.fromEntries([...labels].map(([spaceId, names]) => [spaceId, Object.fromEntries(names)])),
  };
}

export function parseOrganizerEventDraft(value: unknown): OrganizerEventDraft | null {
  if (!record(value) || value.schema !== "organizer-event-draft/1"
    || !record(value.event) || !record(value.venue) || !record(value.officialSource)
    || !Array.isArray(value.event.days) || !Array.isArray(value.venue.assignments)) return null;
  const eventId = value.event.id === null ? null : text(value.event.id);
  const name = text(value.event.name);
  // aliases is a list of text: anything else is malformed, not an empty row.
  if (value.event.aliases !== undefined && (!Array.isArray(value.event.aliases)
    || value.event.aliases.some((alias) => typeof alias !== "string"))) return null;
  // A row left blank in the form is not an alias; it drops out on save.
  const aliases = (value.event.aliases ?? []).map(text).filter(Boolean);
  const image = value.event.image === undefined ? undefined : parseEventImage(value.event.image);
  if (image === null) return null;
  const schedule = parseEventSchedule(value.event.schedule ?? []);
  if (!schedule) return null;
  const days: OrganizerEventDay[] = [];
  for (const day of value.event.days) {
    if (!record(day)) return null;
    days.push({ id: text(day.id), label: text(day.label), date: text(day.date) });
  }
  const assignments: OrganizerVenueAssignment[] = [];
  for (const assignment of value.venue.assignments) {
    if (!record(assignment) || !Array.isArray(assignment.areaIds)) return null;
    const hasAreaMode = Object.prototype.hasOwnProperty.call(assignment, "areaMode");
    if (hasAreaMode && assignment.areaMode !== "imported" && assignment.areaMode !== "none") return null;
    const areaIds = assignment.areaIds.map(text);
    if (assignment.areaLabels !== undefined && (!record(assignment.areaLabels)
      || Object.entries(assignment.areaLabels).some(([id, label]) => !areaIds.includes(id) || typeof label !== "string"))) return null;
    const areaLabels = Object.fromEntries(Object.entries(assignment.areaLabels ?? {}).map(([id, label]) => [id, text(label)]).filter(([, label]) => label));
    if (assignment.areaMode === "none" && (areaIds.length !== 1 || areaIds[0] !== "ALL")) return null;
    assignments.push({
      venueId: text(assignment.venueId),
      venueSpaceId: text(assignment.venueSpaceId),
      areaIds,
      ...(Object.keys(areaLabels).length ? { areaLabels } : {}),
      mapTemplate: text(assignment.mapTemplate) || "TAIWAN_GENERIC_V1",
      ...(assignment.areaMode === "imported" || assignment.areaMode === "none"
        ? { areaMode: assignment.areaMode }
        : {}),
    });
  }
  const sourceUrl = value.officialSource.url === null || value.officialSource.url === undefined
    ? null
    : text(value.officialSource.url);
  let references: OrganizerEventDraft["references"];
  if (value.references !== undefined) {
    const input = value.references;
    if (!record(input) || !Array.isArray(input.organizerAssignments)) return null;
    const organizerAssignments: NonNullable<OrganizerEventDraft["references"]>["organizerAssignments"] = [];
    for (const assignment of input.organizerAssignments) {
      if (!record(assignment) || !["lead", "co-organizer", "partner"].includes(String(assignment.role))) return null;
      organizerAssignments.push({ organizerId: text(assignment.organizerId), role: assignment.role as "lead" | "co-organizer" | "partner" });
    }
    const category = input.categoryCatalog;
    if (category !== null && !record(category)) return null;
    references = { organizerAssignments, categoryCatalog: category === null ? null : {
      id: text(category.id), organizerId: text(category.organizerId), revision: text(category.revision),
    } };
  }
  return {
    schema: "organizer-event-draft/1",
    event: { id: eventId, name, ...(aliases.length > 0 ? { aliases } : {}), ...(image ? { image } : {}), days, ...(schedule.length > 0 ? { schedule } : {}) },
    venue: { assignments },
    officialSource: { label: text(value.officialSource.label), url: sourceUrl },
    ...(references ? { references } : {}),
  };
}

export function serializeOrganizerEventDraft(value: unknown) {
  const draft = parseOrganizerEventDraft(value);
  if (!draft) return null;
  const json = JSON.stringify(draft);
  return new TextEncoder().encode(json).byteLength <= 1024 * 1024 ? { draft, json } : null;
}

/** The venue rows waiting on a choice, as opposed to rows carrying a wrong
 * one. Saving refuses both, so the save handler and the form that leads to it
 * read the pending rows from here rather than each restating the condition
 * in its own words (#222). */
export function organizerPendingVenueSelections(draft: OrganizerEventDraft): OrganizerValidationIssue[] {
  return validateOrganizerEventDraft(draft).filter((issue) =>
    issue.code === "missing_venue_selection" || issue.code === "missing_venue_space_selection");
}

export function validateOrganizerEventDraft(draft: OrganizerEventDraft): OrganizerValidationIssue[] {
  const issues: OrganizerValidationIssue[] = [];
  const add = (issue: OrganizerValidationIssue) => issues.push(issue);
  if (!draft.event.name) add({ severity: "error", step: "event", code: "missing_name", target: "event.name", message: "活動名稱為必填。" });
  // The form checks what is typed before it is saved, and saving trims each
  // alias and drops a row left blank. Judge the aliases as they will be saved,
  // but name the row the organizer is looking at.
  const aliasRows = (draft.event.aliases ?? []).flatMap((alias, row) => text(alias) ? [{ alias: text(alias), row }] : []);
  for (const problem of eventAliasProblems(text(draft.event.name), aliasRows.map(({ alias }) => alias))) {
    if (problem.code === "too_many_aliases") { add({ severity: "error", step: "event", code: problem.code, target: "event.aliases", message: `活動別稱最多 ${EVENT_ALIAS_MAX_COUNT} 個。` }); continue; }
    const row = aliasRows[problem.index].row;
    if (problem.code === "invalid_alias") add({ severity: "error", step: "event", code: problem.code, row: row + 1, target: `event.aliases.${row}`, message: `活動別稱 ${row + 1} 最多 ${EVENT_ALIAS_MAX_LENGTH} 個字。` });
    else add({ severity: "error", step: "event", code: problem.code, row: row + 1, target: `event.aliases.${row}`, message: `活動別稱 ${row + 1} 和活動名稱或其他別稱重複。` });
  }
  if (!draft.event.id) add({ severity: "error", step: "event", code: "missing_event_id", target: "event.id", message: "活動代碼為必填。" });
  else if (!ID.test(draft.event.id)) add({ severity: "error", step: "event", code: "invalid_event_id", target: "event.id", message: "活動代碼只能使用小寫英數字與連字號。" });
  if (draft.event.days.length === 0) add({ severity: "error", step: "event", code: "missing_days", target: "event.days", message: "至少需要一個活動日。" });
  const dayIds = new Set<string>();
  draft.event.days.forEach((day, row) => {
    if (!ID.test(day.id) || !day.label || !DATE.test(day.date) || Number.isNaN(Date.parse(`${day.date}T00:00:00Z`))) {
      add({ severity: "error", step: "event", code: "invalid_day", row: row + 1, target: `event.days.${row}`, message: "活動日需要代碼、名稱與日期。" });
    }
    if (dayIds.has(day.id)) add({ severity: "error", step: "event", code: "duplicate_day", row: row + 1, target: `event.days.${row}.id`, message: `活動日 ${day.id} 重複。` });
    dayIds.add(day.id);
  });
  // Judged as saved, like aliases: a row left blank drops out.
  const schedule = draft.event.schedule ?? [];
  if ((parseEventSchedule(schedule)?.length ?? 0) > EVENT_SCHEDULE_MAX_COUNT) add({ severity: "error", step: "event", code: "too_many_schedule_items", target: "event.schedule", message: `活動時間最多 ${EVENT_SCHEDULE_MAX_COUNT} 項。` });
  schedule.forEach((row, index) => {
    const item = parseEventSchedule([row])?.[0];
    const problem = item && eventScheduleItemProblem(item);
    if (problem) add({ severity: "error", step: "event", code: "invalid_schedule_item", row: index + 1, target: `event.schedule.${index}`, message: `活動時間 ${index + 1}：${problem}` });
  });
  if (draft.venue.assignments.length === 0) add({ severity: "error", step: "venue", code: "missing_venue", target: "venue.assignments", message: "至少需要一個場地。" });
  const spaces = new Set<string>();
  draft.venue.assignments.forEach((assignment, row) => {
    if (!assignment.venueId) add({ severity: "error", step: "venue", code: "missing_venue_selection", row: row + 1, target: `venue.assignments.${row}.venueId`, message: `場地 ${row + 1}：尚未選擇場館，請從清單選擇或建立新場館。` });
    else if (!ID.test(assignment.venueId)) add({ severity: "error", step: "venue", code: "invalid_venue_selection", row: row + 1, target: `venue.assignments.${row}.venueId`, message: "場館選項格式無效，請重新選擇。" });
    if (!assignment.venueSpaceId) add({ severity: "error", step: "venue", code: "missing_venue_space_selection", row: row + 1, target: `venue.assignments.${row}.venueSpaceId`, message: `場地 ${row + 1}：尚未選擇場館內的場地，請從清單選擇或新增場地。` });
    else if (!ID.test(assignment.venueSpaceId)) add({ severity: "error", step: "venue", code: "invalid_venue_space_selection", row: row + 1, target: `venue.assignments.${row}.venueSpaceId`, message: "場地選項格式無效，請重新選擇。" });
    if (!assignment.mapTemplate) add({ severity: "error", step: "venue", code: "missing_map_template", row: row + 1, target: `venue.assignments.${row}.mapTemplate`, message: "請選擇地圖模板。" });
    if (assignment.areaMode !== undefined && assignment.areaMode !== "imported" && assignment.areaMode !== "none") {
      add({ severity: "error", step: "venue", code: "invalid_area_mode", row: row + 1, target: `venue.assignments.${row}.areaMode`, message: "展區方式無效，請重新選擇。" });
    }
    if (assignment.areaMode === "none" && (assignment.areaIds.length !== 1 || assignment.areaIds[0] !== "ALL")) {
      add({ severity: "error", step: "venue", code: "invalid_no_division_areas", row: row + 1, target: `venue.assignments.${row}.areaIds`, message: "這個場地設為無分區，卻帶著展區資料，請重新選擇展區方式。" });
    }
    if (assignment.areaIds.some((area) => !AREA_ID.test(area))) {
      add({ severity: "error", step: "venue", code: "invalid_area", row: row + 1, target: `venue.assignments.${row}.areaIds`, message: "匯入的展區代碼格式無效。" });
    }
    if (Object.entries(assignment.areaLabels ?? {}).some(([id, label]) => !assignment.areaIds.includes(id) || !label.trim() || label.length > 60)) {
      add({ severity: "error", step: "venue", code: "invalid_area_label", row: row + 1, target: `venue.assignments.${row}.areaLabels`, message: "展區顯示名稱須對應已匯入的代碼，且不超過 60 字。" });
    }
    // Two rows still waiting on a choice are two pending items, not the same
    // space chosen twice; blank only collides with blank (#222).
    if (assignment.venueSpaceId && spaces.has(assignment.venueSpaceId)) add({ severity: "error", step: "venue", code: "duplicate_space", row: row + 1, target: `venue.assignments.${row}.venueSpaceId`, message: "同一個場地重複選取。" });
    if (assignment.venueSpaceId) spaces.add(assignment.venueSpaceId);
  });
  if (!httpsUrl(draft.officialSource.url)) add({ severity: "error", step: "event", code: "invalid_source_url", target: "officialSource.url", message: "官方公告網址必須使用 HTTPS。" });
  return issues;
}
