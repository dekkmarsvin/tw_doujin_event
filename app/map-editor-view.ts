import type { MapPoint } from "./event-map";
import { clamp } from "./map-layout-editor-geometry";

/** Where the map sits on the canvas: screen pixels per map unit, and the map's
 * top-left corner in canvas pixels. Only zooming, panning, locating and
 * resetting change it, so a panel can open or close without moving the map. */
export type MapView = { scale: number; x: number; y: number };
type Size = { width: number; height: number };

/** Leaves room for the corner handles around a frame as large as the sheet. */
const FIT_MARGIN_PX = 24;
const REACHABLE_PX = 48;

export function fitMapView(map: Size, canvas: Size): MapView {
  const room = (length: number) => Math.max(length - FIT_MARGIN_PX * 2, length / 2);
  const scale = Math.min(room(canvas.width) / map.width, room(canvas.height) / map.height);
  return { scale, x: (canvas.width - map.width * scale) / 2, y: (canvas.height - map.height * scale) / 2 };
}

/** Changes the scale while the map point under `at` stays there. */
export function zoomMapView(view: MapView, scale: number, at: MapPoint): MapView {
  const ratio = scale / view.scale;
  return { scale, x: at.x - (at.x - view.x) * ratio, y: at.y - (at.y - view.y) * ratio };
}

export function centerMapView(view: MapView, point: MapPoint, canvas: Size): MapView {
  return { ...view, x: canvas.width / 2 - point.x * view.scale, y: canvas.height / 2 - point.y * view.scale };
}

/** A strip of the map always stays on the canvas, so it can be dragged back. A
 * canvas hidden behind another tool has no size to keep anything on. */
export function keepMapReachable(view: MapView, map: Size, canvas: Size): MapView {
  if (!canvas.width || !canvas.height) return view;
  return {
    ...view,
    x: clamp(view.x, REACHABLE_PX - map.width * view.scale, canvas.width - REACHABLE_PX),
    y: clamp(view.y, REACHABLE_PX - map.height * view.scale, canvas.height - REACHABLE_PX),
  };
}

/** How much one wheel event zooms, following how far the wheel turned. A mouse
 * notch reports about 100 px (or 3 lines), a trackpad many events of a few
 * pixels, and a pinch arrives as Ctrl + wheel with smaller numbers still. */
export function wheelZoomFactor({ deltaY, deltaMode, ctrlKey }: Pick<WheelEvent, "deltaY" | "deltaMode" | "ctrlKey">) {
  const pixels = deltaY * (deltaMode === 1 ? 33 : deltaMode === 2 ? 400 : 1) * (ctrlKey ? 5 : 1);
  return Math.exp(-clamp(pixels, -300, 300) * .0018);
}
