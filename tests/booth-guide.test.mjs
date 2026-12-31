import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createServer } from "vite";

const vite = await createServer({ configFile: false, root: process.cwd(), server: { middlewareMode: true }, appType: "custom", environments: { ssr: {} }, logLevel: "silent" });
const { cardGeometry, cardPointToMap, pointOnRoute, routePoints } = await vite.environments.ssr.runner.import("/app/booth-guide/card.ts");
const { calloutGeometry } = await vite.environments.ssr.runner.import("/app/booth-guide/callout.ts");
const { boothFacts } = await vite.environments.ssr.runner.import("/app/booth-guide/post.ts");
const { guidePlacements } = await vite.environments.ssr.runner.import("/app/booth-guide/placements.ts");
after(() => vite.close());

const layout = {
  width: 1200, height: 1400, floor: { x: 100, y: 100, width: 1000, height: 1200 },
  rows: [{ label: "A", orientation: "vertical", slots: [{ code: "A01", rect: { x: 900, y: 800, width: 50, height: 300 } }] }],
  pillars: [], landmarks: [], accessPoints: [{ x: 200, y: 1200, label: "南入口", kind: "entrance" }],
};
const scene = {
  settings: { format: "portrait", closeup: true, showQr: true, booth: "A01", entrance: "南入口" },
  mapSize: layout, picture: { width: 100, height: 100 }, qr: Array.from({ length: 45 }, () => Array(45).fill(false)),
  start: { x: 200, y: 1200 }, target: { x: 925, y: 1050 }, waypoints: [{ x: 200, y: 1150 }, { x: 925, y: 1150 }], route: true,
};
const contains = (r, p) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
const intersects = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

test("the portal offers only this circle's active placements in the event's dated venue scopes", () => {
  const event = { id: "event", days: [{ id: 1 }, { id: 2 }], venueAssignments: [
    { venueSpaceId: "north-hall", areaIds: ["north"] }, { venueSpaceId: "south-hall", areaIds: ["south"] },
  ] };
  const record = (id, changes = {}) => ({ placement: { id, eventId: "event", circleId: "mine", day: 1, area: "north", status: "active", ...changes } });
  const choices = guidePlacements(event, "mine", [
    record("day2", { day: 2, area: "south" }), record("day1"), record("day1-second"), record("cancelled", { status: "cancelled" }),
    record("moved", { status: "moved" }), record("other-circle", { circleId: "another" }),
    record("other-event", { eventId: "another" }), record("missing-day", { day: 3 }),
  ]);
  assert.deepEqual(choices.map(item => [item.placements.map(placement => placement.id), item.venue.venueSpaceId]), [[["day1", "day1-second"], "north-hall"], [["day2"], "south-hall"]]);
});

function assertReferencesVisible(input) {
  const g = cardGeometry(input);
  for (const p of [...routePoints(input), { x: 925, y: 787 }]) assert.ok(contains(g.crop, p), "route and row heading stay within the crop");
  assert.ok(g.labels.some(label => label.text === "A"));
  assert.ok(g.labels.some(label => label.text === "南入口"));
  assert.ok(contains(g.mapBox, g.qrBox));
  assert.ok(contains(g.mapBox, { x: g.qrBox.x + g.qrBox.width, y: g.qrBox.y + g.qrBox.height }));
  for (const label of g.labels) assert.ok(!intersects(g.qrBox, label.rect), "QR leaves navigation labels visible");
  for (let i = 0; i <= 1000; i++) assert.ok(!contains(g.qrBox, g.project(pointOnRoute(routePoints(input), i / 1000))), "QR leaves the whole animated route visible");
  return g;
}

test("4:5 route crop preserves the entrance, row heading and destination around an overlaid QR", () => {
  const g = assertReferencesVisible(scene);
  assert.equal(g.width / g.height, 4 / 5);
  const projected = g.project(scene.waypoints[0]);
  const restored = cardPointToMap(scene, projected);
  assert.ok(Math.hypot(restored.x - scene.waypoints[0].x, restored.y - scene.waypoints[0].y) < .0001);
});

test("crowded map corners make space for QR without hiding the route or labels", () => {
  assertReferencesVisible({ ...scene, mapSize: { ...layout, landmarks: [{ rect: { x: 0, y: 0, width: 1200, height: 1400 } }] } });
});

test("a destination at the head of its row keeps both the row name and approach route legible", () => {
  const input = { ...scene, settings: { ...scene.settings, booth: "A22" },
    target: { x: 925, y: 809 }, waypoints: [{ x: 200, y: 720 }, { x: 925, y: 720 }] };
  const g = cardGeometry(input);
  assert.ok(g.labels.some(label => label.text === "A"));
  assert.ok(g.labels.some(label => label.text === "南入口"));
  for (const [i, label] of g.labels.entries()) {
    for (const other of g.labels.slice(i + 1)) assert.ok(!intersects(label.rect, other.rect), "labels don't cover each other");
    for (let n = 0; n <= 1000; n++) assert.ok(!contains(label.rect, g.project(pointOnRoute(routePoints(input), n / 1000))), "labels don't hide the approach route");
  }
});

test("all existing formats keep the QR within the map with and without a picture", () => {
  for (const format of ["portrait", "square", "landscape"]) for (const picture of [scene.picture, null]) {
    assertReferencesVisible({ ...scene, picture, settings: { ...scene.settings, format } });
  }
});

test("the callout stays on the map and never covers its own booth, wherever the booth is", () => {
  const slots = [[0, 0], [1172, 0], [0, 1380], [1172, 1380], [600, 700], [600, 1100]].map(([x, y], i) => ({ code: `A${i}`, rect: { x, y, width: 28, height: 18 } }));
  for (const size of [{ width: 1200, height: 1400 }, { width: 2400, height: 1696 }, { width: 1200, height: 5000 }]) for (const { rect } of slots) {
    for (const bubble of [{ width: 420, height: 234 }, { width: 596, height: 310 }]) {
      const g = calloutGeometry({ layout: { ...size, rows: [{ label: "A", orientation: "vertical", slots }] }, slots: [rect], bubble, qrModules: 45 });
      assert.ok(!intersects(g.box, g.target), "the booth stays visible");
      for (const r of [g.box, g.target]) {
        assert.ok(contains(g.panel, { x: Math.ceil(r.x), y: Math.ceil(r.y) }) && contains(g.panel, { x: Math.floor(r.x + r.width), y: Math.floor(r.y + r.height) }));
      }
      assert.ok(g.panel.y + g.panel.height < g.footer.y);
    }
  }
});

test("neighbouring booths share one close-up; a distant one never displaces them", () => {
  const near = [{ x: 600, y: 700, width: 28, height: 18 }, { x: 656, y: 700, width: 28, height: 18 }], far = { x: 0, y: 4000, width: 28, height: 18 };
  const layout = { width: 1200, height: 5000, rows: [{ label: "A", orientation: "horizontal", slots: [...near, far].map((rect, i) => ({ code: `A${i}`, rect })) }] };
  const g = calloutGeometry({ layout, slots: [near[0], far, near[1]], bubble: { width: 596, height: 310 }, qrModules: 45 });
  for (const rect of near) {
    const r = g.project(rect);
    assert.ok(contains(g.panel, r) && contains(g.panel, { x: r.x + r.width, y: r.y + r.height }), "both neighbours are in view");
    assert.ok(!intersects(g.box, r), "the card covers neither");
  }
  assert.ok(near.map(g.project).some(r => g.tail.x >= r.x && g.tail.x <= r.x + r.width), "the card points at an own booth, not the gap");
});

test("neighbouring booths share one label on the route card and distant ones keep their own", () => {
  const rect = (x, y) => ({ x, y, width: 20, height: 20 });
  const booths = [{ code: "A10", rect: rect(915, 1040) }, { code: "A11", rect: rect(915, 1020) }, { code: "C01", rect: rect(400, 400) }];
  const g = cardGeometry({ ...scene, booths, settings: { ...scene.settings, closeup: false } });
  assert.deepEqual(g.labels.filter(label => label.kind === "booth").map(label => label.text), ["A10、A11", "C01"]);
});

test("the post names the chosen day and venue and links the circle's public page", () => {
  const event = { id: "ff47", name: "Fancy Frontier 47", eventEndsAt: "2026-08-23T23:59:59+08:00",
    days: [{ id: 1, label: "DAY 1", dateLabel: "8月21日・五" }, { id: 2, label: "DAY 2", dateLabel: "8月22日・六" }] };
  const venue = { venueName: "爭艷館", venueSpaceName: "全館" };
  const facts = boothFacts(event, 2, venue, "mine", "zh-Hant");
  assert.deepEqual([facts.day, facts.date, facts.venue, facts.hashtag], ["DAY 2", "8/22（六）", "爭艷館", "#FancyFrontier47"]);
  assert.match(facts.url, /^https:\/\/[^?]+\/ff47\/circles\/mine\/$/);
  assert.equal(boothFacts({ ...event, aliases: ["FF 47"] }, 2, venue, "mine", "ja").hashtag, "#FF47");
  assert.equal(boothFacts({ ...event, days: [event.days[1]] }, 2, venue, "mine", "en").day, "");
});
