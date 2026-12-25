import { isSimplePolygon, polygonBounds, type MapShape } from "./map-shape-geometry";
import { validNoteText, validPathPoints, type MapNote, type MapPath } from "./map-annotations";
export type { MapNote, MapPath } from "./map-annotations";
export type { MapShape } from "./map-shape-geometry";
export const EVENT_MAP_VERSION = 2 as const;

export type MapRect = { x: number; y: number; width: number; height: number };
export type MapPoint = { x: number; y: number };
export const MAP_AREA_COLORS = { mint: "#d9f4e1", sky: "#dceeff", peach: "#ffe6d5", lilac: "#eee2fa", lemon: "#fff4cc", rose: "#fbe0e8" } as const;
export type MapAreaColor = keyof typeof MAP_AREA_COLORS;
export type MapAreaRegion = { id: string; areaId: string; color: MapAreaColor; points: MapPoint[] };
export type MapOrientation = "vertical" | "horizontal";
export const MAP_ROW_LABEL_SIDES = ["above", "below", "left", "right"] as const;
export type MapRowLabelSide = (typeof MAP_ROW_LABEL_SIDES)[number];

export type BoothSlot = {
  code: string;
  rect: MapRect;
};

export type BoothRow = {
  label: string;
  orientation: MapOrientation;
  /** Absent on older maps: vertical rows use above, horizontal rows below. */
  labelSide?: MapRowLabelSide;
  confidence: number;
  slots: BoothSlot[];
};

export type MapPillar = MapRect & { id: string };
export const MAP_SPACE_MARK_KINDS = ["reserved", "cancelled"] as const;
export type MapSpaceMarkKind = (typeof MAP_SPACE_MARK_KINDS)[number];
export const MAP_SPACE_MARK_LABELS: Record<MapSpaceMarkKind, string> = { reserved: "保留空桌", cancelled: "取消攤位" };
/** A table-shaped annotation, never a booth or a circle placement. */
export type MapSpaceMark = { id: string; kind: MapSpaceMarkKind; rect: MapRect };

export const MAP_ACCESS_DIRECTIONS = ["north", "south", "east", "west"] as const;
export type MapAccessDirection = (typeof MAP_ACCESS_DIRECTIONS)[number];

/** `both` is a doorway used in and out; its direction points into the hall. */
export const MAP_ACCESS_KINDS = ["entrance", "exit", "both"] as const;
export type MapAccessKind = (typeof MAP_ACCESS_KINDS)[number];

export type MapAccessPoint = {
  id: string;
  kind: MapAccessKind;
  direction: MapAccessDirection;
  x: number;
  y: number;
  label: string;
};

/** 三個 renderer 的箭頭都畫成向北，其餘方向以繞著出入口座標旋轉表示；
 * 標籤文字留在旋轉群組外，維持水平可讀。 */
export function mapAccessArrowTransform(point: Pick<MapAccessPoint, "direction" | "x" | "y">): string | undefined {
  const degrees = { north: 0, east: 90, south: 180, west: 270 }[point.direction] ?? 0;
  return degrees ? `rotate(${degrees}, ${point.x}, ${point.y})` : undefined;
}

/** `blocked` is a wall or a room nobody may enter; `walkway` is floor readers
 * can walk on. The rest say what an area is for. */
export const MAP_LANDMARK_KINDS = ["enterprise", "stage", "other", "blocked", "walkway"] as const;
export type MapLandmarkKind = (typeof MAP_LANDMARK_KINDS)[number];

/** Venue services a reader looks for, each drawn as one badge at a point. The
 * list is fixed: a badge a reader cannot recognise does not help them. */
export const MAP_SERVICE_POINT_KINDS = ["toilet", "accessible-toilet", "information", "cloakroom", "first-aid", "stairs", "elevator", "ticket-office", "changing-room"] as const;
export type MapServicePointKind = (typeof MAP_SERVICE_POINT_KINDS)[number];
export const MAP_SERVICE_POINT_LABEL_LIMIT = 40;

export type MapServicePoint = {
  id: string;
  kind: MapServicePointKind;
  x: number;
  y: number;
  /** Optional: the type already names it; a label tells two of a kind apart. */
  label?: string;
};

type MapLandmark = {
  id: string;
  kind?: MapLandmarkKind;
  rect: MapShape;
  /** Empty only on a `blocked` area: a wall needs no name. */
  label: string;
};

/** The label's edge nearest the entire row, with the same 13-unit gap on every
 * side. Slot order never determines the side of a U-shaped or segmented row. */
export function rowLabelPlacement(row: Pick<BoothRow, "orientation" | "slots" | "labelSide">): { x: number; y: number; side: MapRowLabelSide } | null {
  if (!row.slots.length) return null;
  const minX = Math.min(...row.slots.map(({ rect }) => rect.x));
  const maxX = Math.max(...row.slots.map(({ rect }) => rect.x + rect.width));
  const minY = Math.min(...row.slots.map(({ rect }) => rect.y));
  const maxY = Math.max(...row.slots.map(({ rect }) => rect.y + rect.height));
  const side = row.labelSide ?? (row.orientation === "horizontal" ? "below" : "above");
  switch (side) {
    case "above": return { x: (minX + maxX) / 2, y: minY - 13, side };
    case "below": return { x: (minX + maxX) / 2, y: maxY + 13, side };
    case "left": return { x: minX - 13, y: (minY + maxY) / 2, side };
    case "right": return { x: maxX + 13, y: (minY + maxY) / 2, side };
  }
}

/** A fixed 22-unit reference baseline. Screen-scaled renderers instead use
 * rowLabelPlacement through map-marker-presentation to keep text outside the
 * row as its size changes. Older above/below reference positions are stable. */
export function rowLabelAnchor(row: Pick<BoothRow, "orientation" | "slots" | "labelSide">): { x: number; y: number; textAnchor?: "start" | "end" } | null {
  const placement = rowLabelPlacement(row);
  if (!placement) return null;
  if (placement.side === "left" || placement.side === "right") return { x: placement.x, y: placement.y + 8.5, textAnchor: placement.side === "left" ? "end" : "start" };
  return { x: placement.x, y: placement.side === "below" ? placement.y + 17 : placement.y };
}

export function resolveMapLandmarkKind(landmark: Pick<MapLandmark, "kind" | "label">): MapLandmarkKind {
  if (landmark.kind) return landmark.kind;
  if (landmark.label === "企業攤") return "enterprise";
  if (landmark.label === "舞台") return "stage";
  return "other";
}

/** Areas in the order they are painted: walkable floor lies under the other
 * areas and walls stand over them. The index is the area's place in the layout. */
export function landmarksInPaintOrder(landmarks: readonly MapLandmark[]): { landmark: MapLandmark; itemIndex: number }[] {
  const layer = (landmark: MapLandmark) => landmark.kind === "walkway" ? 0 : landmark.kind === "blocked" ? 2 : 1;
  return landmarks.map((landmark, itemIndex) => ({ landmark, itemIndex })).sort((a, b) => layer(a.landmark) - layer(b.landmark));
}

function scaleRectBy(rect: MapShape, scaleX: number, scaleY: number): MapShape {
  return { x: rect.x * scaleX, y: rect.y * scaleY, width: rect.width * scaleX, height: rect.height * scaleY, ...(rect.points ? { points: rect.points.map(point => ({ x: point.x * scaleX, y: point.y * scaleY })) } : {}) };
}

/** The importer's narrower case: a replacement image only carries over the
 * regions the maintainer drew by hand, so the rest of the layout comes from the
 * new recognition run rather than from the previous canvas. */
export function scaleMapLandmarks(
  landmarks: MapLandmark[],
  sourceSize: Pick<EventMapLayout, "width" | "height">,
  targetSize: Pick<EventMapLayout, "width" | "height">,
): MapLandmark[] {
  const scaleX = targetSize.width / sourceSize.width;
  const scaleY = targetSize.height / sourceSize.height;
  return landmarks.map((landmark) => ({ ...landmark, rect: scaleRectBy(landmark.rect, scaleX, scaleY) }));
}

export type EventMapLayout = {
  version: typeof EVENT_MAP_VERSION;
  template: string;
  width: number;
  height: number;
  floor: MapShape;
  rows: BoothRow[];
  pillars: MapPillar[];
  accessPoints: MapAccessPoint[];
  landmarks: MapLandmark[];
  /** Absent on every layout published before service points existed. */
  servicePoints?: MapServicePoint[];
  /** Optional for maps published before organizer-drawn area overlays. */
  areaRegions?: MapAreaRegion[];
  /** Tables that have no booth code or circle interaction. */
  spaceMarks?: MapSpaceMark[];
  /** Static plain text and ordered direction polylines, scoped to this map. */
  notes?: MapNote[];
  paths?: MapPath[];
};

/** Rescales every coordinate onto a new canvas size. A canvas is only ever the
 * pixel grid of the plan being traced, so changing it must keep each element
 * where it sits in the hall instead of leaving it clamped against a corner. */
export function scaleEventMapLayout(layout: EventMapLayout, targetSize: Pick<EventMapLayout, "width" | "height">): EventMapLayout {
  const scaleX = targetSize.width / layout.width;
  const scaleY = targetSize.height / layout.height;
  const scaleRect = (rect: MapShape) => ({ ...scaleRectBy(rect, scaleX, scaleY), ...(rect.points ? { points: rect.points.map(scalePoint) } : {}) });
  // Points are validated without the rectangles' 1-unit slack, so a point on
  // the edge must stay exactly on it: 200 × 1.1 is 220.00000000000003, and
  // 200 × 1.15 falls short at 229.99999999999997. Only a point that was on the
  // canvas is held to it; one already off stays off.
  const scaleCoordinate = (value: number, from: number, to: number, scale: number) =>
    value === from ? to : value < from ? Math.min(value * scale, to) : value * scale;
  const scalePoint = <T extends { x: number; y: number }>(point: T): T => ({
    ...point,
    x: scaleCoordinate(point.x, layout.width, targetSize.width, scaleX),
    y: scaleCoordinate(point.y, layout.height, targetSize.height, scaleY),
  });
  return {
    ...layout,
    width: targetSize.width,
    height: targetSize.height,
    floor: scaleRect(layout.floor),
    rows: layout.rows.map((row) => ({ ...row, slots: row.slots.map((slot) => ({ ...slot, rect: scaleRect(slot.rect) })) })),
    pillars: layout.pillars.map((pillar) => ({ ...pillar, ...scaleRect(pillar) })),
    accessPoints: layout.accessPoints.map(scalePoint),
    landmarks: layout.landmarks.map((landmark) => ({ ...landmark, rect: scaleRect(landmark.rect) })),
    ...(layout.servicePoints ? { servicePoints: layout.servicePoints.map(scalePoint) } : {}),
    ...(layout.areaRegions ? { areaRegions: layout.areaRegions.map((region) => ({ ...region, points: region.points.map(scalePoint) })) } : {}),
    ...(layout.spaceMarks ? { spaceMarks: layout.spaceMarks.map((mark) => ({ ...mark, rect: scaleRect(mark.rect) })) } : {}),
    ...(layout.notes ? { notes: layout.notes.map((note) => ({ ...note, rect: scaleRect(note.rect) })) } : {}),
    ...(layout.paths ? { paths: layout.paths.map((path) => ({ ...path, points: path.points.map(scalePoint) })) } : {}),
  };
}

/** Authoring starts here whenever recognition cannot: a new template with no
 * adapter, or a venue whose plan is only ever traced by hand. The floor fills
 * the sheet so the maintainer can place the first row before deciding where the
 * hall outline actually sits. */
export function createBlankEventMapLayout(template: string, width: number, height: number): EventMapLayout {
  const safeWidth = Math.max(1, Math.round(width));
  const safeHeight = Math.max(1, Math.round(height));
  return {
    version: EVENT_MAP_VERSION,
    template,
    width: safeWidth,
    height: safeHeight,
    floor: { x: 0, y: 0, width: safeWidth, height: safeHeight },
    rows: [],
    pillars: [],
    accessPoints: [],
    landmarks: [],
  };
}

export type MapRecognitionReport = {
  layout: EventMapLayout;
  confidence: number;
  warnings: string[];
  diagnostics: {
    rowCount: number;
    slotCount: number;
    pillarCount: number;
    accessPointCount: number;
  };
};

export type PublishedEventMap = {
  eventId: string;
  revision: number;
  sourceName: string;
  confidence: number;
  updatedAt: string;
  layout: EventMapLayout;
};

export type LayoutValidation = { ok: true; errors: [] } | { ok: false; errors: string[] };

function finiteRect(rect: MapRect, width: number, height: number) {
  return Number.isFinite(rect.x) && Number.isFinite(rect.y) && Number.isFinite(rect.width) && Number.isFinite(rect.height) &&
    rect.width > 0 && rect.height > 0 && rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= width + 1 && rect.y + rect.height <= height + 1;
}

function finiteShape(shape: MapShape, width: number, height: number) {
  if (!finiteRect(shape, width, height)) return false;
  if (shape.points === undefined) return true;
  if (!isSimplePolygon(shape.points) || shape.points.some(point => point.x < 0 || point.y < 0 || point.x > width + 1e-7 || point.y > height + 1e-7)) return false;
  const bounds = polygonBounds(shape.points);
  return (["x", "y", "width", "height"] as const).every(key => Math.abs(bounds[key] - shape[key]) < 1e-5);
}

export function validateEventMapLayout(value: unknown, allowedAreaIds?: readonly string[]): LayoutValidation {
  const errors: string[] = [];
  if (!value || typeof value !== "object") return { ok: false, errors: ["layout 必須是物件。"] };
  const layout = value as Partial<EventMapLayout>;
  if (layout.version !== EVENT_MAP_VERSION) errors.push(`layout version 必須是 ${EVENT_MAP_VERSION}。`);
  if (typeof layout.template !== "string" || !layout.template.trim()) errors.push("layout template 必須是非空字串。" );
  if (!Number.isFinite(layout.width) || Number(layout.width) <= 0 || !Number.isFinite(layout.height) || Number(layout.height) <= 0) errors.push("layout 尺寸無效。" );
  const width = Number(layout.width) || 0;
  const height = Number(layout.height) || 0;
  if (!layout.floor || !finiteShape(layout.floor, width, height)) errors.push("場館範圍無效；多邊形須在畫布內、不可自交，且外框座標须與頂點一致。" );
  if (!Array.isArray(layout.rows)) errors.push("rows 必須是陣列。" );
  if (!Array.isArray(layout.pillars)) errors.push("pillars 必須是陣列。" );
  if (!Array.isArray(layout.accessPoints)) errors.push("accessPoints 必須是陣列。" );
  if (!Array.isArray(layout.landmarks)) errors.push("landmarks 必須是陣列。" );
  if (Array.isArray(layout.rows)) {
    const labels = new Set<string>();
    const codes = new Set<string>();
    layout.rows.forEach((candidate) => {
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) { errors.push("每一排都必須是物件。" ); return; }
      const row = candidate as Partial<BoothRow>;
      if (typeof row.label !== "string" || !row.label.trim()) errors.push("每一排都必須有標籤。" );
      else if (labels.has(row.label)) errors.push("row label 不可重複。" );
      else labels.add(row.label);
      if (row.orientation !== "vertical" && row.orientation !== "horizontal") errors.push(`${row.label || "未命名"} 排方向無效。`);
      if (row.labelSide !== undefined && !MAP_ROW_LABEL_SIDES.includes(row.labelSide)) errors.push(`${row.label || "未命名"} 排標籤位置無效。`);
      if (!Number.isFinite(row.confidence) || Number(row.confidence) < 0 || Number(row.confidence) > 1) errors.push(`${row.label || "未命名"} 排 confidence 必須介於 0 與 1。`);
      if (!Array.isArray(row.slots)) errors.push(`${row.label || "未命名"} 排的 slots 必須是陣列。`);
      if (Array.isArray(row.slots)) row.slots.forEach((candidateSlot) => {
        if (!candidateSlot || typeof candidateSlot !== "object" || Array.isArray(candidateSlot)) { errors.push(`${row.label || "未命名"} 排的攤位必須是物件。`); return; }
        const slot = candidateSlot as Partial<BoothSlot>;
        if (typeof slot.code !== "string" || !slot.code.trim()) errors.push(`${row.label || "未命名"} 排有攤位缺少代碼。`);
        else if (codes.has(slot.code)) errors.push(`攤位代碼 ${slot.code} 重複。`);
        else codes.add(slot.code);
        if (!slot.rect || !finiteRect(slot.rect, width, height)) errors.push(`${slot.code || "未命名攤位"} 的矩形座標無效。`);
      });
    });
  }

  if (Array.isArray(layout.pillars)) {
    const pillarIds = new Set<string>();
    layout.pillars.forEach((candidate) => {
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) { errors.push("每一根柱子都必須是物件。" ); return; }
      const pillar = candidate as Partial<MapPillar>;
      if (typeof pillar.id !== "string" || !pillar.id.trim()) errors.push("每一根柱子都必須有 id。" );
      else if (pillarIds.has(pillar.id)) errors.push(`柱子 id ${pillar.id} 重複。`);
      else pillarIds.add(pillar.id);
      if (!finiteRect(pillar as MapRect, width, height)) errors.push(`柱子 ${pillar.id || "未命名"} 的矩形座標無效。`);
    });
  }
  if (Array.isArray(layout.accessPoints)) {
    const accessIds = new Set<string>();
    layout.accessPoints.forEach((candidate) => {
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) { errors.push("每一個出入口都必須是物件。" ); return; }
      const point = candidate as Partial<MapAccessPoint>;
      if (typeof point.id !== "string" || !point.id.trim()) errors.push("每一個出入口都必須有 id。" );
      else if (accessIds.has(point.id)) errors.push(`出入口 id ${point.id} 重複。`);
      else accessIds.add(point.id);
      if (!MAP_ACCESS_KINDS.includes(point.kind as MapAccessKind)) errors.push(`出入口 ${point.id || "未命名"} 的類型無效。`);
      if (!MAP_ACCESS_DIRECTIONS.includes(point.direction as MapAccessDirection)) errors.push(`出入口 ${point.id || "未命名"} 的方向無效。`);
      if (typeof point.label !== "string" || !point.label.trim()) errors.push(`出入口 ${point.id || "未命名"} 必須有顯示名稱。`);
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || Number(point.x) < 0 || Number(point.y) < 0 || Number(point.x) > width || Number(point.y) > height) errors.push(`出入口 ${point.id || "未命名"} 的座標無效。`);
    });
  }
  if (Array.isArray(layout.landmarks)) {
    const landmarkIds = new Set<string>();
    layout.landmarks.forEach((landmark) => {
      if (!landmark || typeof landmark !== "object") { errors.push("非一般攤位區必須是物件。" ); return; }
      if (typeof landmark.id !== "string" || !landmark.id.trim()) errors.push("每一個非一般攤位區都必須有 id。" );
      else if (landmarkIds.has(landmark.id)) errors.push(`非一般攤位區 id ${landmark.id} 重複。`);
      else landmarkIds.add(landmark.id);
      if (typeof landmark.label !== "string" || (landmark.kind !== "blocked" && !landmark.label.trim())) errors.push(`非一般攤位區 ${landmark.id || "未命名"} 必須有顯示名稱。`);
      if (landmark.kind !== undefined && !MAP_LANDMARK_KINDS.includes(landmark.kind)) errors.push(`非一般攤位區 ${landmark.id || "未命名"} 的類型無效。`);
      if (!landmark.rect || !finiteShape(landmark.rect, width, height)) errors.push(`非一般攤位區 ${landmark.id || "未命名"} 的形狀無效；多邊形不可自交或超出畫布。`);
    });
  }
  if (layout.servicePoints !== undefined && !Array.isArray(layout.servicePoints)) errors.push("servicePoints 必須是陣列。" );
  if (Array.isArray(layout.servicePoints)) {
    const serviceIds = new Set<string>();
    layout.servicePoints.forEach((candidate) => {
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) { errors.push("每一個服務設施都必須是物件。" ); return; }
      const point = candidate as Partial<MapServicePoint>;
      if (typeof point.id !== "string" || !point.id.trim()) errors.push("每一個服務設施都必須有 id。" );
      else if (serviceIds.has(point.id)) errors.push(`服務設施 id ${point.id} 重複。`);
      else serviceIds.add(point.id);
      if (!MAP_SERVICE_POINT_KINDS.includes(point.kind as MapServicePointKind)) errors.push(`服務設施 ${point.id || "未命名"} 的類型無效。`);
      if (point.label !== undefined && (typeof point.label !== "string" || point.label.length > MAP_SERVICE_POINT_LABEL_LIMIT)) errors.push(`服務設施 ${point.id || "未命名"} 的名稱必須是 ${MAP_SERVICE_POINT_LABEL_LIMIT} 字以內的文字。`);
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || Number(point.x) < 0 || Number(point.y) < 0 || Number(point.x) > width || Number(point.y) > height) errors.push(`服務設施 ${point.id || "未命名"} 的座標無效。`);
    });
  }
  if (layout.spaceMarks !== undefined && !Array.isArray(layout.spaceMarks)) errors.push("保留／取消格必須是陣列。");
  if (Array.isArray(layout.spaceMarks)) {
    const ids = new Set<string>();
    for (const candidate of layout.spaceMarks) {
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) { errors.push("保留／取消格必須是物件。"); continue; }
      const mark = candidate as Partial<MapSpaceMark>;
      if (typeof mark.id !== "string" || !mark.id.trim() || ids.has(mark.id)) errors.push("保留／取消格 id 缺漏或重複。");
      else ids.add(mark.id);
      if (!MAP_SPACE_MARK_KINDS.includes(mark.kind as MapSpaceMarkKind)) errors.push(`保留／取消格 ${mark.id || "未命名"} 的類型無效。`);
      if (!mark.rect || !finiteRect(mark.rect, width, height)) errors.push(`保留／取消格 ${mark.id || "未命名"} 的矩形座標無效。`);
    }
  }
  if (layout.notes !== undefined && !Array.isArray(layout.notes)) errors.push("文字註記必須是陣列。");
  if (Array.isArray(layout.notes)) {
    const ids = new Set<string>();
    for (const candidate of layout.notes) {
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) { errors.push("文字註記必須是物件。"); continue; }
      const note = candidate as Partial<MapNote>;
      if (typeof note.id !== "string" || !note.id.trim() || ids.has(note.id)) errors.push("文字註記 id 缺漏或重複。");
      else ids.add(note.id);
      if (!validNoteText(note.text)) errors.push("文字註記須有內容，最多 120 字、3 行。");
      if (!note.rect || !finiteRect(note.rect, width, height)) errors.push(`文字註記 ${note.id || "未命名"} 的矩形座標無效。`);
    }
  }
  if (layout.paths !== undefined && !Array.isArray(layout.paths)) errors.push("動線箭頭必須是陣列。");
  if (Array.isArray(layout.paths)) {
    const ids = new Set<string>();
    for (const candidate of layout.paths) {
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) { errors.push("動線箭頭必須是物件。"); continue; }
      const path = candidate as Partial<MapPath>;
      if (typeof path.id !== "string" || !path.id.trim() || ids.has(path.id)) errors.push("動線箭頭 id 缺漏或重複。");
      else ids.add(path.id);
      if (!validPathPoints(path.points, width, height)) errors.push(`動線箭頭 ${path.id || "未命名"} 須有 2–100 個畫布內頂點，相鄰點不可重複。`);
    }
  }
  if (layout.areaRegions !== undefined && !Array.isArray(layout.areaRegions)) errors.push("areaRegions 必須是陣列。");
  if (Array.isArray(layout.areaRegions)) {
    const ids = new Set<string>();
    const colors = new Map<string, MapAreaColor>();
    for (const candidate of layout.areaRegions) {
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) { errors.push("展區範圍必須是物件。"); continue; }
      const region = candidate as Partial<MapAreaRegion>;
      if (typeof region.id !== "string" || !region.id.trim() || ids.has(region.id)) errors.push("展區範圍 id 缺漏或重複。");
      else ids.add(region.id);
      if (typeof region.areaId !== "string" || !region.areaId.trim() || (allowedAreaIds && !allowedAreaIds.includes(region.areaId))) errors.push(`展區範圍 ${region.id || "未命名"} 未對應此場地的展區代碼。`);
      if (typeof region.color !== "string" || !Object.hasOwn(MAP_AREA_COLORS, region.color)) errors.push(`展區範圍 ${region.id || "未命名"} 的顏色無效。`);
      else if (region.areaId) {
        if (colors.has(region.areaId) && colors.get(region.areaId) !== region.color) errors.push(`展區 ${region.areaId} 的範圍須使用相同顏色。`);
        colors.set(region.areaId, region.color);
      }
      if (!Array.isArray(region.points) || region.points.length < 3 || region.points.length > 100) { errors.push(`展區範圍 ${region.id || "未命名"} 至少需要 3 個頂點，最多 100 個。`); continue; }
      if (region.points.some((point) => !point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || point.x < 0 || point.y < 0 || point.x > width || point.y > height)) {
        errors.push(`展區範圍 ${region.id || "未命名"} 的頂點超出地圖。`);
        continue;
      }
      const doubleArea = region.points.reduce((sum, point, index) => { const next = region.points![ (index + 1) % region.points!.length ]; return sum + point.x * next.y - next.x * point.y; }, 0);
      if (!Number.isFinite(doubleArea) || Math.abs(doubleArea) < 1) errors.push(`展區範圍 ${region.id || "未命名"} 的面積無效。`);
    }
  }

  return errors.length ? { ok: false, errors } : { ok: true, errors: [] };
}

export function isPublishedEventMap(value: unknown): value is PublishedEventMap {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<PublishedEventMap>;
  return typeof candidate.eventId === "string" && candidate.eventId.length > 0
    && Number.isSafeInteger(candidate.revision) && Number(candidate.revision) > 0
    && typeof candidate.sourceName === "string"
    && typeof candidate.confidence === "number" && candidate.confidence >= 0 && candidate.confidence <= 1
    && typeof candidate.updatedAt === "string" && !Number.isNaN(Date.parse(candidate.updatedAt))
    && validateEventMapLayout(candidate.layout).ok;
}
