// staged-data: portal
//
// What the map editor promises about the pointer: a click only selects, the
// row tool only adds, and the map stays where it is while the panels around it
// change. The workspace is answered from a small fixture, so nothing is saved.
import assert from "node:assert/strict";
import { base, start } from "./support/journey.mjs";

// A hall whose building is built in, so its walls can be placed on the map.
const HALL = "taipei-hakka-cultural-center-5f-exhibition-hall";
const CODES = Array.from({ length: 8 }, (_, index) => `A${String(index + 1).padStart(2, "0")}`);
const layout = {
  width: 800, height: 600, floor: { x: 20, y: 20, width: 760, height: 560 }, pillars: [], landmarks: [], accessPoints: [],
  rows: [{ label: "A", orientation: "vertical", slots: CODES.map((code, index) => ({ code, rect: { x: 200, y: 120 + index * 30, width: 40, height: 30 } })) },
    { label: "C", orientation: "vertical", slots: [{ code: "C01", rect: { x: 600, y: 120, width: 40, height: 30 } }] }],
};
const map = { id: "map-one", periodKey: "day-1", venueSpaceId: HALL, status: "draft", mapRevision: 1, updatedAt: 1, boothCodes: CODES };
const event = { id: "map-fixture", tentativeName: "地圖編輯測試", eventId: "map-test", status: "draft", version: 1, edition: 1,
  createdAt: 1, updatedAt: 1, updatedByRole: "owner", role: "owner", workspaceMode: "binder" };
const detail = { event: { ...event, eventIdLocked: true }, publicationAvailable: true,
  draft: { schema: "organizer-event-draft/1", event: { id: "map-test", name: "地圖編輯測試", days: [{ id: "day-1", label: "第 1 天", date: "2027-01-01" }] },
    venue: { assignments: [{ venueId: "venue", venueSpaceId: HALL, areaIds: [], mapTemplate: "blank" }] }, officialSource: { label: "", url: null } },
  venueCatalog: { venues: [{ id: "venue", name: "測試館", spaces: [{ id: HALL, name: "一樓" }] }] }, revisions: [],
  import: { rows: CODES.map((code, index) => ({ sourceRow: index + 1, dayId: "day-1", venueSpaceId: HALL, codes: [code], circleName: `社團 ${code}` })) },
  workspace: { mode: "binder", onboardingCompletedAt: 1, resume: { guidedTask: "identity_source", section: "map" },
    readiness: { completed: 3, total: 5, suggestedNextSection: "map", blockers: [],
      sections: ["event", "venue", "import", "map", "review"].map((id) => ({ id, state: "available" })) } } };

const journey = await start("portal-map-editor");
try {
  const page = await journey.page({ url: `${base}/organizer?candidate=map-fixture&section=map`, routes: (target) => target.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/session") return route.fulfill({ json: { email: "organizer@example.test", isAdmin: false, hasOrganizerAccess: true, canApplyForEvent: false, hasEventApplications: false, expiresAt: Date.now() + 86_400_000 } });
    if (path === "/api/organizer/events") return route.fulfill({ json: { events: [event] } });
    if (path === "/api/organizer/events/map-fixture") return route.fulfill({ json: detail });
    if (path.endsWith("/maps")) return route.fulfill({ json: { maps: [map] } });
    if (path.endsWith("/maps/map-one")) return route.fulfill({ json: { map: { ...map, layout } } });
    return route.fulfill({ status: 404, json: { error: "沒有資料" } });
  }) });
  const booth = (code) => page.locator(`#map-layout-editor-canvas [data-slot-code="${code}"] rect`).first();
  const at = async (code) => { const box = await booth(code).boundingBox(); return { ...box, x: Math.round(box.x), y: Math.round(box.y), middle: [box.x + box.width / 2, box.y + box.height / 2] }; };
  const undo = page.getByRole("button", { name: "復原上一步編輯" });
  await booth("A04").waitFor();

  // A hand that shakes while clicking must not move the booth.
  const before = await at("A04");
  await page.mouse.move(...before.middle);
  await page.mouse.down();
  await page.mouse.move(before.middle[0] + 2, before.middle[1] + 2);
  await page.mouse.up();
  assert.equal(await page.getByLabel("攤位代碼", { exact: true }).inputValue(), "A04", "the click selected the booth");
  assert.deepEqual(await at("A04"), before, "and left it where it was");
  assert.ok(await undo.isDisabled(), "so there is nothing to undo");

  // Panels open and close around the map, not under it.
  await page.getByRole("button", { name: "收合右側工作欄" }).click();
  assert.deepEqual(await at("A04"), before, "closing the side panel does not move the map");
  await page.getByRole("button", { name: "全視窗", exact: true }).click();
  assert.deepEqual(await at("A04"), before, "nor does the full window");
  await journey.capture(page, "map-editor-full-window");
  await page.getByRole("button", { name: "退出全視窗", exact: true }).click();

  // The next column starts on the edge of the one already there.
  await page.getByRole("button", { name: "新增排／排段" }).click();
  await page.getByLabel("排標籤", { exact: true }).fill("B");
  await page.getByLabel("結束編號").fill("4");
  await page.locator(`label:has(> span:text-is("方向")) select`).selectOption("horizontal");
  const first = await at("A01"), last = await at("A08");
  await page.mouse.move(first.x + first.width - 1, first.y + 1);
  await page.mouse.down();
  await page.mouse.move(first.x + first.width * 2, last.y + last.height, { steps: 5 });
  await page.mouse.up();
  await booth("B04").waitFor();
  assert.deepEqual(await at("A01"), first, "drawing from an existing booth does not change it");
  const [b1, b2] = [await at("B01"), await at("B02")];
  assert.ok(b2.x > b1.x && b2.y === b1.y, "a tall frame still runs the way that was picked");
  await journey.capture(page, "map-editor-drawn-row");
  await undo.click();
  assert.equal(await booth("B01").count(), 0);
  assert.equal(await page.getByLabel("起始編號").inputValue(), "1", "undo gives the numbers back with the booths");

  // Leaving a row that was being adjusted shows the booth that was clicked.
  await page.getByRole("button", { name: "選取", exact: true }).click();
  await booth("A04").click();
  await page.getByRole("button", { name: "編輯整個排段" }).click();
  await booth("C01").click();
  assert.equal(await page.getByLabel("攤位代碼", { exact: true }).inputValue(), "C01");

  // A wall is drawn like any area but asks for no name until it is something else.
  await page.getByText("設施與外框 ▾", { exact: true }).click();
  await page.getByRole("button", { name: "新增牆體／不開放" }).click();
  const c1 = await at("C01");
  await page.mouse.move(c1.x - 120, c1.y + 120);
  await page.mouse.down();
  await page.mouse.move(c1.x + 60, c1.y + 132, { steps: 5 });
  await page.mouse.up();
  assert.equal(await page.getByLabel("顯示名稱（選填）", { exact: true }).inputValue(), "");
  await journey.capture(page, "map-editor-wall");
  await page.locator(`label:has(> span:text-is("區域類型")) select`).selectOption("walkway");
  assert.equal(await page.getByLabel("顯示名稱", { exact: true }).inputValue(), "可通行區域");

  // The hall's own walls go in around what is already drawn, in one step.
  const canvasText = (text) => page.locator("#map-layout-editor-canvas").getByText(text, { exact: true });
  const placed = () => page.locator("#map-layout-editor-canvas [data-slot-code] rect:first-of-type").evaluateAll((rects) => rects.map((rect) => ["x", "y", "width", "height"].map((name) => rect.getAttribute(name)).join()));
  const booths = await placed();
  await page.getByText("設施與外框 ▾", { exact: true }).click();
  await page.getByRole("button", { name: "套用場館建築" }).click();
  await canvasText("旋轉樓梯").first().waitFor();
  assert.ok(booths.length);
  assert.deepEqual(await placed(), booths, "the booths stay where they were");
  assert.ok(await canvasText("可通行區域").count(), "and so do the other areas");
  await journey.capture(page, "map-editor-venue-building");
  await undo.click();
  assert.equal(await canvasText("旋轉樓梯").count(), 0, "one undo takes the whole building away");
  await journey.finish();
} catch (error) {
  await journey.abort(error);
}
