import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createServer, isRunnableDevEnvironment } from "vite";

const vite = await createServer({ configFile: false, root: process.cwd(), server: { middlewareMode: true }, appType: "custom", environments: { ssr: {} }, logLevel: "silent" });
const environment = vite.environments.ssr;
if (!isRunnableDevEnvironment(environment)) throw new Error("Vite SSR unavailable");
const { parseRowPaste, rowPasteReport, setPasteLineFrame } = await environment.runner.import("/app/map-row-paste.ts");
const { adoptRecognitionPreview } = await environment.runner.import("/app/map-recognition-review.ts");
const { createBlankEventMapLayout } = await environment.runner.import("/app/event-map.ts");
after(() => vite.close());

const empty = () => createBlankEventMapLayout("FREEFORM", 200, 400);

test("pasted segments become reviewable rows numbered from the named end", () => {
  const { segments, errors } = parseRowPaste("```\nA A17~A32 上 10 20 24 160\nA A16~A01 上 (34, 20, 24, 160)\n```");
  assert.deepEqual(errors, []);
  const layout = empty();
  // The plan is twice the canvas size, so frames are halved.
  const { report, unframed } = rowPasteReport(segments, layout, { width: 400, height: 800 });
  assert.equal(unframed.length, 0);
  const [left, right] = report.layout.rows;
  assert.equal(left.slots[0].code, "A17");
  assert.equal(left.slots.at(-1).code, "A32");
  assert.deepEqual(left.slots[0].rect, { x: 5, y: 10, width: 12, height: 5 });
  assert.equal(right.slots[0].code, "A16");
  assert.equal(right.slots.at(-1).code, "A01");

  const adopted = adoptRecognitionPreview(layout, { base: layout, report, adopted: [] }, [{ kind: "row", index: 0 }, { kind: "row", index: 1 }]);
  assert.equal(adopted.ok, true, adopted.errors?.join(" "));
  assert.equal(adopted.layout.rows.length, 1);
  assert.equal(adopted.layout.rows[0].slots.length, 32);
});

test("bad lines are reported by line number and do not stop the others", () => {
  const { segments, errors } = parseRowPaste("A A01~B05 上\nB B01~B05 斜\nC C01~C05 左 0 0 0 10\nD D01~D05 右");
  assert.deepEqual(errors.map(error => error.line), [1, 2, 3]);
  assert.equal(segments.length, 1);
  const { report, unframed } = rowPasteReport(segments, empty(), { width: 200, height: 400 });
  assert.equal(report, null);
  assert.equal(unframed[0].numberingStart, "right");
});

test("a code pasted twice or a frame off the plan is refused for that line", () => {
  const { segments } = parseRowPaste("A A01~A05 上 0 0 10 50\nB A05~A08 上 20 0 10 40\nC C01~C02 左 190 0 30 10");
  const { report, errors } = rowPasteReport(segments, empty(), { width: 200, height: 400 });
  assert.equal(report.layout.rows.length, 1);
  assert.deepEqual(errors.map(error => error.line), [2, 3]);
});

test("an outline drawn on the plan is written back into its line", () => {
  const text = setPasteLineFrame("A A01~A05 上\nB B01~B05 下 1 2 3 4", 2, { x: 10.4, y: 20.6, width: 30, height: 40 });
  assert.equal(text, "A A01~A05 上\nB B01~B05 下 10 21 30 40");
});

test("an oversized range, mismatched padding or a frame past the plan edge fails only its own line", () => {
  const { segments, errors } = parseRowPaste("A A1~A5000000000 左 0 0 100 20\nB B9~B010 左 0 0 40 20\nC C9~C10 左 0 0 40 20\nD D1~D2 左 1900 0 110 20");
  assert.deepEqual(errors.map(error => error.line), [1, 2]);
  const built = rowPasteReport(segments, createBlankEventMapLayout("FREEFORM", 200, 400), { width: 2000, height: 4000 });
  assert.deepEqual(built.errors.map(error => error.line), [4]);
  assert.deepEqual(built.report.layout.rows[0].slots.map(slot => slot.code), ["C9", "C10"]);
});
