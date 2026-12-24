import type { BoothRow, EventMapLayout, MapOrientation, MapRect } from "./event-map";
import type { LayoutReport } from "./map-auto-recognition/build-layout";
import { formatSlotCode, generateRowSlotsFromRect, type RowNumberingStart } from "./map-layout-editor-geometry";

/** Segment lines typed or pasted from an LLM, one run of booths per line:
 *
 *   Q Q19~Q36 上 118 358 24 222
 *
 * The row label, the code range written from the named end, that end (上下左右),
 * and optionally the run's outline in plan pixels. The lines become the same row
 * proposals as template recognition, so review and adoption are shared. */
export type PastedSegment = {
  line: number; label: string; prefix: string; first: number; last: number; padding: number;
  side: RowNumberingStart; orientation: MapOrientation; numberingStart: RowNumberingStart; frame: MapRect | null;
};
export type PasteLineError = { line: number; message: string };

const SIDES: Record<string, RowNumberingStart> = { 上: "top", 下: "bottom", 左: "left", 右: "right", top: "top", bottom: "bottom", left: "left", right: "right" };
const OPPOSITE: Record<RowNumberingStart, RowNumberingStart> = { top: "bottom", bottom: "top", left: "right", right: "left" };
const SIDE_TEXT: Record<RowNumberingStart, string> = { top: "上", bottom: "下", left: "左", right: "右" };
const CODE = /^(.*?)(\d+)$/;
const MAX_SEGMENT_BOOTHS = 500;

function parseRange(text: string): { prefix: string; first: string; last: string } | null {
  // "~" is what the prompt asks for; a hyphen is accepted where both halves read as codes.
  const cuts = /[~～〜–—]/.test(text) ? [text.split(/[~～〜–—]/)] : [...text.matchAll(/-/g)].map(match => [text.slice(0, match.index), text.slice(match.index + 1)]);
  for (const parts of cuts) {
    if (parts.length !== 2) continue;
    const [a, b] = parts.map(part => CODE.exec(part.trim()));
    if (a && b && a[1] === b[1]) return { prefix: a[1], first: a[2], last: b[2] };
  }
  return null;
}

export function parseRowPaste(text: string): { segments: PastedSegment[]; errors: PasteLineError[] } {
  const segments: PastedSegment[] = [];
  const errors: PasteLineError[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1;
    const content = raw.replace(/[,，、()（）]/g, " ").trim();
    if (!content || content.startsWith("#") || content.startsWith("```")) return;
    const tokens = content.split(/\s+/);
    if (tokens.length !== 3 && tokens.length !== 7) { errors.push({ line, message: "格式應為「排標籤 起始代碼~結束代碼 上/下/左/右」，可再加 x y 寬 高。" }); return; }
    const [label, rangeText, sideText, ...numbers] = tokens;
    const range = parseRange(rangeText);
    if (!range) { errors.push({ line, message: `看不懂代碼範圍「${rangeText}」；請寫成 A01~A16，兩端前綴相同。` }); return; }
    const side = SIDES[sideText.toLowerCase()];
    if (!side) { errors.push({ line, message: `「${sideText}」不是上、下、左或右。` }); return; }
    let frame: MapRect | null = null;
    if (numbers.length) {
      const [x, y, width, height] = numbers.map(Number);
      if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || !(width > 0) || !(height > 0)) { errors.push({ line, message: "座標必須是 x y 寬 高 四個數字，寬高大於 0。" }); return; }
      frame = { x, y, width, height };
    }
    const first = Number(range.first), last = Number(range.last);
    const padding = (first <= last ? range.first : range.last).length;
    if (formatSlotCode(range.prefix, first, padding) !== range.prefix + range.first || formatSlotCode(range.prefix, last, padding) !== range.prefix + range.last) {
      errors.push({ line, message: `「${rangeText}」兩端的位數寫法不一致。` }); return;
    }
    if (Math.abs(last - first) + 1 > MAX_SEGMENT_BOOTHS) { errors.push({ line, message: `一段最多 ${MAX_SEGMENT_BOOTHS} 攤，請分成幾段。` }); return; }
    segments.push({
      line, label, prefix: range.prefix, first, last, side,
      padding,
      orientation: side === "top" || side === "bottom" ? "vertical" : "horizontal",
      // The first code sits at the named end; the generator wants the lowest number's end.
      numberingStart: first <= last ? side : OPPOSITE[side],
      frame,
    });
  });
  return { segments, errors };
}

export function segmentCodes(segment: PastedSegment) {
  return `${formatSlotCode(segment.prefix, segment.first, segment.padding)}~${formatSlotCode(segment.prefix, segment.last, segment.padding)}`;
}

/** Frames are in plan pixels; the layout may be drawn at another size. Lines
 * without a frame are returned for the reader to outline on the plan. */
export function rowPasteReport(segments: readonly PastedSegment[], layout: EventMapLayout, source: { width: number; height: number }):
  { report: LayoutReport | null; unframed: PastedSegment[]; errors: PasteLineError[] } {
  const rows: BoothRow[] = [];
  const reports: LayoutReport["rows"] = [];
  const errors: PasteLineError[] = [];
  const codes = new Map<string, number>();
  const sx = layout.width / source.width, sy = layout.height / source.height;
  for (const segment of segments) {
    if (!segment.frame) continue;
    if (segment.frame.x + segment.frame.width > source.width + 1 || segment.frame.y + segment.frame.height > source.height + 1) { errors.push({ line: segment.line, message: `座標超出配置圖（${source.width} × ${source.height} 像素）。` }); continue; }
    const frame = { x: segment.frame.x * sx, y: segment.frame.y * sy, width: segment.frame.width * sx, height: segment.frame.height * sy };
    const result = generateRowSlotsFromRect({
      label: segment.label, frame, orientation: segment.orientation, numberingStart: segment.numberingStart,
      slotCount: Math.abs(segment.last - segment.first) + 1, codePrefix: segment.prefix,
      startNumber: Math.min(segment.first, segment.last), numberPadding: segment.padding,
    }, layout);
    if (!result.ok) { errors.push({ line: segment.line, message: result.errors.join(" ") }); continue; }
    const repeated = result.row.slots.find(slot => codes.has(slot.code));
    if (repeated) { errors.push({ line: segment.line, message: `${repeated.code} 已在第 ${codes.get(repeated.code)} 行。` }); continue; }
    for (const slot of result.row.slots) codes.set(slot.code, segment.line);
    rows.push(result.row);
    reports.push({ nameRead: true, label: segment.label, booths: result.row.slots.length, blocks: 1, numbering: `第 ${segment.line} 行 · ${segmentCodes(segment)}，從${SIDE_TEXT[segment.side]}端開始`, confidence: 1 });
  }
  return {
    report: rows.length ? {
      layout: { ...layout, rows, pillars: [], accessPoints: [], landmarks: [] },
      valid: true, errors: [], warnings: [], diagnostics: [], confidence: 1, rows: reports, walk: null, unmatchedBlocks: 0, missingRows: [],
    } : null,
    unframed: segments.filter(segment => !segment.frame),
    errors,
  };
}

/** Writes an outline drawn on the plan back into its line, so the text stays
 * the one record of what was pasted. */
export function setPasteLineFrame(text: string, line: number, frame: MapRect): string {
  const lines = text.split(/\r?\n/);
  const tokens = (lines[line - 1] ?? "").replace(/[,，、()（）]/g, " ").trim().split(/\s+/).slice(0, 3);
  lines[line - 1] = [...tokens, ...[frame.x, frame.y, frame.width, frame.height].map(value => Math.round(value))].join(" ");
  return lines.join("\n");
}

export function rowPastePrompt(source: { width: number; height: number }, boothCodes: readonly string[]): string {
  return [
    `這是一張同人活動攤位配置圖，尺寸 ${source.width} × ${source.height} 像素，左上角為 (0, 0)。`,
    "請把圖上每一段連續的攤位寫成一行，只輸出這些行，不要其他說明：",
    "排標籤 起始代碼~結束代碼 起始端 x y 寬 高",
    "- 排標籤：圖上這一排的名稱，例如 A、子。",
    "- 起始代碼~結束代碼：依圖上印的編號，起始代碼是位在「起始端」的那一格，例如 A17~A32。",
    "- 起始端：起始代碼在這一段的哪一端，寫 上、下、左 或 右。直的一段寫上或下，橫的一段寫左或右。",
    "- x y 寬 高：框住這一段全部攤位的外框，以像素為單位的整數。",
    "- 同一排的兩側或分成幾段時，每段各寫一行，排標籤相同。",
    "例：",
    "A A17~A32 上 120 360 24 220",
    "A A16~A01 上 144 360 24 220",
    ...(boothCodes.length ? ["", `這次活動的攤位代碼（請使用相同寫法）：${boothCodes.join(" ")}`] : []),
  ].join("\n");
}
