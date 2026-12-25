import { MAP_LANDMARK_KINDS, type EventMapLayout, type MapLandmarkKind, type MapRect } from "./event-map";
import { clamp, rectFromDrag } from "./map-layout-editor-geometry";

export const FACILITY_TOOLS = ["pillar", "access", "service", ...MAP_LANDMARK_KINDS] as const;
export type FacilityTool = typeof FACILITY_TOOLS[number] | "space-mark" | "note";
export type PlacementTool = "row" | "slot" | "guide-x" | "guide-y" | FacilityTool;
export const PLACEMENT_LABELS: Record<PlacementTool, string> = {
  row: "排／排段", slot: "手動畫攤位", pillar: "柱子", access: "出入口", service: "服務設施",
  enterprise: "企業攤", stage: "舞台", other: "其他區域", blocked: "牆體／不開放", walkway: "可通行區域",
  "guide-x": "垂直輔助線", "guide-y": "水平輔助線",
  "space-mark": "保留／取消格",
  note: "文字註記",
};
/** A press that moves less than this is a click, whatever is under it. */
export const DRAG_THRESHOLD_PX = 4;
type Point = { x: number; y: number };

/** An area starts out named after its type, except a wall, which needs no name. */
export function defaultAreaLabel(kind: MapLandmarkKind) {
  return kind === "blocked" ? "" : PLACEMENT_LABELS[kind];
}

/** A name nobody typed follows the type; one the organizer wrote stays. */
export function areaLabelForKind(label: string, from: MapLandmarkKind, to: MapLandmarkKind) {
  return label.trim() && label !== defaultAreaLabel(from) ? label : defaultAreaLabel(to);
}

/** Access and service points are points: a click places one. */
export function isPointFacilityTool(tool: FacilityTool | null): tool is "access" | "service" {
  return tool === "access" || tool === "service";
}

/** Areas differ in size from one hall to the next, so there is no size worth
 * guessing: they are drawn by dragging their outline, and a click makes nothing. */
export function isAreaFacilityTool(tool: FacilityTool | null): tool is MapLandmarkKind | "space-mark" | "note" {
  return tool === "space-mark" || tool === "note" || (MAP_LANDMARK_KINDS as readonly (string | null)[]).includes(tool);
}

export function facilityPreview(tool: FacilityTool, point: Point, bounds: Pick<EventMapLayout, "width" | "height">): MapRect {
  const width = bounds.width * (tool === "pillar" ? .03 : .16);
  const height = bounds.height * (tool === "pillar" ? .03 : .1);
  return { x: clamp(point.x - width / 2, 0, bounds.width - width), y: clamp(point.y - height / 2, 0, bounds.height - height), width, height };
}

/** Classify in screen pixels, then create in map coordinates. A tiny jitter is
 * still a click at the original press; a one-dimensional drag creates nothing. */
export function resolveFacilityPlacement(tool: FacilityTool, start: Point, end: Point, screenDelta: Point, bounds: Pick<EventMapLayout, "width" | "height">): MapRect | null {
  const click = Math.hypot(screenDelta.x, screenDelta.y) < DRAG_THRESHOLD_PX;
  if (isPointFacilityTool(tool)) {
    return click ? { x: clamp(start.x, 0, bounds.width), y: clamp(start.y, 0, bounds.height), width: 0, height: 0 } : null;
  }
  if (click) return isAreaFacilityTool(tool) ? null : facilityPreview(tool, start, bounds);
  if (Math.abs(screenDelta.x) < DRAG_THRESHOLD_PX || Math.abs(screenDelta.y) < DRAG_THRESHOLD_PX) return null;
  const rect = rectFromDrag(start, end, bounds);
  return rect.width > 0 && rect.height > 0 ? rect : null;
}
