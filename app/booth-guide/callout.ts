import { rowLabelPlacement, type EventMapLayout, type MapRect } from "../event-map";
import { drawQr, text as fitText } from "./card";

/** A map close-up with a card pointing at the booth. PNG only, always 4:5. */
export type CalloutScene = {
  map: HTMLImageElement; layout: EventMapLayout; slots: readonly MapRect[];
  picture: HTMLImageElement | null; qr: boolean[][] | null;
  color: string; background: string;
  eventName: string; headline: string; subline: string;
  day: string; date: string; venue: string;
  booth: string; tag: string; circle: string; account: string;
  qrCaption: string; host: string;
};

const WIDTH = 1080, HEIGHT = 1350, EDGE = 24, TOP = 218;
const INK = "#202a35", MUTED = "#4c625e", DATE = "#286b5c";
const TAIL = 38;
/** Noto first: its heavy weights carry the booth code at thumbnail size. */
const FONT = '"Noto Sans TC", "Noto Sans CJK TC", "PingFang TC", "Microsoft JhengHei", sans-serif';
const text = (ctx: CanvasRenderingContext2D, value: string, x: number, y: number, width: number, size: number, weight = 600) => fitText(ctx, value, x, y, width, size, weight, FONT);

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

const union = (a: MapRect, b: MapRect): MapRect => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
};

export function calloutGeometry({ layout, slots, bubble, qrModules }: {
  layout: Pick<EventMapLayout, "width" | "height" | "rows">; slots: readonly MapRect[];
  bubble: { width: number; height: number }; qrModules: number;
}) {
  const footerHeight = Math.max(126, qrModules ? (qrModules + 8) * 3 : 0);
  const panel = { x: EDGE, y: TOP, width: WIDTH - EDGE * 2, height: HEIGHT - TOP - footerHeight - 40 };
  const footer = { x: 36, y: HEIGHT - 20 - footerHeight, width: WIDTH - 72, height: footerHeight };
  // Booth numbers have to survive a phone-sized timeline, so the tables set
  // the zoom; a small hall is enlarged further to fill the panel.
  const sides = layout.rows.flatMap(row => row.slots.map(({ rect }) => Math.min(rect.width, rect.height))).sort((a, b) => a - b);
  const scale = Math.max(24 / sides[Math.floor(sides.length / 2)], panel.width / layout.width, panel.height / layout.height);
  // Frame every booth that leaves the card room above or below them. One in a
  // distant row stays on the overview instead of shrinking the numbers.
  const focus = [slots[0]];
  let slot = slots[0];
  for (const other of slots.slice(1)) {
    const both = union(slot, other);
    if (both.width * scale > panel.width - 24 || both.height * scale > panel.height - 2 * (TAIL + bubble.height + 12)) continue;
    slot = both; focus.push(other);
  }
  const crop = { x: 0, y: 0, width: panel.width / scale, height: panel.height / scale };
  crop.x = clamp(slot.x + slot.width / 2 - crop.width / 2, 0, layout.width - crop.width);
  crop.y = clamp(slot.y + slot.height / 2 - crop.height * .45, 0, layout.height - crop.height);
  const project = (r: MapRect): MapRect => ({ x: panel.x + (r.x - crop.x) * scale, y: panel.y + (r.y - crop.y) * scale, width: r.width * scale, height: r.height * scale });
  const target = project(slot), centre = target.x + target.width / 2;
  // Below the booth when it fits, otherwise above; never over the booth itself.
  const below = target.y + target.height + TAIL + bubble.height <= panel.y + panel.height - 12;
  const box = {
    x: clamp(centre - bubble.width / 2, panel.x + 12, panel.x + panel.width - bubble.width - 12),
    y: below ? target.y + target.height + TAIL : target.y - TAIL - bubble.height, ...bubble,
  };
  // The tip touches one of the circle's booths, not a stranger's between them.
  const edge = (r: MapRect) => below ? r.y + r.height : -r.y;
  const outer = Math.max(...focus.map(edge));
  const tip = focus.filter(r => outer - edge(r) < 1).map(project)
    .map(r => clamp(centre, r.x + Math.min(8, r.width / 2), r.x + r.width - Math.min(8, r.width / 2)))
    .sort((a, b) => Math.abs(a - centre) - Math.abs(b - centre))[0];
  const tail = { x: focus.length > 1 ? tip : centre, y: below ? target.y + target.height + 6 : target.y - 6, base: clamp(focus.length > 1 ? tip : centre, box.x + 52, box.x + box.width - 52) };
  return { panel, footer, crop, scale, project, target, box, tail, below };
}

function rounded(ctx: CanvasRenderingContext2D, r: MapRect, radius: number, fill: string) {
  ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(r.x, r.y, r.width, r.height, radius); ctx.fill();
}

function pictureSize(picture: HTMLImageElement | null) {
  if (!picture) return null;
  const ratio = Math.min(210 / picture.width, 262 / picture.height);
  return { width: picture.width * ratio, height: picture.height * ratio };
}

export function drawCallout(canvas: HTMLCanvasElement, scene: CalloutScene) {
  const { layout, slots, color } = scene;
  canvas.width = WIDTH; canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d")!;
  const pic = pictureSize(scene.picture);
  const textHeight = 42 + 92 + (scene.tag ? 40 : 0) + 52 + (scene.account ? 36 : 0);
  const bubble = { width: pic ? pic.width + 386 : 420, height: Math.max(textHeight, pic?.height ?? 0) + 48 };
  const g = calloutGeometry({ layout, slots, bubble, qrModules: scene.qr?.length ?? 0 });

  ctx.fillStyle = scene.background; ctx.fillRect(0, 0, WIDTH, HEIGHT);
  // Header: which event, which day, which hall.
  ctx.fillStyle = INK;
  text(ctx, scene.eventName, 36, 62, 630, 28, 700);
  text(ctx, scene.headline, 36, 136, 630, 62, 900);
  ctx.fillStyle = MUTED; text(ctx, scene.subline, 36, 180, 630, 22);
  rounded(ctx, { x: 694, y: 30, width: 350, height: 100 }, 16, DATE);
  rounded(ctx, { x: 694, y: 138, width: 350, height: 50 }, 12, INK);
  ctx.fillStyle = "#fff"; ctx.textAlign = "center";
  if (scene.day) { text(ctx, scene.day, 869, 70, 320, 34, 800); text(ctx, scene.date, 869, 116, 320, 40, 900); }
  else text(ctx, scene.date, 869, 97, 320, 48, 900);
  text(ctx, scene.venue, 869, 173, 320, 28, 800);
  ctx.textAlign = "left";

  // The shared map rendering carries halls, landmarks and notes. Its booth
  // codes are sized for a zoomable screen, so tables are lettered again here.
  ctx.save(); ctx.beginPath(); ctx.roundRect(g.panel.x, g.panel.y, g.panel.width, g.panel.height, 18); ctx.clip();
  ctx.drawImage(scene.map, g.crop.x, g.crop.y, g.crop.width, g.crop.height, g.panel.x, g.panel.y, g.panel.width, g.panel.height);
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  const number = (value: string, r: MapRect, fill: string, size = Math.min(r.height * .72, r.width * .52)) => {
    ctx.fillStyle = fill; ctx.font = `700 ${size}px ${FONT}`;
    ctx.fillText(value, r.x + r.width / 2, r.y + r.height / 2 + 1, r.width - 4);
  };
  const own: { number: string; rect: MapRect }[] = [];
  ctx.fillStyle = "#cfe6df";
  for (const { rect } of layout.rows.flatMap(row => row.slots)) { const r = g.project(rect); ctx.fillRect(r.x - 6, r.y - 6, r.width + 12, r.height + 12); }
  for (const row of layout.rows) {
    for (const item of row.slots) {
      const short = item.code.startsWith(row.label) ? item.code.slice(row.label.length).replace(/^[-\s]*0*(?=.)/, "") : item.code;
      const r = g.project(item.rect);
      if (slots.includes(item.rect)) own.push({ number: short, rect: r });
      ctx.fillStyle = "#fff"; ctx.fillRect(r.x, r.y, r.width, r.height);
      ctx.strokeStyle = "#a9bab5"; ctx.lineWidth = 1; ctx.strokeRect(r.x, r.y, r.width, r.height);
      number(short, r, "#39464f");
    }
  }
  for (const row of layout.rows) {
    const place = rowLabelPlacement(row); if (!place) continue;
    ctx.font = `900 40px ${FONT}`;
    const width = ctx.measureText(row.label).width + 14, p = g.project({ ...place, width: 0, height: 0 });
    if (p.x < g.panel.x || p.x > g.panel.x + g.panel.width || p.y < g.panel.y || p.y > g.panel.y + g.panel.height) continue;
    // Whole names only: one cut by the panel edge reads as a different letter.
    const x = clamp(place.side === "left" ? p.x - width / 2 : place.side === "right" ? p.x + width / 2 : p.x, g.panel.x + width / 2 + 4, g.panel.x + g.panel.width - width / 2 - 4);
    const y = clamp(place.side === "above" ? p.y - 13 : place.side === "below" ? p.y + 13 : p.y, g.panel.y + 26, g.panel.y + g.panel.height - 26);
    rounded(ctx, { x: x - width / 2, y: y - 22, width, height: 44 }, 6, "#fff");
    ctx.fillStyle = INK; ctx.fillText(row.label, x, y + 2);
  }
  ctx.fillStyle = color;
  for (const [radius, alpha] of [[54, .18], [38, .24]]) { ctx.globalAlpha = alpha; ctx.beginPath();
    for (const { rect: r } of own) { const cx = r.x + r.width / 2, cy = r.y + r.height / 2; ctx.moveTo(cx + radius, cy); ctx.arc(cx, cy, radius, 0, Math.PI * 2); }
    ctx.fill(); }
  ctx.globalAlpha = 1;
  const marked = own.map(({ number: value, rect: r }) => ({ value, rect: { x: r.x - 4, y: r.y - 4, width: r.width + 8, height: r.height + 8 } }));
  for (const { rect } of marked) rounded(ctx, rect, 4, color);
  for (const { value, rect } of marked) number(value, rect, "#fff");
  ctx.restore();

  // Card: outline and tail are one path, so the border never crosses the join.
  const b = g.box, edge = g.below ? b.y : b.y + b.height, inward = g.below ? 1 : -1;
  ctx.save(); ctx.shadowColor = "#202a3540"; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8;
  rounded(ctx, b, 28, "#fff"); ctx.restore();
  ctx.strokeStyle = color; ctx.lineWidth = 6; ctx.lineJoin = "round";
  ctx.beginPath(); ctx.roundRect(b.x, b.y, b.width, b.height, 28); ctx.stroke();
  ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.moveTo(g.tail.base - 22, edge); ctx.lineTo(g.tail.x, g.tail.y); ctx.lineTo(g.tail.base + 22, edge); ctx.stroke();
  ctx.lineTo(g.tail.base + 19, edge + 5 * inward); ctx.lineTo(g.tail.base - 19, edge + 5 * inward); ctx.closePath(); ctx.fill();
  if (scene.picture && pic) ctx.drawImage(scene.picture, b.x + 24, b.y + (b.height - pic.height) / 2, pic.width, pic.height);
  const x = b.x + (pic ? pic.width + 50 : 30), width = b.x + b.width - 24 - x;
  let y = b.y + (b.height - textHeight) / 2;
  const pill = (value: string, height: number, size: number, fill: string, radius: number) => {
    ctx.font = `800 ${size}px ${FONT}`;
    rounded(ctx, { x, y, width: Math.min(width, ctx.measureText(value).width + 28), height }, radius, fill);
    ctx.fillStyle = "#fff"; text(ctx, value, x + 14, y + height / 2 + size * .36, width - 28, size, 800);
  };
  pill([scene.day, scene.date].filter(Boolean).join("  "), 42, 25, DATE, 9); y += 42;
  ctx.fillStyle = color; text(ctx, scene.booth, x, y + 78, width, 84, 900); y += 92;
  if (scene.tag) { pill(scene.tag, 34, 20, color, 17); y += 40; }
  ctx.fillStyle = INK; text(ctx, scene.circle, x, y + 40, width, 37, 900); y += 52;
  if (scene.account) { ctx.fillStyle = MUTED; text(ctx, scene.account, x, y + 25, width, 25); }

  // Footer: where the close-up sits in the whole hall, and the way back to it.
  const f = g.footer, mini = Math.min(260 / layout.width, f.height / layout.height);
  const m = { x: f.x, y: f.y + (f.height - layout.height * mini) / 2, width: layout.width * mini, height: layout.height * mini };
  ctx.save(); ctx.beginPath(); ctx.roundRect(m.x, m.y, m.width, m.height, 10); ctx.clip();
  ctx.drawImage(scene.map, m.x, m.y, m.width, m.height);
  ctx.strokeStyle = INK; ctx.lineWidth = 3;
  ctx.strokeRect(m.x + g.crop.x * mini + 1.5, m.y + g.crop.y * mini + 1.5, g.crop.width * mini - 3, g.crop.height * mini - 3);
  ctx.fillStyle = color; ctx.strokeStyle = "#fff"; ctx.lineWidth = 2;
  for (const slot of slots) { ctx.beginPath(); ctx.arc(m.x + (slot.x + slot.width / 2) * mini, m.y + (slot.y + slot.height / 2) * mini, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
  ctx.restore();
  const side = scene.qr ? (scene.qr.length + 8) * 3 : 0;
  const right = f.x + f.width - (side ? side + 22 : 0), captionWidth = right - m.x - m.width - 24;
  ctx.textAlign = "right";
  if (scene.qr) { ctx.fillStyle = INK; text(ctx, scene.qrCaption, right, f.y + f.height / 2 - 6, captionWidth, 27, 800); }
  ctx.fillStyle = MUTED; text(ctx, scene.host, right, f.y + f.height / 2 + 28, captionWidth, 23);
  ctx.textAlign = "left";
  if (scene.qr) drawQr(ctx, scene.qr, { x: f.x + f.width - side, y: f.y + (f.height - side) / 2 - 8, width: side, height: side + 8 });
  return g;
}
