import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { buildOfficialCatalogPayload } from "../../scripts/official-catalog-core.mjs";
import { buildOrganizerCircleGrouping } from "../../app/organizer-circle-groups.mjs";
import { planCircleIdentityRegistryUpdate } from "../../app/circle-identity-registry.mjs";
import { EVENT_DATA_REPOSITORY, parseEventDataPin } from "../../app/event-data-pin.mjs";

export const hash = (text) => createHash("sha256").update(text).digest("hex");
export async function amendmentFixture(runner, adjustSnapshot = () => {}) {
  const builder = await runner.import("/app/publication-artifacts.ts");
  const catalog = await runner.import("/app/organizer-reference-catalog.ts");
  const now = Date.parse("2026-09-15T00:00:00.000Z");
  const organizer = catalog.createOrganizerReference({ name: "測試主辦", sourceUrl: "https://organizer.example/" }, now);
  const categories = catalog.createCategoryReference({ name: "官方分類", sourceUrl: "https://organizer.example/categories", categories: [{ label: "原創" }] }, organizer.id, now);
  const draft = { schema: "organizer-event-draft/1", event: { id: "event-alpha", name: "測試活動", days: [{ id: "1", label: "第一天", date: "2026-11-07" }] },
    venue: { assignments: [{ venueId: "taipei-expo-park-zhengyan-hall", venueSpaceId: "zhengyan-exhibition-area", areaIds: ["A", "B"], mapTemplate: "SAMPLE", areaMode: "imported" }] },
    officialSource: { label: "主辦名單", url: "https://organizer.example/event" },
    references: { organizerAssignments: [{ organizerId: organizer.id, role: "lead" }], categoryCatalog: { id: categories.id, organizerId: organizer.id, revision: "1" } } };
  const referenceRecords = [organizer, categories, ...catalog.initialVenueReferences()];
  const references = (await catalog.resolveOrganizerReferences(draft, referenceRecords)).snapshot;
  const rows = ["S01", "S02"].map((code, i) => ({ sourceRow: i + 1, dayId: "1", venueSpaceId: "zhengyan-exhibition-area", areaId: i ? "B" : "A", codes: [code], circleName: i ? "乙社" : "甲社", stableKey: null, identityGroup: null }));
  const snapshot = { schema: "organizer-submission-snapshot/3", candidateId: "source", candidateVersion: 1, eventId: "event-alpha", draft,
    contentUpdatedAt: new Date(now).toISOString(), references, import: { source: { sourceDescription: "主辦名單" }, rows },
    maps: [{ id: "source-map", periodKey: "1", venueSpaceId: "zhengyan-exhibition-area", mapRevision: 1,
      content: { schema: "map-contribution-draft/1", layout: JSON.parse(await readFile("fixtures/events/sample/map.json", "utf8")).layout } }] };
  // A hook that chooses other 場地 resolves their references again.
  await adjustSnapshot(snapshot, (draft) => catalog.resolveOrganizerReferences(draft, referenceRecords).then((result) => result.snapshot));
  const snapshotJson = JSON.stringify(snapshot);
  const source = { candidateId: "source", candidateVersion: 1, jobId: "published-job", snapshotId: "published-snapshot",
    snapshotJson, approvalHash: hash(snapshotJson), mainCommit: "1".repeat(40), dataCommit: "3".repeat(40), publishedAt: now };
  const artifacts = await builder.buildApprovedPublicationArtifacts(source);
  const dataFiles = new Map(artifacts.files.map((file) => [file.path, file.text]));
  // The identity registry after this first publication, from an empty one.
  const { allocations, evidence } = planCircleIdentityRegistryUpdate({ eventId: "event-alpha", official: artifacts.official,
    grouping: artifacts.grouping, allocations: { schema: "circle-id-allocations/1", nextSequence: 1, allocations: [] },
    evidence: { schema: "circle-identity-evidence/1", entries: [] }, today: () => snapshot.contentUpdatedAt.slice(0, 10) });
  // The Git-era `/1` baseline names the data commit and every published file
  // but NOTICE, as corrections approved before #546 still carry it.
  const pin = parseEventDataPin({ schema: "event-data-pin/2", eventId: "event-alpha", repository: EVENT_DATA_REPOSITORY,
    commit: source.dataCommit, files: artifacts.files.filter((file) => !file.path.endsWith("/NOTICE")).map((file) => ({ path: file.path, sha256: hash(file.text) })) });
  const published = { dataCommit: source.dataCommit, catalog: buildOfficialCatalogPayload({ eventId: "event-alpha", event: artifacts.event, official: artifacts.official, evidence }) };
  const baseline = { schema: "organizer-amendment-baseline/1", source: { ...source }, mainCommit: "2".repeat(40),
    pin, event: artifacts.event, official: artifacts.official,
    grouping: artifacts.grouping, allocations, evidence, draft, references: snapshot.references, maps: snapshot.maps };
  delete baseline.source.snapshotJson;
  return { now, source, snapshot, baseline, published, registry: { allocations, evidence }, dataFiles, referenceRecords };
}

export async function adoptedAmendmentFixture(runner) {
  const data = await amendmentFixture(runner, (snapshot) => {
    snapshot.draft.event.days.push({ id: "2", label: "第二天", date: "2026-11-08" });
    snapshot.import.rows.push(...snapshot.import.rows.map((row) => ({ ...row, dayId: "2", sourceRow: row.sourceRow + 2 })));
    snapshot.maps.push({ ...structuredClone(snapshot.maps[0]), id: "day-two", periodKey: "2" });
  });
  const { baselineCanonicalJson, baselineEventEvidence } = await runner.import("/app/organizer-baseline-adoption.ts");
  const grouping = buildOrganizerCircleGrouping(data.baseline.event.id, data.snapshot.import.rows, data.snapshot.draft.officialSource.url);
  const groupingPath = "events/event-alpha/circle-identity-groups.json";
  const text = JSON.stringify(grouping, null, 2) + "\n";
  data.dataFiles.set(groupingPath, text);
  const pin = structuredClone(data.baseline.pin);
  pin.commit = "4".repeat(40);
  pin.files.find((file) => file.path === groupingPath).sha256 = hash(text);
  const evidence = structuredClone(data.baseline.evidence);
  evidence.entries[0].sources.push(...evidence.entries[2].sources);
  evidence.entries[1].sources.push(...evidence.entries[3].sources);
  evidence.entries.splice(2);
  data.registry.evidence = evidence;
  data.published = { dataCommit: pin.commit, catalog: buildOfficialCatalogPayload({ eventId: data.baseline.event.id,
    event: data.baseline.event, official: data.baseline.official, evidence }) };
  const { publishedAt: _publishedAt, snapshotJson: _snapshotJson, ...source } = data.source;
  void _publishedAt; void _snapshotJson;
  data.adoption = { schema: "organizer-baseline-adoption/1", id: "reviewed-cross-day-grouping", kind: "reviewed-cross-day-grouping",
    eventId: data.baseline.event.id, source, target: { mainCommit: "5".repeat(40),
      pinSha256: hash(baselineCanonicalJson(pin)), groupingSha256: hash(baselineCanonicalJson(grouping)),
      evidenceSha256: hash(baselineCanonicalJson(baselineEventEvidence(evidence, data.baseline.event.id))) },
    authorization: { pullRequest: "https://github.com/dekkmarsvin/tw_doujin_event/pull/416", decision: "ADR-0071" } };
  data.expectedBaseline = { ...data.baseline, schema: "organizer-amendment-baseline/2", pin, grouping, evidence,
    adoption: { record: data.adoption, sha256: hash(baselineCanonicalJson(data.adoption)) } };
  return data;
}
