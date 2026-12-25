import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createServer, isRunnableDevEnvironment } from "vite";

const vite = await createServer({ configFile: false, root: process.cwd(), server: { middlewareMode: true }, appType: "custom", environments: { ssr: {} }, logLevel: "silent" });
const environment = vite.environments.ssr;
if (!isRunnableDevEnvironment(environment)) throw new Error("Vite SSR test environment is not runnable.");
const { applyVenueBuilding, createVenueBuildingLayout, venueBuildingFor } = await environment.runner.import("/app/venue-buildings.ts");
const { validateEventMapLayout } = await environment.runner.import("/app/event-map.ts");
after(() => vite.close());

const HAKKA = "taipei-hakka-cultural-center-5f-exhibition-hall";
const HALLS = [HAKKA, "zhengyan-exhibition-area",
  // 駁二 P2、P3、B4、自行車倉庫
  "venue-space-eadbca63-d6ff-4e2c-ba17-babddf136acd", "venue-space-19eb8f3b-741d-484d-a1d8-f31a0fac33b1",
  "venue-space-b5f160f6-1aca-40d3-aaca-beed918fc405", "venue-space-d8ffcedb-e0f7-4ced-bcd6-b4de6c2a912e"];
const building = venueBuildingFor(HAKKA);
const drawn = {
  version: 2, template: "TAIWAN_GENERIC_V1", width: 900, height: 1100, floor: { x: 100, y: 50, width: 700, height: 1000 },
  pillars: [{ id: "old-pillar", x: 300, y: 300, width: 20, height: 20 }],
  rows: [{ label: "A", orientation: "vertical", confidence: 1, slots: [{ code: "A01", rect: { x: 150, y: 400, width: 30, height: 20 } }] }],
  accessPoints: [{ id: "door", kind: "entrance", label: "入口", direction: "north", x: 450, y: 1000 }],
  landmarks: [
    { id: "old-wall", kind: "blocked", label: "", rect: { x: 200, y: 200, width: 100, height: 10 } },
    { id: "stage", kind: "stage", label: "舞台", rect: { x: 600, y: 700, width: 100, height: 80 } },
  ],
  servicePoints: [{ id: "my-lift", kind: "elevator", x: 440, y: 400 }, { id: "my-stairs", kind: "stairs", x: 450, y: 130 }],
};

test("applying a building replaces the outline, pillars and walls and leaves the event's own content alone", () => {
  const before = structuredClone(drawn);
  const applied = applyVenueBuilding(drawn, building);
  assert.deepEqual(validateEventMapLayout(applied), { ok: true, errors: [] });
  assert.deepEqual(drawn, before, "the map being edited is not changed in place");
  assert.deepEqual(applied.floor, drawn.floor, "the building takes the size of the outline that was drawn");
  assert.deepEqual([applied.rows, applied.accessPoints], [drawn.rows, drawn.accessPoints]);
  assert.deepEqual(applied.landmarks.filter(({ kind }) => kind !== "blocked"), [drawn.landmarks[1]]);
  assert.ok(!applied.landmarks.some(({ id }) => id === "old-wall") && !applied.pillars.some(({ id }) => id === "old-pillar"));
  const inside = ({ x, y, width = 0, height = 0 }) => x >= 100 && y >= 50 && x + width <= 800 + 1e-6 && y + height <= 1050 + 1e-6;
  assert.ok([...applied.pillars, ...applied.landmarks.map(({ rect }) => rect), ...applied.servicePoints].every(inside));
  const marks = (kind) => applied.servicePoints.filter((service) => service.kind === kind);
  assert.deepEqual(marks("elevator"), [drawn.servicePoints[0]], "the lift is not marked twice");
  assert.deepEqual([marks("stairs").length, marks("toilet").length], [3, 2], "stairs marked at one end leave the others to be added");
});

test("applying again swaps the building instead of stacking a second one", () => {
  const once = applyVenueBuilding(drawn, building), twice = applyVenueBuilding(once, building);
  assert.deepEqual(validateEventMapLayout(twice), { ok: true, errors: [] });
  for (const key of ["pillars", "landmarks", "servicePoints"]) assert.equal(twice[key].length, once[key].length, key);
});

test("a closely cropped plan still takes the building: what lies outside the hall is left out", () => {
  const hall = venueBuildingFor("zhengyan-exhibition-area");
  const roomy = { ...drawn, landmarks: [], servicePoints: [], pillars: [], width: 2400, height: 1696, floor: { x: 98, y: 230, width: 2136, height: 1232 } };
  const cropped = { ...roomy, floor: { x: 0, y: 0, width: 2400, height: 1696 } };
  const [withMargin, without] = [roomy, cropped].map((layout) => applyVenueBuilding(layout, hall));
  for (const applied of [withMargin, without]) {
    assert.deepEqual(validateEventMapLayout(applied), { ok: true, errors: [] });
    assert.equal(applied.floor.points.length, 6, "the hall keeps its missing corner");
  }
  assert.deepEqual([withMargin.servicePoints.length, without.servicePoints.length], [2, 0]);
});

test("a new map can start from the building, and only for halls that have one", () => {
  for (const id of HALLS) {
    const started = createVenueBuildingLayout("TAIWAN_GENERIC_V1", venueBuildingFor(id));
    assert.deepEqual(validateEventMapLayout(started), { ok: true, errors: [] }, id);
    assert.deepEqual([started.rows, started.accessPoints], [[], []]);
    assert.ok(started.pillars.length + started.landmarks.length, id);
  }
  assert.equal(venueBuildingFor("hall"), null);
});
