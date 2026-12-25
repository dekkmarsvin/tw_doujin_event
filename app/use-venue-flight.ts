import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { EventMapLayout } from "./event-map";
import { venueOrientation, type ReaderOverview } from "./reader-venue-overview";

type Direction = "in" | "out";
type ElementRef = RefObject<HTMLDivElement | null>;

// Size of the roof on screen along the floor plan's own axes.
function roofSpan(roof: SVGGraphicsElement, box: DOMRect, turn: number) {
  const outline = roof.querySelector<SVGPolygonElement>("polygon[data-roof-lit]");
  if (turn % 90 === 0 || !outline) return turn % 180 ? { width: box.height, height: box.width } : box;
  const matrix = outline.getScreenCTM()!;
  const radians = turn * Math.PI / 180;
  const corners = Array.from(outline.points, point => point.matrixTransform(matrix));
  const span = (x: number, y: number) => {
    const along = corners.map(corner => corner.x * x + corner.y * y);
    return Math.max(...along) - Math.min(...along);
  };
  return { width: span(Math.cos(radians), -Math.sin(radians)), height: span(Math.sin(radians), Math.cos(radians)) };
}

// Both layers share the same moving centre. The floor keeps its fitted CSS
// transform, so finishing or cancelling needs no write to the viewport.
function fly(
  direction: Direction, layer: HTMLElement, floor: HTMLElement, roof: SVGGraphicsElement,
  compass: HTMLElement, ring: HTMLElement | null, layout: EventMapLayout,
  orientation: NonNullable<ReturnType<typeof venueOrientation>>,
) {
  const { turn, north, entry } = orientation;
  const svg = roof.ownerSVGElement!;
  const site = svg.getBoundingClientRect();
  const start = roof.getBoundingClientRect();
  const end = floor.getBoundingClientRect();
  const hall = layout.floor;
  const unit = end.height / layout.height;
  const fx = (hall.x + hall.width / 2) * unit;
  const fy = (hall.y + hall.height / 2) * unit;
  const sx = start.left + start.width / 2;
  const sy = start.top + start.height / 2;
  const across = roofSpan(roof, start, turn);
  const ratioX = across.width / (hall.width * unit);
  const ratioY = across.height / (hall.height * unit);
  // Match footprint area, avoiding extreme magnification on a narrow roof.
  const ratio = Math.sqrt(ratioX * ratioY);
  if (!(ratio > 0 && Number.isFinite(ratio))) return [];
  const zoom = end.height / floor.offsetHeight;
  const map = layer.parentElement!.getBoundingClientRect();
  const frames = [
    // time, progress towards the fitted view, rotation, roof opacity
    [0, 0, 0, 1], [.15, 0, 0, 1], [.32, .11, .23, 1], [.49, .37, .73, 1],
    [.65, .68, 1, 1], [.75, .85, 1, .45], [.85, .96, 1, 0], [1, 1, 1, 0],
  ].map(([offset, progress, rotation, opacity]) => ({
    offset, opacity, angle: rotation * turn, scale: ratio + (1 - ratio) * progress,
    x: sx + (end.left + fx - sx) * progress, y: sy + (end.top + fy - sy) * progress,
  }));
  const options: KeyframeAnimationOptions = { duration: 480, fill: "both", direction: direction === "in" ? "normal" : "reverse" };
  const animations = [
    layer.animate(frames.map(({ offset, opacity }) => ({ offset, opacity })), options),
    svg.animate(frames.map(({ offset, x, y, angle, scale }) => ({
      offset, transformOrigin: "0 0",
      transform: `translate(${x - site.left}px,${y - site.top}px) rotate(${angle}deg) scale(${scale / ratio}) translate(${site.left - sx}px,${site.top - sy}px)`,
    })), options),
    floor.animate(frames.map(({ offset, x, y, angle, scale }) => ({
      offset, opacity: offset <= .65 ? 0 : 1,
      transform: `${floor.style.transform} translate(${(x - end.left) / zoom}px,${(y - end.top) / zoom}px) rotate(${angle - turn}deg) scale(${scale}) translate(${-fx / zoom}px,${-fy / zoom}px)`,
    })), options),
    compass.animate(frames.map(({ offset, angle }) => ({ offset, transform: `rotate(${north + angle}deg)` })), options),
  ];
  if (ring && entry) {
    const dx = entry.x * unit - fx;
    const dy = entry.y * unit - fy;
    // The roof is schematic. Track the same fractional position on its edge
    // even when its aspect ratio differs from the actual exhibition floor.
    const path = frames.map(({ offset, x, y, angle, scale, opacity }) => {
      const edge = (axis: number) => scale * (opacity * axis / ratio + 1 - opacity);
      return {
        offset, opacity: offset === 0 ? 0 : 1,
        transform: `translate(${x - map.left}px,${y - map.top}px) rotate(${angle - turn}deg) translate(${dx * edge(ratioX)}px,${dy * edge(ratioY)}px)`,
      };
    });
    animations.push(ring.animate(path, options));
  }
  return animations;
}

export function useVenueFlight(
  overview: ReaderOverview | null, spaceId: string, layout: EventMapLayout | undefined,
  layer: ElementRef, floor: ElementRef, current: RefObject<SVGGElement | null>,
) {
  const compass = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLSpanElement>(null);
  const orientation = useMemo(() => {
    const building = overview?.buildings.find(b => b.venueSpaceId === spaceId);
    return overview && building ? venueOrientation(overview.venueId, layout, building.id) : null;
  }, [overview, spaceId, layout]);
  const [phase, setPhase] = useState<Direction | "arrived" | null>(null);
  const cancel = useCallback(() => setPhase(null), []);
  const supported = Boolean(orientation);
  const start = useCallback((direction: Direction) => {
    if (!supported) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setPhase(reduce ? (direction === "in" ? "arrived" : null) : direction);
  }, [supported]);

  useLayoutEffect(() => {
    if (!phase || !orientation) return;
    // On a hall change wait for the new scope's map, never fly to the old one.
    if (!layout) return;
    const arrived = phase === "arrived";
    const timeout = arrived ? window.setTimeout(cancel, 2400) : undefined;
    let animations: Animation[] = [];
    const animate = (direction: Direction) => {
      const roof = layer.current?.querySelector<SVGGraphicsElement>("[data-flight-roof]")
        ?? current.current?.querySelector<SVGGraphicsElement>("[data-building-body]");
      if (!layer.current || !floor.current || !roof || !compass.current || !floor.current.animate) { cancel(); return; }
      animations = fly(direction, layer.current, floor.current, roof, compass.current, ring.current, layout, orientation);
      if (!animations.length) { cancel(); return; }
      animations[0].onfinish = () => setPhase(phase === "in" ? "arrived" : null);
    };
    // useMapViewport schedules the new hall's initial fit in the first frame.
    let frame = arrived ? undefined : requestAnimationFrame(() => { frame = requestAnimationFrame(() => animate(phase)); });
    const canvas = layer.current?.parentElement;
    // A touch that skips the moving map can synthesize a click on the hall
    // or booth that appears underneath. Consume only that touch, never controls.
    const pointerDown = (event: PointerEvent) => {
      if (event.pointerType !== "touch" || event.target !== canvas) cancel();
    };
    const skipFlight = (event: TouchEvent) => {
      if (event.target !== canvas) return;
      event.preventDefault();
      cancel();
    };
    window.addEventListener("resize", cancel);
    window.addEventListener("pointerdown", pointerDown, true);
    canvas?.addEventListener("touchstart", skipFlight, { passive: false });
    if (arrived) window.addEventListener("wheel", cancel, true);
    return () => {
      window.clearTimeout(timeout);
      if (frame !== undefined) cancelAnimationFrame(frame);
      animations.forEach(animation => { animation.onfinish = null; animation.cancel(); });
      window.removeEventListener("resize", cancel);
      window.removeEventListener("pointerdown", pointerDown, true);
      canvas?.removeEventListener("touchstart", skipFlight);
      window.removeEventListener("wheel", cancel, true);
    };
  }, [phase, layout, orientation, layer, floor, current, cancel]);

  return { start, cancel, compass, ring, orientation, flying: phase === "in" || phase === "out", arrived: phase === "arrived" };
}
