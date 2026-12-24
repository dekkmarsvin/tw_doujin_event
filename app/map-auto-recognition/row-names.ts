/**
 * The row names printed beside booth blocks ("A", "W", "子").
 *
 * This is not open-ended OCR. The booth list already says which names exist,
 * so every large mark standing next to a block is only compared with those
 * names, drawn by the browser in a few common fonts. The caller supplies the
 * drawing, which keeps this file free of canvas and testable without fonts.
 */
import type { RasterImage } from "./raster";
import type { CellBlock, RecognitionResult, Rect } from "./recognize";

/** Ink coverage 0–255 of one drawn name, any size, trimmed or not. */
export type InkMask = { width: number; height: number; data: Uint8Array };
export type NameDrawer = (name: string) => InkMask[];

const SIDE = 24;

const gap = (a: Rect, b: Rect) => Math.hypot(
  Math.max(a.x - b.x - b.width, b.x - a.x - a.width, 0),
  Math.max(a.y - b.y - b.height, b.y - a.y - a.height, 0),
);

/** The ink centred in a square with its proportions kept, softened a little so
 * stroke weight matters less than shape, and scaled so that two of these
 * multiply to 1 when they are the same drawing. */
function signature(mask: InkMask): Float32Array | null {
  let x0 = mask.width, y0 = mask.height, x1 = -1, y1 = -1;
  for (let y = 0; y < mask.height; y += 1) {
    for (let x = 0; x < mask.width; x += 1) {
      if (mask.data[y * mask.width + x] < 128) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  const width = x1 - x0 + 1, height = y1 - y0 + 1;
  const step = Math.max(width, height) / (SIDE - 4);
  const left = x0 + width / 2 - step * SIDE / 2, top = y0 + height / 2 - step * SIDE / 2;
  const grid = new Float32Array(SIDE * SIDE);
  for (let gy = 0; gy < SIDE; gy += 1) {
    for (let gx = 0; gx < SIDE; gx += 1) {
      for (let k = 0; k < 9; k += 1) {
        const x = Math.floor(left + (gx + (k % 3 + .5) / 3) * step), y = Math.floor(top + (gy + (Math.floor(k / 3) + .5) / 3) * step);
        if (x >= 0 && y >= 0 && x < mask.width && y < mask.height && mask.data[y * mask.width + x] >= 128) grid[gy * SIDE + gx] += 1;
      }
    }
  }
  const soft = new Float32Array(SIDE * SIDE);
  let mean = 0;
  for (let y = 0; y < SIDE; y += 1) {
    for (let x = 0; x < SIDE; x += 1) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (x + dx >= 0 && y + dy >= 0 && x + dx < SIDE && y + dy < SIDE) sum += grid[(y + dy) * SIDE + x + dx] * (2 - Math.abs(dx)) * (2 - Math.abs(dy));
        }
      }
      soft[y * SIDE + x] = sum;
      mean += sum / soft.length;
    }
  }
  let energy = 0;
  for (let i = 0; i < soft.length; i += 1) { soft[i] -= mean; energy += soft[i] ** 2; }
  if (!energy) return null;
  for (let i = 0; i < soft.length; i += 1) soft[i] /= Math.sqrt(energy);
  return soft;
}

function likeness(a: Float32Array, b: Float32Array) {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += a[i] * b[i];
  return sum;
}

/** A name set in a filled box: the ink is what differs from the box, not from
 * the paper. Returns the mark unchanged when it is not such a box. */
function insideBox(image: RasterImage, bounds: Rect, mask: InkMask): { bounds: Rect; mask: InkMask } {
  const { width, height, data } = mask;
  // Its sides are measured a little inside, past the ragged edge of a JPEG.
  const skip = Math.floor(Math.min(width, height) * .06);
  const depths = (i: number) => { const x = i % width, y = Math.floor(i / width); return [x, y, width - 1 - x, height - 1 - y]; };
  const depth = (i: number) => Math.min(...depths(i));
  const rim = [...data.keys()].filter((i) => depth(i) >= skip && depth(i) < skip + 2);
  // A heavy B, D or E is nearly as solid, but never full along all four sides.
  const boxed = [0, 1, 2, 3].every((side) => {
    const line = rim.filter((i) => depths(i)[side] < skip + 2);
    return line.filter((i) => data[i]).length >= line.length * .9;
  });
  // A bar as slim as this is a letter "I".
  if (!boxed || Math.min(width, height) < Math.max(width, height) * .4 || data.filter(Boolean).length < data.length * .6) return { bounds, mask };
  const at = (i: number) => ((bounds.y + Math.floor(i / width)) * image.width + bounds.x + i % width) * 4;
  const [r, g, b] = [0, 1, 2].map((channel) => {
    const values = rim.map((i) => image.data[at(i) + channel]).sort((p, q) => p - q);
    return values[values.length >> 1];
  });
  const inner = data.map((_, i) => {
    const o = at(i);
    return depth(i) >= skip + 2 && Math.max(Math.abs(image.data[o] - r), Math.abs(image.data[o + 1] - g), Math.abs(image.data[o + 2] - b)) > 100 ? 255 : 0;
  });
  return { bounds, mask: { width, height, data: inner } };
}

/** Marks of a letter's size around one block. Walls and frames are dropped by
 * size; the strokes of one Chinese character are joined again. */
function marksAround(image: RasterImage, result: RecognitionResult, block: CellBlock, unit: { short: number; long: number }) {
  const reach = Math.ceil(unit.short * 3.5), { bounds } = block;
  const x0 = Math.max(0, Math.floor(bounds.x - reach)), y0 = Math.max(0, Math.floor(bounds.y - reach));
  const w = Math.min(image.width, Math.ceil(bounds.x + bounds.width + reach)) - x0, h = Math.min(image.height, Math.ceil(bounds.y + bounds.height + reach)) - y0;
  const free = new Uint8Array(w * h).fill(1);
  for (const cell of result.cells) {
    const left = Math.max(0, Math.floor(cell.x - 2) - x0), right = Math.min(w, Math.ceil(cell.x + cell.width + 2) - x0);
    const top = Math.max(0, Math.floor(cell.y - 2) - y0), bottom = Math.min(h, Math.ceil(cell.y + cell.height + 2) - y0);
    for (let y = top; y < bottom; y += 1) if (left < right) free.fill(0, y * w + left, y * w + right);
  }
  const counts = new Map<number, number>();
  const offset = (index: number) => ((y0 + Math.floor(index / w)) * image.width + x0 + index % w) * 4;
  for (let i = 0; i < free.length; i += 1) {
    if (!free[i]) continue;
    const o = offset(i), key = ((image.data[o] >> 4) << 8) | ((image.data[o + 1] >> 4) << 4) | (image.data[o + 2] >> 4);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const paper = [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best), [0xfff, 0])[0];
  const [r, g, b] = [(paper >> 8 & 15) * 16 + 8, (paper >> 4 & 15) * 16 + 8, (paper & 15) * 16 + 8];
  for (let i = 0; i < free.length; i += 1) {
    if (!free[i]) continue;
    const o = offset(i);
    free[i] = Math.max(Math.abs(image.data[o] - r), Math.abs(image.data[o + 1] - g), Math.abs(image.data[o + 2] - b)) > 100 ? 1 : 0;
  }
  const largest = unit.long * 2.6;
  type Mark = Rect & { pixels: number[] };
  let marks: Mark[] = [];
  const stack: number[] = [];
  for (let start = 0; start < free.length; start += 1) {
    if (free[start] !== 1) continue;
    free[start] = 2;
    stack.push(start);
    const pixels: number[] = [];
    let left = w, right = 0, top = h, bottom = 0;
    while (stack.length) {
      const index = stack.pop()!, x = index % w, y = Math.floor(index / w);
      pixels.push(index);
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h || free[ny * w + nx] !== 1) continue;
          free[ny * w + nx] = 2;
          stack.push(ny * w + nx);
        }
      }
    }
    const mark = { x: left, y: top, width: right - left + 1, height: bottom - top + 1, pixels };
    if (pixels.length > 6 && Math.max(mark.width, mark.height) <= largest) marks.push(mark);
  }
  const join = (a: Mark, c: Mark): Mark => {
    const x = Math.min(a.x, c.x), y = Math.min(a.y, c.y);
    return { x, y, width: Math.max(a.x + a.width, c.x + c.width) - x, height: Math.max(a.y + a.height, c.y + c.height) - y, pixels: a.pixels.concat(c.pixels) };
  };
  for (let i = 0; i < marks.length; i += 1) {
    for (let j = i + 1; j < marks.length; j += 1) {
      if (gap(marks[i], marks[j]) > unit.short * .22) continue;
      const joined = join(marks[i], marks[j]);
      if (Math.max(joined.width, joined.height) > largest) continue;
      marks[i] = joined;
      marks.splice(j, 1);
      j = i;
    }
  }
  marks = marks.filter((mark) => mark.height >= unit.short * .55);
  return marks.map((mark) => {
    const data = new Uint8Array(mark.width * mark.height);
    for (const index of mark.pixels) data[(Math.floor(index / w) - mark.y) * mark.width + index % w - mark.x] = 255;
    return insideBox(image, { x: mark.x + x0, y: mark.y + y0, width: mark.width, height: mark.height }, { width: mark.width, height: mark.height, data });
  });
}

/** For each block, how much the mark printed beside it looks like each name. */
export function readRowNames(image: RasterImage, result: RecognitionResult, names: readonly string[], draw: NameDrawer): Array<Map<string, number>> {
  const unit = result.metrics.cellSize;
  if (!unit) return result.blocks.map(() => new Map());
  const known = names.map((name) => ({ name, drawings: draw(name).map(signature).filter((item): item is Float32Array => item !== null) }));
  return result.blocks.map((block) => {
    const scores = new Map<string, number>();
    for (const { bounds, mask } of marksAround(image, result, block, unit)) {
      const distance = gap(bounds, block.bounds);
      // A name between two blocks belongs to the one it stands closer to.
      if (result.blocks.some((other) => other !== block && gap(bounds, other.bounds) < distance - unit.short * .3)) continue;
      const seen = signature(mask);
      if (!seen) continue;
      for (const { name, drawings } of known) {
        const score = Math.max(0, ...drawings.map((drawing) => likeness(seen, drawing))) - distance / unit.short * .03;
        if (score > (scores.get(name) ?? 0)) scores.set(name, score);
      }
    }
    return scores;
  });
}
