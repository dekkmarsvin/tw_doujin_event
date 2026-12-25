import sampleDefinition from "../fixtures/events/sample/event.json";
import sampleReferences from "../fixtures/events/sample/reference-records.json";
import sampleTwoDefinition from "../fixtures/events/sample-two/event.json";
import sampleTwoReferences from "../fixtures/events/sample-two/reference-records.json";
import { circleCategoryLabels, parseCircleCategoryCatalog, type CircleCategoryCatalog } from "./circle-categories";
import { eventAliasProblems } from "./event-aliases";
import { EVENT_SCHEDULE_MAX_COUNT, eventScheduleItemProblem, parseEventSchedule, type EventScheduleItem } from "./event-schedule";
import { VENUE_OVERVIEW_SCHEMA, parseVenueOverviewRecord, venueOverviewSpaceIds, type VenueOverviewRecord } from "./venue-overview.mjs";

declare const __PUBLISHED_EVENTS__: readonly { definition: unknown; references: unknown }[];

export const EVENT_DEFINITION_SCHEMA = "event-definition/3" as const;

export type EventDayDefinition<TDay extends string | number = string | number> = { id: TDay; label: string; dateLabel: string };
export type EventAreaDefinition<TArea extends string = string> = { id: TArea; label: string; shortLabel: string };
type OfficialDataDefinition = { adapter: string; eventUrl: string; boothListUrls: Readonly<Record<string, string>> };
export type OrganizerRole = "lead" | "co-organizer" | "partner";
type OrganizerAssignment = { organizerId: string; role: OrganizerRole; name: string; officialUrl: string };
type CategoryCatalogReference = { organizerId: string; id: string; revision: string };
type VenueAssignment<TArea extends string = string> = {
  venueId: string;
  venueName: string;
  venueOfficialUrl: string;
  /** The venue's address as its official page prints it; absent in data pinned before #395. */
  venueAddress?: string;
  venueSpaceId: string;
  venueSpaceName: string;
  areaIds: readonly TArea[];
};

export type EventDefinition<TDay extends string | number = string | number, TArea extends string = string> = {
  schema: typeof EVENT_DEFINITION_SCHEMA;
  id: string;
  name: string;
  /** 活動別稱, first one the short name. Absent rather than empty (ADR-0068). */
  aliases?: readonly string[];
  /** Compatibility display label derived from the first pinned venue assignment. */
  venue: string;
  dateRangeLabel: string;
  dataUpdatedAt: string;
  dataLastUpdatedLabel: string;
  eventEndsAt: string;
  mapTemplate: string;
  areaMode: "single" | "switchable";
  days: readonly EventDayDefinition<TDay>[];
  /** 活動時間, the same on every day. Absent rather than empty. */
  schedule?: readonly EventScheduleItem[];
  areas: readonly EventAreaDefinition<TArea>[];
  organizerAssignments: readonly OrganizerAssignment[];
  categoryCatalog: CategoryCatalogReference;
  venueAssignments: readonly VenueAssignment<TArea>[];
  circleCategories: CircleCategoryCatalog;
  genres: readonly string[];
  officialData: OfficialDataDefinition;
  /** 活動圖片 (#396): already public when this definition is. Absent when none. */
  image?: { url: string; width: number; height: number };
  /** 單一場館園區總覽 (#578, #592): 單一場館活動（單一場地或多場地皆可）且涵蓋全部分配場地時存在。 */
  venueOverview?: VenueOverviewRecord;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function requireOnlyKeys(value: Record<string, unknown>, allowed: readonly string[], label: string) {
  const unknown = Object.keys(value).find((key) => !allowed.includes(key));
  if (unknown) throw new Error(`${label} contains unknown field ${unknown}.`);
}

function https(value: unknown): value is string {
  if (!nonempty(value) || !value.startsWith("https://")) return false;
  try { return new URL(value).protocol === "https:"; } catch { return false; }
}

function isoInstant(value: unknown): value is string {
  if (!nonempty(value)) return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-](\d{2}):(\d{2}))$/.exec(value);
  if (!match) return false;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, offsetHourText = "0", offsetMinuteText = "0"] = match;
  const [year, month, day, hour, minute, second, offsetHour, offsetMinute] = [
    yearText, monthText, dayText, hourText, minuteText, secondText, offsetHourText, offsetMinuteText,
  ].map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth
    && hour <= 23 && minute <= 59 && second <= 59 && offsetHour <= 23 && offsetMinute <= 59
    && !Number.isNaN(Date.parse(value));
}

function dataDateLabel(value: string) {
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  return `${year} 年 ${month} 月 ${day} 日`;
}

function referenceRecords(value: unknown) {
  if (!Array.isArray(value) || !value.every(isRecord)) throw new Error("Event reference records are missing or invalid.");
  return value;
}

function findReference(
  records: Record<string, unknown>[],
  schema: string,
  id: string,
  matchesSelection: (record: Record<string, unknown>) => boolean = () => true,
) {
  const matches = records.filter((record) => record.schema === schema && record.id === id && matchesSelection(record));
  if (matches.length !== 1) throw new Error(`Event reference ${schema}:${id} must resolve exactly once.`);
  return matches[0];
}

/** Strict at the boundary: v2 and malformed v3 sources are rejected rather
 * than silently inheriting the new organizer or venue-space semantics. */
export function parseEventDefinition(value: unknown, references: unknown): EventDefinition {
  if (!isRecord(value) || value.schema !== EVENT_DEFINITION_SCHEMA) throw new Error("Unsupported event definition schema.");
  requireOnlyKeys(value, [
    "schema", "id", "name", "aliases", "dateRangeLabel", "dataUpdatedAt", "eventEndsAt", "mapTemplate", "areaMode",
    "days", "schedule", "areas", "organizerAssignments", "categoryCatalog", "venueAssignments", "officialData", "image",
  ], "Event definition");
  for (const key of ["id", "name", "dateRangeLabel", "dataUpdatedAt", "eventEndsAt", "mapTemplate"] as const) {
    if (!nonempty(value[key])) throw new Error(`Event definition ${key} must be a non-empty string.`);
  }
  // Present means at least one: an empty list has one spelling, the missing key.
  if (value.aliases !== undefined && (!Array.isArray(value.aliases) || value.aliases.length === 0
    || !value.aliases.every((alias) => typeof alias === "string")
    || eventAliasProblems(value.name as string, value.aliases).length > 0)) {
    throw new Error("Event definition aliases are invalid.");
  }
  const aliases = value.aliases as readonly string[] | undefined;
  const schedule = value.schedule === undefined ? undefined : parseEventSchedule(value.schedule);
  if (schedule !== undefined && (!schedule?.length || schedule.length > EVENT_SCHEDULE_MAX_COUNT || schedule.some(eventScheduleItemProblem))) {
    throw new Error("Event definition schedule is invalid.");
  }
  if (value.image !== undefined) {
    const image = value.image;
    if (!isRecord(image)) throw new Error("Event definition image is invalid.");
    requireOnlyKeys(image, ["url", "width", "height"], "Event definition image");
    if (!https(image.url) || !Number.isSafeInteger(image.width) || (image.width as number) <= 0
      || !Number.isSafeInteger(image.height) || (image.height as number) <= 0) throw new Error("Event definition image is invalid.");
  }
  const image = value.image as EventDefinition["image"];
  if (!isoInstant(value.dataUpdatedAt) || !isoInstant(value.eventEndsAt)) {
    throw new Error("Event definition timestamps must be valid ISO instants.");
  }
  if (value.areaMode !== "single" && value.areaMode !== "switchable") throw new Error("Event definition areaMode is invalid.");
  if (!Array.isArray(value.days) || value.days.length === 0 || !value.days.every((day) =>
    isRecord(day) && ((typeof day.id === "string" && nonempty(day.id)) || typeof day.id === "number")
      && nonempty(day.label) && nonempty(day.dateLabel))) {
    throw new Error("Event definition days are invalid.");
  }
  if (!Array.isArray(value.areas) || value.areas.length === 0 || !value.areas.every((area) =>
    isRecord(area) && nonempty(area.id) && nonempty(area.label) && nonempty(area.shortLabel))) {
    throw new Error("Event definition areas are invalid.");
  }
  value.days.forEach((day) => requireOnlyKeys(day, ["id", "label", "dateLabel"], "Event day"));
  value.areas.forEach((area) => requireOnlyKeys(area, ["id", "label", "shortLabel"], "Event area"));
  const days = value.days as EventDayDefinition[];
  const areas = value.areas as EventAreaDefinition[];
  const dayIds = new Set(days.map((day) => String(day.id)));
  if (dayIds.size !== days.length || new Set(areas.map((area) => area.id)).size !== areas.length) {
    throw new Error("Event definition day and area ids must be unique.");
  }

  if (!isRecord(value.officialData) || !nonempty(value.officialData.adapter) || !https(value.officialData.eventUrl)
    || !isRecord(value.officialData.boothListUrls) || !Object.values(value.officialData.boothListUrls).every(https)) {
    throw new Error("Event definition officialData is invalid.");
  }
  requireOnlyKeys(value.officialData, ["adapter", "eventUrl", "boothListUrls"], "Event officialData");
  const boothListDays = Object.keys(value.officialData.boothListUrls);
  if (boothListDays.length !== days.length || !boothListDays.every((day) => dayIds.has(day))) {
    throw new Error("Event definition day ids must cover official booth lists.");
  }

  const records = referenceRecords(references);
  if (!Array.isArray(value.organizerAssignments) || value.organizerAssignments.length === 0) {
    throw new Error("Event definition organizer assignments are invalid.");
  }
  const organizerAssignments = value.organizerAssignments.map((assignment, index) => {
    if (!isRecord(assignment) || !nonempty(assignment.organizerId)
      || !["lead", "co-organizer", "partner"].includes(String(assignment.role))) {
      throw new Error(`Event organizer assignment ${index} is invalid.`);
    }
    requireOnlyKeys(assignment, ["organizerId", "role"], `Event organizer assignment ${index}`);
    const organizer = findReference(records, "organizer/1", assignment.organizerId);
    if (!nonempty(organizer.name) || !https(organizer.officialUrl)) throw new Error(`Organizer ${assignment.organizerId} is invalid.`);
    return { organizerId: assignment.organizerId, role: assignment.role as OrganizerRole, name: organizer.name, officialUrl: organizer.officialUrl };
  });
  if (new Set(organizerAssignments.map(({ organizerId }) => organizerId)).size !== organizerAssignments.length
    || organizerAssignments.filter(({ role }) => role === "lead").length !== 1) {
    throw new Error("Event definition must assign unique organizers and exactly one lead.");
  }

  const categoryCatalog = value.categoryCatalog;
  if (!isRecord(categoryCatalog) || !nonempty(categoryCatalog.organizerId)
    || !nonempty(categoryCatalog.id) || !nonempty(categoryCatalog.revision)) {
    throw new Error("Event definition category catalog reference is invalid.");
  }
  requireOnlyKeys(categoryCatalog, ["organizerId", "id", "revision"], "Event category catalog reference");
  if (!organizerAssignments.some(({ organizerId }) => organizerId === categoryCatalog.organizerId)) {
    throw new Error("Event category catalog organizer is not assigned to the event.");
  }
  const categoryRecord = findReference(
    records,
    "category-catalog/1",
    categoryCatalog.id,
    (record) => record.organizerId === categoryCatalog.organizerId && record.revision === categoryCatalog.revision,
  );
  if (categoryRecord.organizerId !== categoryCatalog.organizerId || categoryRecord.revision !== categoryCatalog.revision
    || !Array.isArray(categoryRecord.sources) || categoryRecord.sources.length === 0
    || !categoryRecord.sources.every((source) => isRecord(source) && nonempty(source.id)
      && https(source.url) && nonempty(source.retrievedAt))) {
    throw new Error("Event category catalog reference does not match pinned data.");
  }
  const categoryOrganizer = organizerAssignments.find(({ organizerId }) => organizerId === categoryCatalog.organizerId)!;
  const circleCategories = parseCircleCategoryCatalog({
    schema: "circle-category-catalog/1",
    sources: categoryRecord.sources.map((source) => ({
      id: source.id,
      provider: categoryOrganizer.name,
      url: source.url,
      retrievedAt: source.retrievedAt,
    })),
    categories: categoryRecord.categories,
  });

  if (!Array.isArray(value.venueAssignments) || value.venueAssignments.length === 0) {
    throw new Error("Event definition venue assignments are invalid.");
  }
  const areaIds = new Set(areas.map(({ id }) => id));
  const assignedAreaIds: string[] = [];
  const venueAssignments = value.venueAssignments.map((assignment, index) => {
    if (!isRecord(assignment) || !nonempty(assignment.venueId) || !nonempty(assignment.venueSpaceId)
      || !Array.isArray(assignment.areaIds) || assignment.areaIds.length === 0 || !assignment.areaIds.every(nonempty)) {
      throw new Error(`Event venue assignment ${index} is invalid.`);
    }
    requireOnlyKeys(assignment, ["venueId", "venueSpaceId", "areaIds"], `Event venue assignment ${index}`);
    const venue = findReference(records, "venue/1", assignment.venueId);
    const venueSpace = findReference(records, "venue-space/1", assignment.venueSpaceId);
    if (venueSpace.venueId !== assignment.venueId || !nonempty(venue.name) || !https(venue.officialUrl) || !nonempty(venueSpace.name)
      || (venue.address !== undefined && !nonempty(venue.address))) {
      throw new Error(`Event venue assignment ${index} does not match pinned data.`);
    }
    assignedAreaIds.push(...assignment.areaIds);
    return {
      venueId: assignment.venueId,
      venueName: venue.name,
      venueOfficialUrl: venue.officialUrl,
      ...(nonempty(venue.address) ? { venueAddress: venue.address } : {}),
      venueSpaceId: assignment.venueSpaceId,
      venueSpaceName: venueSpace.name,
      areaIds: [...assignment.areaIds] as string[],
    };
  });
  if (new Set(venueAssignments.map(({ venueSpaceId }) => venueSpaceId)).size !== venueAssignments.length
    || assignedAreaIds.length !== areaIds.size || new Set(assignedAreaIds).size !== assignedAreaIds.length
    || assignedAreaIds.some((id) => !areaIds.has(id))) {
    throw new Error("Event venue assignments must uniquely cover every area.");
  }

  const assignedByVenue = new Map<string, string[]>();
  for (const assignment of venueAssignments) {
    const list = assignedByVenue.get(assignment.venueId) ?? [];
    list.push(assignment.venueSpaceId);
    assignedByVenue.set(assignment.venueId, list);
  }
  const overviews = new Map<string, VenueOverviewRecord>();
  for (const record of records) {
    if (record.schema !== VENUE_OVERVIEW_SCHEMA) continue;
    const overview = parseVenueOverviewRecord(record, "Event reference venue-overview");
    if (overviews.has(overview.venueId)) throw new Error(`Duplicate venue-overview for ${overview.venueId}.`);
    const assignedSpaces = assignedByVenue.get(overview.venueId);
    if (!assignedSpaces) throw new Error(`Venue-overview ${overview.venueId} is not assigned to event ${value.id}.`);
    const overviewSpaces = venueOverviewSpaceIds(overview);
    if (assignedSpaces.some((spaceId) => !overviewSpaces.has(spaceId))) {
      throw new Error(`Venue-overview ${overview.venueId} does not cover every assigned venue space.`);
    }
    overviews.set(overview.venueId, overview);
  }
  const singleVenueId = assignedByVenue.size === 1 ? venueAssignments[0].venueId : null;
  const venueOverview = singleVenueId ? overviews.get(singleVenueId) : undefined;

  return {
    schema: EVENT_DEFINITION_SCHEMA,
    id: value.id as string,
    name: value.name as string,
    ...(aliases ? { aliases: [...aliases] } : {}),
    venue: venueAssignments[0].venueName,
    dateRangeLabel: value.dateRangeLabel as string,
    dataUpdatedAt: value.dataUpdatedAt as string,
    eventEndsAt: value.eventEndsAt as string,
    mapTemplate: value.mapTemplate as string,
    areaMode: value.areaMode,
    days,
    ...(schedule ? { schedule } : {}),
    areas,
    organizerAssignments,
    categoryCatalog: categoryCatalog as unknown as CategoryCatalogReference,
    venueAssignments,
    circleCategories,
    genres: circleCategoryLabels(circleCategories),
    officialData: value.officialData as OfficialDataDefinition,
    dataLastUpdatedLabel: dataDateLabel(value.dataUpdatedAt as string),
    ...(image ? { image: { url: image.url, width: image.width, height: image.height } } : {}),
    ...(venueOverview ? { venueOverview } : {}),
  };
}

type InjectedEvent = { definition: unknown; references: unknown; version?: string };

/**
 * In a deployed page the server writes the published events into a JSON data
 * block (`functions/_published-events-html.ts`), so publishing needs no
 * rebuild. The dev server and fixture builds still bake staged events in with
 * Vite's `define`. Outside a browser (tests, Functions) the sample fixture
 * stands in, as it always has.
 */
function injectedEvents(): readonly InjectedEvent[] {
  if (typeof document !== "undefined") {
    const block = document.getElementById("published-events");
    if (block?.textContent) return JSON.parse(block.textContent) as InjectedEvent[];
  }
  if (typeof __PUBLISHED_EVENTS__ !== "undefined") return __PUBLISHED_EVENTS__;
  return typeof document === "undefined" ? [{ definition: sampleDefinition, references: sampleReferences }] : [];
}

/**
 * Exactly the events this site serves, in the order a reader is offered them.
 * The set comes from the published data, so adding an event is a data change:
 * no event is named in code, and nothing here is a per-event constant.
 */
const INJECTED_EVENTS = injectedEvents();
export const PUBLISHED_EVENTS: readonly EventDefinition[] = INJECTED_EVENTS
  .map(({ definition, references }) => parseEventDefinition(definition, references));

const PUBLISHED_VERSIONS = new Map(INJECTED_EVENTS.flatMap(({ definition, version }) => {
  const id = (definition as { id?: unknown } | null)?.id;
  return typeof id === "string" && typeof version === "string" ? [[id, version] as const] : [];
}));

/**
 * Where a published event file is read from. A deployed page knows each
 * event's version, and every file of one version has its own URL, so the
 * offline cache can never pair one version's catalog with another's map
 * (#546). Staged development data has no version and keeps the plain path.
 */
export function eventDataPath(eventId: string, relativePath: string, version = PUBLISHED_VERSIONS.get(eventId)) {
  const file = relativePath.split("/").map(encodeURIComponent).join("/");
  return `/data/events/${encodeURIComponent(eventId)}/${version ? `v/${encodeURIComponent(version)}/` : ""}${file}`;
}

const PUBLISHED_IDS = new Set(PUBLISHED_EVENTS.map((event) => event.id));
// Fixtures stay resolvable so tests and the dev server can name them, but they
// are never published: `getPublishedEvent` is what any public surface asks.
const fixtureDefinitions = [
  parseEventDefinition(sampleDefinition, sampleReferences),
  parseEventDefinition(sampleTwoDefinition, sampleTwoReferences),
];
const EVENT_DEFINITIONS: readonly EventDefinition[] = [
  ...PUBLISHED_EVENTS,
  ...fixtureDefinitions.filter((event) => !PUBLISHED_IDS.has(event.id)),
];

export const EVENT_REGISTRY: ReadonlyMap<string, EventDefinition> = new Map(EVENT_DEFINITIONS.map((event) => [event.id, event]));

export function getEventDefinition(eventId: string) {
  return EVENT_REGISTRY.get(eventId) ?? null;
}

/** Resolves only to something a reader may reach; unpublished ids give null. */
export function getPublishedEvent(eventId: string) {
  return PUBLISHED_EVENTS.find((event) => event.id === eventId) ?? null;
}

/**
 * The event to show when a URL names none. It is a default, not a product
 * concept: nothing may assume it is the only event that exists.
 */
export const ACTIVE_EVENT = PUBLISHED_EVENTS[0];
export const ACTIVE_EVENT_ID = ACTIVE_EVENT.id;

export function eventUsesVenueSpaceSwitcher(event: EventDefinition) {
  return event.venueAssignments.length > 1;
}

/**
 * A map artifact covers one day in one venue space, so an event needs scoped
 * maps as soon as it has more than one such pair -- two days in a single hall
 * counts, because a hall can be re-laid out overnight. This is deliberately not
 * `eventUsesVenueSpaceSwitcher`: that one answers whether the reader shows a
 * venue-space picker, which stays false for a single hall no matter how many
 * days it runs.
 */
export function eventUsesScopedMaps(event: Pick<EventDefinition, "days" | "venueAssignments">) {
  return event.days.length * event.venueAssignments.length > 1;
}

export function venueAssignmentForArea(event: EventDefinition, areaId: string) {
  return event.venueAssignments.find(({ areaIds }) => areaIds.includes(areaId)) ?? event.venueAssignments[0];
}

export function venueAssignmentForVenueSpace(event: EventDefinition, venueSpaceId: string) {
  return event.venueAssignments.find((assignment) => assignment.venueSpaceId === venueSpaceId) ?? event.venueAssignments[0];
}
