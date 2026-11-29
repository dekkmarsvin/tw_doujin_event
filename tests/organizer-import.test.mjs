import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createServer, isRunnableDevEnvironment } from "vite";

const vite = await createServer({ configFile: false, root: process.cwd(), server: { middlewareMode: true }, appType: "custom", environments: { ssr: {} }, logLevel: "silent" });
const environment = vite.environments.ssr;
if (!isRunnableDevEnvironment(environment)) throw new Error("Vite SSR test environment is not runnable.");
const imports = await environment.runner.import("/app/organizer-import.ts");
const { withOrganizerImportedAreaIds, createOrganizerAreaNames } = await environment.runner.import("/app/organizer-event.ts");
const roster = await environment.runner.import("/app/organizer-roster.ts");
after(() => vite.close());

const rosterDraft = { event: { days: [{ id: "1" }, { id: "2" }] }, venue: { assignments: [
  { venueSpaceId: "hall", areaMode: "none", areaIds: ["ALL"] },
  { venueSpaceId: "other", areaMode: "imported", areaIds: ["A"] },
] } };
const rosterRow = { sourceRow: 2, dayId: "1", venueSpaceId: "hall", areaId: "ALL", codes: ["A01", "A02", "A03"], circleName: "甲社", stableKey: "one", identityGroup: "stable:one" };

test("roster split and merge preserve explicit identity, codes and source provenance", () => {
  const before = structuredClone(rosterRow);
  const [left, right] = roster.splitRosterRow(rosterRow, ["A02", "A03"]);
  assert.deepEqual(left.codes, ["A01"]);
  assert.deepEqual(right.codes, ["A02", "A03"]);
  for (const row of [left, right]) {
    assert.equal(row.circleName, "甲社");
    assert.equal(row.stableKey, "one");
    assert.equal(row.identityGroup, "stable:one");
    assert.equal(row.sourceRow, 2);
  }
  assert.deepEqual(rosterRow, before);
  assert.deepEqual(roster.mergeRosterRows([left, right], "甲社"), before);
  const renamed = { ...right, sourceRow: 3, circleName: "乙社" };
  assert.equal(roster.mergeRosterRows([left, renamed], ""), null, "different names require an explicit choice");
  const merged = roster.mergeRosterRows([left, renamed], "乙社");
  assert.equal(merged.circleName, "乙社");
  assert.equal(merged.sourceRow, 0, "a new group cannot pretend to be one original workbook row");
  assert.deepEqual(merged.codes, before.codes);
  assert.match(roster.rosterMergeError([left, { ...right, stableKey: "different" }]), /社團識別/);
  assert.match(roster.rosterMergeError([left, { ...right, dayId: "2" }]), /同活動日/);
  assert.match(roster.rosterMergeError([left, { ...right, venueSpaceId: "other" }]), /同場地/);
  assert.match(roster.rosterMergeError([left, { ...right, areaId: "B" }]), /同一展區/);
});

test("roster editing normalizes identity and undivided space without guessing concatenated codes", () => {
  const normalized = roster.normalizeRosterRow({ ...rosterRow, sourceRow: 0, stableKey: "  new-id  ", circleName: "  甲  社 ", areaId: "wrong", codes: [" Ａ０１Ａ０２ "] }, rosterDraft);
  assert.equal(normalized.identityGroup, "stable:new-id");
  assert.equal(normalized.circleName, "甲 社");
  assert.equal(normalized.areaId, "ALL");
  assert.deepEqual(normalized.codes, ["A01A02"]);
  assert.equal(roster.suspiciousRosterCodes(normalized), 3);
  assert.equal(normalized.sourceRow, 0);
  assert.equal(roster.normalizeRosterRow({ ...normalized, stableKey: " " }, rosterDraft).identityGroup, null);
});

test("roster duplicate validation is scoped to day and space and marks both groups", () => {
  const row = { ...rosterRow, codes: ["A01"] };
  const same = { ...row, sourceRow: 0, codes: ["a01"] };
  const errors = roster.rosterIssues([row, same], rosterDraft);
  assert.equal(errors.size, 2);
  assert.match(errors.get(0)[0], /重複/);
  assert.equal(roster.rosterIssues([row, { ...same, dayId: "2" }, { ...same, venueSpaceId: "other", areaId: "A" }], rosterDraft).size, 0);
  const invalid = roster.rosterIssues([{ ...row, dayId: "unknown", venueSpaceId: "missing", circleName: "", codes: [] }], rosterDraft);
  assert.equal(invalid.get(0).length, 4);
  assert.equal(roster.rosterIssues([{ ...row, codes: ["A01", "a01"] }], rosterDraft).size, 1);
});

test("CSV parsing preserves quoted newlines and source row numbers", () => {
  const matrix = imports.parseOrganizerCsv("\uFEFFDay,Booth,Circle\r\n1,A01,甲社\r\n2,A02,\"乙\n社\"\r\n");
  assert.deepEqual(matrix, [
    { sourceRow: 1, cells: ["Day", "Booth", "Circle"] },
    { sourceRow: 2, cells: ["1", "A01", "甲社"] },
    { sourceRow: 3, cells: ["2", "A02", "乙\n社"] },
  ]);
});

test("header column suggestion matches the generated sample and common organizer aliases without collisions", () => {
  const sample = imports.buildOrganizerImportSample({
    days: [{ id: "1", label: "第一天" }],
    spaces: [{ id: "hall-a", label: "爭艷館", divided: true }],
    requiresArea: true,
  });
  assert.deepEqual(imports.suggestOrganizerHeaderColumns(sample.header), {
    day: 0,
    venueSpace: 1,
    area: 2,
    boothCode: 3,
    circleName: 4,
    stableKey: 5,
  });
  assert.deepEqual(imports.suggestOrganizerHeaderColumns(["攤位編號", "參展社團", "備註", "日期"]), {
    day: 3,
    venueSpace: null,
    area: null,
    boothCode: 0,
    circleName: 1,
    stableKey: null,
  });
});

test("required mapping accepts columns or unambiguous fixed event values", () => {
  const result = imports.prepareOrganizerImport({
    rows: [
      { sourceRow: 1, cells: ["Day", "Booth", "Circle", "Stable"] },
      { sourceRow: 2, cells: ["第一日", "A01", "甲社", "circle-101"] },
      { sourceRow: 3, cells: ["第二日", "A02", "甲社", "circle-101"] },
      { sourceRow: 4, cells: ["第二日", "A03", "甲社", ""] },
    ],
    headerRow: 1,
    mapping: {
      day: { column: 0, values: { 第一日: "1", 第二日: "2" } },
      venueSpace: { fixed: "zhengyan" },
      area: { fixed: "ALL" },
      boothCode: { column: 1 },
      circleName: { column: 2 },
      stableKey: { column: 3 },
    },
  });
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.rows.map(({ dayId, venueSpaceId, codes }) => [dayId, venueSpaceId, codes[0]]), [
    ["1", "zhengyan", "A01"], ["2", "zhengyan", "A02"], ["2", "zhengyan", "A03"],
  ]);
  assert.equal(result.rows[0].identityGroup, "stable:circle-101");
  assert.equal(result.rows[1].identityGroup, "stable:circle-101");
  assert.equal(result.rows[2].identityGroup, null, "a matching circle name is not identity evidence");
});

test("mapping reports missing values and duplicate booth placement without inventing identity", () => {
  const result = imports.prepareOrganizerImport({
    rows: [
      { sourceRow: 5, cells: ["Booth", "Circle"] },
      { sourceRow: 6, cells: ["A01", "同名社團"] },
      { sourceRow: 7, cells: ["a01", "同名社團"] },
      { sourceRow: 8, cells: ["", ""] },
    ],
    headerRow: 1,
    mapping: {
      day: { fixed: "1" }, venueSpace: { fixed: "hall-a" }, area: { fixed: "A" },
      boothCode: { column: 0 }, circleName: { column: 1 },
    },
  });
  assert.equal(result.rows.every((row) => row.identityGroup === null), true);
  assert.deepEqual(result.issues.map(({ row, code }) => [row, code]), [
    [7, "duplicate_booth"], [8, "missing_booth"], [8, "missing_circle"],
  ]);
});

test("a no-division space needs no area mapping and is canonicalized to ALL", () => {
  const result = imports.prepareOrganizerImport({
    rows: [
      { sourceRow: 1, cells: ["Booth", "Circle"] },
      { sourceRow: 2, cells: ["A01", "甲社"] },
    ],
    headerRow: 1,
    mapping: {
      day: { fixed: "1" }, venueSpace: { fixed: "whole-hall" },
      boothCode: { column: 0 }, circleName: { column: 1 },
    },
    areaModeByVenueSpace: { "whole-hall": "none" },
  });
  assert.deepEqual(result.issues, []);
  assert.equal(result.rows[0].areaId, "ALL");
});

test("mixed imports require areas only for the rows whose event space is divided", () => {
  const result = imports.prepareOrganizerImport({
    rows: [
      { sourceRow: 1, cells: ["Space", "Area", "Booth", "Circle"] },
      { sourceRow: 2, cells: ["全館", "來源中的假分區", "A01", "甲社"] },
      { sourceRow: 3, cells: ["分館", "B", "B01", "乙社"] },
      { sourceRow: 4, cells: ["分館", "", "B02", "丙社"] },
    ],
    headerRow: 1,
    mapping: {
      day: { fixed: "1" },
      venueSpace: { column: 0, values: { 全館: "whole-hall", 分館: "divided-hall" } },
      area: { column: 1 }, boothCode: { column: 2 }, circleName: { column: 3 },
    },
    areaModeByVenueSpace: { "whole-hall": "none", "divided-hall": "imported" },
  });
  assert.deepEqual(result.rows.map(({ venueSpaceId, areaId }) => [venueSpaceId, areaId]), [
    ["whole-hall", "ALL"], ["divided-hall", "area-0-1"],
  ]);
  assert.deepEqual(result.issues.map(({ row, code }) => [row, code]), [[4, "missing_area"]]);
});

test("source metadata hashes bytes and never contains the raw workbook", async () => {
  const metadata = await imports.buildOrganizerImportMetadata({
    bytes: new TextEncoder().encode("private workbook bytes"),
    fileName: "official.xlsx",
    worksheet: "Day 1",
    sourceDescription: "主辦提供",
  });
  assert.match(metadata.sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(Object.keys(metadata).sort(), ["fileName", "sha256", "sourceDescription", "worksheet"]);
  assert.doesNotMatch(JSON.stringify(metadata), /private workbook bytes/);
});

const DUPLICATE_ROWS = [
  { sourceRow: 5, cells: ["Booth", "Circle"] },
  { sourceRow: 6, cells: ["A01", "同名社團"] },
  { sourceRow: 7, cells: ["a01", "同名社團"] },
  { sourceRow: 8, cells: ["", ""] },
];
const DUPLICATE_MAPPING = {
  day: { fixed: "1" }, venueSpace: { fixed: "hall-a" }, area: { fixed: "A" },
  boothCode: { column: 0 }, circleName: { column: 1 },
};
const MIXED_ROWS = [
  { sourceRow: 1, cells: ["Space", "Area", "Booth", "Circle"] },
  { sourceRow: 2, cells: ["全館", "來源中的假分區", "A01", "甲社"] },
  { sourceRow: 3, cells: ["分館", "B", "B01", "乙社"] },
  { sourceRow: 4, cells: ["分館", "", "B02", "丙社"] },
];
const MIXED_MAPPING = {
  day: { fixed: "1" },
  venueSpace: { column: 0, values: { 全館: "whole-hall", 分館: "divided-hall" } },
  area: { column: 1 }, boothCode: { column: 2 }, circleName: { column: 3 },
};
const MIXED_AREA_MODES = { "whole-hall": "none", "divided-hall": "imported" };

test("a removed source row produces neither an imported row nor an issue", () => {
  const removeLater = imports.prepareOrganizerImport({
    rows: DUPLICATE_ROWS, headerRow: 1, mapping: DUPLICATE_MAPPING, excludedRows: [7, 8],
  });
  assert.deepEqual(removeLater.issues, []);
  assert.deepEqual(removeLater.rows.map((row) => row.sourceRow), [6]);

  // Removing the row that claimed the booth first hands the placement to the
  // survivor, so the duplicate is gone rather than merely reassigned.
  const removeFirst = imports.prepareOrganizerImport({
    rows: DUPLICATE_ROWS, headerRow: 1, mapping: DUPLICATE_MAPPING, excludedRows: [6, 8],
  });
  assert.deepEqual(removeFirst.issues, []);
  assert.deepEqual(removeFirst.rows.map((row) => [row.sourceRow, row.codes[0]]), [[7, "a01"]]);
});

test("a correction supplies a missing value and the row stops being rejected", () => {
  const result = imports.prepareOrganizerImport({
    rows: MIXED_ROWS, headerRow: 1, mapping: MIXED_MAPPING, areaModeByVenueSpace: MIXED_AREA_MODES,
    overrides: { 4: { areaId: "B" } },
  });
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.rejected, []);
  assert.deepEqual(result.rows.map(({ sourceRow, areaId }) => [sourceRow, areaId]), [[2, "ALL"], [3, "area-0-1"], [4, "area-0-1"]]);
});

test("a no-division space ignores an area correction", () => {
  const result = imports.prepareOrganizerImport({
    rows: MIXED_ROWS, headerRow: 1, mapping: MIXED_MAPPING, areaModeByVenueSpace: MIXED_AREA_MODES,
    overrides: { 2: { areaId: "手動填的分區" } },
  });
  assert.equal(result.rows.find((row) => row.sourceRow === 2).areaId, "ALL");
});

test("overlong area names join rejected rows and can be excluded or corrected", () => {
  const tooLong = "展".repeat(61);
  const input = {
    rows: imports.parseOrganizerCsv(`攤位,社團,展區\nA01,待修正社團,${tooLong}\nA01,有效社團,A\nB01,,A\n`),
    headerRow: 1, mapping: { ...DUPLICATE_MAPPING, area: { column: 2 } },
  };
  const preview = imports.prepareOrganizerImport(input);
  assert.deepEqual(preview.rows.map(row => row.sourceRow), [3]);
  assert.deepEqual(preview.rejected.map(({ sourceRow, codes }) => [sourceRow, codes]), [
    [2, ["invalid_area_name"]], [4, ["missing_circle"]],
  ]);
  assert.equal(preview.rejected[0].areaId, tooLong, "the source value remains available for correction");
  const excluded = imports.prepareOrganizerImport({ ...input, excludedRows: preview.rejected.map(row => row.sourceRow) });
  assert.deepEqual(excluded.issues, []);
  assert.deepEqual(excluded.rejected, []);
  assert.deepEqual(excluded.rows, preview.rows);
  const corrected = imports.prepareOrganizerImport({ ...input, excludedRows: [4], overrides: { 2: { areaId: " Ｂ_2 ", boothCode: "B02" } } });
  assert.deepEqual(corrected.issues, []);
  assert.deepEqual(corrected.rows.map(({ sourceRow, areaId }) => [sourceRow, areaId]), [[2, "area-0-1"], [3, "area-0-2"]]);
  assert.deepEqual(corrected.areaLabels, { "hall-a": { "area-0-1": "B_2", "area-0-2": "A" } });
  const duplicate = imports.prepareOrganizerImport({ ...input, excludedRows: [4], overrides: { 2: { areaId: "A" } } });
  assert.deepEqual(duplicate.rejected.map(({ sourceRow, codes }) => [sourceRow, codes]), [[3, ["duplicate_booth"]]]);
});

test("area names group across days within a space and reimports retain identities", () => {
  const draft = { venue: { assignments: [
    { venueSpaceId: "east", areaIds: ["A", "area-7-1"], areaLabels: { A: "既有展區", "area-7-1": "已移除展區" } },
    { venueSpaceId: "west", areaIds: [] },
  ] } };
  const input = {
    rows: imports.parseOrganizerCsv("日,場地,展區,攤位,社團\n1,east, 原創　插畫／手作 ,A01,甲\n2,east,原創 插畫/手作,A01,乙\n1,east,既有展區,A02,丙\n1,west,原創 插畫/手作,B01,丁\n1,east,__proto__,A03,戊\n1,east,123,A04,己\n"),
    headerRow: 1, mapping: { day: { column: 0 }, venueSpace: { column: 1 }, area: { column: 2 }, boothCode: { column: 3 }, circleName: { column: 4 } },
    areaAssignments: draft.venue.assignments, areaGeneration: 7,
  };
  const first = imports.prepareOrganizerImport(input);
  assert.deepEqual(first.issues, []);
  assert.equal(first.rows[0].areaId, first.rows[1].areaId);
  assert.notEqual(first.rows[0].areaId, first.rows[3].areaId, "different spaces get distinct public area IDs");
  assert.equal(first.rows[2].areaId, "A", "an existing name retains its map identity");
  assert.notEqual(first.rows[0].areaId, "area-7-1", "do not reuse another area's ID");
  assert.equal(first.areaLabels.east[first.rows[0].areaId], "原創 插畫/手作");
  assert.equal(first.areaLabels.east[first.rows[4].areaId], "__proto__");
  assert.equal(first.areaLabels.east[first.rows[5].areaId], "123");
  const excluded = imports.prepareOrganizerImport({ ...input, excludedRows: [2] });
  assert.deepEqual(excluded.rows, first.rows.slice(1), "exclusion does not renumber remaining groups");
  const saved = withOrganizerImportedAreaIds(draft, first.rows, first.areaLabels);
  const reordered = imports.prepareOrganizerImport({ ...input, rows: [input.rows[0], ...input.rows.slice(1).reverse()], areaAssignments: saved.venue.assignments, areaGeneration: 9 });
  assert.deepEqual(reordered.rows.toReversed(), first.rows);
  assert.deepEqual(reordered.areaLabels, first.areaLabels);
  const replacement = imports.prepareOrganizerImport({ ...input, rows: imports.parseOrganizerCsv("日,場地,展區,攤位,社團\n1,east,全新展區,Z01,庚\n"), areaAssignments: saved.venue.assignments, areaGeneration: 9 });
  assert.ok(!first.rows.some(row => row.areaId === replacement.rows[0].areaId));
  const collided = imports.prepareOrganizerImport({ ...input, areaAssignments: [
    { venueSpaceId: "east", areaIds: ["A"], areaLabels: { A: "原創 插畫/手作" } },
    { venueSpaceId: "west", areaIds: ["A"], areaLabels: { A: "原創 插畫/手作" } },
  ] });
  assert.notEqual(collided.rows[0].areaId, collided.rows[3].areaId, "legacy codes shared by spaces cannot become duplicate public areas");
  assert.notEqual(collided.rows[0].areaId, "A");
});

test("editing a roster name reuses the local group even when legacy spaces share its code", () => {
  const draft = { venue: { assignments: [
    { venueSpaceId: "east", areaIds: ["A", "B"], areaLabels: { A: "原創插畫", B: "遊戲" } },
    { venueSpaceId: "west", areaIds: ["A"], areaLabels: { A: "交流" } },
  ] } };
  const names = createOrganizerAreaNames(draft.venue.assignments, 7, "edit");
  const target = names.resolve("east", "原創插畫");
  assert.equal(target, "A");
  const saved = withOrganizerImportedAreaIds(draft, [
    { venueSpaceId: "east", areaId: "A" }, { venueSpaceId: "east", areaId: target }, { venueSpaceId: "west", areaId: "A" },
  ], names.labels());
  assert.deepEqual(saved.venue.assignments.map(({ areaIds, areaLabels }) => ({ areaIds, areaLabels })), [
    { areaIds: ["A"], areaLabels: { A: "原創插畫" } }, { areaIds: ["A"], areaLabels: { A: "交流" } },
  ]);
});

test("correcting the venue space re-decides whether the row needs an area at all", () => {
  const result = imports.prepareOrganizerImport({
    rows: MIXED_ROWS, headerRow: 1, mapping: MIXED_MAPPING, areaModeByVenueSpace: MIXED_AREA_MODES,
    overrides: { 4: { venueSpaceId: "whole-hall" } },
  });
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.rows.find((row) => row.sourceRow === 4), {
    sourceRow: 4, dayId: "1", venueSpaceId: "whole-hall", areaId: "ALL",
    codes: ["B02"], circleName: "丙社", stableKey: null, identityGroup: null,
  });
});

test("a corrected internal number rebuilds the identity group instead of keeping a stale one", () => {
  const linked = imports.prepareOrganizerImport({
    rows: DUPLICATE_ROWS.slice(0, 2), headerRow: 1, mapping: DUPLICATE_MAPPING,
    overrides: { 6: { stableKey: "circle-101" } },
  });
  assert.equal(linked.rows[0].stableKey, "circle-101");
  assert.equal(linked.rows[0].identityGroup, "stable:circle-101");

  const cleared = imports.prepareOrganizerImport({
    rows: [DUPLICATE_ROWS[0], { sourceRow: 6, cells: ["A01", "同名社團", "circle-101"] }],
    headerRow: 1, mapping: { ...DUPLICATE_MAPPING, stableKey: { column: 2 } },
    overrides: { 6: { stableKey: "" } },
  });
  assert.equal(cleared.rows[0].stableKey, null);
  assert.equal(cleared.rows[0].identityGroup, null);
});

test("a correction can create a duplicate placement", () => {
  const result = imports.prepareOrganizerImport({
    rows: [
      DUPLICATE_ROWS[0],
      { sourceRow: 6, cells: ["A01", "甲社"] },
      { sourceRow: 7, cells: ["A02", "乙社"] },
    ],
    headerRow: 1, mapping: DUPLICATE_MAPPING, overrides: { 7: { boothCode: "A01" } },
  });
  assert.deepEqual(result.issues.map(({ row, code }) => [row, code]), [[7, "duplicate_booth"]]);
  assert.deepEqual(result.rows.map((row) => row.sourceRow), [6]);
});

test("rejected rows carry the values that did resolve and the codes that rejected them", () => {
  const result = imports.prepareOrganizerImport({
    rows: DUPLICATE_ROWS, headerRow: 1, mapping: DUPLICATE_MAPPING,
  });
  assert.deepEqual(result.rejected.map(({ sourceRow, codes }) => [sourceRow, codes]), [
    [7, ["duplicate_booth"]], [8, ["missing_booth", "missing_circle"]],
  ]);
  // The fixed day and space survive a rejection, so the preview can show the
  // row with only its unresolved cells marked.
  assert.equal(result.rejected[1].dayId, "1");
  assert.equal(result.rejected[1].venueSpaceId, "hall-a");
  assert.equal(result.rejected[1].boothCode, "");
});

test("a correction cannot resurrect the header line as data", () => {
  const result = imports.prepareOrganizerImport({
    rows: DUPLICATE_ROWS, headerRow: 1, mapping: DUPLICATE_MAPPING,
    overrides: { 5: { boothCode: "Z99", circleName: "標題列社團" } },
  });
  assert.equal(result.rows.some((row) => row.sourceRow === 5), false);
  assert.equal(result.rejected.some((row) => row.sourceRow === 5), false);
});

test("the downloadable example parses back into the table it was built from", () => {
  const sample = imports.buildOrganizerImportSample({
    days: [{ id: "1", label: "第一天" }, { id: "2", label: "第二天" }],
    spaces: [{ id: "zhengyan", label: "新光三越高雄左營店・10F國際活動展演中心", divided: true }],
    requiresArea: true,
  });
  assert.deepEqual(sample.header, ["活動日", "場地", "展區", "攤位代碼", "社團名稱", "主辦內部編號"]);

  const parsed = imports.parseOrganizerCsv(imports.toOrganizerCsv([sample.header, ...sample.rows]));
  assert.deepEqual(parsed.map((row) => row.cells), [sample.header, ...sample.rows]);

  // The example is not just readable, it is importable: mapping it by column
  // yields exactly the rows it shows, including one circle's two booths on
  // one day written in a single cell.
  const booths = parsed.slice(1).map((row) => row.cells[3]);
  assert.deepEqual(imports.findOrganizerListedBoothCodes(booths), { count: 1, example: "B02、B03" });
  const result = imports.prepareOrganizerImport({
    rows: parsed, headerRow: 1,
    mapping: {
      day: { column: 0, values: { 1: "1", 2: "2" } },
      venueSpace: { column: 1, values: { "新光三越高雄左營店・10F國際活動展演中心": "zhengyan" } },
      area: { column: 2 }, boothCode: { column: 3 }, circleName: { column: 4 }, stableKey: { column: 5 },
      boothCodeMode: "delimited",
    },
  });
  assert.deepEqual(result.issues, []);
  assert.equal(result.rows.length, sample.rows.length);
  assert.deepEqual(result.rows.map((row) => row.codes), [["A01"], ["A02"], ["B01"], ["B02", "B03"]]);
  assert.deepEqual(result.rows.map((row) => row.identityGroup), ["stable:circle-001", "stable:circle-002", "stable:circle-003", "stable:circle-004"]);
});

test("cells listing several booth codes are found, spaced single codes are not", () => {
  assert.deepEqual(imports.findOrganizerListedBoothCodes(["A01", "A02、A03", "B01,B02", "C01 C02", "D01／D02"]), { count: 4, example: "A02、A03" });
  // A space inside one code, a lone trailing separator and an empty cell are
  // all one code or none; none of them is a list.
  assert.equal(imports.findOrganizerListedBoothCodes(["A 01", "A01、", "", "特 1"]), null);
});

test("an undivided event gets an example without an area column", () => {
  const sample = imports.buildOrganizerImportSample({
    days: [{ id: "1", label: "第一天" }],
    spaces: [{ id: "whole-hall", label: "全館", divided: false }],
    requiresArea: false,
  });
  assert.deepEqual(sample.header, ["活動日", "場地", "攤位代碼", "社團名稱", "主辦內部編號"]);
  assert.equal(sample.rows.every((row) => row[0] === "1" && row[1] === "全館"), true);
});

test("the example leaves the area blank for a space that has no divisions", () => {
  const sample = imports.buildOrganizerImportSample({
    days: [{ id: "1", label: "第一天" }],
    spaces: [{ id: "divided", label: "分區館", divided: true }, { id: "whole", label: "全館", divided: false }],
    requiresArea: true,
  });
  // The column exists because another space is divided, but filling it in for
  // the undivided one would teach a value the import throws away.
  const area = sample.header.indexOf("展區");
  const space = sample.header.indexOf("場地");
  const cells = sample.rows.map((row) => [row[space], row[area]]);
  assert.deepEqual(cells.filter(([name]) => name === "全館").map(([, value]) => value), ["", "", ""]);
  assert.equal(cells.find(([name]) => name === "分區館")[1], "A");
});

const groupImport = (values, mapping = {}) => imports.prepareOrganizerImport({
  rows: [{ sourceRow: 1, cells: ["攤位", "社團"] }, ...values.map((code, index) => ({ sourceRow: index + 2, cells: [code, `社團${index}`] }))],
  headerRow: 1, mapping: { day: { fixed: "1" }, venueSpace: { fixed: "hall" }, area: { fixed: "ALL" }, boothCode: { column: 0 }, circleName: { column: 1 }, ...mapping },
});

test("combined codes require confirmed width, preserve groups, and detect individual collisions", () => {
  const single = groupImport(["A01", "A02A03"]);
  assert.deepEqual(single.rows[1].codes, ["A02A03"]);
  assert.equal(single.suggestedWidth, 3);
  assert.equal(single.issues[0].code, "possibly_combined_booth");
  assert.throws(() => groupImport(["A01A02"], { boothCodeMode: "fixed-width" }), /確認/);
  const grouped = groupImport(["A01A02", "A03"], { boothCodeMode: "fixed-width", boothCodeWidth: 3 });
  assert.equal(grouped.boothCount, 3);
  assert.deepEqual(grouped.rows[0].codes, ["A01", "A02"]);
  assert.equal(grouped.rows[0].identityGroup, null, "a multi-booth circle needs no stable key");
  const duplicates = groupImport(["A01A02", "a02A03"], { boothCodeMode: "fixed-width", boothCodeWidth: 3 });
  assert.equal(duplicates.rejected[0].sourceRow, 3);
  assert.equal(duplicates.issues[0].code, "duplicate_booth");
  assert.equal(groupImport(["A01A01"], { boothCodeMode: "fixed-width", boothCodeWidth: 3 }).rejected.length, 1);
  const invalid = groupImport(["A01A0"], { boothCodeMode: "fixed-width", boothCodeWidth: 3 });
  assert.equal(invalid.rows.length, 0);
  assert.equal(invalid.issues[0].row, 2);
});

test("delimited mode supports official separators and rejects duplicates inside a group", () => {
  assert.deepEqual(groupImport(["A01，A02、A03;A04；A05/A06 A07"], { boothCodeMode: "delimited" }).rows[0].codes,
    ["A01", "A02", "A03", "A04", "A05", "A06", "A07"]);
  assert.equal(groupImport(["A01,a01"], { boothCodeMode: "delimited" }).rejected.length, 1);
  assert.equal(groupImport([",;/"], { boothCodeMode: "delimited" }).rejected.length, 1);
  assert.equal(groupImport(["A01 A02"], { boothCodeMode: "fixed-width", boothCodeWidth: 7 }).rejected.length, 1);
});

test("CH20-shaped 170 groups cover all 202 physical booths without invented identity", () => {
  // Structural regression fixture, not a copy of the official circle names.
  const codes = Object.entries({ A: 18, B: 30, C: 30, D: 28, E: 28, F: 30, G: 30, S: 8 })
    .flatMap(([area, count]) => Array.from({ length: count }, (_, index) => `${area}${String(index + 1).padStart(2, "0")}`));
  const rows = [...Array.from({ length: 32 }, (_, index) => codes[index * 2] + codes[index * 2 + 1]), ...codes.slice(64)];
  const result = groupImport(rows, { boothCodeMode: "fixed-width", boothCodeWidth: 3 });
  assert.equal(result.rows.length, 170);
  assert.equal(result.boothCount, 202);
  assert.deepEqual(result.rows.flatMap((row) => row.codes), codes);
  assert.deepEqual(result.issues, []);
});

// #294: 展區 is a required column, so an organizer whose list has no real one
// maps the nearest thing — almost always the row letter at the front of the
// booth code. pf45-rf14 imported 1434 rows that way and the event ended up
// declaring 13 "areas" that were 13 rows of one hall.
const rowLetterImport = (count, letters) => imports.prepareOrganizerImport({
  rows: [
    { sourceRow: 1, cells: ["Day", "Area", "Booth", "Circle"] },
    ...Array.from({ length: count }, (unused, index) => {
      const letter = letters[index % letters.length];
      return { sourceRow: index + 2, cells: ["1", letter, `${letter}${String(index + 1).padStart(2, "0")}`, `社團 ${index + 1}`] };
    }),
  ],
  headerRow: 1,
  mapping: {
    day: { fixed: "1" }, venueSpace: { fixed: "zhengyan" }, area: { column: 1 },
    boothCode: { column: 2 }, circleName: { column: 3 },
  },
});

test("an area column that is only the booth row letter is called out, not refused", () => {
  const warned = rowLetterImport(26, ["A", "B", "C", "D"]);
  const issue = warned.issues.find(({ code }) => code === "area_looks_like_booth_row");
  assert.equal(issue.severity, "warning", "an organizer really may use whole rows as areas");
  assert.match(issue.message, /沒有分區/);
  assert.equal(warned.rows.length, 26, "and every row still imports");

  // One area for the whole space is a deliberate choice, not the shape this
  // looks for: there is nothing to tell apart.
  assert.equal(rowLetterImport(26, ["A"]).issues.some(({ code }) => code === "area_looks_like_booth_row"), false);

  // A handful of rows is not evidence of anything.
  assert.equal(rowLetterImport(8, ["A", "B"]).issues.some(({ code }) => code === "area_looks_like_booth_row"), false);
});

test("a real area column is left alone", () => {
  const real = imports.prepareOrganizerImport({
    rows: [
      { sourceRow: 1, cells: ["Day", "Area", "Booth", "Circle"] },
      ...Array.from({ length: 12 }, (unused, index) => ({
        sourceRow: index + 2,
        cells: ["1", index < 6 ? "東側" : "西側", `A${String(index + 1).padStart(2, "0")}`, `社團 ${index + 1}`],
      })),
    ],
    headerRow: 1,
    mapping: {
      day: { fixed: "1" }, venueSpace: { fixed: "zhengyan" }, area: { column: 1 },
      boothCode: { column: 2 }, circleName: { column: 3 },
    },
  });
  assert.equal(real.issues.some(({ code }) => code === "area_looks_like_booth_row"), false);
});

test("listImportColumnValues lists every source value, pending choices first, with its automatic match", () => {
  const values = imports.listImportColumnValues({
    rows: [
      { sourceRow: 1, cells: ["活動日", "場地", "攤位代碼", "社團名稱"] },
      { sourceRow: 2, cells: ["1", "P3", "A01,A02", "甲社"] },
      { sourceRow: 3, cells: ["1", "P3 ", "A03", "乙社"] },
      { sourceRow: 4, cells: ["1", "P2", "B01", "丙社"] },
      { sourceRow: 5, cells: ["1", "Ｂ４", "C01", "丁社"] },
      { sourceRow: 6, cells: ["2", "自行車倉庫", "D01", "戊社"] },
      { sourceRow: 7, cells: ["2", "已存在場地", "E01", "己社"] },
      { sourceRow: 8, cells: ["2", "  ", "F01", "庚社"] },
    ],
    headerRow: 1,
    column: 1,
    knownValues: { 已存在場地: "space-known" },
  });
  // An exact match is still listed, so the organizer sees it was handled
  // instead of wondering why it is missing from the list.
  assert.deepEqual(values, [
    { value: "P3", count: 2, autoTarget: null },
    { value: "自行車倉庫", count: 1, autoTarget: null },
    { value: "B4", count: 1, autoTarget: null },
    { value: "P2", count: 1, autoTarget: null },
    { value: "已存在場地", count: 1, autoTarget: "space-known" },
  ]);

  const prepared = imports.prepareOrganizerImport({
    rows: [
      { sourceRow: 1, cells: ["活動日", "場地", "攤位代碼", "社團名稱"] },
      { sourceRow: 2, cells: ["1", "P3", "A01,A02", "甲社"] },
      { sourceRow: 3, cells: ["2", "自行車倉庫", "D01", "戊社"] },
    ],
    headerRow: 1,
    mapping: {
      day: { column: 0, values: { 1: "1", 2: "2" } },
      venueSpace: { column: 1, values: { P3: "space-p3", 自行車倉庫: "space-bike" } },
      boothCode: { column: 2 },
      circleName: { column: 3 },
      boothCodeMode: "delimited",
    },
    areaModeByVenueSpace: { "space-p3": "none", "space-bike": "none" },
  });
  assert.deepEqual(prepared.issues, []);
  assert.equal(prepared.rows[0].venueSpaceId, "space-p3");
  assert.deepEqual(prepared.rows[0].codes, ["A01", "A02"]);
  assert.equal(prepared.rows[1].venueSpaceId, "space-bike");
});

test("suggestOrganizerImportValueTarget suggests the one space whose name starts with the source value", () => {
  const spaces = [
    { id: "p3", name: "P3倉庫" }, { id: "p30", name: "P30倉庫" }, { id: "b3", name: "B3倉庫" },
    { id: "b4", name: "B4倉庫" }, { id: "bike", name: "自行車倉庫" }, { id: "1f", name: "1F 展場" },
  ];
  const suggest = (value) => imports.suggestOrganizerImportValueTarget(value, spaces);
  assert.equal(suggest("P3"), "p3"); // not P30倉庫: the prefix has to end a token
  assert.equal(suggest("ｐ３"), "p3");
  assert.equal(suggest("自行車"), "bike");
  assert.equal(suggest("1F"), "1f");
  assert.equal(suggest("B"), null); // B3倉庫 and B4倉庫 both start with it
  assert.equal(suggest("C5"), null);
  assert.equal(suggest(" "), null);
});

test("previewOrganizerBoothSplits surfaces single vs delimited vs fixed-width booth counts", () => {
  const rows = [
    { sourceRow: 1, cells: ["攤位", "社團"] },
    { sourceRow: 2, cells: ["A01", "單攤社團"] },
    { sourceRow: 3, cells: ["A02,A03", "逗號雙攤"] },
    { sourceRow: 4, cells: ["B01B02", "連寫雙攤"] },
    { sourceRow: 5, cells: ["C01", "另一單攤"] },
  ];
  const singleDelim = imports.previewOrganizerBoothSplits({
    rows, headerRow: 1, boothColumn: 0, circleColumn: 1, mode: "single",
  });
  assert.equal(singleDelim.rowCount, 4);
  assert.equal(singleDelim.boothCount, 4);
  assert.equal(singleDelim.multiRowCount, 0);
  assert.equal(singleDelim.invalidRowCount, 0);
  assert.ok(singleDelim.samples.some((sample) => sample.sourceRow === 3 && sample.count === 1));
  assert.ok(singleDelim.samples.some((sample) => sample.sourceRow === 4 && sample.count === 1));

  const delimited = imports.previewOrganizerBoothSplits({
    rows, headerRow: 1, boothColumn: 0, circleColumn: 1, mode: "delimited",
  });
  assert.equal(delimited.boothCount, 5);
  assert.equal(delimited.multiRowCount, 1);
  assert.deepEqual(delimited.samples.find((sample) => sample.sourceRow === 3), {
    sourceRow: 3, circleName: "逗號雙攤", raw: "A02,A03", codes: ["A02", "A03"], count: 2,
  });

  const fixed = imports.previewOrganizerBoothSplits({
    rows: [
      { sourceRow: 1, cells: ["攤位", "社團"] },
      { sourceRow: 2, cells: ["A01", "單攤"] },
      { sourceRow: 3, cells: ["B01B02", "連寫雙攤"] },
      { sourceRow: 4, cells: ["C01C0", "無法整除"] },
    ],
    headerRow: 1, boothColumn: 0, circleColumn: 1, mode: "fixed-width", width: 3,
  });
  assert.equal(fixed.rowCount, 3);
  assert.equal(fixed.boothCount, 3);
  assert.equal(fixed.multiRowCount, 1);
  assert.equal(fixed.invalidRowCount, 1);
  assert.deepEqual(fixed.samples.find((sample) => sample.sourceRow === 3), {
    sourceRow: 3, circleName: "連寫雙攤", raw: "B01B02", codes: ["B01", "B02"], count: 2,
  });
  assert.deepEqual(fixed.samples.find((sample) => sample.sourceRow === 4), {
    sourceRow: 4, circleName: "無法整除", raw: "C01C0", codes: null, count: null,
  });

  for (const badWidth of [undefined, 0, -3, 2.5, 81]) {
    assert.equal(imports.previewOrganizerBoothSplits({
      rows: [{ sourceRow: 1, cells: ["攤位", "社團"] }, { sourceRow: 2, cells: ["B01B02", "社團"] }],
      headerRow: 1, boothColumn: 0, circleColumn: 1, mode: "fixed-width", width: badWidth,
    }), null);
  }
});

test("value lookup ignores Object.prototype keys like constructor and toString", () => {
  const rows = [
    { sourceRow: 1, cells: ["活動日", "場地", "攤位代碼", "社團名稱"] },
    { sourceRow: 2, cells: ["constructor", "toString", "A01", "甲社"] },
  ];
  assert.deepEqual(imports.listImportColumnValues({
    rows, headerRow: 1, column: 0, knownValues: { 1: "1" },
  }), [{ value: "constructor", count: 1, autoTarget: null }]);

  const unmapped = imports.prepareOrganizerImport({
    rows, headerRow: 1,
    mapping: {
      day: { column: 0, values: { 1: "1" } },
      venueSpace: { column: 1, values: { hall: "hall-a" } },
      area: { fixed: "A" },
      boothCode: { column: 2 },
      circleName: { column: 3 },
    },
    areaModeByVenueSpace: { "hall-a": "none" },
  });
  assert.equal(unmapped.rows.length, 0);
  assert.deepEqual(unmapped.rejected[0].codes, ["missing_day", "missing_venue_space"]);

  const mapped = imports.prepareOrganizerImport({
    rows, headerRow: 1,
    mapping: {
      day: { column: 0, values: { 1: "1", constructor: "1" } },
      venueSpace: { column: 1, values: { hall: "hall-a", toString: "hall-a" } },
      area: { fixed: "A" },
      boothCode: { column: 2 },
      circleName: { column: 3 },
    },
    areaModeByVenueSpace: { "hall-a": "none" },
  });
  assert.deepEqual(mapped.issues, []);
  assert.equal(mapped.rows[0].dayId, "1");
  assert.equal(mapped.rows[0].venueSpaceId, "hall-a");
});

test("mapping size check matches the 100,000-byte server boundary", () => {
  const baseMapping = {
    day: { column: 0, values: {} },
    venueSpace: { column: 1, values: {} },
    boothCode: { column: 2 },
    circleName: { column: 3 },
    boothCodeMode: "single",
  };
  const emptyBytes = imports.organizerImportMappingBytes(baseMapping);
  const sample = {
    ...baseMapping,
    venueSpace: { column: 1, values: { x: "s" } },
  };
  const overhead = imports.organizerImportMappingBytes(sample) - emptyBytes - 1;
  const exactKey = "a".repeat(imports.ORGANIZER_IMPORT_MAPPING_MAX_BYTES - emptyBytes - overhead);
  const atLimit = { ...baseMapping, venueSpace: { column: 1, values: { [exactKey]: "s" } } };
  assert.equal(imports.organizerImportMappingBytes(atLimit), 100_000);
  assert.equal(imports.isOrganizerImportMappingTooLarge(atLimit), false);

  const overLimit = { ...baseMapping, venueSpace: { column: 1, values: { [`${exactKey}b`]: "s" } } };
  assert.equal(imports.organizerImportMappingBytes(overLimit), 100_001);
  assert.equal(imports.isOrganizerImportMappingTooLarge(overLimit), true);
});

test("omitted or blank area values per space automatically fall back to undivided ALL", () => {
  const rows = [
    { sourceRow: 1, cells: ["活動日", "場地", "攤位代碼", "社團名稱"] },
    { sourceRow: 2, cells: ["1", "P3", "A01,A02", "甲社"] },
    { sourceRow: 3, cells: ["1", "P2", "B01", "乙社"] },
  ];
  const noAreaResult = imports.prepareOrganizerImport({
    rows, headerRow: 1,
    mapping: {
      day: { column: 0, values: { 1: "1" } },
      venueSpace: { column: 1, values: { P3: "space-p3", P2: "space-p2" } },
      boothCode: { column: 2 },
      circleName: { column: 3 },
      boothCodeMode: "delimited",
    },
    areaModeByVenueSpace: { "space-p3": "imported", "space-p2": "imported" },
  });
  assert.deepEqual(noAreaResult.issues, []);
  assert.deepEqual(noAreaResult.rows.map((row) => [row.venueSpaceId, row.areaId]), [
    ["space-p3", "ALL"],
    ["space-p2", "ALL"],
  ]);
  assert.deepEqual(noAreaResult.undividedSpaces, ["space-p2", "space-p3"]);

  const partialRows = [
    { sourceRow: 1, cells: ["活動日", "場地", "展區", "攤位代碼", "社團名稱"] },
    { sourceRow: 2, cells: ["1", "divided", "東側", "A01", "甲社"] },
    { sourceRow: 3, cells: ["1", "divided", "", "A02", "乙社"] },
    { sourceRow: 4, cells: ["1", "blank-hall", "", "B01", "丙社"] },
  ];
  const partialResult = imports.prepareOrganizerImport({
    rows: partialRows, headerRow: 1,
    mapping: {
      day: { column: 0 },
      venueSpace: { column: 1 },
      area: { column: 2 },
      boothCode: { column: 3 },
      circleName: { column: 4 },
    },
    areaModeByVenueSpace: { divided: "imported", "blank-hall": "imported" },
  });
  assert.deepEqual(partialResult.undividedSpaces, ["blank-hall"]);
  assert.deepEqual(partialResult.rows.map((row) => [row.venueSpaceId, row.areaId]), [
    ["divided", "area-0-1"],
    ["blank-hall", "ALL"],
  ]);
  assert.deepEqual(partialResult.rejected.map((row) => [row.sourceRow, row.codes]), [[3, ["missing_area"]]]);

  // A rejected row in an implicitly undivided space keeps its raw blank area
  // rather than pre-filling "ALL", so tabbing past the input cannot fabricate an
  // area named "ALL". Typing a real area name via overrides switches it to divided.
  const rejectedUndivided = imports.prepareOrganizerImport({
    rows: [
      { sourceRow: 1, cells: ["活動日", "場地", "展區", "攤位代碼", "社團名稱"] },
      { sourceRow: 2, cells: ["1", "blank-hall", "", "A01", ""] },
      { sourceRow: 3, cells: ["1", "blank-hall", "", "A02", "正常社團"] },
    ],
    headerRow: 1,
    mapping: {
      day: { column: 0 },
      venueSpace: { column: 1 },
      area: { column: 2 },
      boothCode: { column: 3 },
      circleName: { column: 4 },
    },
    areaModeByVenueSpace: { "blank-hall": "imported" },
  });
  assert.equal(rejectedUndivided.rejected[0].areaId, "");
  assert.equal(rejectedUndivided.rows[0].areaId, "ALL");

  const overlongCircle = imports.prepareOrganizerImport({
    rows: [
      { sourceRow: 1, cells: ["活動日", "場地", "攤位代碼", "社團名稱"] },
      { sourceRow: 2, cells: ["1", "blank-hall", "A01", "社".repeat(201)] },
    ],
    headerRow: 1,
    mapping: {
      day: { column: 0 },
      venueSpace: { column: 1 },
      boothCode: { column: 2 },
      circleName: { column: 3 },
    },
    areaModeByVenueSpace: { "blank-hall": "imported" },
  });
  assert.deepEqual(overlongCircle.rejected.map((row) => [row.sourceRow, row.codes]), [[2, ["invalid_circle_name"]]]);
});
