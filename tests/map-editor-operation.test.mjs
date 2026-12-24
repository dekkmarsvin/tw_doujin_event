import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createServer } from "vite";

const vite = await createServer({ configFile: false, server: { middlewareMode: true }, appType: "custom", environments: { ssr: {} }, logLevel: "silent" });
const load = (path) => vite.environments.ssr.runner.import(path);
const { centerMapView, fitMapView, keepMapReachable, wheelZoomFactor, zoomMapView } = await load("/app/map-editor-view.ts");
const { resizeHandles, snapRect } = await load("/app/map-layout-editor-geometry.ts");
const { snapTargetsOutsideSelection } = await load("/app/map-layout-editor-selection.ts");
after(() => vite.close());

const map = { width: 1000, height: 800 };
const canvas = { width: 900, height: 600 };
const onScreen = (view, point) => ({ x: view.x + point.x * view.scale, y: view.y + point.y * view.scale });
const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} ≠ ${expected}`);

test("100% shows the whole map, centred, with room around it for the corner handles", () => {
  const view = fitMapView(map, canvas);
  const first = onScreen(view, { x: 0, y: 0 }), last = onScreen(view, { x: map.width, y: map.height });
  assert.ok(first.x >= 20 && first.y >= 20 && last.x <= canvas.width - 20 && last.y <= canvas.height - 20);
  close(first.x, canvas.width - last.x, "horizontal margins match");
  close(first.y, canvas.height - last.y, "vertical margins match");
});

test("zooming keeps whatever is under the pointer under the pointer", () => {
  let view = fitMapView(map, canvas);
  const pointer = { x: 700, y: 140 };
  const booth = { x: (pointer.x - view.x) / view.scale, y: (pointer.y - view.y) / view.scale };
  for (const scale of [1, 2.4, 5, .8]) {
    view = zoomMapView(view, scale, pointer);
    close(onScreen(view, booth).x, pointer.x, `x at ${scale}`);
    close(onScreen(view, booth).y, pointer.y, `y at ${scale}`);
  }
});

test("the wheel zooms by how far it turned", () => {
  const notch = wheelZoomFactor({ deltaY: -100, deltaMode: 0, ctrlKey: false });
  assert.ok(notch > 1.1 && notch < 1.3, `one notch is a modest step, got ${notch}`);
  close(notch * wheelZoomFactor({ deltaY: 100, deltaMode: 0, ctrlKey: false }), 1, "back and forth cancels");
  // A light trackpad swipe is many tiny events; it used to jump to 500%.
  const swipe = Array.from({ length: 8 }).reduce((zoom) => zoom * wheelZoomFactor({ deltaY: -4, deltaMode: 0, ctrlKey: false }), 1);
  assert.ok(swipe > 1 && swipe < 1.15, `a light swipe barely zooms, got ${swipe}`);
  const lines = wheelZoomFactor({ deltaY: -3, deltaMode: 1, ctrlKey: false });
  assert.ok(lines > 1.1 && lines < 1.3, "a wheel that reports lines steps the same way");
});

test("locating a booth puts it in the middle, and the map can never be lost off the canvas", () => {
  const view = centerMapView({ scale: 3, x: 0, y: 0 }, { x: 640, y: 220 }, canvas);
  assert.deepEqual(onScreen(view, { x: 640, y: 220 }), { x: canvas.width / 2, y: canvas.height / 2 });
  const lost = keepMapReachable({ scale: 1, x: -5000, y: 9000 }, map, canvas);
  assert.ok(lost.x + map.width > 0 && lost.y < canvas.height, "part of the map stays on the canvas");
  assert.deepEqual(keepMapReachable({ scale: 1, x: -40, y: 30 }, map, canvas), { scale: 1, x: -40, y: 30 }, "an ordinary view is left alone");
});

test("corner handles stay off the selected booth and off the booths against its sides", () => {
  for (const unitsPerPixel of [.2, .5, 1, 2.7]) {
    const frame = { x: 300, y: 300, width: 40 * unitsPerPixel, height: 30 * unitsPerPixel };
    const beside = [frame,
      { ...frame, x: frame.x - frame.width }, { ...frame, x: frame.x + frame.width },
      { ...frame, y: frame.y - frame.height }, { ...frame, y: frame.y + frame.height }];
    const handles = resizeHandles(frame, unitsPerPixel);
    assert.deepEqual(handles.map(({ corner }) => corner), ["nw", "ne", "se", "sw"]);
    for (const { x, y, radius } of handles) for (const booth of beside) {
      const dx = Math.max(booth.x - x, 0, x - booth.x - booth.width), dy = Math.max(booth.y - y, 0, y - booth.y - booth.height);
      assert.ok(Math.hypot(dx, dy) >= radius - 1e-6, `a handle covers a booth at ${unitsPerPixel}`);
    }
  }
  assert.deepEqual(resizeHandles({ x: 0, y: 0, width: 10, height: 7 }, 1), [], "a booth smaller than the handles has none until it is zoomed in");
});

// A 1000×800 sheet with one placed column of ten 28×18 booths at x 200–228, y 100–280.
const column = { id: "A", rect: { x: 200, y: 100, width: 28, height: 180 } };
const drawn = (rect, targets = [column], options = {}) => snapRect(rect, targets, { bounds: map, mode: "draw", threshold: 6, ...options }).rect;
const moved = (rect, targets = [column], options = {}) => snapRect(rect, targets, { bounds: map, mode: "move", threshold: 6, ...options }).rect;

test("a frame drawn beside a column lands flush with it, top and bottom included", () => {
  assert.deepEqual(drawn({ x: 231, y: 97, width: 27, height: 186 }), { x: 228, y: 100, width: 30, height: 180 });
});

test("a frame lines up with the next column across the gangway", () => {
  const far = drawn({ x: 270, y: 104, width: 28, height: 172 });
  assert.deepEqual(far, { x: 270, y: 100, width: 28, height: 180 }, "top and bottom follow; the gangway stays");
  assert.deepEqual(moved({ x: 270, y: 104, width: 28, height: 90 }), { x: 270, y: 100, width: 28, height: 90 });
});

test("a row that is far away, or behind a nearer one, does not pull", () => {
  const below = { x: 203, y: 480, width: 28, height: 60 };
  assert.deepEqual(drawn(below), below, "200 units further down");
  const nearer = { id: "B", rect: { x: 240, y: 95, width: 28, height: 190 } };
  assert.equal(moved({ x: 290, y: 98, width: 28, height: 90 }, [column, nearer]).y, 95, "the nearer column is the one that counts");
  const pillar = { id: "pillar:0", rect: { x: 250, y: 96, width: 30, height: 30 }, flushOnly: true };
  assert.deepEqual(moved({ x: 290, y: 99, width: 28, height: 90 }, [pillar]), { x: 290, y: 99, width: 28, height: 90 }, "a pillar is not something rows line up with");
  assert.equal(moved({ x: 283, y: 99, width: 28, height: 90 }, [pillar]).x, 280, "but a row can stand against it");
});

test("the snapping distance is the same on screen at every zoom", () => {
  for (const unitsPerPixel of [.2, 1, 2.7]) {
    const threshold = 6 * unitsPerPixel;
    const at = (offset) => moved({ x: 228 + offset * unitsPerPixel, y: 500, width: 28, height: 90 }, [{ id: "A", rect: { x: 200, y: 480, width: 28, height: 180 } }], { threshold }).x;
    close(at(5), 228, "5 px away is pulled in");
    close(at(7), 228 + 7 * unitsPerPixel, "7 px away is left alone");
  }
});

test("a resize moves only the grabbed sides", () => {
  const target = { id: "right", rect: { x: 300, y: 100, width: 28, height: 180 } };
  assert.deepEqual(snapRect({ x: 260, y: 103, width: 37, height: 174 }, [target], { bounds: map, mode: "se", threshold: 6 }).rect, { x: 260, y: 103, width: 40, height: 177 });
});

test("rows are snapped to as whole runs, without the booths being moved", () => {
  const booth = (code, y) => ({ code, rect: { x: 200, y, width: 28, height: 18 } });
  const layout = {
    version: 2, template: "FF48", ...map, floor: { x: 0, y: 0, ...map }, pillars: [{ id: "p", x: 500, y: 500, width: 20, height: 20 }], accessPoints: [], landmarks: [],
    rows: [{ label: "A", orientation: "vertical", confidence: 1, slots: [booth("A1", 100), booth("A2", 118), booth("A3", 136), booth("A4", 200), booth("A5", 218)] }],
  };
  const rects = (excluded) => snapTargetsOutsideSelection(layout, excluded).map(({ rect }) => [rect.x, rect.y, rect.width, rect.height]);
  assert.deepEqual(rects([]), [[200, 100, 28, 54], [200, 200, 28, 36], [500, 500, 20, 20]], "one box per run, not one per booth");
  assert.deepEqual(rects([{ kind: "slot", rowIndex: 0, itemIndex: 1 }]), [[200, 100, 28, 18], [200, 136, 28, 18], [200, 200, 28, 36], [500, 500, 20, 20]], "the hole a booth left is where it can go back");
});

test("a canvas hidden behind another tool does not push the map away", () => {
  const map = { width: 1200, height: 640 }, view = { scale: .7, x: 80, y: 30 };
  assert.deepEqual(keepMapReachable(view, map, { width: 0, height: 0 }), view);
});
