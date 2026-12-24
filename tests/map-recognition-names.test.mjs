import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createServer, isRunnableDevEnvironment } from "vite";
import { canvas, centreOf, drawLetter, fill, letter, near, ruledBlock, uTurn } from "./support/map-recognition-fixture.mjs";

const vite = await createServer({ configFile: false, root: process.cwd(), server: { middlewareMode: true }, appType: "custom", environments: { ssr: {} }, logLevel: "silent" });
const environment = vite.environments.ssr;
if (!isRunnableDevEnvironment(environment)) throw new Error("Vite SSR unavailable");
const { recognizeEditorDraft } = await environment.runner.import("/app/map-auto-recognition/editor.ts");
after(() => vite.close());

const recognize = (image, boothList, draw = drawLetter) => {
  const size = { width: image.width, height: image.height };
  return recognizeEditorDraft({ image, sourceRect: { x: 0, y: 0, ...size }, sourceSize: size, targetSize: size, template: "SAMPLE", boothList }, draw);
};
const recognizeWithoutNames = (image, boothList) => recognize(image, boothList, () => []);
/** Same-sized columns side by side, each with its name printed above. */
const columns = (names, color, box) => {
  const image = canvas(60 + names.length * 100, 260);
  names.forEach((name, index) => { if (box) fill(image, 54 + index * 100, 36, 32, 36, box); letter(image, name, 60 + index * 100, 40, color); ruledBlock(image, 40 + index * 100, 80, 2, 8, 30, 18, uTurn(8)); });
  return image;
};
const rowsOf = (report) => report.layout.rows.filter((row) => !row.label.startsWith("?")).map((row) => [row.label, row.slots.length]).sort();

test("the names printed on the plan decide which block is which row", () => {
  for (const [color, box] of [[[0, 0, 0]], [[200, 30, 30]], [[0, 0, 0], [250, 190, 70]], [[255, 255, 255], [30, 30, 30]]]) {
    const report = recognize(columns(["B", "D", "A", "C"], color, box), "A01~A16 B01~B16 C01~C16 D01~D16");
    assert.deepEqual(["B", "D", "A", "C"].map((name) => near(centreOf(report.layout, `${name}01`), 86 + ["B", "D", "A", "C"].indexOf(name) * 100, 216)), [true, true, true, true]);
    assert.ok(report.rows.every((row) => row.nameRead));
  }
});

test("a list of the whole event does not put absent rows on a plan of one hall", () => {
  const report = recognize(columns(["E", "B"]), "A01~A16 B01~B16 C01~C16 D01~D16 E01~E16 F01~F16");
  assert.deepEqual(rowsOf(report), [["B", 16], ["E", 16]]);
  assert.ok(near(centreOf(report.layout, "E01"), 86, 216));
  assert.deepEqual(report.missingRows, ["A", "C", "D", "F"]);
});

test("a row broken by a gangway is one row, wherever its name is printed", () => {
  const image = canvas(420, 420);
  ["B", "A", "C"].forEach((name, index) => {
    const x = 60 + index * 120;
    letter(image, name, x - 28, 30);
    ruledBlock(image, x, 30, 1, 8, 30, 18, (_, row) => String(row + 1));
    ruledBlock(image, x, 210, 1, 10, 30, 18, (_, row) => String(row + 9));
  });
  const report = recognize(image, "A01~A18 B01~B18 C01~C18");
  assert.deepEqual(rowsOf(report), [["A", 18], ["B", 18], ["C", 18]]);
  assert.ok(near(centreOf(report.layout, "B01"), 76, 40));
  assert.ok(near(centreOf(report.layout, "B18"), 76, 382));
  assert.ok(near(centreOf(report.layout, "A09"), 196, 220));
});

test("a booth nobody booked keeps its printed number", () => {
  const report = recognize(columns(["A", "B"]), "A01~A04 A06~A11 A14~A16 B01~B16");
  assert.deepEqual(rowsOf(report), [["A", 16], ["B", 16]]);
  assert.ok(near(centreOf(report.layout, "A05"), 86, 144));
  assert.ok(report.warnings.some((text) => text.includes("A05、A12、A13")), "and the organizer is told which ones the list lacks");
  assert.ok(near(centreOf(report.layout, "A16"), 56, 216));
  const last = recognize(columns(["A", "B"]), "A01~A15 B01~B16");
  assert.ok(near(centreOf(last.layout, "A16"), 56, 216), "also when it is the last one of its row");
  const unread = recognizeWithoutNames(columns(["A", "B"]), "A01~A04 A07~A11 A14~A16 B01~B16");
  assert.deepEqual(rowsOf(unread), [["A", 16], ["B", 16]], "and when rows go by count");
});

test("a name that cannot be read leaves the row to its booth count, and says so", () => {
  const image = columns(["C", "A", "B"]);
  letter(image, "A", 160, 40, [255, 255, 255]);
  const report = recognize(image, "A01~A16 B01~B16 C01~C16");
  assert.deepEqual(rowsOf(report), [["A", 16], ["B", 16], ["C", 16]]);
  assert.ok(near(centreOf(report.layout, "A01"), 186, 216));
  assert.deepEqual(report.rows.map((row) => [row.label, row.nameRead]).sort(), [["A", false], ["B", true], ["C", true]]);
});
