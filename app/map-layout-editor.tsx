"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref, type ChangeEvent, type FocusEvent, type KeyboardEvent, type PointerEvent } from "react";
import { landmarksInPaintOrder, resolveMapLandmarkKind, scaleEventMapLayout, MAP_ACCESS_DIRECTIONS, MAP_ACCESS_KINDS, MAP_AREA_COLORS, MAP_LANDMARK_KINDS, MAP_SERVICE_POINT_KINDS, MAP_SERVICE_POINT_LABEL_LIMIT, type MapAccessKind, type MapAreaColor, type MapPoint, type MapServicePoint, type MapServicePointKind, type BoothRow, type BoothSlot, type EventMapLayout, type MapAccessDirection, type MapLandmarkKind, type MapOrientation, type MapRect, type MapRowLabelSide } from "./event-map";
import { clamp, confirmedDraftSlots, contiguousSegment, defaultNumberingStart, formatSlotCode, frameNumbering, generateRowSlots, generateRowSlotsFromRect, inferRowFromAnchors, rectFromDrag, resizeHandles, resizeRectFromCorner, resizeRectUniformly, rowOrientationFromEndpoints, segmentSlotRects, snapRect, type ResizeCorner, type RowAnchor, type RowDefinition, type RowDraft, type RowFrameDefinition, type RowNumberingStart, type SnapGuide, type SnapTarget } from "./map-layout-editor-geometry";
import { alignBoxesToEdge, isPointSelection, appendRowSegment, applySelectionBoxes, applySlotMerge, autoArrangeBoxes, boundingBox, boxFor, mergeSelections, planSelectedSegmentEdges, planSlotMerge, rectFor, removeSelectionsFrom, resolveSelectionBoxes, scaleBoxesIntoBox, selectionKey, selectionSetKey, selectionsWithinBox, slotSelections, snapTargetsOutsideSelection, toggleSelection, translateBoxesWithin, type AlignEdge, type Selection } from "./map-layout-editor-selection";
import { overlappingSlotCodes } from "./map-contribution-draft";
import { arcThroughPoints, assignShapeBox, circleThroughPoints, cloneShape, isSimplePolygon, polygonBounds, shapeInterior, type MapShape } from "./map-shape-geometry";
import { MapShapeDrawing } from "./map-shape-drawing";
import { annotationBoothConflicts, MAP_NOTE_MAX_LENGTH, MAP_PATH_MAX_POINTS, transformPath, validNoteText, validPathPoints } from "./map-annotations";
import { MapNoteDrawing, MapPathDrawing } from "./map-annotation-drawing";
import type { MapBoothScope } from "./map-booth-coverage";
import { MapBoothList } from "./map-booth-list";
import MapRecognitionPanel from "./map-recognition-panel";
import { centerMapView, fitMapView, keepMapReachable, wheelZoomFactor, zoomMapView, type MapView } from "./map-editor-view";
import { canRedoLayoutHistory, canUndoLayoutHistory, createLayoutHistory, pushLayoutHistory, redoLayoutHistory, sealLayoutHistory, undoLayoutHistory, type LayoutHistory } from "./map-editor-history";
import { EMPTY_MAP_AUTHORING, MAX_MAP_GUIDES, scaleMapAuthoringState, type MapAuthoringState, type MapGuide } from "./map-authoring-state";
import { DEFAULT_BACKGROUND_OPACITY, NUDGE_STEPS, mapEditorPreferenceStorage, readMapEditorPreferences, saveMapEditorPreferences, type MapEditorPreferences } from "./map-editor-preferences";
import { editSegmentFrame, replaceSegment, segmentCodeRange, segmentNaming, type SegmentNaming } from "./map-segment-edit";
import { UiIcon } from "./ui-icons";
import { DRAG_THRESHOLD_PX, FACILITY_TOOLS, PLACEMENT_LABELS, areaLabelForKind, defaultAreaLabel, isAreaFacilityTool, isPointFacilityTool, resolveFacilityPlacement, type FacilityTool, type PlacementTool } from "./map-placement-tool";
import { applyVenueBuilding, type VenueBuilding } from "./venue-buildings";
import { MapAccessBadge, MapMarkerText, MapServiceBadge, MapSpaceMarkDrawing } from "./map-marker-icons";
import { MAP_FACILITY_TYPE_LABELS, isDrawnAreaKind } from "./map-facility-directory";
import { MAP_SPACE_MARK_KINDS, MAP_SPACE_MARK_LABELS, type MapSpaceMarkKind } from "./event-map";
import { layoutMapMarkerLabels, mapMarkerLabelKey, type MapMarkerLabel } from "./map-marker-presentation";
import { MapEditorSurface, type MapEditorSave } from "./map-editor-surface";
import { copyRowLabels, copyRowLimitError, planRowCopies, ROW_LABEL_SEQUENCES, type CopyDirection } from "./map-row-copies";
import styles from "./map-layout-editor.module.css";

/** A gesture holds the box every selected element had when it started, so each
 * pointer move is applied to that starting state instead of compounding onto
 * the previous frame. Both gestures carry the whole selection: a batch of one
 * takes the same path as a batch of thirty. */
type GestureState = {
  pointerId: number;
  historyKey: string;
  selections: Selection[];
  boxes: MapRect[];
  startX: number;
  startY: number;
};

type MoveDragState = GestureState & { mode: "move"; pressed: Selection };
type ResizeDragState = GestureState & { mode: "resize"; corner: ResizeCorner; originBounds: MapRect };
/** A rubber band selects rather than edits, so it carries no boxes and never
 * reaches `commit`. `base` is the selection to merge into when Shift is held. */
type BandDragState = { mode: "band"; pointerId: number; startX: number; startY: number; additive: boolean; base: Selection[] };
type SlotDrawDragState = { mode: "draw-slot"; pointerId: number; startX: number; startY: number };
type FacilityDrawState = { mode: "place-facility"; tool: FacilityTool; pointerId: number; startX: number; startY: number; clientX: number; clientY: number };
type GuideDrawState = { mode: "place-guide"; axis: MapGuide["axis"]; pointerId: number; startX: number; startY: number; clientX: number; clientY: number };
type GuideDragState = { mode: "move-guide"; pointerId: number; guide: MapGuide; startX: number; startY: number };
type PanDragState = { mode: "pan"; pointerId: number; clientX: number; clientY: number; view: MapView };
/** Drawing and adjusting the rectangle a row segment is about to be cut from.
 * Neither touches the layout, so neither records a history step: only pressing
 * the confirm button places booths, and that is the one step undo goes back to. */
type RowFrameDrawState = { mode: "draw-row"; pointerId: number; startX: number; startY: number };
type RowFrameResizeState = { mode: "resize-row-frame"; pointerId: number; corner: ResizeCorner; origin: MapRect; startX: number; startY: number };

/** The segment the row panel is currently working on: which booths it holds, in
 * the order they run along the row, and the rectangle they were cut from. A row
 * stores one flat list of booths and no segments, so this only lives as long as
 * the panel does — it is what the corner handles reshape. */
type ActiveSegment = { rowIndex: number; items: number[]; orientation: MapOrientation };

type ShapeSelection = Extract<Selection, { kind: "floor" | "landmark" }>;
type ShapeKind = "floor" | MapLandmarkKind;
type ShapeVertexDrag = { mode: "shape-vertex"; pointerId: number; target: ShapeSelection; vertex: number };
type PathVertexDrag = { mode: "path-vertex"; pointerId: number; itemIndex: number; vertex: number };
type DragState = MoveDragState | ResizeDragState | BandDragState | SlotDrawDragState | RowFrameDrawState | RowFrameResizeState | FacilityDrawState | GuideDrawState | GuideDragState | PanDragState | ShapeVertexDrag | PathVertexDrag;

/** A review comment can point at one booth or landmark. `nonce` is what makes
 * the same target requestable twice: after the contributor clicks elsewhere,
 * pressing the same comment again has to bring the selection back. */
export type MapEditorFocusTarget = { kind: "slot" | "landmark"; ref: string; nonce: number };

type Props = {
  layout: EventMapLayout;
  title?: string;
  headerTabs?: ReactNode;
  planMenu?: ReactNode;
  nextAction?: ReactNode;
  overlay?: ReactNode;
  save?: MapEditorSave;
  saveButtonRef?: Ref<HTMLButtonElement>;
  backgroundImageUrl?: string;
  recognitionEnabled?: boolean;
  recognitionPaused?: boolean;
  authoring?: MapAuthoringState;
  focusTarget?: MapEditorFocusTarget | null;
  scope?: MapBoothScope | null;
  areaLabels?: Record<string, string>;
  /** The hall's own walls and pillars, when they have been drawn for this space. */
  venueBuilding?: VenueBuilding | null;
  onChange: (layout: EventMapLayout, authoring: MapAuthoringState) => void;
};

/** The row form keeps its numeric fields as strings so a half-typed value does
 * not snap back to a default while the maintainer is still typing.
 *
 * The coordinate and booth-size fields describe a row by two centres, which is
 * what the advanced section still offers. The ordinary flow draws the segment
 * instead and uses only the naming, count, orientation and direction fields. */
type RowFormState = {
  label: string;
  startX: string;
  startY: string;
  endX: string;
  endY: string;
  endNumber: string;
  slotWidth: string;
  slotHeight: string;
  codePrefix: string;
  startNumber: string;
  numberPadding: string;
  orientation: MapOrientation;
  numberingStart: RowNumberingStart;
  /** Set once someone picks a direction or a numbering end. Until then each
   * frame runs along its own long side. */
  directionChosen: boolean;
};

/** The direction a frame is cut in: the one that was picked, or its long side. */
function frameDirection(form: RowFormState, frame: MapRect) {
  return form.directionChosen ? { orientation: form.orientation, numberingStart: form.numberingStart } : frameNumbering(form, frame);
}

const NUMBERING_STARTS: Record<MapOrientation, { value: RowNumberingStart; label: string }[]> = {
  vertical: [{ value: "top", label: "上 → 下" }, { value: "bottom", label: "下 → 上" }],
  horizontal: [{ value: "left", label: "左 → 右" }, { value: "right", label: "右 → 左" }],
};

/** How many booths the segment holds, read off the two numbers the plan itself
 * prints. A plan says a column runs 01–26; asking for 26 booths starting at 1
 * makes the contributor do that subtraction, and a segment continuing at 27 is
 * where it goes wrong most often. */
function rowSlotCount(form: Pick<RowFormState, "startNumber" | "endNumber">) {
  return Number(form.endNumber) - Number(form.startNumber) + 1;
}

type SlotDrawFormState = { rowLabel: string; code: string; orientation: MapOrientation };

function blankRowForm(layout: EventMapLayout): RowFormState {
  return {
    label: "",
    startX: String(Math.round(layout.width * .2)),
    startY: String(Math.round(layout.height * .5)),
    endX: String(Math.round(layout.width * .8)),
    endY: String(Math.round(layout.height * .5)),
    endNumber: "10",
    slotWidth: String(Math.max(1, Math.round(layout.width * .04))),
    slotHeight: String(Math.max(1, Math.round(layout.height * .03))),
    codePrefix: "",
    startNumber: "1",
    numberPadding: "2",
    orientation: "vertical",
    numberingStart: "top",
    directionChosen: false,
  };
}

function rowDefinitionFrom(form: RowFormState): RowDefinition {
  return {
    label: form.label,
    start: { x: Number(form.startX), y: Number(form.startY) },
    end: { x: Number(form.endX), y: Number(form.endY) },
    slotCount: rowSlotCount(form),
    slotWidth: Number(form.slotWidth),
    slotHeight: Number(form.slotHeight),
    // An empty prefix means the row label doubles as the code prefix, which is
    // how every organizer surveyed so far numbers its booths.
    codePrefix: form.codePrefix.trim() || form.label.trim(),
    startNumber: Number(form.startNumber),
    numberPadding: Number(form.numberPadding),
  };
}

function rowFrameDefinitionFrom(form: RowFormState, frame: MapRect): RowFrameDefinition {
  return {
    label: form.label,
    frame,
    orientation: form.orientation,
    slotCount: rowSlotCount(form),
    numberingStart: form.numberingStart,
    codePrefix: form.codePrefix.trim() || form.label.trim(),
    startNumber: Number(form.startNumber),
    numberPadding: Number(form.numberPadding),
  };
}

function nextSlotCode(code: string, taken: ReadonlySet<string>) {
  const match = /^(.*?)(\d+)$/.exec(code.trim());
  const prefix = match?.[1] || `${code.trim() || "NEW"}-`;
  const width = match?.[2].length ?? 1;
  let number = match ? Number(match[2]) + 1 : 1;
  let candidate = `${prefix}${String(number).padStart(width, "0")}`;
  while (taken.has(candidate)) {
    number += 1;
    candidate = `${prefix}${String(number).padStart(width, "0")}`;
  }
  return candidate;
}

function initialSlotCode(layout: EventMapLayout, rowLabel: string) {
  const row = layout.rows.find(({ label }) => label === rowLabel);
  const taken = new Set(layout.rows.flatMap(({ slots }) => slots.map(({ code }) => code)));
  if (row?.slots.length) return nextSlotCode(row.slots.at(-1)!.code, taken);
  return nextSlotCode(`${rowLabel || "NEW"}00`, taken);
}

/* 100% is the whole map inside the canvas, as it was when the map was opened
 * or last reset. */
const MIN_EDITOR_ZOOM = .5;
const MAX_EDITOR_ZOOM = 8;
const EDITOR_ZOOM_STEP = .5;
const SNAP_THRESHOLD_PX = 4;
const ACCESS_DIRECTION_LABELS: Record<MapAccessDirection, string> = { north: "向北", south: "向南", east: "向東", west: "向西" };
// The name a new doorway starts with; the type list says 出入兩用 for the last
// kind, but on the map a doorway used both ways is simply called 出入口.
const ACCESS_DEFAULT_LABELS: Record<MapAccessKind, string> = { entrance: "入口", exit: "出口", both: "出入口" };

function cloneLayout(layout: EventMapLayout): EventMapLayout {
  return {
    ...layout,
    floor: cloneShape(layout.floor),
    rows: layout.rows.map((row) => ({ ...row, slots: row.slots.map((slot) => ({ ...slot, rect: { ...slot.rect } })) })),
    pillars: layout.pillars.map((pillar) => ({ ...pillar })),
    accessPoints: layout.accessPoints.map((point) => ({ ...point })),
    landmarks: layout.landmarks.map((landmark) => ({ ...landmark, rect: cloneShape(landmark.rect) })),
    ...(layout.servicePoints ? { servicePoints: layout.servicePoints.map((point) => ({ ...point })) } : {}),
    ...(layout.areaRegions ? { areaRegions: layout.areaRegions.map((region) => ({ ...region, points: region.points.map((point) => ({ ...point })) })) } : {}),
    ...(layout.spaceMarks ? { spaceMarks: layout.spaceMarks.map(mark => ({ ...mark, rect: { ...mark.rect } })) } : {}),
    ...(layout.notes ? { notes: layout.notes.map(note => ({ ...note, rect: { ...note.rect } })) } : {}),
    ...(layout.paths ? { paths: layout.paths.map(path => ({ ...path, points: path.points.map(point => ({ ...point })) })) } : {}),
  };
}

/** The element a review comment names, addressed the way the draft spells it:
 * a booth by its code, a landmark by its id. Absent when the draft no longer
 * carries it, which is what happens once the contributor has removed it. */
function findFocusSelection(layout: EventMapLayout, target: MapEditorFocusTarget): Selection | null {
  if (target.kind === "slot") {
    for (const [rowIndex, row] of layout.rows.entries()) {
      const itemIndex = row.slots.findIndex((slot) => slot.code === target.ref);
      if (itemIndex >= 0) return { kind: "slot", rowIndex, itemIndex };
    }
    return null;
  }
  const itemIndex = layout.landmarks.findIndex((landmark) => landmark.id === target.ref);
  return itemIndex >= 0 ? { kind: "landmark", itemIndex } : null;
}

type EditorSnapshot = { layout: EventMapLayout; authoring: MapAuthoringState };

export default function MapLayoutEditor({ layout, title, headerTabs, planMenu, nextAction, overlay, save, saveButtonRef, authoring = EMPTY_MAP_AUTHORING, backgroundImageUrl, recognitionEnabled = false, recognitionPaused = false, focusTarget, scope, areaLabels = {}, venueBuilding, onChange }: Props) {
  const areaName = (id: string) => Object.hasOwn(areaLabels, id) ? areaLabels[id] : id;
  const [preferences, setPreferences] = useState(() => readMapEditorPreferences(mapEditorPreferenceStorage()));
  // Held in a ref as well as in state: the pointer handler below runs on the
  // capture phase of the same gesture the key started, and React has not
  // necessarily committed the re-render by then. Reading the state there let a
  // quick Space-then-press fall through to a marquee or a move instead of a
  // pan. The state is what paints the cursor; the ref is what decides.
  const spaceHeldRef = useRef(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const holdSpace = (held: boolean) => { spaceHeldRef.current = held; setSpaceHeld(held); };
  const [panning, setPanning] = useState(false);
  const [segmentForm, setSegmentForm] = useState<SegmentNaming | null>(null);
  const changePreferences = (patch: Partial<MapEditorPreferences>) => {
    const next = { ...preferences, ...patch };
    setPreferences(next);
    saveMapEditorPreferences(mapEditorPreferenceStorage(), next);
  };
  const [selections, setSelections] = useState<Selection[]>([]);
  // The inspector's per-element fields only mean anything for exactly one
  // element, so a larger set falls through to the batch panel instead.
  const selection = selections.length === 1 ? selections[0] : null;
  // A non-null list turns canvas clicks into anchor marks. The inferred booths
  // live here rather than in `layout`, which is what keeps a booth nobody
  // confirmed out of anything that can be submitted.
  const [anchors, setAnchors] = useState<RowAnchor[] | null>(null);
  const [draftRow, setDraftRow] = useState<RowDraft | null>(null);
  const [history, setHistory] = useState<LayoutHistory<EditorSnapshot>>(() => createLayoutHistory({ layout, authoring }));
  // The parent owns the layout: recognizing a new image, starting a blank map
  // or restoring the baseline replaces it wholesale. None of those are editor
  // steps, so the stack restarts from whatever arrived rather than offering an
  // undo back into a layout that no longer matches the canvas.
  if (history.present.layout !== layout || history.present.authoring !== authoring) {
    setHistory(createLayoutHistory({ layout, authoring }));
    // Anchors and the draft they produced belong to the layout that was on
    // screen when they were marked. A wholesale replacement - another draft,
    // a new recognition run, a restored baseline - leaves them describing a
    // plan that is no longer there.
    setAnchors(null);
    setDraftRow(null);
  }
  // A review comment pointing at one element selects it. The nonce is compared
  // rather than the target, so pressing the same comment twice works and an
  // unrelated re-render does not pull the selection back. Adjusting state
  // during render is the same pattern the history reset above uses.
  const focusNonce = focusTarget?.nonce;
  const focusMatch = focusTarget ? findFocusSelection(layout, focusTarget) : null;
  const [focusedNonce, setFocusedNonce] = useState(focusNonce);
  if (focusNonce !== focusedNonce) {
    setFocusedNonce(focusNonce);
    if (focusMatch) setSelections([focusMatch]);
  }
  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);
  const [rowForm, setRowForm] = useState<RowFormState | null>(null);
  const [slotDrawForm, setSlotDrawForm] = useState<SlotDrawFormState | null>(null);
  const [slotDraftRect, setSlotDraftRect] = useState<MapRect | null>(null);
  const [facilityTool, setFacilityTool] = useState<FacilityTool | null>(null);
  const [areaTool, setAreaTool] = useState(false);
  const [areaDraft, setAreaDraft] = useState<MapPoint[]>([]);
  const [pathTool, setPathTool] = useState(false);
  const [pathDraft, setPathDraft] = useState<MapPoint[]>([]);
  const [shapeKind, setShapeKind] = useState<ShapeKind>("floor");
  const [shapeTool, setShapeTool] = useState<{ kind: ShapeKind; target?: ShapeSelection } | null>(null);
  const [shapeDraft, setShapeDraft] = useState<MapPoint[]>([]);
  const shapeSelection = selection && (selection.kind === "floor" || selection.kind === "landmark") ? selection : null;
  const selectedShape = shapeSelection ? rectFor(layout, shapeSelection) as MapShape | undefined : undefined;
  const [areaId, setAreaId] = useState(scope?.areaIds?.[0] ?? "");
  const [areaColor, setAreaColor] = useState<MapAreaColor>("mint");
  const [selectedAreaRegionId, setSelectedAreaRegionId] = useState("");
  const selectedAreaRegion = layout.areaRegions?.find((region) => region.id === selectedAreaRegionId);
  // Which service the 服務設施 tool places next; it stays between placements.
  const [serviceKind, setServiceKind] = useState<MapServicePointKind>("toilet");
  const [spaceMarkKind, setSpaceMarkKind] = useState<MapSpaceMarkKind>("reserved");
  // Which doorway the 出入口 tool places next, likewise kept between placements.
  const [accessKind, setAccessKind] = useState<MapAccessKind>("entrance");
  const [facilityDraft, setFacilityDraft] = useState<MapRect | null>(null);
  const [guideTool, setGuideTool] = useState<MapGuide["axis"] | null>(null);
  const [selectedGuideId, setSelectedGuideId] = useState<string | null>(null);
  const [guidePreview, setGuidePreview] = useState<MapGuide | null>(null);
  const [showGuides, setShowGuides] = useState(true);
  const [snappingEnabled, setSnappingEnabled] = useState(true);
  const placementTool: PlacementTool | null = guideTool ? `guide-${guideTool}` : facilityTool ?? (slotDrawForm ? "slot" : rowForm && !anchors ? "row" : null);
  const selectedGuide = authoring.guides.find(guide => guide.id === selectedGuideId);
  // The rectangle drawn around a segment, held outside the layout until it is
  // confirmed, so drawing and redrawing costs nothing and undoes nothing.
  const [rowFrame, setRowFrame] = useState<MapRect | null>(null);
  const [activeSegment, setActiveSegment] = useState<ActiveSegment | null>(null);
  const [sharedEdgeDraft, setSharedEdgeDraft] = useState<{ layout: EventMapLayout; selectionKey: string; top: string; bottom: string } | null>(null);
  // A preview belongs to this exact layout and selection, never to a later
  // edit, undo or replacement that happens to occupy the same array indices.
  if (sharedEdgeDraft && (sharedEdgeDraft.layout !== layout || sharedEdgeDraft.selectionKey !== selectionSetKey(selections) || activeSegment || rowForm)) {
    setSharedEdgeDraft(null);
  }
  /** The frame is derived, never stored. A stored copy is what went stale when
   * the booths moved through a path that did not know about the segment -- a
   * plain drag updates the rects, so the handles and the number fields kept
   * operating on where the segment used to be. Deriving it also ends the
   * segment the moment the selection stops being exactly its members, so
   * clicking elsewhere cannot leave a panel pointing at another row. */
  const activeSegmentFrame = useMemo(() => {
    if (!activeSegment) return undefined;
    const row = layout.rows[activeSegment.rowIndex];
    if (!row) return undefined;
    const rects = activeSegment.items.map((item) => row.slots[item]?.rect);
    if (rects.some((rect) => !rect)) return undefined;
    const members = new Set(activeSegment.items.map((itemIndex) => selectionKey({ kind: "slot", rowIndex: activeSegment.rowIndex, itemIndex })));
    if (selections.length !== members.size || !selections.every((item) => members.has(selectionKey(item)))) return undefined;
    return boundingBox(rects as MapRect[]);
  }, [activeSegment, layout, selections]);
  const [rowErrors, setRowErrors] = useState<string[]>([]);
  const [band, setBand] = useState<MapRect | null>(null);
  const [toolGroup, setToolGroup] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const facilityMenuRef = useRef<HTMLDetailsElement | null>(null);
  const moreMenuRef = useRef<HTMLDetailsElement | null>(null);
  const closeMenus = () => {
    if (facilityMenuRef.current) facilityMenuRef.current.open = false;
    if (moreMenuRef.current) moreMenuRef.current.open = false;
  };
  const [copyDraft, setCopyDraft] = useState<{ base: EventMapLayout; selection: string; count: string; gap: string; direction: CopyDirection; sequence: "alphabet" | "branches" | "custom"; start: string; custom: string } | null>(null);
  if (copyDraft && (copyDraft.base !== layout || copyDraft.selection !== selectionSetKey(selections))) setCopyDraft(null);
  const copyItems = slotSelections(selections);
  const copySourceRow = copyItems.length === selections.length && copyItems.length && copyItems.every(item => item.rowIndex === copyItems[0].rowIndex) ? layout.rows[copyItems[0].rowIndex] : undefined;
  const copySource = copySourceRow ? { ...copySourceRow, slots: copyItems.map(item => copySourceRow.slots[item.itemIndex]).filter(Boolean) } : undefined;
  const copyLabels = copyDraft ? copyDraft.sequence === "custom" ? copyDraft.custom.split(/[\s,，、]+/u).filter(Boolean) : copyRowLabels(copyDraft.sequence, copyDraft.start, Number(copyDraft.count)) : [];
  const copyLimit = copyDraft && copyDraft.sequence !== "custom" ? copyRowLimitError(copyDraft.sequence, copyDraft.start, Number(copyDraft.count)) : null;
  const copyPreview = copyDraft && copySource ? copyLimit ? { ok: false as const, rows: [] as BoothRow[], error: copyLimit } : planRowCopies(copySource, layout, { count: Number(copyDraft.count), gap: copyDraft.gap.trim() ? Number(copyDraft.gap) : NaN, labels: copyLabels, direction: copyDraft.direction }) : null;
  const copyCountValid = !!copyDraft && !copyLimit && Number.isInteger(Number(copyDraft.count)) && Number(copyDraft.count) >= 1 && Number(copyDraft.count) <= 100;
  const hasActiveInspector = !!(selections.length || rowForm || slotDrawForm || shapeTool || selectedGuide || selectedAreaRegion || copyDraft || ["areas", "guides", "background"].includes(toolGroup ?? ""));
  const drag = useRef<DragState | null>(null);
  /** The press the current gesture began with. It stays a click until the
   * pointer has moved far enough, so selecting something never nudges it. */
  const press = useRef({ x: 0, y: 0, dragged: false });
  const snapTargets = useRef<SnapTarget[] | null>(null);
  const editorRef = useRef<HTMLElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);

  /** Where the map sits. Held in a ref and written straight to the element, so
   * panning does not draw several hundred booths again; the state carries only
   * the scale, which the drawing does depend on. Nothing here follows the
   * canvas size: the map stays put when a panel or the full window opens. */
  const viewRef = useRef<MapView | null>(null);
  const [fitScale, setFitScale] = useState(0);
  /** Screen pixels per layout unit. Zero until the canvas has a size. */
  const [renderScale, setRenderScale] = useState(0);
  const layoutUnitsPerPixel = renderScale > 0 ? 1 / renderScale : layout.width / 800;
  const zoom = fitScale > 0 ? renderScale / fitScale : 1;
  const canvasSize = () => ({ width: viewportRef.current?.clientWidth ?? 0, height: viewportRef.current?.clientHeight ?? 0 });
  const placeSurface = () => {
    if (viewRef.current && surfaceRef.current) surfaceRef.current.style.transform = `translate(${viewRef.current.x}px, ${viewRef.current.y}px)`;
  };
  const showView = (next: MapView) => {
    const rescaled = next.scale !== viewRef.current?.scale;
    viewRef.current = keepMapReachable(next, layout, canvasSize());
    // A new scale is placed together with the map it resizes, one commit later.
    if (rescaled) setRenderScale(next.scale); else placeSurface();
  };
  const fitView = () => {
    const canvas = canvasSize();
    if (!canvas.width || !canvas.height) return;
    const view = fitMapView(layout, canvas);
    setFitScale(view.scale);
    showView(view);
  };
  useLayoutEffect(placeSurface, [renderScale]);
  // A new sheet is fitted, and so is a canvas that had no size when the editor
  // opened behind another panel. Any later size only keeps the map reachable.
  const followCanvas = useEffectEvent(() => { if (viewRef.current) showView(viewRef.current); else fitView(); });
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    viewRef.current = null;
    const follow = () => followCanvas();
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [layout.width, layout.height]);
  const rowLabels = useMemo(() => layoutMapMarkerLabels(layout, { screenScale: renderScale, fontScale: 1 }), [layout, renderScale]);
  const copiedRowLabels = copyPreview?.ok ? layoutMapMarkerLabels({ ...layout, rows: [...layout.rows, ...copyPreview.rows] }, { screenScale: renderScale, fontScale: 1 }) : new Map<string, MapMarkerLabel>();
  const renderRowLabel = (row: BoothRow, labels = rowLabels) => {
    if (renderScale <= 0) return null;
    const label = labels.get(mapMarkerLabelKey("row", row.label));
    return label && <g key={`label:${row.label}`} data-row-label={row.label} transform={`translate(${label.x} ${label.y}) scale(${1 / renderScale})`} aria-hidden="true"><text className={styles.rowLabel} x={label.dx} y={label.dy} style={{ fontSize: label.fontPx, textAnchor: label.anchor, dominantBaseline: "central" }}>{row.label}</text></g>;
  };

  /** Every layout mutation goes through here, which is therefore also where a
   * history step is recorded. `coalesceKey` marks pushes that belong to one
   * gesture — the pointer moves of a single drag, the keystrokes of a single
   * field — so they collapse into one undo step instead of hundreds. */
  const commit = (mutate: (draft: EventMapLayout) => void, coalesceKey: string | null = null) => {
    const draft = cloneLayout(layout);
    mutate(draft);
    setHistory((current) => pushLayoutHistory(current, { layout: draft, authoring }, coalesceKey));
    onChange(draft, authoring);
  };

  const commitAuthoring = (next: MapAuthoringState, coalesceKey: string | null = null) => {
    setHistory(current => pushLayoutHistory(current, { layout, authoring: next }, coalesceKey));
    onChange(layout, next);
  };

  const updateGuide = (guide: MapGuide, patch: Partial<MapGuide>, coalesceKey: string | null = null) => {
    commitAuthoring({ guides: authoring.guides.map(item => item.id === guide.id ? { ...item, ...patch } : item) }, coalesceKey);
  };

  const deleteGuide = () => {
    if (!selectedGuide) return;
    commitAuthoring({ guides: authoring.guides.filter(guide => guide.id !== selectedGuide.id) });
    setSelectedGuideId(null);
  };

  /** The row form before and after each drawn segment, by the layout it made,
   * so undoing a segment also takes its numbers back. */
  const drawnForms = useRef(new WeakMap<EventMapLayout, { before: RowFormState; after: RowFormState }>());

  // Indices in a selection do not survive a step that added or removed
  // elements, so the selection is dropped then rather than risk pointing the
  // inspector at a different booth. A step that only moved things keeps it.
  // Anchors always go: a step that resized the canvas moved them, and undoing
  // restores the layout without restoring where they were marked.
  const restoreHistory = (next: LayoutHistory<EditorSnapshot>, form?: RowFormState) => {
    if (next === history) return;
    const restored = next.present.layout;
    const sameElements = layout.rows.length === restored.rows.length && layout.rows.every((row, index) => row.slots.length === restored.rows[index].slots.length)
      && (["pillars", "accessPoints", "servicePoints", "landmarks", "spaceMarks", "notes", "paths"] as const).every((key) => (layout[key]?.length ?? 0) === (restored[key]?.length ?? 0));
    setHistory(next);
    if (!sameElements) { setSelections([]); setActiveSegment(null); }
    setSelectedGuideId(null);
    setGuidePreview(null);
    setAnchors((current) => current && []);
    setDraftRow(null);
    setSlotDraftRect(null);
    setRowFrame(null);
    setSegmentForm(null);
    setShapeTool(null);
    setShapeDraft([]);
    setPathTool(false);
    setPathDraft([]);
    if (form) setRowForm((current) => current && form);
    onChange(restored, next.present.authoring);
  };
  const undo = () => restoreHistory(undoLayoutHistory(history), drawnForms.current.get(layout)?.before);
  const redo = () => {
    const next = redoLayoutHistory(history);
    restoreHistory(next, drawnForms.current.get(next.present.layout)?.after);
  };

  const cancelPlacement = () => {
    const active = drag.current;
    drag.current = null;
    if (active && svgRef.current?.hasPointerCapture(active.pointerId)) svgRef.current.releasePointerCapture(active.pointerId);
    setFacilityTool(null);
    setAreaTool(false);
    setShapeTool(null);
    setShapeDraft([]);
    setPathTool(false);
    setPathDraft([]);
    setAreaDraft([]);
    setGuideTool(null);
    setGuidePreview(null);
    setFacilityDraft(null);
    setRowForm(null);
    setSlotDrawForm(null);
    setSlotDraftRect(null);
    setRowFrame(null);
    setActiveSegment(null);
    setSegmentForm(null);
    setPanning(false);
    setAnchors(null);
    setDraftRow(null);
    setSnapGuides([]);
    setRowErrors([]);
  };

  const changeToolGroup = (next: string | null) => {
    // A category switch ends the pending canvas operation, not the map draft.
    cancelPlacement();
    setCopyDraft(null);
    setSharedEdgeDraft(null);
    setToolGroup(next);
  };

  /** Scoped to the editor subtree rather than the canvas, so undo also works
   * while the inspector has focus. Text fields keep their own native undo.
   * Registered every render so the handler closes over the current history. */
  useEffect(() => {
    const handleShortcut = (event: globalThis.KeyboardEvent) => {
      const target = event.target as Element | null;
      if (!target || save?.busy || Boolean(overlay) || target.closest('[role="dialog"]') || !editorRef.current?.closest("dialog")?.contains(target)) return;
      if (event.code === "Space" && target === svgRef.current) {
        event.preventDefault();
        holdSpace(true);
        return;
      }
      if (event.key === "Escape" && copyDraft) {
        event.preventDefault(); event.stopPropagation(); setCopyDraft(null); return;
      }
      if (event.key === "Escape" && sharedEdgeDraft) {
        event.preventDefault();
        event.stopPropagation();
        setSharedEdgeDraft(null);
        return;
      }
      if (event.key === "Escape" && (placementTool || areaTool || shapeTool || pathTool || anchors)) {
        event.preventDefault();
        event.stopPropagation();
        cancelPlacement();
        return;
      }
      if (event.key === "Escape" && toolGroup) {
        event.preventDefault(); event.stopPropagation(); setToolGroup(null); return;
      }
      if (!event.ctrlKey && !event.metaKey) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      event.preventDefault();
      if (key === "y" || event.shiftKey) redo();
      else undo();
    };
    document.addEventListener("keydown", handleShortcut);
    const releaseSpace = (event: globalThis.KeyboardEvent) => { if (event.code === "Space") holdSpace(false); };
    const resetSpace = () => holdSpace(false);
    document.addEventListener("keyup", releaseSpace);
    window.addEventListener("blur", resetSpace);
    return () => { document.removeEventListener("keydown", handleShortcut); document.removeEventListener("keyup", releaseSpace); window.removeEventListener("blur", resetSpace); };
  });

  const updateRect = (next: Partial<MapRect>, coalesceKey: string | null = null) => {
    if (!selection || isPointSelection(selection)) return;
    const target = selection;
    commit((draft) => {
      const rect = rectFor(draft, target);
      if (!rect) return;
      if (target.kind === "path") {
        const width = rect.width ? clamp(next.width ?? rect.width, .5, draft.width - rect.x) : 0;
        const height = rect.height ? clamp(next.height ?? rect.height, .5, draft.height - rect.y) : 0;
        const x = clamp(next.x ?? rect.x, 0, draft.width - width), y = clamp(next.y ?? rect.y, 0, draft.height - height);
        transformPath(draft.paths![target.itemIndex], { x, y, width, height });
        return;
      }
      const width = clamp(next.width ?? rect.width, .5, draft.width - rect.x);
      const height = clamp(next.height ?? rect.height, .5, draft.height - rect.y);
      const x = clamp(next.x ?? rect.x, 0, draft.width - width);
      const y = clamp(next.y ?? rect.y, 0, draft.height - height);
      assignShapeBox(rect, { x, y, width: clamp(width, .5, draft.width - x), height: clamp(height, .5, draft.height - y) });
    }, coalesceKey);
  };

  const updateService = (next: Partial<MapServicePoint>, coalesceKey: string | null = null) => {
    if (!selection || selection.kind !== "service") return;
    commit((draft) => {
      const point = draft.servicePoints?.[selection.itemIndex];
      if (!point) return;
      Object.assign(point, next);
      if (!point.label) delete point.label;
      point.x = clamp(point.x, 0, draft.width);
      point.y = clamp(point.y, 0, draft.height);
    }, coalesceKey);
  };

  const updateAccess = (next: Partial<EventMapLayout["accessPoints"][number]>, coalesceKey: string | null = null) => {
    if (!selection || selection.kind !== "access") return;
    commit((draft) => {
      const point = draft.accessPoints[selection.itemIndex];
      Object.assign(point, next);
      point.x = clamp(point.x, 0, draft.width);
      point.y = clamp(point.y, 0, draft.height);
    }, coalesceKey);
  };

  /** The canvas is the coordinate space every element lives in, so changing it
   * rescales the whole layout rather than only the viewBox. */
  const resizeCanvas = (next: Partial<Pick<EventMapLayout, "width" | "height">>, coalesceKey: string) => {
    const width = Math.max(1, next.width ?? layout.width);
    const height = Math.max(1, next.height ?? layout.height);
    // Anchors are plan coordinates like everything else, so they ride the same
    // rescale the layout does. The draft they produced is discarded rather than
    // rescaled: it has to be inferred again from the moved anchors, and keeping
    // rectangles in the old space would put booths outside a shrunken canvas
    // and leave the preview off the source plan.
    const scaleX = width / layout.width;
    const scaleY = height / layout.height;
    if (anchors) setAnchors(anchors.map((anchor) => ({ ...anchor, x: anchor.x * scaleX, y: anchor.y * scaleY })));
    setDraftRow(null);
    const scaled = { layout: scaleEventMapLayout(layout, { width, height }), authoring: scaleMapAuthoringState(authoring, layout, { width, height }) };
    setHistory(current => pushLayoutHistory(current, scaled, coalesceKey));
    onChange(scaled.layout, scaled.authoring);
  };

  const pointIn = (element: SVGSVGElement, event: { clientX: number; clientY: number }) => {
    const bounds = element.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) * layout.width / bounds.width,
      y: (event.clientY - bounds.top) * layout.height / bounds.height,
    };
  };

  const updateShapePoints = (target: ShapeSelection, points: MapPoint[], key: string | null = null) => {
    if (!isSimplePolygon(points) || points.some(point => point.x < 0 || point.y < 0 || point.x > layout.width || point.y > layout.height)) {
      setRowErrors(["多邊形至少需要 3 個頂點，不可自交或超出畫布。"]); return false;
    }
    commit(draft => { const shape = rectFor(draft, target); if (shape) Object.assign(shape, polygonBounds(points), { points: points.map(point => ({ ...point })) }); }, key);
    setRowErrors([]); return true;
  };
  const updatePathPoints = (itemIndex: number, points: MapPoint[], key: string | null = null) => {
    if (!validPathPoints(points, layout.width, layout.height)) { setRowErrors(["動線箭頭須有 2–100 個畫布內頂點，相鄰點不可重複。"]); return; }
    commit(draft => { draft.paths![itemIndex].points = points.map(point => ({ ...point })); }, key);
    setRowErrors([]);
  };
  const startPathDrawing = () => {
    cancelPlacement(); setSelections([]); setSelectedGuideId(null); setSelectedAreaRegionId(""); setPathTool(true);
  };
  const finishPathDrawing = () => {
    if (!validPathPoints(pathDraft, layout.width, layout.height)) return;
    const itemIndex = layout.paths?.length ?? 0;
    const id = uniqueId("path", (layout.paths ?? []).map(path => path.id));
    commit(draft => { (draft.paths ??= []).push({ id, points: pathDraft.map(point => ({ ...point })) }); });
    setPathTool(false); setPathDraft([]); setSelections([{ kind: "path", itemIndex }]);
  };
  // A curve is three clicks — its start, any point on it and its end — rather
  // than many hand-placed vertices that never line up.
  // Generated vertices are kept to a tenth of a unit, so the vertex fields
  // read as numbers someone could have typed; on a tiny curve that can land
  // neighbours on the same spot, and the repeat is dropped. A curve that would
  // leave the canvas, or a circle that no longer closes cleanly, keeps the
  // clicked points rather than becoming a shape that cannot be saved.
  const replaceWithCurve = (draft: MapPoint[], curve: MapPoint[] | null, keep: number, action: string) => {
    if (!curve) { setRowErrors([`這 3 點在同一直線上，無法${action}。`]); return draft; }
    const rounded = curve.map(point => ({ x: Math.round(point.x * 10) / 10, y: Math.round(point.y * 10) / 10 }));
    if (rounded.some(point => point.x < 0 || point.y < 0 || point.x > layout.width || point.y > layout.height)) { setRowErrors([`${action}後會超出畫布，請把 3 點往畫布內移。`]); return draft; }
    const same = (a?: MapPoint, b?: MapPoint) => !!a && !!b && a.x === b.x && a.y === b.y;
    const points = rounded.filter((point, index) => !same(point, index ? rounded[index - 1] : draft[keep - 1]));
    const closed = keep === 0;
    while (closed && points.length > 1 && same(points[0], points.at(-1))) points.pop();
    if (closed && !isSimplePolygon(points)) { setRowErrors([`這 3 點太近，無法${action}；請把點分開一些。`]); return draft; }
    setRowErrors([]);
    return [...draft.slice(0, keep), ...points];
  };
  const curveLastThree = (draft: MapPoint[], maxPoints: number) => {
    const [a, b, c] = draft.slice(-3);
    return replaceWithCurve(draft, arcThroughPoints(a, b, c, maxPoints - (draft.length - 3)), draft.length - 3, "連成弧線");
  };
  const startShapeDrawing = (target?: ShapeSelection) => {
    cancelPlacement(); setSelections([]); setSelectedGuideId(null); setSelectedAreaRegionId(""); setRowErrors([]);
    setShapeTool({ kind: target?.kind === "floor" ? "floor" : target?.kind === "landmark" ? resolveMapLandmarkKind(layout.landmarks[target.itemIndex]) : shapeKind, target });
  };
  const finishShapeDrawing = () => {
    if (!shapeTool || !isSimplePolygon(shapeDraft)) { setRowErrors(["多邊形至少需要 3 個頂點，且不可自交。"]); return; }
    const target = shapeTool.target ?? (shapeTool.kind === "floor" ? { kind: "floor" as const } : { kind: "landmark" as const, itemIndex: layout.landmarks.length });
    if (shapeTool.target || shapeTool.kind === "floor") updateShapePoints(target, shapeDraft);
    else {
      const kind = shapeTool.kind;
      commit(draft => { draft.landmarks.push({ id: globalThis.crypto.randomUUID(), kind, label: defaultAreaLabel(kind), rect: { ...polygonBounds(shapeDraft), points: shapeDraft.map(point => ({ ...point })) } }); });
    }
    setShapeTool(null); setShapeDraft([]); setSelections([target]);
  };
  const startAreaDrawing = () => {
    if (!scope?.areaIds?.length) return;
    cancelPlacement();
    setSelections([]);
    setAreaId(scope.areaIds.includes(areaId) ? areaId : scope.areaIds[0]);
    setAreaTool(true);
  };
  const finishAreaDrawing = () => {
    if (!areaId || areaDraft.length < 3) return;
    const color = layout.areaRegions?.find((region) => region.areaId === areaId)?.color ?? areaColor;
    const points = areaDraft.map((point) => ({ ...point }));
    const doubleArea = points.reduce((sum, point, index) => { const next = points[(index + 1) % points.length]; return sum + point.x * next.y - next.x * point.y; }, 0);
    if (Math.abs(doubleArea) < 1) return;
    const id = globalThis.crypto.randomUUID();
    commit((draft) => { draft.areaRegions = [...(draft.areaRegions ?? []), { id, areaId, color, points }]; });
    setSelectedAreaRegionId(id);
    setAreaDraft([]);
    setAreaTool(false);
  };
  const updateAreaRegion = (patch: Partial<NonNullable<EventMapLayout["areaRegions"]>[number]>) => {
    if (!selectedAreaRegion) return;
    commit((draft) => {
      draft.areaRegions = draft.areaRegions?.map((region) => {
        if (region.id === selectedAreaRegion.id) return { ...region, ...patch };
        if (patch.color && !patch.areaId && region.areaId === selectedAreaRegion.areaId) return { ...region, color: patch.color };
        return region;
      });
    });
  };

  const activateFacility = (tool: FacilityTool) => {
    cancelPlacement();
    setSelections([]);
    setSelectedGuideId(null);
    setFacilityTool(facilityTool === tool ? null : tool);
  };

  const placeVenueBuilding = (building: VenueBuilding) => {
    changeToolGroup(null);
    setSelections([]);
    setSelectedGuideId(null);
    commit((draft) => { Object.assign(draft, applyVenueBuilding(draft, building)); });
  };

  const activateGuide = (axis: MapGuide["axis"]) => {
    cancelPlacement();
    setSelections([]);
    setSelectedGuideId(null);
    setShowGuides(true);
    setGuideTool(guideTool === axis ? null : axis);
  };

  const startGuidePlacement = (event: PointerEvent<Element>, svg: SVGSVGElement) => {
    if (!guideTool || event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    const point = pointIn(svg, event);
    svg.setPointerCapture(event.pointerId); svg.focus({ preventScroll: true });
    drag.current = { mode: "place-guide", axis: guideTool, pointerId: event.pointerId, startX: point.x, startY: point.y, clientX: event.clientX, clientY: event.clientY };
  };

  const startGuideDrag = (event: PointerEvent<SVGElement>, guide: MapGuide) => {
    const svg = svgRef.current;
    if (!svg || event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    setSelections([]); setSelectedGuideId(guide.id); setActiveSegment(null);
    svg.focus({ preventScroll: true });
    if (guide.locked) return;
    const point = pointIn(svg, event);
    svg.setPointerCapture(event.pointerId);
    drag.current = { mode: "move-guide", pointerId: event.pointerId, guide, startX: point.x, startY: point.y };
  };

  const startFacilityPlacement = (event: PointerEvent<Element>, svg: SVGSVGElement) => {
    if (!facilityTool || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const point = pointIn(svg, event);
    svg.setPointerCapture(event.pointerId);
    svg.focus({ preventScroll: true });
    drag.current = { mode: "place-facility", tool: facilityTool, pointerId: event.pointerId, startX: point.x, startY: point.y, clientX: event.clientX, clientY: event.clientY };
    setFacilityDraft(resolveFacilityPlacement(facilityTool, point, point, { x: 0, y: 0 }, layout));
  };

  const snap = (rect: MapRect, mode: "move" | "draw" | ResizeCorner, altKey: boolean, excluded: readonly Selection[] = []) => {
    // What is moving never changes during a gesture, so neither do its targets.
    snapTargets.current ??= snapTargetsOutsideSelection(layout, excluded);
    const result = snappingEnabled && !altKey ? snapRect(rect, snapTargets.current, {
      bounds: layout, mode, threshold: SNAP_THRESHOLD_PX * layoutUnitsPerPixel, manualGuides: authoring.guides,
    }) : { rect, guides: [] };
    setSnapGuides(result.guides);
    return result.rect;
  };

  /** The frame between the press and the pointer. Null until it has an extent
   * of its own: snapping must not turn a click into a small box. */
  const drawnRect = (active: { startX: number; startY: number }, point: { x: number; y: number }, altKey: boolean) => {
    const rect = rectFromDrag({ x: active.startX, y: active.startY }, point, layout);
    const minimum = 3 * layoutUnitsPerPixel;
    if (press.current.dragged && rect.width >= minimum && rect.height >= minimum) return snap(rect, "draw", altKey);
    setSnapGuides([]);
    return null;
  };

  const facilityRect = (active: FacilityDrawState, event: PointerEvent<SVGSVGElement>, point: { x: number; y: number }) => {
    const delta = { x: event.clientX - active.clientX, y: event.clientY - active.clientY };
    const rect = resolveFacilityPlacement(active.tool, { x: active.startX, y: active.startY }, point, delta, layout);
    if (!rect) { setSnapGuides([]); return null; }
    return snap(rect, Math.hypot(delta.x, delta.y) < DRAG_THRESHOLD_PX ? "move" : "draw", event.altKey);
  };

  const placeManualSlot = (rect: MapRect | null) => {
    const form = slotDrawForm;
    if (!form) return;
    if (!rect) {
      setRowErrors(["請按住並拖曳出攤位外框。"]);
      return;
    }
    const label = form.rowLabel.trim();
    const code = form.code.trim();
    const existing = layout.rows.find(({ label: rowLabel }) => rowLabel === label);
    const segment: BoothRow = {
      label,
      orientation: existing?.orientation ?? form.orientation,
      confidence: 1,
      slots: [{ code, rect }],
    };
    const draft = cloneLayout(layout);
    const placement = appendRowSegment(draft, segment);
    if (!placement.ok) {
      setRowErrors(placement.errors);
      return;
    }
    setHistory((current) => pushLayoutHistory(current, { layout: draft, authoring }, null));
    onChange(draft, authoring);
    setRowErrors([]);
    setSelections([{ kind: "slot", rowIndex: placement.rowIndex, itemIndex: placement.itemStart }]);
    const taken = new Set(draft.rows.flatMap((row) => row.slots.map((slot) => slot.code)));
    setSlotDrawForm({ ...form, rowLabel: label, code: nextSlotCode(code, taken), orientation: segment.orientation });
  };

  const startSlotDraw = (event: PointerEvent<Element>, svg: SVGSVGElement) => {
    const form = slotDrawForm;
    if (!form) return;
    if (!form.rowLabel.trim() || !form.code.trim()) {
      setRowErrors([!form.rowLabel.trim() ? "請先填寫所屬排標籤。" : "請先填寫攤位代碼。"]);
      return;
    }
    const point = pointIn(svg, event);
    event.preventDefault();
    event.stopPropagation();
    svg.setPointerCapture(event.pointerId);
    svg.focus({ preventScroll: true });
    setSelections([]);
    setRowErrors([]);
    drag.current = { mode: "draw-slot", pointerId: event.pointerId, startX: point.x, startY: point.y };
  };

  /** Any press while the row panel is open draws the next segment.
   * The label is asked for first because releasing the pointer places booths:
   * there is no second press to catch a missing one. */
  const startRowFrameDraw = (event: PointerEvent<Element>, svg: SVGSVGElement) => {
    if (!rowForm?.label.trim()) {
      setRowErrors(["請先填寫排標籤。"]);
      return;
    }
    const point = pointIn(svg, event);
    event.preventDefault();
    event.stopPropagation();
    svg.setPointerCapture(event.pointerId);
    svg.focus({ preventScroll: true });
    setSelections([]);
    setActiveSegment(null);
    setSegmentForm(null);
    setRowErrors([]);
    setSnapGuides([]);
    drag.current = { mode: "draw-row", pointerId: event.pointerId, startX: point.x, startY: point.y };
  };

  const startRowFrameResize = (event: PointerEvent<Element>, svg: SVGSVGElement, corner: ResizeCorner, frame: MapRect) => {
    const point = pointIn(svg, event);
    event.preventDefault();
    event.stopPropagation();
    svg.setPointerCapture(event.pointerId);
    svg.focus({ preventScroll: true });
    setRowErrors([]);
    setSnapGuides([]);
    drag.current = { mode: "resize-row-frame", pointerId: event.pointerId, corner, origin: frame, startX: point.x, startY: point.y };
  };

  /** Takes the run of booths around one booth as the segment to reshape, so a
   * row placed earlier can be re-framed as a whole instead of booth by booth.
   * The booths are selected too: the frame is what the handles grab, and the
   * highlight is what says which booths it will re-cut. */
  const activateSegment = (rowIndex: number, itemIndex: number) => {
    const row = layout.rows[rowIndex];
    if (!row) return;
    const { items, orientation } = contiguousSegment(row.slots.map(({ rect }) => rect), itemIndex);
    if (!items.length) return;
    setActiveSegment({ rowIndex, items, orientation });
    setSegmentForm(null);
    setSelections(items.map((item) => ({ kind: "slot", rowIndex, itemIndex: item })));
    setRowErrors([]);
  };

  /** Renumbering is a second, explicit step. Grabbing a segment is how its
   * frame is corrected, which leaves every code alone; reading the codes into
   * a form that can rewrite them is asked for, not offered on every click. */
  const openSegmentForm = (segment: ActiveSegment) => {
    const row = layout.rows[segment.rowIndex];
    if (!row) return;
    setSegmentForm(segmentNaming(segment.items.map(item => row.slots[item]), segment.orientation, row.label));
    setRowErrors([]);
  };

  /** Divides the frame again and moves the segment's booths onto the new
   * pieces. Codes stay where they are: reshaping a segment says where its booths
   * sit, never what they are called. */
  const recutSegment = (segment: ActiveSegment, frame: MapRect, orientation: MapOrientation, coalesceKey: string | null) => {
    const rects = segmentSlotRects(frame, orientation, segment.items.length, layout);
    if (!rects.length) return;
    commit((draft) => segment.items.forEach((item, position) => {
      const slot = draft.rows[segment.rowIndex]?.slots[item];
      if (slot) slot.rect = rects[position];
    }), coalesceKey);
    setActiveSegment({ ...segment, orientation });
  };

  const updateSegmentFrame = (patch: Partial<MapRect>, key: string) => {
    if (!activeSegment || !activeSegmentFrame) return;
    recutSegment(activeSegment, editSegmentFrame(activeSegmentFrame, patch, layout), activeSegment.orientation, `field:segment:${key}`);
  };

  const applySegmentForm = () => {
    if (!activeSegment || !segmentForm || !activeSegmentFrame) return;
    const result = replaceSegment(layout, activeSegment.rowIndex, activeSegment.items, activeSegmentFrame, segmentForm);
    if (!result.ok) { setRowErrors(result.errors); return; }
    setHistory(current => pushLayoutHistory(current, { layout: result.layout, authoring }));
    onChange(result.layout, authoring);
    setActiveSegment({ rowIndex: activeSegment.rowIndex, items: result.items, orientation: segmentForm.orientation });
    setSelections(result.items.map(itemIndex => ({ kind: "slot", rowIndex: activeSegment.rowIndex, itemIndex })));
    setRowErrors([]);
  };

  /** Capture before an element sees the press, so panning cannot start a move,
   * resize or placement even when the pointer starts on a booth or handle. */
  const startPan = (event: PointerEvent<HTMLDivElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    press.current = { x: event.clientX, y: event.clientY, dragged: false };
    snapTargets.current = null;
    if (!viewRef.current || (event.button !== 1 && !(event.button === 0 && spaceHeldRef.current))) return;
    event.preventDefault(); event.stopPropagation();
    svg.setPointerCapture(event.pointerId);
    svg.focus({ preventScroll: true });
    drag.current = { mode: "pan", pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, view: viewRef.current };
    setPanning(true);
    setFacilityDraft(null); setGuidePreview(null); setSnapGuides([]);
  };

  /** Shift adds to or removes from the set; pressing a member of an existing
   * multi-selection drags the whole group, which is what makes a batch move
   * possible at all; anything else selects only what was pressed. A Shift-click
   * ends there rather than starting a drag, so building a set cannot nudge it. */
  const startDrag = (event: PointerEvent<SVGElement>, target: Selection) => {
    const svg = svgRef.current;
    if (!svg || event.button !== 0) return;
    if (guideTool) { startGuidePlacement(event, svg); return; }
    if (facilityTool) { startFacilityPlacement(event, svg); return; }
    if (slotDrawForm) {
      startSlotDraw(event, svg);
      return;
    }
    // The row tool always draws, whatever the press lands on: the next column
    // usually starts right on the edge of the one before it.
    if (rowForm && !anchors) { startRowFrameDraw(event, svg); return; }
    const next = event.shiftKey ? toggleSelection(selections, target)
      : selections.some((item) => selectionKey(item) === selectionKey(target)) ? selections
        : [target];
    event.preventDefault();
    event.stopPropagation();
    setSelections(next);
    setSelectedGuideId(null);
    if (event.shiftKey) return;
    const resolved = resolveSelectionBoxes(layout, next);
    if (!resolved.boxes.length) return;
    const point = pointIn(svg, event);
    svg.setPointerCapture(event.pointerId);
    svg.focus({ preventScroll: true });
    setSnapGuides([]);
    drag.current = { mode: "move", pressed: target, pointerId: event.pointerId, historyKey: `drag:${event.pointerId}:move:${selectionSetKey(next)}`, selections: resolved.selections, boxes: resolved.boxes, startX: point.x, startY: point.y };
  };

  const startResize = (event: PointerEvent<Element>, svg: SVGSVGElement, corner: ResizeCorner) => {
    const resolved = resolveSelectionBoxes(layout, selections);
    if (!resolved.boxes.length) return;
    const point = pointIn(svg, event);
    event.preventDefault();
    event.stopPropagation();
    svg.setPointerCapture(event.pointerId);
    svg.focus({ preventScroll: true });
    setSnapGuides([]);
    drag.current = { mode: "resize", pointerId: event.pointerId, historyKey: `drag:${event.pointerId}:resize:${selectionSetKey(selections)}`, selections: resolved.selections, boxes: resolved.boxes, originBounds: boundingBox(resolved.boxes), corner, startX: point.x, startY: point.y };
  };

  /** Handles are drawn only while no tool is active, around the segment being
   * adjusted or whatever is selected. A segment is cut again as a whole. */
  const handleResizePointerDown = (event: PointerEvent<SVGGElement>, corner: ResizeCorner) => {
    const svg = svgRef.current;
    if (!svg || event.button !== 0) return;
    if (activeSegment && activeSegmentFrame) startRowFrameResize(event, svg, corner, activeSegmentFrame);
    else startResize(event, svg, corner);
  };

  /** Pressing blank paper starts a rubber band. Shift keeps what is already
   * selected, so a band can extend a set built by clicking. */
  const startBand = (event: PointerEvent<HTMLDivElement>) => {
    const svg = svgRef.current;
    if (!svg || event.button !== 0 || (event.target !== svg && event.target !== event.currentTarget)) return;
    if (guideTool) { startGuidePlacement(event, svg); return; }
    if (facilityTool) { startFacilityPlacement(event, svg); return; }
    if (slotDrawForm) { startSlotDraw(event, svg); return; }
    const point = pointIn(svg, event);
    if (rowForm && anchors) {
      if (point.x < 0 || point.y < 0 || point.x > layout.width || point.y > layout.height) return;
      changeAnchors([...anchors, { index: (anchors.at(-1)?.index ?? 0) + 1, x: Math.round(point.x), y: Math.round(point.y) }]);
      setRowErrors([]);
      return;
    }
    if (rowForm) { startRowFrameDraw(event, svg); return; }
    if (areaTool || pathTool || shapeTool) return;
    event.preventDefault();
    svg.setPointerCapture(event.pointerId);
    svg.focus({ preventScroll: true });
    setBand(null);
    drag.current = { mode: "band", pointerId: event.pointerId, startX: point.x, startY: point.y, additive: event.shiftKey, base: selections };
  };

  const moveDrag = (event: PointerEvent<SVGSVGElement>) => {
    const active = drag.current;
    if (active?.mode === "pan") {
      if (active.pointerId === event.pointerId) showView({ ...active.view, x: active.view.x + event.clientX - active.clientX, y: active.view.y + event.clientY - active.clientY });
      return;
    }
    const point = pointIn(event.currentTarget, event);
    if (!active) {
      if (guideTool) setGuidePreview({ id: "preview", axis: guideTool, position: clamp(guideTool === "x" ? point.x : point.y, 0, guideTool === "x" ? layout.width : layout.height), locked: false });
      if (facilityTool) setFacilityDraft(resolveFacilityPlacement(facilityTool, point, point, { x: 0, y: 0 }, layout));
      return;
    }
    if (active.pointerId !== event.pointerId) return;
    if (active.mode === "place-guide") return;
    if (active.mode === "place-facility") {
      setFacilityDraft(facilityRect(active, event, point));
      return;
    }
    if (!press.current.dragged) {
      if (Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) < DRAG_THRESHOLD_PX) return;
      press.current.dragged = true;
    }
    if (active.mode === "path-vertex") {
      const path = layout.paths?.[active.itemIndex];
      if (path) updatePathPoints(active.itemIndex, path.points.map((vertex, i) => i === active.vertex ? { x: clamp(point.x, 0, layout.width), y: clamp(point.y, 0, layout.height) } : vertex), `drag:${event.pointerId}:path:${active.itemIndex}:vertex:${active.vertex}`);
      return;
    }
    if (active.mode === "shape-vertex") {
      const shape = rectFor(layout, active.target) as MapShape | undefined;
      if (shape?.points) updateShapePoints(active.target, shape.points.map((vertex, i) => i === active.vertex ? { x: clamp(point.x, 0, layout.width), y: clamp(point.y, 0, layout.height) } : vertex), `drag:${event.pointerId}:vertex:${active.vertex}`);
      return;
    }
    if (active.mode === "move-guide") {
      const delta = active.guide.axis === "x" ? point.x - active.startX : point.y - active.startY;
      setGuidePreview({ ...active.guide, position: clamp(active.guide.position + delta, 0, active.guide.axis === "x" ? layout.width : layout.height) });
      return;
    }
    if (active.mode === "band") {
      setBand({ x: Math.min(active.startX, point.x), y: Math.min(active.startY, point.y), width: Math.abs(point.x - active.startX), height: Math.abs(point.y - active.startY) });
      return;
    }
    if (active.mode === "draw-slot") {
      setSlotDraftRect(drawnRect(active, point, event.altKey));
      return;
    }
    if (active.mode === "draw-row") {
      setRowFrame(drawnRect(active, point, event.altKey));
      return;
    }
    if (active.mode === "resize-row-frame") {
      if (!activeSegment) return;
      const resized = resizeRectFromCorner(active.origin, active.corner, point.x - active.startX, point.y - active.startY, layout);
      const frame = snap(resized, active.corner, event.altKey, activeSegment.items.map(itemIndex => ({ kind: "slot", rowIndex: activeSegment.rowIndex, itemIndex })));
      recutSegment(activeSegment, frame, activeSegment.orientation, `drag:${event.pointerId}:segment:${activeSegment.rowIndex}:${activeSegment.items[0]}`);
      return;
    }
    const dx = point.x - active.startX;
    const dy = point.y - active.startY;
    // One rectangle keeps its snapping; a group is mapped from the bounding box
    // it started with into the resized one, so the spacing inside it survives.
    const lone = active.selections.length === 1 ? active.selections[0] : null;
    if (active.mode === "resize") {
      const resized = lone ? resizeRectFromCorner(active.originBounds, active.corner, dx, dy, layout)
        : resizeRectUniformly(active.originBounds, active.corner, dx, dy, layout);
      const snapped = lone ? snap(resized, active.corner, event.altKey, active.selections) : resized;
      commit(draft => applySelectionBoxes(draft, active.selections, scaleBoxesIntoBox(active.boxes, active.originBounds, snapped, draft)), active.historyKey);
      return;
    }
    const moved = translateBoxesWithin(active.boxes, dx, dy, layout);
    const bounds = boundingBox(moved);
    const snapped = snap(bounds, "move", event.altKey, active.selections);
    const boxes = translateBoxesWithin(moved, snapped.x - bounds.x, snapped.y - bounds.y, layout);
    commit(draft => applySelectionBoxes(draft, active.selections, boxes), active.historyKey);
  };

  const endDrag = (event: PointerEvent<SVGSVGElement>) => {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    drag.current = null;
    if (active.mode === "pan") {
      setPanning(false);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      return;
    }
    // Pressing a member of a set holds the set in case it is dragged; a plain
    // click still means that one element, except in a segment being adjusted.
    if (active.mode === "move" && !press.current.dragged && !activeSegmentFrame && event.type !== "pointercancel") setSelections([active.pressed]);
    if (active.mode === "place-guide") {
      setGuidePreview(null);
      if (event.type !== "pointercancel" && Math.hypot(event.clientX - active.clientX, event.clientY - active.clientY) < DRAG_THRESHOLD_PX && authoring.guides.length < MAX_MAP_GUIDES) {
        const id = uniqueId("guide", authoring.guides.map(guide => guide.id));
        const guide: MapGuide = { id, axis: active.axis, position: clamp(active.axis === "x" ? active.startX : active.startY, 0, active.axis === "x" ? layout.width : layout.height), locked: false };
        commitAuthoring({ guides: [...authoring.guides, guide] });
        setSelectedGuideId(id); setGuideTool(null);
      }
    }
    if (active.mode === "move-guide") {
      setGuidePreview(null);
      if (event.type !== "pointercancel" && press.current.dragged) {
        const point = pointIn(event.currentTarget, event);
        const delta = active.guide.axis === "x" ? point.x - active.startX : point.y - active.startY;
        const position = clamp(active.guide.position + delta, 0, active.guide.axis === "x" ? layout.width : layout.height);
        if (position !== active.guide.position) updateGuide(active.guide, { position });
      }
    }
    if (active.mode === "place-facility") {
      setFacilityDraft(null);
      const rect = event.type === "pointercancel" ? null : facilityRect(active, event, pointIn(event.currentTarget, event));
      if (rect) placeFacility(active.tool, rect);
    }
    if (active.mode === "band") {
      // A band nobody dragged is a click on blank paper, which clears instead.
      const kept = active.additive ? active.base : [];
      setSelections(band ? mergeSelections(kept, selectionsWithinBox(layout, band)) : kept);
      setBand(null);
    }
    if (active.mode === "draw-slot") {
      setSlotDraftRect(null);
      if (event.type !== "pointercancel") placeManualSlot(drawnRect(active, pointIn(event.currentTarget, event), event.altKey));
    }
    if (active.mode === "draw-row") {
      setRowFrame(null);
      if (event.type !== "pointercancel") {
        const rect = drawnRect(active, pointIn(event.currentTarget, event), event.altKey);
        if (rect) placeDrawnSegment(rect);
        else setRowErrors(["請按住並拖曳出排段外框。"]);
      }
    }
    // Without sealing, dragging the same element twice with one pointer would
    // reuse the key and collapse both gestures into a single undo step.
    setHistory(sealLayoutHistory);
    setSnapGuides([]);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  /** Arrow keys nudge the whole selection through the same shared-delta path a
   * drag uses, so a group keeps its internal spacing at the canvas edge. */
  const moveSelection = (dx: number, dy: number) => {
    const resolved = resolveSelectionBoxes(layout, selections);
    if (!resolved.boxes.length) return;
    const boxes = translateBoxesWithin(resolved.boxes, dx, dy, layout);
    commit((draft) => applySelectionBoxes(draft, resolved.selections, boxes), `nudge:${selectionSetKey(selections)}:${dx},${dy}`);
  };

  const previewSegmentEdges = () => {
    if (!sharedEdges.ok) return;
    setSharedEdgeDraft({ layout, selectionKey: selectionSetKey(selections), top: String(sharedEdges.top), bottom: String(sharedEdges.bottom) });
    setRowErrors([]);
  };

  /** Only confirmation writes geometry, as one history step for every column. */
  const applySharedSegmentEdges = () => {
    if (!sharedEdgePreview?.ok) return;
    commit((draft) => applySelectionBoxes(draft, selections, sharedEdgePreview.boxes), null);
    setSharedEdgeDraft(null);
    setRowErrors([]);
  };

  const alignSelection = (edge: AlignEdge) => {
    const resolved = resolveSelectionBoxes(layout, selections);
    if (resolved.boxes.length < 2) return;
    const boxes = alignBoxesToEdge(resolved.boxes, edge, layout);
    commit((draft) => applySelectionBoxes(draft, resolved.selections, boxes), `align:${selectionSetKey(selections)}:${edge}`);
  };

  /** Turns a run of booths into the one booth a double stand actually is. The
   * merged booth is left selected, because its code is the thing most likely to
   * need a look — and the inspector's code field is right there. */
  const mergeSelectedSlots = () => {
    if (!slotMerge.ok) { setRowErrors(slotMerge.errors); return; }
    const { plan } = slotMerge;
    commit((draft) => applySlotMerge(draft, plan));
    setRowErrors([]);
    setActiveSegment(null);
    setSelections([{ kind: "slot", rowIndex: plan.rowIndex, itemIndex: plan.itemIndex }]);
  };

  const autoArrangeSelection = () => {
    const resolved = resolveSelectionBoxes(layout, selections);
    if (resolved.boxes.length < 2) return;
    const boxes = autoArrangeBoxes(resolved.boxes, layout);
    commit((draft) => applySelectionBoxes(draft, resolved.selections, boxes), `arrange:${selectionSetKey(selections)}`);
  };

  /** One press copies: the selected booths become another row flush alongside
   * the ones they were copied from, and the copy lands selected, so it is put
   * in its real place by dragging it there. Holding the booths in a clipboard
   * first, then asking for a position as two numbers, made the contributor work
   * out coordinates for something they were about to drag anyway. */
  const startRowCopies = () => {
    if (!copySource) return;
    const sequence = ROW_LABEL_SEQUENCES.branches.includes(copySource.label) ? "branches" : "alphabet";
    const names = ROW_LABEL_SEQUENCES[sequence];
    setCopyDraft({ base: layout, selection: selectionSetKey(selections), count: "3", gap: "0", direction: copySource.orientation === "vertical" ? "right" : "down", sequence, start: names[names.indexOf(copySource.label) + 1] ?? names[0], custom: "" });
  };
  const copySelectedSlots = () => {
    if (!copyPreview?.ok) return;
    const firstRow = layout.rows.length;
    commit(draft => { draft.rows.push(...copyPreview.rows); });
    setCopyDraft(null); setActiveSegment(null); setSegmentForm(null);
    setSelections(copyPreview.rows.flatMap((row, offset) => row.slots.map((_, itemIndex) => ({ kind: "slot" as const, rowIndex: firstRow + offset, itemIndex }))));
  };

  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (selectedGuide && (event.key === "Delete" || event.key === "Backspace")) {
      event.preventDefault(); deleteGuide(); return;
    }
    if (!selections.length) return;
    // Delete belongs on the canvas, where the selection already is: the panel's
    // remove button is a whole pointer trip away from the booth just drawn.
    // Backspace does the same, and is stopped from walking the browser back.
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      removeSelection();
      return;
    }
    const direction = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as const)[event.key];
    if (!direction) return;
    event.preventDefault();
    const step = preferences.nudge * (event.shiftKey ? 10 : 1);
    moveSelection(direction[0] * step, direction[1] * step);
  };

  /** The counterpart of the seal in `endDrag`. Auto-repeat fires keydown
   * without keyup, so a held arrow stays one step; releasing the key ends the
   * run, without which a later nudge in the same direction would reuse the key
   * and replace the earlier run's step instead of adding its own. */
  const handleKeyUp = (event: KeyboardEvent<SVGSVGElement>) => {
    if (!event.key.startsWith("Arrow")) return;
    setHistory(sealLayoutHistory);
  };

  const uniqueId = (prefix: string, values: readonly string[]) => {
    let suffix = values.length + 1;
    while (values.includes(`${prefix}-${suffix}`)) suffix += 1;
    return `${prefix}-${suffix}`;
  };

  /** Places a finished row and selects it, whether it was drawn, described by
   * hand or inferred from anchors. Reusing a label appends another segment to
   * that logical row, which is how a gangway or facing column stays one A/B row.
   * One placement is one history step, so undo takes back a whole segment. */
  const commitRow = (row: BoothRow) => {
    const draft = cloneLayout(layout);
    const placement = appendRowSegment(draft, row);
    if (!placement.ok) { setRowErrors(placement.errors); return null; }
    setHistory((current) => pushLayoutHistory(current, { layout: draft, authoring }, null));
    onChange(draft, authoring);
    setRowErrors([]);
    setSelections(row.slots.map((slot, offset) => ({ kind: "slot", rowIndex: placement.rowIndex, itemIndex: placement.itemStart + offset })));
    return draft;
  };

  /** The advanced paths finish with the panel: describing a row by coordinates
   * or marking anchors is a one-off, unlike drawing segment after segment. */
  const placeRow = (row: BoothRow) => {
    if (!commitRow(row)) return;
    setRowForm(null);
    setAnchors(null);
    setDraftRow(null);
    setRowFrame(null);
    setActiveSegment(null);
  };

  /** Releasing the pointer places the segment. There is no confirm step: the
   * drawing already said everything the booths need, and what would be reviewed
   * is on the canvas either way. Anything wrong about it is one undo away,
   * which also gives the numbers back.
   *
   * The panel then carries on: label, prefix, padding and direction stay, and
   * both numbers move on by the count just placed, because the next segment of a
   * row normally continues its numbering where this one stopped. */
  const placeDrawnSegment = (frame: MapRect) => {
    if (!rowForm) return;
    const { orientation, numberingStart } = frameDirection(rowForm, frame);
    const count = rowSlotCount(rowForm);
    if (!Number.isInteger(count) || count < 1) { setRowErrors(["結束編號必須大於或等於起始編號。"]); return; }
    const result = generateRowSlotsFromRect({ ...rowFrameDefinitionFrom(rowForm, frame), orientation, numberingStart }, layout);
    if (!result.ok) { setRowErrors(result.errors); return; }
    const placed = commitRow(result.row);
    if (!placed) return;
    const next = {
      ...rowForm,
      orientation,
      numberingStart,
      startNumber: String(Number(rowForm.startNumber) + count),
      endNumber: String(Number(rowForm.endNumber) + count),
    };
    drawnForms.current.set(placed, { before: rowForm, after: next });
    setRowForm(next);
  };

  const createRow = () => {
    if (!rowForm) return;
    const result = generateRowSlots(rowDefinitionFrom(rowForm), layout);
    if (!result.ok) { setRowErrors(result.errors); return; }
    placeRow(result.row);
  };

  /** Turns the marked anchors into a draft row. The draft is held outside the
   * layout so every booth has to be looked at before any of them is placed. */
  const inferDraftRow = () => {
    if (!rowForm || !anchors) return;
    const inferred = inferRowFromAnchors(anchors);
    if (!inferred.ok) { setRowErrors(inferred.errors); return; }
    const { start, end, slotCount, startNumber } = inferred.inference;
    const result = generateRowSlots({ ...rowDefinitionFrom(rowForm), start, end, slotCount, startNumber }, layout);
    if (!result.ok) { setRowErrors(result.errors); return; }
    setRowErrors([]);
    // Every inferred booth starts unconfirmed. Interpolation invents the
    // booths between the anchors, so some of them may not exist on the plan at
    // all; defaulting them to kept would make the confirmation step a no-op and
    // let a booth nobody looked at reach a submission after one press.
    setDraftRow({ slots: result.row.slots, keep: result.row.slots.map(() => false) });
  };

  const placeDraftRow = () => {
    if (!rowForm || !draftRow) return;
    const slots = confirmedDraftSlots(draftRow);
    if (!slots.length) { setRowErrors(["至少要保留一格。"]); return; }
    const label = rowForm.label.trim();
    if (!label) { setRowErrors(["排標籤不可留空。"]); return; }
    placeRow({ label, orientation: rowOrientationFromEndpoints(slots[0].rect, slots[slots.length - 1].rect), confidence: 1, slots });
  };

  const removeRow = (rowIndex: number) => {
    commit((draft) => draft.rows.splice(rowIndex, 1));
    setSelections([]);
  };

  const updateRow = (rowIndex: number, next: Partial<Pick<BoothRow, "label" | "orientation" | "labelSide">>, coalesceKey: string | null = null) => {
    commit((draft) => {
      Object.assign(draft.rows[rowIndex], next);
      if (Object.hasOwn(next, "labelSide") && next.labelSide === undefined) delete draft.rows[rowIndex].labelSide;
    }, coalesceKey);
  };

  const placeFacility = (tool: FacilityTool, rect: MapRect) => {
    if (tool === "pillar") {
      const itemIndex = layout.pillars.length;
      const id = uniqueId("pillar", layout.pillars.map(({ id }) => id));
      commit((draft) => draft.pillars.push({ id, ...rect }));
      setSelections([{ kind: "pillar", itemIndex }]);
    } else if (tool === "access") {
      const itemIndex = layout.accessPoints.length;
      const kind = accessKind;
      const id = uniqueId(kind, layout.accessPoints.map(({ id }) => id));
      commit((draft) => draft.accessPoints.push({ id, kind, direction: "north", x: rect.x, y: rect.y, label: ACCESS_DEFAULT_LABELS[kind] }));
      setSelections([{ kind: "access", itemIndex }]);
    } else if (tool === "service") {
      const itemIndex = layout.servicePoints?.length ?? 0;
      // A neutral prefix: the type can change later, and an id named after the
      // old type would then contradict it.
      const id = uniqueId("service", (layout.servicePoints ?? []).map(({ id }) => id));
      const kind = serviceKind;
      commit((draft) => { (draft.servicePoints ??= []).push({ id, kind, x: rect.x, y: rect.y }); });
      setSelections([{ kind: "service", itemIndex }]);
    } else if (tool === "space-mark") {
      const itemIndex = layout.spaceMarks?.length ?? 0;
      const id = uniqueId("space", (layout.spaceMarks ?? []).map(mark => mark.id));
      commit(draft => { (draft.spaceMarks ??= []).push({ id, kind: spaceMarkKind, rect }); });
      setSelections([{ kind: "space-mark", itemIndex }]);
    } else if (tool === "note") {
      const itemIndex = layout.notes?.length ?? 0;
      const id = uniqueId("note", (layout.notes ?? []).map(note => note.id));
      commit(draft => { (draft.notes ??= []).push({ id, text: "文字註記", rect }); });
      setSelections([{ kind: "note", itemIndex }]);
    } else {
      const itemIndex = layout.landmarks.length;
      const id = uniqueId("landmark", layout.landmarks.map(({ id }) => id));
      commit((draft) => draft.landmarks.push({ id, kind: tool, label: defaultAreaLabel(tool), rect }));
      setSelections([{ kind: "landmark", itemIndex }]);
    }
    setFacilityTool(null);
  };

  const removeSelection = () => {
    const removable = selections.filter((item) => item.kind !== "floor");
    if (!removable.length) return;
    commit((draft) => removeSelectionsFrom(draft, removable));
    setSelections([]);
  };

  const selectedKeys = new Set(selections.map(selectionKey));
  // Submission refuses overlapping booths by count alone, which leaves the
  // maintainer hunting for them. Same check, drawn where they are moved.
  const overlaps = useMemo(() => overlappingSlotCodes(layout), [layout]);
  const overlapping = useMemo(() => new Set(overlaps), [overlaps]);
  const annotationConflicts = useMemo(() => annotationBoothConflicts(layout.notes ?? [], layout.paths ?? [], layout.rows.flatMap(row => row.slots)), [layout]);
  const selectionBoxes = resolveSelectionBoxes(layout, selections).boxes;
  const copyableSlots = slotSelections(selections).length;
  // Asked on every render rather than on the press, because the answer is what
  // the merge button's own state and the line under it are.
  const slotMerge = planSlotMerge(layout, selections);
  const sharedEdges = planSelectedSegmentEdges(layout, selections);
  const sharedEdgePreview = sharedEdgeDraft ? planSelectedSegmentEdges(layout, selections, {
    top: sharedEdgeDraft.top.trim() ? Number(sharedEdgeDraft.top) : NaN,
    bottom: sharedEdgeDraft.bottom.trim() ? Number(sharedEdgeDraft.bottom) : NaN,
  }) : null;
  const rectSelection = selection && !isPointSelection(selection) ? selection : undefined;
  const selectedRect = rectSelection ? rectFor(layout, rectSelection) : undefined;
  const selectedAccess = selection?.kind === "access" ? layout.accessPoints[selection.itemIndex] : undefined;
  const selectedService = selection?.kind === "service" ? layout.servicePoints?.[selection.itemIndex] : undefined;
  const selectedPoint = selectedAccess ?? selectedService;
  const updatePoint = (next: { x?: number; y?: number }, coalesceKey: string) => selectedAccess ? updateAccess(next, coalesceKey) : updateService(next, coalesceKey);
  const selectedSlotSelection = selection?.kind === "slot" ? selection : undefined;
  const selectedSlot = selection?.kind === "slot" ? layout.rows[selection.rowIndex]?.slots[selection.itemIndex] : undefined;
  const selectedPillarSelection = selection?.kind === "pillar" ? selection : undefined;
  const selectedPillar = selection?.kind === "pillar" ? layout.pillars[selection.itemIndex] : undefined;
  const selectedLandmarkSelection = selection?.kind === "landmark" ? selection : undefined;
  const selectedLandmark = selection?.kind === "landmark" ? layout.landmarks[selection.itemIndex] : undefined;
  const selectedLandmarkKind = selectedLandmark ? resolveMapLandmarkKind(selectedLandmark) : undefined;
  const selectedSpaceMark = selection?.kind === "space-mark" ? layout.spaceMarks?.[selection.itemIndex] : undefined;
  const selectedNote = selection?.kind === "note" ? layout.notes?.[selection.itemIndex] : undefined;
  const selectedPath = selection?.kind === "path" ? layout.paths?.[selection.itemIndex] : undefined;
  // Badge names zoom with their badges at 9 layout units, but never drop below
  // the reader map's 11px floor; a larger name moves down to clear the badge.
  const badgeNamePx = Math.max(9, 11 * layoutUnitsPerPixel);
  const badgeNameOffset = 18.6 + badgeNamePx * .6;
  const resizeKnobHalfSize = 4 * layoutUnitsPerPixel;
  const activeKey = selection ? selectionKey(selection) : "";
  // Handles frame the whole selection, so one corner resizes the group.
  // A drawing tool has none: every press belongs to the drawing.
  const handleBounds = rowForm || placementTool ? undefined : activeSegmentFrame ?? (selections.length > 1 ? boundingBox(selectionBoxes) : selectedRect);
  const canUndo = canUndoLayoutHistory(history);
  const canRedo = canRedoLayoutHistory(history);
  const elementOptions: { key: string; label: string; selection: Selection }[] = [
    { key: "floor", label: "場館外框", selection: { kind: "floor" } },
    ...layout.rows.flatMap((row, rowIndex) => row.slots.map((slot, itemIndex) => ({ key: `slot:${rowIndex}:${itemIndex}`, label: `攤位 ${slot.code}`, selection: { kind: "slot", rowIndex, itemIndex } as Selection }))),
    ...layout.pillars.map((pillar, itemIndex) => ({ key: `pillar:${itemIndex}`, label: `柱子 ${pillar.id}`, selection: { kind: "pillar", itemIndex } as Selection })),
    ...layout.accessPoints.map((point, itemIndex) => ({ key: `access:${itemIndex}`, label: `出入口 ${point.label}`, selection: { kind: "access", itemIndex } as Selection })),
    ...(layout.servicePoints ?? []).map((point, itemIndex) => ({ key: `service:${itemIndex}`, label: `服務設施 ${point.label || MAP_FACILITY_TYPE_LABELS[point.kind]}`, selection: { kind: "service", itemIndex } as Selection })),
    ...layout.landmarks.map((landmark, itemIndex) => ({ key: `landmark:${itemIndex}`, label: `區域 ${landmark.label || (landmark.kind === "blocked" ? `${PLACEMENT_LABELS.blocked} ${itemIndex + 1}` : landmark.id)}`, selection: { kind: "landmark", itemIndex } as Selection })),
    ...(layout.spaceMarks ?? []).map((mark, itemIndex) => ({ key: `space-mark:${itemIndex}`, label: `${MAP_SPACE_MARK_LABELS[mark.kind]} ${itemIndex + 1}`, selection: { kind: "space-mark", itemIndex } as Selection })),
    ...(layout.notes ?? []).map((note, itemIndex) => ({ key: `note:${itemIndex}`, label: `文字註記 ${note.text}`, selection: { kind: "note", itemIndex } as Selection })),
    ...(layout.paths ?? []).map((_, itemIndex) => ({ key: `path:${itemIndex}`, label: `動線箭頭 ${itemIndex + 1}`, selection: { kind: "path", itemIndex } as Selection })),
  ];

  const focusSelection = (nextSelection: Selection) => {
    const position = boxFor(layout, nextSelection);
    if (viewRef.current && position) showView(centerMapView(viewRef.current, { x: position.x + position.width / 2, y: position.y + position.height / 2 }, canvasSize()));
  };

  /** Moves the map only when the element is not already in view. */
  const revealSelection = (nextSelection: Selection) => {
    const view = viewRef.current, position = boxFor(layout, nextSelection), canvas = canvasSize();
    if (!view || !position) return;
    const left = view.x + position.x * view.scale, top = view.y + position.y * view.scale;
    if (left < 0 || top < 0 || left + position.width * view.scale > canvas.width || top + position.height * view.scale > canvas.height) focusSelection(nextSelection);
  };

  const focusSlotCode = (code: string) => {
    const match = findFocusSelection(layout, { kind: "slot", ref: code, nonce: 0 });
    if (!match) return;
    cancelPlacement(); setSelectedGuideId(null); setActiveSegment(null); setSegmentForm(null);
    setSelections([match]);
    revealSelection(match);
  };

  // Moves to what the request named. Keyed on the nonce alone: re-running on
  // every layout change would drag the map back while the contributor is
  // still editing. Nothing here sets state, so the selection is not fought over.
  useEffect(() => {
    if (focusMatch) focusSelection(focusMatch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusNonce]);

  const zoomTo = (nextZoom: number, at: MapPoint) => {
    if (viewRef.current) showView(zoomMapView(viewRef.current, clamp(nextZoom, MIN_EDITOR_ZOOM, MAX_EDITOR_ZOOM) * fitScale, at));
  };
  /** The buttons go to the next multiple of the step, around the middle. */
  const stepZoom = (direction: 1 | -1) => {
    const steps = zoom / EDITOR_ZOOM_STEP, canvas = canvasSize();
    zoomTo((direction > 0 ? Math.floor(steps + .01) + 1 : Math.ceil(steps - .01) - 1) * EDITOR_ZOOM_STEP, { x: canvas.width / 2, y: canvas.height / 2 });
  };

  const wheelZoom = useEffectEvent((event: WheelEvent) => {
    if (!event.deltaY) return;
    event.preventDefault();
    const viewport = viewportRef.current;
    if (drag.current || !viewport || !viewRef.current) return;
    const box = viewport.getBoundingClientRect();
    zoomTo(viewRef.current.scale / fitScale * wheelZoomFactor(event), { x: event.clientX - box.left, y: event.clientY - box.top });
  });
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const onWheel = (event: WheelEvent) => wheelZoom(event);
    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", onWheel);
  }, []);

  const selectElement = (key: string) => {
    const option = elementOptions.find((item) => item.key === key);
    setSelections(option ? [option.selection] : []);
    setSelectedGuideId(null);
    setActiveSegment(null); setSegmentForm(null);
    if (option) revealSelection(option.selection);
  };

  /** Any change to a generation field discards the draft it produced. Keeping
   * it would let the contributor correct the prefix or the booth size, see the
   * form say one thing, and place the codes and rectangles of the other. */
  const changeRowForm = (next: RowFormState) => {
    setRowForm(next);
    setDraftRow(null);
  };

  /** Moving, adding or removing an anchor moves the fitted line, so the draft
   * it produced no longer describes what the panel is showing. */
  const changeAnchors = (next: RowAnchor[]) => {
    setAnchors(next);
    setDraftRow(null);
  };

  /** Leaving the row panel ends anchor marking with it. Otherwise the canvas
   * would keep turning blank-paper presses into anchors with no visible
   * controls, and rubber-band selection would stay unavailable. */
  const toggleRowForm = () => {
    const next = rowForm ? null : blankRowForm(layout);
    closeMenus();
    cancelPlacement();
    setToolGroup(null);
    setSelections([]);
    setSelectedGuideId(null);
    setRowForm(next);
    if (next) setSidebarOpen(true);
  };

  /** These fields describe the next placement. Existing segments have their
   * own explicitly applied numbering fields, so columns remain independent. */
  const changeRowOrientation = (form: RowFormState, orientation: MapOrientation) => {
    changeRowForm({ ...form, orientation, numberingStart: defaultNumberingStart(orientation), directionChosen: true });
  };

  const changeRowNumbering = (form: RowFormState, numberingStart: RowNumberingStart) => {
    changeRowForm({ ...form, numberingStart, directionChosen: true });
  };

  const toggleSlotDrawForm = () => {
    const rowLabel = selection?.kind === "slot" ? layout.rows[selection.rowIndex]?.label ?? "" : layout.rows.at(-1)?.label ?? "";
    const next: SlotDrawFormState | null = slotDrawForm ? null : { rowLabel, code: initialSlotCode(layout, rowLabel), orientation: "vertical" };
    closeMenus();
    cancelPlacement();
    setToolGroup(null);
    setSelections([]);
    setSelectedGuideId(null);
    setSlotDrawForm(next);
    if (next) setSidebarOpen(true);
  };

  const clearInspectorToRoster = () => {
    closeMenus();
    cancelPlacement();
    setSelections([]);
    setSelectedGuideId(null);
    setSelectedAreaRegionId("");
    setCopyDraft(null);
    setSharedEdgeDraft(null);
    setToolGroup(null);
  };

  useEffect(() => {
    const onPointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target as Node | null;
      if (facilityMenuRef.current?.open && target && !facilityMenuRef.current.contains(target)) facilityMenuRef.current.open = false;
      if (moreMenuRef.current?.open && target && !moreMenuRef.current.contains(target)) moreMenuRef.current.open = false;
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  // 打字途中改寫輸入框的值會吃掉空白，也會打斷輸入法的組字；離開欄位時才去頭尾空白。
  const trimmedField = (value: string, onValue: (next: string) => void) => ({
    value,
    onChange: (event: ChangeEvent<HTMLInputElement>) => onValue(event.target.value),
    onBlur: (event: FocusEvent<HTMLInputElement>) => {
      const trimmed = event.target.value.trim();
      if (trimmed !== event.target.value) onValue(trimmed);
    },
  });

  const rowField = (label: string, value: string, onValue: (value: string) => void, placeholder?: string) =>
    <label className={styles.wide}><span>{label}</span><input value={value} placeholder={placeholder} onChange={(event) => onValue(event.target.value)} /></label>;

  const rowFormOrientation = rowForm
    ? rowOrientationFromEndpoints({ x: Number(rowForm.startX), y: Number(rowForm.startY) }, { x: Number(rowForm.endX), y: Number(rowForm.endY) })
    : "vertical";

  const anchorInference = anchors ? inferRowFromAnchors(anchors) : null;
  const rowFormExisting = rowForm ? layout.rows.find(({ label }) => label === rowForm.label.trim()) : undefined;
  const slotDrawExisting = slotDrawForm ? layout.rows.find(({ label }) => label === slotDrawForm.rowLabel.trim()) : undefined;

  const summariseCodes = (slots: readonly BoothSlot[]) => {
    const codes = slots.map(({ code }) => code);
    return codes.length > 3 ? `${codes.slice(0, 2).join("、")}…${codes.at(-1)}` : codes.join("、");
  };

  const rowCodePreview = (() => {
    if (!rowForm) return "";
    const definition = rowDefinitionFrom(rowForm);
    const result = generateRowSlots(definition, layout);
    return result.ok ? summariseCodes(result.row.slots) : "尚無法預覽";
  })();

  // Recomputed on every render from the frame and the form, so changing the
  // count or the direction redraws the division without a step of its own.
  const framePreview = rowForm && rowFrame ? generateRowSlotsFromRect({ ...rowFrameDefinitionFrom(rowForm, rowFrame), ...frameDirection(rowForm, rowFrame) }, layout) : null;
  const rowCodeRange = rowForm && rowSlotCount(rowForm) >= 1
    ? `${formatSlotCode(rowForm.codePrefix.trim() || rowForm.label.trim(), Number(rowForm.startNumber), Number(rowForm.numberPadding))}–${formatSlotCode(rowForm.codePrefix.trim() || rowForm.label.trim(), Number(rowForm.endNumber), Number(rowForm.numberPadding))}`
    : "";

  const numberField = (label: string, value: number, onValue: (value: number) => void, disabled = false) => <label><span>{label}</span><input type="number" step="0.1" disabled={disabled} value={Number(value.toFixed(2))} onChange={(event) => { const next = Number(event.target.value); if (Number.isFinite(next)) onValue(next); }} /></label>;

  const facilityMenuActive = Boolean((facilityTool && facilityTool !== "note") || shapeTool);
  const moreMenuActive = Boolean(facilityTool === "note" || pathTool || areaTool || guideTool || ["areas", "guides", "background", "recognition"].includes(toolGroup ?? ""));

  const headerActions = <>
    {planMenu}
    <div className={styles.historyGroup} role="group" aria-label="編輯復原與重做">
      <button type="button" aria-label="復原上一步編輯" title="復原 (Ctrl+Z)" disabled={!canUndo} onClick={undo}>復原</button>
      <button type="button" aria-label="重做已復原的編輯" title="重做 (Ctrl+Y)" disabled={!canRedo} onClick={redo}>重做</button>
    </div>
  </>;

  return <MapEditorSurface title={title} headerTabs={headerTabs} headerActions={headerActions} nextAction={nextAction} overlay={overlay} save={save} saveButtonRef={saveButtonRef} onCanvasMoved={(x, y) => { if (viewRef.current) showView({ ...viewRef.current, x: viewRef.current.x + x, y: viewRef.current.y + y }); }}><section ref={editorRef} className={styles.editor} aria-label="活動地圖編輯器" inert={Boolean(overlay) || undefined}>
    <div className={styles.editingBody} inert={save?.busy || undefined}>
    <div className={styles.toolRail} aria-label="常用功能快速操作區">
      <div className={styles.quickToolsPrimary}>
        <button type="button" aria-pressed={!placementTool && !areaTool && !shapeTool && !pathTool && !toolGroup} onClick={() => { closeMenus(); changeToolGroup(null); }}><UiIcon name="locate" />選取</button>
        <button type="button" aria-pressed={placementTool === "row"} onClick={toggleRowForm}>新增排／排段</button>
        <button type="button" aria-pressed={!!slotDrawForm} onClick={toggleSlotDrawForm}>手動畫攤位</button>

        <details ref={facilityMenuRef} className={styles.toolDropdown} data-active={facilityMenuActive || undefined}>
          <summary>設施與外框 ▾</summary>
          <div className={styles.toolDropdownMenu}>
            {FACILITY_TOOLS.map(tool => <button type="button" key={tool} aria-pressed={placementTool === tool} onClick={() => { closeMenus(); setToolGroup(null); activateFacility(tool); }}>新增{PLACEMENT_LABELS[tool]}</button>)}
            <button type="button" aria-pressed={placementTool === "space-mark"} onClick={() => { closeMenus(); setToolGroup(null); activateFacility("space-mark"); }}>新增保留／取消格</button>
            <div className={styles.menuDivider} />
            <label className={styles.menuField}>多邊形類型
              <select value={shapeKind} onChange={event => setShapeKind(event.target.value as ShapeKind)}>
                {(["floor", ...MAP_LANDMARK_KINDS] as const).map(kind => <option key={kind} value={kind}>{kind === "floor" ? "場館外框" : PLACEMENT_LABELS[kind]}</option>)}
              </select>
            </label>
            <button type="button" aria-pressed={!!shapeTool} onClick={() => { closeMenus(); setToolGroup(null); startShapeDrawing(); }}>描繪多邊形</button>
            {venueBuilding && <>
              <div className={styles.menuDivider} />
              <button type="button" onClick={() => { closeMenus(); placeVenueBuilding(venueBuilding); }}>套用場館建築</button>
              <small className={styles.menuNote}>依場館外框的大小放入，取代外框、柱子和牆體。</small>
            </>}
          </div>
        </details>

        <details ref={moreMenuRef} className={styles.toolDropdown} data-active={moreMenuActive || undefined}>
          <summary>註記／更多 ▾</summary>
          <div className={styles.toolDropdownMenu}>
            <button type="button" aria-pressed={placementTool === "note"} onClick={() => { closeMenus(); setToolGroup(null); activateFacility("note"); }}>新增文字註記</button>
            <button type="button" aria-pressed={pathTool} onClick={() => { closeMenus(); setToolGroup(null); startPathDrawing(); }}>新增動線箭頭</button>
            <div className={styles.menuDivider} />
            <button type="button" disabled={!scope?.areaIds?.length} aria-pressed={areaTool} onClick={() => { closeMenus(); setToolGroup("areas"); setSidebarOpen(true); if (areaTool) cancelPlacement(); else startAreaDrawing(); }}>
              {scope?.areaIds?.length ? "新增展區範圍底色" : "展區範圍（此場地無分區）"}
            </button>
            {(["y", "x"] as const).map(axis => <button type="button" key={axis} disabled={authoring.guides.length >= MAX_MAP_GUIDES} aria-pressed={guideTool === axis} onClick={() => { closeMenus(); setToolGroup("guides"); setSidebarOpen(true); activateGuide(axis); }}>新增{axis === "x" ? "垂直" : "水平"}輔助線</button>)}
            <div className={styles.menuDivider} />
            <button type="button" aria-pressed={toolGroup === "background"} onClick={() => { closeMenus(); changeToolGroup(toolGroup === "background" ? null : "background"); setSidebarOpen(true); }}>畫布尺寸與微移設定</button>
            {recognitionEnabled && backgroundImageUrl && <button type="button" aria-pressed={toolGroup === "recognition"} onClick={() => { closeMenus(); changeToolGroup(toolGroup === "recognition" ? null : "recognition"); }}>配置圖自動辨識（實驗）</button>}
          </div>
        </details>
      </div>

      <span className={styles.railSpacer} />

      <div className={styles.quickToggles} aria-label="底圖描摹與吸附快切">
        {backgroundImageUrl && <>
          <label className={styles.quickCheck}><input type="checkbox" checked={preferences.showBackground} onChange={event => changePreferences({ showBackground: event.target.checked })} />底圖</label>
          <label className={styles.quickSlider} title="配置圖透明度">
            <input type="range" min="0" max="100" step="1" aria-label="配置圖透明度" disabled={!preferences.showBackground} value={preferences.backgroundOpacity} onChange={event => changePreferences({ backgroundOpacity: Number(event.target.value) })} />
            <output>{preferences.backgroundOpacity}%</output>
          </label>
        </>}
        <label className={styles.quickCheck} title="將攤位轉為外框線，方便穿透查看底圖編號"><input type="checkbox" checked={preferences.tracing} onChange={event => changePreferences({ tracing: event.target.checked })} />描摹</label>
        <label className={styles.quickCheck} title="按住 Alt 可暫停單次吸附"><input type="checkbox" checked={snappingEnabled} onChange={event => setSnappingEnabled(event.target.checked)} />吸附</label>
        {authoring.guides.length > 0 && <label className={styles.quickCheck}><input type="checkbox" checked={showGuides} onChange={event => setShowGuides(event.target.checked)} />輔助線</label>}
      </div>
    </div>

    <div className={styles.workspace}>
    {recognitionEnabled && backgroundImageUrl && <div className={styles.recognitionMode} hidden={toolGroup !== "recognition"}><MapRecognitionPanel key={JSON.stringify([backgroundImageUrl, scope?.periodKey, scope?.venueSpaceId, scope?.allowedBoothCodes])} active={toolGroup === "recognition"} layout={layout} authoring={authoring} backgroundImageUrl={backgroundImageUrl} boothCodes={scope?.allowedBoothCodes ?? []} paused={recognitionPaused} onApply={next => {
      cancelPlacement(); setSelections([]); setSelectedGuideId(null); setToolGroup(null);
      setHistory(current => pushLayoutHistory(current, { layout: next, authoring }));
      onChange(next, authoring);
    }} /></div>}

      <div className={styles.canvas} hidden={toolGroup === "recognition"}>
        {/* What the active tool needs floats over the map; messages about the map itself are in the status bar below it. */}
        <div className={styles.canvasHudTop}>
          {layout.notes?.some(note => !validNoteText(note.text)) && <div className={`${styles.hudPill} ${styles.overlapNotice}`} role="alert">文字註記須有內容，最多 120 字、3 行。</div>}
          {!!rowErrors.length && (shapeTool || pathTool || selectedShape?.points) && <div className={`${styles.hudPill} ${styles.overlapNotice}`} role="alert">{rowErrors[0]}</div>}
          {pathTool && <div className={`${styles.hudPill} ${styles.areaStatus}`} role="status"><span>依序點選動線起點、拐點與終點（箭頭朝最後一點）。</span><button type="button" disabled={pathDraft.length < 3} onClick={() => setPathDraft(curveLastThree(pathDraft, MAP_PATH_MAX_POINTS))}>最後 3 點連成弧線</button><button type="button" disabled={pathDraft.length < 2} onClick={finishPathDrawing}>完成箭頭（{pathDraft.length} 點）</button><button type="button" onClick={cancelPlacement}>取消</button></div>}
          {shapeTool && <div className={`${styles.hudPill} ${styles.areaStatus}`} role="status"><span>依序點選頂點（至少 3 點）。Esc 取消。</span><button type="button" disabled={shapeDraft.length < 3} onClick={() => setShapeDraft(curveLastThree(shapeDraft, 200))}>最後 3 點連成弧線</button>{shapeDraft.length === 3 && <button type="button" onClick={() => setShapeDraft(replaceWithCurve(shapeDraft, circleThroughPoints(shapeDraft[0], shapeDraft[1], shapeDraft[2]), 0, "畫成圓形"))}>3 點畫成圓形</button>}<button type="button" disabled={shapeDraft.length < 3} onClick={finishShapeDrawing}>完成多邊形（{shapeDraft.length} 點）</button><button type="button" onClick={cancelPlacement}>取消</button></div>}
          {areaTool && <div className={`${styles.hudPill} ${styles.areaStatus}`} role="status"><span>點選展區範圍頂點（至少 3 點）。</span><label className={styles.serviceKindPicker}>展區<select value={areaId} onChange={(event) => setAreaId(event.target.value)}>{scope?.areaIds?.map((id) => <option key={id} value={id}>{areaName(id)}</option>)}</select></label><label className={styles.serviceKindPicker}>顏色<select value={layout.areaRegions?.find((region) => region.areaId === areaId)?.color ?? areaColor} disabled={!!layout.areaRegions?.some((region) => region.areaId === areaId)} onChange={(event) => setAreaColor(event.target.value as MapAreaColor)}>{Object.entries(MAP_AREA_COLORS).map(([id, color]) => <option key={id} value={id}>{id} · {color}</option>)}</select></label><button type="button" disabled={areaDraft.length < 3} onClick={finishAreaDrawing}>完成範圍（{areaDraft.length} 點）</button><button type="button" onClick={cancelPlacement}>取消</button></div>}
          {placementTool && <div className={`${styles.hudPill} ${styles.placementStatus}`} role="status">
            <span>目前工具：<strong>{PLACEMENT_LABELS[placementTool]}</strong> · {guideTool || isPointFacilityTool(facilityTool) ? "點一下放置" : isAreaFacilityTool(facilityTool) ? "拖曳範圍放開建立" : facilityTool ? "拖曳外框或點一下放置" : "按住拖曳外框放開建立"}（Esc 取消）</span>
            {facilityTool === "access" && <label className={styles.serviceKindPicker}>類型<select value={accessKind} onChange={(event) => setAccessKind(event.target.value as MapAccessKind)}>{MAP_ACCESS_KINDS.map((kind) => <option key={kind} value={kind}>{MAP_FACILITY_TYPE_LABELS[kind]}</option>)}</select></label>}
            {facilityTool === "service" && <label className={styles.serviceKindPicker}>類型<select value={serviceKind} onChange={(event) => setServiceKind(event.target.value as MapServicePointKind)}>{MAP_SERVICE_POINT_KINDS.map((kind) => <option key={kind} value={kind}>{MAP_FACILITY_TYPE_LABELS[kind]}</option>)}</select></label>}
            {facilityTool === "space-mark" && <label className={styles.serviceKindPicker}>類型<select value={spaceMarkKind} onChange={event => setSpaceMarkKind(event.target.value as MapSpaceMarkKind)}>{MAP_SPACE_MARK_KINDS.map(kind => <option key={kind} value={kind}>{MAP_SPACE_MARK_LABELS[kind]}</option>)}</select></label>}
            <button type="button" onClick={cancelPlacement}>取消放置</button>
          </div>}
        </div>

        {!sidebarOpen && <button type="button" className={styles.sidebarReopen} onClick={() => setSidebarOpen(true)} aria-label="展開右側工作欄"><UiIcon name="chevron-left" />攤位與屬性</button>}

        <div ref={viewportRef} id="map-layout-editor-canvas" className={`${styles.canvasViewport} ${spaceHeld || panning ? styles.panReady : ""} ${panning ? styles.panning : ""}`} onPointerDownCapture={startPan} onPointerDown={startBand}>
        <div ref={surfaceRef} className={styles.zoomSurface} style={{ width: `${layout.width * renderScale}px`, height: `${layout.height * renderScale}px` }}>
        <svg ref={svgRef} className={`${placementTool || areaTool ? styles.drawing : ""} ${preferences.tracing ? styles.tracing : ""}`} viewBox={`0 0 ${layout.width} ${layout.height}`} aria-label={`可編輯 ${layout.template} 向量地圖，目前 ${Math.round(zoom * 100)}%`} tabIndex={0} onKeyDown={handleKeyDown} onKeyUp={handleKeyUp} onBlur={() => holdSpace(false)} onAuxClick={event => { if (event.button === 1) event.preventDefault(); }} onPointerLeave={() => { if (!drag.current) { setFacilityDraft(null); setGuidePreview(null); } }} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>

          <rect className={styles.paper} width={layout.width} height={layout.height} />
          {backgroundImageUrl && <image className={styles.sourceImage} href={backgroundImageUrl} style={{ opacity: preferences.backgroundOpacity / 100, visibility: preferences.showBackground ? "visible" : "hidden" }} width={layout.width} height={layout.height} preserveAspectRatio="none" />}
          <MapShapeDrawing className={`${styles.floor} ${selectedKeys.has("floor") ? styles.selected : ""}`} shape={layout.floor} />
          {layout.areaRegions?.map((region) => <polygon key={region.id} className={styles.areaRegion} points={region.points.map((point) => `${point.x},${point.y}`).join(" ")} fill={MAP_AREA_COLORS[region.color]} stroke={region.id === selectedAreaRegionId ? "#365a77" : "none"} />)}
          <MapShapeDrawing className={`${styles.editable} ${styles.floorHandle}`} shape={layout.floor} data-shape-floor="true" onPointerDown={(event) => startDrag(event, { kind: "floor" })} />
          {landmarksInPaintOrder(layout.landmarks).map(({ landmark, itemIndex }) => { const kind = resolveMapLandmarkKind(landmark); const inside = shapeInterior(landmark.rect); const label = rowLabels.get(`landmark:${landmark.id}`); return <g key={landmark.id} className={`${styles.editable} ${selectedKeys.has(`landmark:${itemIndex}`) ? styles.selected : ""}`} onPointerDown={(event) => startDrag(event, { kind: "landmark", itemIndex })}><MapShapeDrawing className={isDrawnAreaKind(kind) ? `${styles.landmark} ${styles[kind]}` : styles.landmark} shape={landmark.rect} data-shape-id={landmark.id} />{label ? <g transform={`translate(${label.x} ${label.y}) scale(${1 / renderScale})`}><MapMarkerText label={label} style={{ dominantBaseline: "central" }} /></g> : !landmark.rect.points && <text x={inside.x} y={inside.y}>{landmark.label || (kind === "blocked" ? "" : "未命名區域")}</text>}</g>; })}
          {layout.spaceMarks?.map((mark, itemIndex) => <g key={mark.id} data-space-mark={mark.id} role="img" aria-label={MAP_SPACE_MARK_LABELS[mark.kind]} className={`${styles.editable} ${selectedKeys.has(`space-mark:${itemIndex}`) ? styles.selected : ""}`} onPointerDown={event => startDrag(event, { kind: "space-mark", itemIndex })}><MapSpaceMarkDrawing mark={mark} presentation={{ screenScale: renderScale, fontScale: 1 }} /></g>)}
          {layout.paths?.map((path, itemIndex) => <g key={path.id} className={`${styles.editable} ${selectedKeys.has(`path:${itemIndex}`) ? styles.selected : ""}`} onPointerDown={event => startDrag(event, { kind: "path", itemIndex })}><polyline points={path.points.map(point => `${point.x},${point.y}`).join(" ")} fill="none" stroke="transparent" strokeWidth={12 * layoutUnitsPerPixel} /><MapPathDrawing path={path} /></g>)}
          {layout.notes?.map((note, itemIndex) => <g key={note.id} className={`${styles.editable} ${selectedKeys.has(`note:${itemIndex}`) ? styles.selected : ""}`} onPointerDown={event => startDrag(event, { kind: "note", itemIndex })}><rect {...note.rect} fill="transparent" /><MapNoteDrawing note={note} presentation={{ screenScale: renderScale, fontScale: 1 }} /></g>)}
          {layout.rows.map(row => renderRowLabel(row))}
          {layout.rows.map((row, rowIndex) => <g key={row.label}>{row.slots.map((slot, itemIndex) => <g key={slot.code} data-slot-code={slot.code} className={`${styles.editable} ${overlapping.has(slot.code) ? styles.overlapping : ""} ${selectedKeys.has(`slot:${rowIndex}:${itemIndex}`) ? styles.selected : ""}`} onPointerDown={(event) => startDrag(event, { kind: "slot", rowIndex, itemIndex })}><rect className={styles.slot} {...slot.rect} /><text x={slot.rect.x + slot.rect.width / 2} y={slot.rect.y + slot.rect.height * .7}>{slot.code}</text></g>)}</g>)}
          {layout.pillars.map((pillar, itemIndex) => <rect key={pillar.id} className={`${styles.editable} ${styles.pillar} ${selectedKeys.has(`pillar:${itemIndex}`) ? styles.selected : ""}`} {...pillar} onPointerDown={(event) => startDrag(event, { kind: "pillar", itemIndex })} />)}
          {layout.servicePoints?.map((point, itemIndex) => <g key={point.id} className={`${styles.editable} ${styles.service} ${selectedKeys.has(`service:${itemIndex}`) ? styles.selected : ""}`} onPointerDown={(event) => startDrag(event, { kind: "service", itemIndex })}><g transform={`translate(${point.x} ${point.y})`}><MapServiceBadge kind={point.kind} /></g><text x={point.x} y={point.y + badgeNameOffset} style={{ fontSize: badgeNamePx }}>{point.label || MAP_FACILITY_TYPE_LABELS[point.kind]}</text></g>)}
          {layout.accessPoints.map((point, itemIndex) => <g key={point.id} className={`${styles.editable} ${styles.access} ${point.kind === "exit" ? styles.exit : point.kind === "both" ? styles.bothWays : styles.entrance} ${selectedKeys.has(`access:${itemIndex}`) ? styles.selected : ""}`} onPointerDown={(event) => startDrag(event, { kind: "access", itemIndex })}><g transform={`translate(${point.x} ${point.y})`}><MapAccessBadge kind={point.kind} direction={point.direction} /></g><text x={point.x} y={point.y + badgeNameOffset} style={{ fontSize: badgeNamePx }}>{point.label}</text></g>)}
          {facilityTool && facilityDraft && <g className={styles.facilityPreview} aria-hidden="true">{facilityTool === "service" ? <rect x={facilityDraft.x - 10.5} y={facilityDraft.y - 10.5} width={21} height={21} rx={5} /> : facilityTool === "access" ? <g transform={`translate(${facilityDraft.x} ${facilityDraft.y})`}><MapAccessBadge kind={accessKind} direction="north" /></g> : <rect {...facilityDraft} />}</g>}
          {showGuides && authoring.guides.map(guide => {
            const visible = guidePreview?.id === guide.id ? guidePreview : guide;
            const line = visible.axis === "x" ? { x1: visible.position, x2: visible.position, y1: 0, y2: layout.height } : { x1: 0, x2: layout.width, y1: visible.position, y2: visible.position };
            return <g key={guide.id} data-guide-id={guide.id} className={selectedGuideId === guide.id ? styles.guideSelected : undefined} style={{ pointerEvents: placementTool ? "none" : undefined }} onPointerDown={event => startGuideDrag(event, guide)}><line {...line} className={styles.manualGuide} /><line {...line} className={styles.guideHitArea} style={{ pointerEvents: placementTool ? "none" : undefined, cursor: guide.locked ? "default" : guide.axis === "x" ? "ew-resize" : "ns-resize" }} /></g>;
          })}
          {guideTool && guidePreview && <line className={styles.manualGuide} {...(guideTool === "x" ? { x1: guidePreview.position, x2: guidePreview.position, y1: 0, y2: layout.height } : { x1: 0, x2: layout.width, y1: guidePreview.position, y2: guidePreview.position })} />}
          {snapGuides.map((guide, index) => guide.axis === "x"
            ? <line key={index} className={styles.snapGuide} x1={guide.position} x2={guide.position} y1={guide.start} y2={guide.end} aria-hidden="true" />
            : <line key={index} className={styles.snapGuide} x1={guide.start} x2={guide.end} y1={guide.position} y2={guide.position} aria-hidden="true" />)}
          {draftRow?.slots.map((slot, index) => <g key={slot.code} className={draftRow.keep[index] ? styles.draftSlotKept : styles.draftSlot} aria-hidden="true"><rect {...slot.rect} /><text x={slot.rect.x + slot.rect.width / 2} y={slot.rect.y + slot.rect.height * .7}>{slot.code}</text></g>)}
          {anchors?.map((anchor) => <g key={`${anchor.index}:${anchor.x}:${anchor.y}`} className={styles.anchor} aria-hidden="true"><circle cx={anchor.x} cy={anchor.y} r={7 * layoutUnitsPerPixel} /><text x={anchor.x} y={anchor.y - 12 * layoutUnitsPerPixel}>{anchor.index}</text></g>)}
          {copyPreview?.ok && <g className={styles.copyPreview} data-row-copy-preview="true" aria-hidden="true">{copyPreview.rows.map(row => renderRowLabel(row, copiedRowLabels))}{copyPreview.rows.flatMap(row => row.slots.map(slot => <g key={slot.code}><rect {...slot.rect} /><text x={slot.rect.x + slot.rect.width / 2} y={slot.rect.y + slot.rect.height * .7}>{slot.code}</text></g>))}</g>}
          {sharedEdgePreview?.ok && <g className={styles.sharedEdgePreview} aria-hidden="true" data-shared-edge-preview="true">{sharedEdgePreview.boxes.map((box, index) => <rect key={index} {...box} />)}</g>}
          {slotDraftRect && <rect className={styles.manualDraft} {...slotDraftRect} aria-hidden="true" />}
          {rowFrame && <rect className={styles.manualDraft} {...rowFrame} aria-hidden="true" />}
          {framePreview?.ok && framePreview.row.slots.map((slot) => <g key={slot.code} className={styles.framePreview} aria-hidden="true"><rect {...slot.rect} /><text x={slot.rect.x + slot.rect.width / 2} y={slot.rect.y + slot.rect.height * .7}>{slot.code}</text></g>)}
          {band && <rect className={styles.band} {...band} aria-hidden="true" />}
          <g className={styles.selectionOverlay} aria-hidden="true" data-selection-overlay="true">
            {selectionBoxes.map((box, index) => <rect key={index} {...(box.width || box.height ? box : { x: box.x - 13, y: box.y - 13, width: 26, height: 26 })} />)}
            {handleBounds && selections.length > 1 && <rect {...handleBounds} />}
          </g>
          {handleBounds && resizeHandles(handleBounds, layoutUnitsPerPixel).map(({ corner, x, y, radius }) => <g key={corner} data-resize-corner={corner} className={`${styles.resizeHandle} ${corner === "nw" || corner === "se" ? styles.resizeNwSe : styles.resizeNeSw}`} aria-hidden="true" onPointerDown={event => handleResizePointerDown(event, corner)}><circle className={styles.resizeHitArea} cx={x} cy={y} r={radius} /><rect className={styles.resizeKnob} x={x - resizeKnobHalfSize} y={y - resizeKnobHalfSize} width={resizeKnobHalfSize * 2} height={resizeKnobHalfSize * 2} rx={2 * layoutUnitsPerPixel} /></g>)}
          {areaTool && <><polyline className={styles.areaDraft} points={areaDraft.map((point) => `${point.x},${point.y}`).join(" ")} />{areaDraft.map((point, index) => <circle key={index} className={styles.areaVertex} cx={point.x} cy={point.y} r={Math.max(3, layoutUnitsPerPixel * 4)} />)}<rect x={0} y={0} width={layout.width} height={layout.height} fill="transparent" style={{ cursor: "crosshair" }} onPointerDown={(event) => { if (event.button !== 0 || spaceHeldRef.current || drag.current?.mode === "pan") return; event.preventDefault(); event.stopPropagation(); const bounds = event.currentTarget.ownerSVGElement!.getBoundingClientRect(); setAreaDraft((current) => [...current, { x: clamp((event.clientX - bounds.left) * layout.width / bounds.width, 0, layout.width), y: clamp((event.clientY - bounds.top) * layout.height / bounds.height, 0, layout.height) }]); }} /></>}
          {pathTool && <><g aria-hidden="true"><MapPathDrawing path={{ id: "preview", points: pathDraft }} />{pathDraft.map((point, index) => <circle key={index} className={styles.areaVertex} cx={point.x} cy={point.y} r={Math.max(3, layoutUnitsPerPixel * 4)} />)}</g><rect x={0} y={0} width={layout.width} height={layout.height} fill="transparent" style={{ cursor: "crosshair" }} onPointerDown={event => { if (event.button !== 0 || spaceHeldRef.current || drag.current?.mode === "pan") return; event.preventDefault(); event.stopPropagation(); svgRef.current?.focus({ preventScroll: true }); const point = pointIn(event.currentTarget.ownerSVGElement!, event); const next = { x: clamp(point.x, 0, layout.width), y: clamp(point.y, 0, layout.height) }; const previous = pathDraft.at(-1); if (previous?.x === next.x && previous.y === next.y) return; if (pathDraft.length < MAP_PATH_MAX_POINTS) setPathDraft(current => [...current, next]); else setRowErrors(["動線箭頭最多 100 個頂點。"]); }} /></>}
          {selectedPath && selection?.kind === "path" && !pathTool && selectedPath.points.map((point, vertex) => <circle key={vertex} data-path-vertex={vertex} className={styles.areaVertex} cx={point.x} cy={point.y} r={Math.max(3, layoutUnitsPerPixel * 4)} style={{ cursor: "move" }} onPointerDown={event => { if (event.button !== 0) return; event.preventDefault(); event.stopPropagation(); const svg = event.currentTarget.ownerSVGElement!; svg.setPointerCapture(event.pointerId); svg.focus({ preventScroll: true }); drag.current = { mode: "path-vertex", pointerId: event.pointerId, itemIndex: selection.itemIndex, vertex }; }} />)}
          {shapeTool && <><polyline className={styles.areaDraft} points={shapeDraft.map(point => `${point.x},${point.y}`).join(" ")} />{shapeDraft.map((point, index) => <circle key={index} className={styles.areaVertex} cx={point.x} cy={point.y} r={Math.max(3, layoutUnitsPerPixel * 4)} />)}<rect x="0" y="0" width={layout.width} height={layout.height} fill="transparent" style={{ cursor: "crosshair" }} onPointerDown={event => { if (event.button !== 0 || spaceHeldRef.current) return; event.preventDefault(); event.stopPropagation(); const point = pointIn(event.currentTarget.ownerSVGElement!, event); if (shapeDraft.length < 200) setShapeDraft(current => [...current, { x: clamp(point.x, 0, layout.width), y: clamp(point.y, 0, layout.height) }]); }} /></>}
          {shapeSelection && selectedShape?.points && !shapeTool && selectedShape.points.map((point, vertex) => <circle key={vertex} data-shape-vertex={vertex} className={styles.areaVertex} cx={point.x} cy={point.y} r={Math.max(3, layoutUnitsPerPixel * 4)} style={{ cursor: "move" }} onPointerDown={event => { if (event.button !== 0) return; event.preventDefault(); event.stopPropagation(); const svg = event.currentTarget.ownerSVGElement!; svg.setPointerCapture(event.pointerId); drag.current = { mode: "shape-vertex", pointerId: event.pointerId, target: shapeSelection, vertex }; }} />)}
        </svg>
        </div>
        </div>

        {/* Always one line high, so a message can come and go without moving the map. */}
        <div className={styles.canvasStatus} aria-label="編輯器畫布工具列">
          <button type="button" aria-label="縮小編輯地圖" aria-controls="map-layout-editor-canvas" disabled={zoom <= MIN_EDITOR_ZOOM} onClick={() => stepZoom(-1)}><UiIcon name="minus" /></button>
          <output aria-live="polite">{Math.round(zoom * 100)}%</output>
          <button type="button" aria-label="放大編輯地圖" aria-controls="map-layout-editor-canvas" disabled={zoom >= MAX_EDITOR_ZOOM} onClick={() => stepZoom(1)}><UiIcon name="plus" /></button>
          <button type="button" aria-label="重設編輯地圖倍率" onClick={fitView}><UiIcon name="locate" /><span>重設</span></button>
          <button type="button" aria-label="聚焦選取的地圖元素" disabled={!selections.length} onClick={() => focusSelection(selections[0])}><UiIcon name="map-pin" /><span>聚焦</span></button>
          <select className={styles.precisePicker} aria-label="選取地圖元素" value={activeKey} onChange={event => selectElement(event.target.value)}>
            <option value="">選取元素…</option>
            {elementOptions.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
          </select>
          <span className={styles.statusMessage} role="status">{snapGuides.length > 0 && `吸附 ${snapGuides.map(guide => `${guide.axis.toUpperCase()} ${Number(guide.position.toFixed(2))}`).join("、")}`}</span>
          {annotationConflicts.length > 0 && <span className={styles.statusWarning} role="alert" title={annotationConflicts.join("\n")}>{annotationConflicts[0]}{annotationConflicts.length > 1 && `（共 ${annotationConflicts.length} 處）`}</span>}
          {overlaps.length > 0 && <button type="button" className={styles.statusWarning} title="查看下一格重疊的攤位" onClick={() => focusSlotCode(overlaps[(overlaps.indexOf(selectedSlot?.code ?? "") + 1) % overlaps.length])}>重疊 {overlaps.length} 格</button>}
        </div>
      </div>

      {/* Fixed-width right workspace column: never auto-opens/closes on selection, keeping canvas width constant */}
      <aside className={styles.inspector} hidden={!sidebarOpen || toolGroup === "recognition"} aria-label={hasActiveInspector ? "選取元素屬性" : "攤位與排清單"}>
        <div className={styles.sidebarHeader}>
          <strong>{hasActiveInspector ? "屬性與工具設定" : "攤位與排清單"}</strong>
          <div className={styles.sidebarHeaderActions}>
            {hasActiveInspector && <button type="button" className={styles.sidebarBackBtn} onClick={clearInspectorToRoster}>攤位清單</button>}
            <button type="button" className={styles.sidebarCollapseBtn} onClick={() => setSidebarOpen(false)} aria-label="收合右側工作欄" title="收合側欄"><UiIcon name="chevron-right" /></button>
          </div>
        </div>

        {!hasActiveInspector ? <div className={styles.sidebarRosterBody}>
          {scope && <MapBoothList key={`${scope.periodKey}:${scope.venueSpaceId}`} layout={layout} scope={scope} selectedCode={selectedSlot?.code} onLocate={focusSlotCode} />}
          {!!layout.rows.length && <div className={styles.rowList}>
            <b>已建立的排（{layout.rows.length}）</b>
            <ul>{layout.rows.map((row, rowIndex) => <li key={row.label}>
              <button type="button" className={styles.rowSelect} aria-label={`選取 ${row.label} 排`} onClick={() => { cancelPlacement(); setSelectedGuideId(null); setSelections(row.slots.map((_, itemIndex) => ({ kind: "slot", rowIndex, itemIndex }))); }}>{row.label}<small>{row.orientation === "horizontal" ? "橫" : "直"} · {row.slots.length} 格</small></button>
              <button type="button" onClick={() => removeRow(rowIndex)} aria-label={`移除 ${row.label} 排`}>移除整排</button>
            </li>)}</ul>
          </div>}
          <p className={styles.hint}>操作提示：Shift 點選可加選，空白處拖曳可框選；按住 Space 或滑鼠中鍵拖曳可平移畫布。</p>
        </div> : <>
        {copyDraft && <section className={styles.rowPanel} aria-label="複製多排預覽"><b>複製多排</b><p>來源：{copySource?.label} 排 · {copySource?.slots.length} 攤</p>
          <div className={styles.fields}><label>複製份數<input type="number" min="1" max="100" value={copyDraft.count} onChange={event => setCopyDraft({ ...copyDraft, count: event.target.value })} /></label><label>邊緣間距<input type="number" min="0" step="any" value={copyDraft.gap} onChange={event => setCopyDraft({ ...copyDraft, gap: event.target.value })} /></label></div>
          <label>複製方向<select value={copyDraft.direction} onChange={event => setCopyDraft({ ...copyDraft, direction: event.target.value as CopyDirection })}><option value="right">向右</option><option value="left">向左</option><option value="down">向下</option><option value="up">向上</option></select></label>
          <label>排名序列<select value={copyDraft.sequence} onChange={event => { const sequence = event.target.value as typeof copyDraft.sequence; setCopyDraft({ ...copyDraft, sequence, start: sequence === "custom" ? "" : ROW_LABEL_SEQUENCES[sequence][0] }); }}><option value="alphabet">A–Z</option><option value="branches">十二地支</option><option value="custom">自訂排名</option></select></label>
          {copyDraft.sequence === "custom" ? <label>排名清單<input value={copyDraft.custom} placeholder="例：逃、追、賽" onChange={event => setCopyDraft({ ...copyDraft, custom: event.target.value })} /></label> : <label>起始排名<select value={copyDraft.start} onChange={event => setCopyDraft({ ...copyDraft, start: event.target.value })}>{ROW_LABEL_SEQUENCES[copyDraft.sequence].map(label => <option key={label}>{label}</option>)}</select></label>}
          {!copyLimit && <p>新增排名：{copyLabels.join("、") || "尚未填入"}</p>}
          {copyPreview?.ok ? <p role="status">將新增 {copyPreview.rows.length} 排、{copyPreview.rows.reduce((sum, row) => sum + row.slots.length, 0)} 攤</p> : <p className={styles.rowErrors} role="alert">{copyPreview?.error}</p>}
          <div className={styles.rowFormActions}><button type="button" className={styles.rowConfirm} disabled={!copyPreview?.ok} onClick={copySelectedSlots}>{copyCountValid ? `加入 ${Number(copyDraft.count)} 排` : "加入"}</button><button type="button" onClick={() => setCopyDraft(null)}>取消複製</button></div>
        </section>}
        <div hidden={!!copyDraft}>
        <div className={styles.displayToolbar} aria-label="描摹與微移設定" hidden={toolGroup !== "background"}>
          <label><input type="checkbox" checked={preferences.showBackground} disabled={!backgroundImageUrl} onChange={event => changePreferences({ showBackground: event.target.checked })} />顯示配置圖</label>
          <label>透明度<input type="range" min="0" max="100" step="1" aria-label="配置圖透明度" disabled={!backgroundImageUrl} value={preferences.backgroundOpacity} onChange={event => changePreferences({ backgroundOpacity: Number(event.target.value) })} /><output>{preferences.backgroundOpacity}%</output></label>
          <button type="button" disabled={!backgroundImageUrl} onClick={() => changePreferences({ backgroundOpacity: DEFAULT_BACKGROUND_OPACITY })}>重設透明度</button>
          <label><input type="checkbox" checked={preferences.tracing} onChange={event => changePreferences({ tracing: event.target.checked })} />描摹模式</label>
          <label>微移步進<select aria-label="微移步進" value={preferences.nudge} onChange={event => changePreferences({ nudge: Number(event.target.value) })}>{NUDGE_STEPS.map(step => <option key={step} value={step}>{step}</option>)}</select></label><span>Shift × 10</span>
        </div>

        <div className={styles.areaPanel} hidden={toolGroup !== "areas" && !selectedAreaRegion}><b>展區範圍（{layout.areaRegions?.length ?? 0}）</b><p>同一展區的多塊範圍使用相同底色；底色會在 Reader 放大後隱藏。</p>
          {!!layout.areaRegions?.length && <label>選取範圍<select value={selectedAreaRegionId} onChange={(event) => setSelectedAreaRegionId(event.target.value)}><option value="">請選擇</option>{layout.areaRegions.map((region, index) => <option key={region.id} value={region.id}>{areaName(region.areaId)} · 第 {index + 1} 塊</option>)}</select></label>}
          {selectedAreaRegion && <><label>展區<select value={selectedAreaRegion.areaId} onChange={(event) => { const nextAreaId = event.target.value; updateAreaRegion({ areaId: nextAreaId, color: layout.areaRegions?.find((region) => region.areaId === nextAreaId)?.color ?? selectedAreaRegion.color }); }}>{scope?.areaIds?.map((id) => <option key={id} value={id}>{areaName(id)}</option>)}</select></label><label>底色<select value={selectedAreaRegion.color} onChange={(event) => updateAreaRegion({ color: event.target.value as MapAreaColor })}>{Object.entries(MAP_AREA_COLORS).map(([id, color]) => <option key={id} value={id}>{id} · {color}</option>)}</select></label>
            <div className={styles.areaVertices}>{selectedAreaRegion.points.map((point, index) => <div key={index}><span>點 {index + 1}</span><input type="number" aria-label={`點 ${index + 1} X`} value={Number(point.x.toFixed(1))} onChange={(event) => { const x = Number(event.target.value); if (!Number.isFinite(x)) return; updateAreaRegion({ points: selectedAreaRegion.points.map((item, position) => position === index ? { ...item, x: clamp(x, 0, layout.width) } : item) }); }} /><input type="number" aria-label={`點 ${index + 1} Y`} value={Number(point.y.toFixed(1))} onChange={(event) => { const y = Number(event.target.value); if (!Number.isFinite(y)) return; updateAreaRegion({ points: selectedAreaRegion.points.map((item, position) => position === index ? { ...item, y: clamp(y, 0, layout.height) } : item) }); }} /><button disabled={selectedAreaRegion.points.length <= 3} onClick={() => updateAreaRegion({ points: selectedAreaRegion.points.filter((_, position) => position !== index) })}>移除</button></div>)}</div>
            <button className={styles.remove} onClick={() => { commit((draft) => { draft.areaRegions = draft.areaRegions?.filter((region) => region.id !== selectedAreaRegion.id); }); setSelectedAreaRegionId(""); }}>刪除範圍</button></>}
        </div>
        {!!authoring.guides.length && <div className={styles.guidePanel} hidden={toolGroup !== "guides" && !selectedGuide}><label>選取輔助線<select aria-label="選取輔助線" value={selectedGuideId ?? ""} onChange={event => { cancelPlacement(); setSelectedGuideId(event.target.value || null); setSelections([]); setActiveSegment(null); }}><option value="">請選擇</option>{authoring.guides.map(guide => <option key={guide.id} value={guide.id}>{guide.axis === "x" ? "垂直 X" : "水平 Y"} {Number(guide.position.toFixed(2))}{guide.locked ? "（已鎖定）" : ""}</option>)}</select></label>
          {selectedGuide && <><div className={styles.fields}>{numberField(`輔助線 ${selectedGuide.axis.toUpperCase()}`, selectedGuide.position, value => { if (!selectedGuide.locked) updateGuide(selectedGuide, { position: clamp(value, 0, selectedGuide.axis === "x" ? layout.width : layout.height) }, `guide-field:${selectedGuide.id}`); }, selectedGuide.locked)}</div><label><input type="checkbox" checked={selectedGuide.locked} onChange={event => updateGuide(selectedGuide, { locked: event.target.checked })} />鎖定輔助線位置</label><button type="button" className={styles.remove} onClick={deleteGuide}>刪除輔助線</button></>}
        </div>}
        <div className={`${styles.fields} ${styles.canvasSize}`} hidden={toolGroup !== "background"}>
          {numberField("畫布寬", layout.width, (value) => resizeCanvas({ width: value }, "field:canvas:width"))}
          {numberField("畫布高", layout.height, (value) => resizeCanvas({ height: value }, "field:canvas:height"))}
        </div>

        {copySourceRow && !activeSegmentFrame && !rowForm && <div className={styles.rowFormActions}><button type="button" onClick={() => activateSegment(copyItems[0].rowIndex, copyItems[0].itemIndex)}>編輯整個排段</button></div>}
        {activeSegment && activeSegmentFrame && <div className={styles.rowPanel} aria-label="排段整體調整">
          <b>{layout.rows[activeSegment.rowIndex]?.label} 排段 · {activeSegment.items.length} 格</b>
          <div className={styles.fields}>
            {numberField("排段 X", activeSegmentFrame.x, value => updateSegmentFrame({ x: value }, "x"))}
            {numberField("排段 Y", activeSegmentFrame.y, value => updateSegmentFrame({ y: value }, "y"))}
            {numberField("排段寬", activeSegmentFrame.width, value => updateSegmentFrame({ width: value }, "width"))}
            {numberField("排段高", activeSegmentFrame.height, value => updateSegmentFrame({ height: value }, "height"))}
          </div>
          {!segmentForm && <div className={styles.rowFormActions}><button type="button" onClick={() => openSegmentForm(activeSegment)}>調整排段編號與方向</button><button type="button" onClick={() => { setActiveSegment(null); setSelections([]); setRowErrors([]); }}>結束排段調整</button></div>}
          {segmentForm && <>
            {rowField("排段代碼前綴", segmentForm.codePrefix, codePrefix => setSegmentForm({ ...segmentForm, codePrefix }))}
            <div className={styles.fields}>
              {rowField("排段起始編號", segmentForm.startNumber, startNumber => setSegmentForm({ ...segmentForm, startNumber }))}
              {rowField("排段結束編號", segmentForm.endNumber, endNumber => setSegmentForm({ ...segmentForm, endNumber }))}
              {rowField("排段補零位數", segmentForm.numberPadding, numberPadding => setSegmentForm({ ...segmentForm, numberPadding }))}
            </div>
            <label>排段方向<select value={segmentForm.orientation} onChange={event => { const orientation = event.target.value as MapOrientation; setSegmentForm({ ...segmentForm, orientation, numberingStart: defaultNumberingStart(orientation) }); }}><option value="vertical">直排</option><option value="horizontal">橫排</option></select></label>
            <label>排段編號起點<select value={segmentForm.numberingStart} onChange={event => setSegmentForm({ ...segmentForm, numberingStart: event.target.value as RowNumberingStart })}>{NUMBERING_STARTS[segmentForm.orientation].map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <p>套用範圍：{segmentCodeRange(segmentForm)}（{Number(segmentForm.endNumber) - Number(segmentForm.startNumber) + 1} 格）</p>
            {!!rowErrors.length && <div className={styles.rowErrors} role="alert">{rowErrors.map(error => <span key={error}>{error}</span>)}</div>}
            <div className={styles.rowFormActions}><button type="button" onClick={applySegmentForm}>套用排段編號與方向</button><button type="button" onClick={() => { setSegmentForm(null); setActiveSegment(null); setSelections([]); setRowErrors([]); }}>結束排段調整</button></div>
          </>}
        </div>}
        {slotDrawForm && <div className={styles.rowPanel}>
          <b>手動畫攤位</b>
          <p>在原圖上按住並拖曳攤位外框。建立後會留在描摹模式並自動遞增代碼；使用既有排標籤會直接加入該排。</p>
          {!!rowErrors.length && <div className={styles.rowErrors} role="alert">{rowErrors.map((message) => <span key={message}>{message}</span>)}</div>}
          <label className={styles.wide}><span>所屬排標籤</span><input list="map-layout-row-labels" value={slotDrawForm.rowLabel} placeholder="例：A、B、商" onChange={(event) => { const rowLabel = event.target.value; setSlotDrawForm({ ...slotDrawForm, rowLabel, code: initialSlotCode(layout, rowLabel) }); setRowErrors([]); }} /><datalist id="map-layout-row-labels">{layout.rows.map((row) => <option key={row.label} value={row.label} />)}</datalist></label>
          {rowField("攤位代碼", slotDrawForm.code, (code) => { setSlotDrawForm({ ...slotDrawForm, code }); setRowErrors([]); }, "例：A01")}
          {!slotDrawExisting && <label className={styles.wide}><span>新排方向</span><select value={slotDrawForm.orientation} onChange={(event) => setSlotDrawForm({ ...slotDrawForm, orientation: event.target.value as MapOrientation })}><option value="vertical">直排</option><option value="horizontal">橫排</option></select></label>}
          <p>{slotDrawExisting ? `會加入既有 ${slotDrawExisting.label} 排（目前 ${slotDrawExisting.slots.length} 格）` : "第一次拖曳會同時建立這一排。"}</p>
          <div className={styles.rowFormActions}><button type="button" onClick={toggleSlotDrawForm}>結束描摹</button></div>
        </div>}
        {rowForm && <div className={styles.rowPanel}>
          <b>新增排／排段</b>
          <p>在原圖上按住並拖曳，框住一個排段，放開就建立。</p>
          {!!rowErrors.length && <div className={styles.rowErrors} role="alert">{rowErrors.map((message) => <span key={message}>{message}</span>)}</div>}
          {rowField("排標籤", rowForm.label, (value) => changeRowForm({ ...rowForm, label: value }), "例：A、子、商")}
          {rowField("代碼前綴", rowForm.codePrefix, (value) => changeRowForm({ ...rowForm, codePrefix: value }), "留空則沿用排標籤")}
          <div className={styles.fields}>
            {rowField("起始編號", rowForm.startNumber, (value) => changeRowForm({ ...rowForm, startNumber: value }))}
            {rowField("結束編號", rowForm.endNumber, (value) => changeRowForm({ ...rowForm, endNumber: value }))}
            {rowField("補零位數", rowForm.numberPadding, (value) => changeRowForm({ ...rowForm, numberPadding: value }))}
          </div>
          <label className={styles.wide}><span>方向</span><select value={rowForm.orientation} onChange={(event) => changeRowOrientation(rowForm, event.target.value as MapOrientation)}><option value="vertical">直排</option><option value="horizontal">橫排</option></select></label>
          {!rowForm.directionChosen && <p>未選方向時，依外框的長邊決定。</p>}
          <label className={styles.wide}><span>編號起點</span><select value={rowForm.numberingStart} onChange={(event) => changeRowNumbering(rowForm, event.target.value as RowNumberingStart)}>{NUMBERING_STARTS[rowForm.orientation].map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          <p>{rowSlotCount(rowForm) >= 1 ? `下一段：${rowCodeRange}（${rowSlotCount(rowForm)} 格）` : "結束編號必須大於或等於起始編號。"}<br />{rowFormExisting ? `將加入既有 ${rowFormExisting.label} 排（目前 ${rowFormExisting.slots.length} 格）` : "將建立新排"}</p>
          <div className={styles.rowFormActions}><button type="button" onClick={toggleRowForm}>結束新增</button></div>
          <details className={styles.advanced}>
          <summary>進階設定</summary>
          <p>用第一格與最後一格的中心座標建立，適合斜排或刻意留間距的排段。</p>
          <div className={styles.fields}>
            {rowField("起點 X", rowForm.startX, (value) => changeRowForm({ ...rowForm, startX: value }))}
            {rowField("起點 Y", rowForm.startY, (value) => changeRowForm({ ...rowForm, startY: value }))}
            {rowField("終點 X", rowForm.endX, (value) => changeRowForm({ ...rowForm, endX: value }))}
            {rowField("終點 Y", rowForm.endY, (value) => changeRowForm({ ...rowForm, endY: value }))}
            {rowField("每格寬", rowForm.slotWidth, (value) => changeRowForm({ ...rowForm, slotWidth: value }))}
            {rowField("每格高", rowForm.slotHeight, (value) => changeRowForm({ ...rowForm, slotHeight: value }))}
          </div>
          <p>方向：{rowFormOrientation === "horizontal" ? "橫排" : "直排"}（依端點判定）<br />預覽：{rowCodePreview}</p>
          <div className={styles.rowFormActions}><button type="button" className={styles.rowConfirm} onClick={createRow}>用座標建立</button></div>
          <div className={styles.anchorPanel}>
            <b>錨點推算</b>
            <p>只適用同一條等距直線排段；跨走道或另一欄請分開框選。在排段上點選三格以上的中心並填入編號，外框用上方的每格寬高。</p>
            {!anchors && <div className={styles.rowFormActions}><button type="button" onClick={() => { setAnchors([]); setDraftRow(null); setRowErrors([]); }}>開始標記錨點</button></div>}
            {anchors && <>
              {!anchors.length && <p>在畫布空白處點選即可標記。</p>}
              {!!anchors.length && <ul className={styles.anchorList}>{anchors.map((anchor, index) => <li key={`${index}:${anchor.x}:${anchor.y}`}>
                <span>{Math.round(anchor.x)}, {Math.round(anchor.y)}</span>
                <input type="number" aria-label={`第 ${index + 1} 個錨點的格號`} value={anchor.index} onChange={(event) => { const next = Number(event.target.value); changeAnchors(anchors.map((item, position) => position === index ? { ...item, index: Number.isFinite(next) ? next : item.index } : item)); }} />
                <button type="button" aria-label={`移除第 ${index + 1} 個錨點`} onClick={() => changeAnchors(anchors.filter((item, position) => position !== index))}>移除</button>
              </li>)}</ul>}
              {anchorInference?.ok && <p>格數 {anchorInference.inference.slotCount}・起始編號 {anchorInference.inference.startNumber}・最大偏差 {anchorInference.inference.residual.toFixed(1)}</p>}
              <div className={styles.rowFormActions}><button type="button" onClick={() => { setAnchors(null); setDraftRow(null); setRowErrors([]); }}>取消標記</button><button type="button" className={styles.rowConfirm} disabled={!anchorInference?.ok} onClick={inferDraftRow}>推算草稿</button></div>
            </>}
            {draftRow && <>
              <ul className={styles.draftList}>{draftRow.slots.map((slot, index) => <li key={slot.code}>
                <label><input type="checkbox" checked={draftRow.keep[index]} onChange={(event) => setDraftRow({ ...draftRow, keep: draftRow.keep.map((kept, position) => position === index ? event.target.checked : kept) })} />{slot.code}</label>
              </li>)}</ul>
              <div className={styles.rowFormActions}><button type="button" onClick={() => { setDraftRow(null); setRowErrors([]); }}>捨棄草稿</button><button type="button" className={styles.rowConfirm} disabled={!confirmedDraftSlots(draftRow).length} onClick={placeDraftRow}>加入確認的 {confirmedDraftSlots(draftRow).length} / {draftRow.slots.length} 格</button></div>
            </>}
          </div>
          </details>
        </div>}
        {!rowForm && !!copyableSlots && <div className={styles.rowFormActions}><button type="button" disabled={!copySource} onClick={startRowCopies}>複製多排</button>{!copySource && <p className={styles.hint}>請選取同一排的攤位。</p>}</div>}
        {!rowForm && copySourceRow && <><label><span>排標籤位置</span><select value={copySourceRow.labelSide ?? ""} onChange={event => updateRow(copyItems[0].rowIndex, { labelSide: (event.target.value || undefined) as MapRowLabelSide | undefined })}><option value="">預設（{copySourceRow.orientation === "vertical" ? "上方" : "下方"}）</option><option value="above">上方</option><option value="below">下方</option><option value="left">左側</option><option value="right">右側</option></select></label>{!rowLabels.has(mapMarkerLabelKey("row", copySourceRow.label)) && <p className={styles.hint}>標籤目前無法完整顯示；可調整位置或放大檢視。</p>}</>}
        {selections.length > 1 && !activeSegmentFrame && !rowForm && <>
          <div className={styles.selectionTitle}><small>已選取</small><b>{selections.length} 個元素</b></div>
          {!sharedEdgeDraft && <>
          <div className={styles.batchTools}>
            <button type="button" className={styles.batchWide} onClick={mergeSelectedSlots} disabled={!slotMerge.ok}>合併為一格{slotMerge.ok ? ` ${slotMerge.plan.slot.code}` : ""}</button>
            <button type="button" className={styles.batchWide} onClick={autoArrangeSelection}>自動對齊</button>
            <button type="button" className={styles.batchWide} onClick={previewSegmentEdges} disabled={!sharedEdges.ok}>同步上下邊界{sharedEdges.ok ? ` ${sharedEdges.columns} 排 × ${sharedEdges.cells} 格` : ""}</button>
            <button type="button" onClick={() => alignSelection("left")}>靠左對齊</button>
            <button type="button" onClick={() => alignSelection("right")}>靠右對齊</button>
            <button type="button" onClick={() => alignSelection("top")}>靠上對齊</button>
            <button type="button" onClick={() => alignSelection("bottom")}>靠下對齊</button>
          </div>
          {/* The reason sits with the button it turns off, and only while every
            * selected element is a booth: a set that mixes in a pillar is a set
            * nobody meant to merge, and saying so would be noise. */}
          {!slotMerge.ok && copyableSlots === selections.length && <p className={styles.hint}>{slotMerge.errors[0]}</p>}
          {!sharedEdges.ok && <p className={styles.hint}>同步上下邊界：{sharedEdges.errors[0]}</p>}
          </>}
          {sharedEdgeDraft && <section className={styles.sharedEdgePanel} aria-label="同步上下邊界預覽">
            <b>同步上下邊界</b>
            <p role="status">{sharedEdges.ok ? `${sharedEdges.columns} 排 × ${sharedEdges.cells} 格。` : ""}綠色外框為預覽，尚未套用。</p>
            <div className={styles.fields}>{(["top", "bottom"] as const).map(edge => <label key={edge}>
              <span>{edge === "top" ? "上界 Y" : "下界 Y"}</span>
              <input type="number" step="any" min="0" max={layout.height} value={sharedEdgeDraft[edge]} aria-invalid={!sharedEdgePreview?.ok} aria-describedby={!sharedEdgePreview?.ok ? "shared-edge-errors" : undefined} onChange={event => setSharedEdgeDraft({ ...sharedEdgeDraft, [edge]: event.target.value })} />
            </label>)}</div>
            {sharedEdgePreview && !sharedEdgePreview.ok && <p id="shared-edge-errors" className={styles.rowErrors} role="alert">{sharedEdgePreview.errors[0]}</p>}
            <p>保留左右位置、寬度與攤位代碼。</p>
            <div className={styles.rowFormActions}><button type="button" onClick={() => setSharedEdgeDraft(null)}>取消預覽</button><button type="button" className={styles.rowConfirm} disabled={!sharedEdgePreview?.ok} onClick={applySharedSegmentEdges}>套用上下邊界</button></div>
          </section>}
          <button className={styles.remove} onClick={removeSelection}>移除選取的元素</button>
        </>}
        {selection && !activeSegmentFrame && !rowForm && <>
          <div className={styles.selectionTitle}><small>{selection.kind === "slot" ? "一般攤位" : selection.kind === "pillar" ? "柱子" : selection.kind === "access" ? "出入口" : selection.kind === "service" ? "服務設施" : selection.kind === "space-mark" ? "保留／取消格" : selection.kind === "note" ? "文字註記" : selection.kind === "path" ? "動線箭頭" : selection.kind === "floor" ? "場館外框" : "非一般攤位區"}</small><b>{selection.kind === "floor" ? layout.template : selectedSlot?.code ?? selectedPillar?.id ?? selectedAccess?.id ?? (selectedService && (selectedService.label || MAP_FACILITY_TYPE_LABELS[selectedService.kind])) ?? (selectedSpaceMark && MAP_SPACE_MARK_LABELS[selectedSpaceMark.kind]) ?? selectedNote?.text ?? (selectedPath && `動線箭頭 ${selection.kind === "path" ? selection.itemIndex + 1 : ""}`) ?? (selectedLandmarkKind && (selectedLandmark?.label || PLACEMENT_LABELS[selectedLandmarkKind])) ?? "未命名"}</b></div>
          {selectedSlot && selectedSlotSelection && <><label className={styles.wide}><span>攤位代碼</span><input {...trimmedField(selectedSlot.code, (next) => commit((draft) => { draft.rows[selectedSlotSelection.rowIndex].slots[selectedSlotSelection.itemIndex].code = next; }, `field:${activeKey}:code`))} /></label><label className={styles.wide}><span>所屬排標籤</span><input {...trimmedField(layout.rows[selectedSlotSelection.rowIndex].label, (next) => updateRow(selectedSlotSelection.rowIndex, { label: next }, `row:${selectedSlotSelection.rowIndex}:label`))} /></label><label className={styles.wide}><span>所屬排方向</span><select value={layout.rows[selectedSlotSelection.rowIndex].orientation} onChange={(event) => updateRow(selectedSlotSelection.rowIndex, { orientation: event.target.value as MapOrientation })}><option value="vertical">直排</option><option value="horizontal">橫排</option></select></label></>}
          {selectedPillar && selectedPillarSelection && <label className={styles.wide}><span>柱子代號</span><input {...trimmedField(selectedPillar.id, (next) => commit((draft) => { draft.pillars[selectedPillarSelection.itemIndex].id = next; }, `field:${activeKey}:id`))} /></label>}
          {selectedLandmark && selectedLandmarkSelection && <><label className={styles.wide}><span>{selectedLandmarkKind === "blocked" ? "顯示名稱（選填）" : "顯示名稱"}</span><input value={selectedLandmark.label ?? ""} onChange={(event) => { const stableKind = resolveMapLandmarkKind(selectedLandmark); commit((draft) => { draft.landmarks[selectedLandmarkSelection.itemIndex].kind = stableKind; draft.landmarks[selectedLandmarkSelection.itemIndex].label = event.target.value; }, `field:${activeKey}:label`); }} /></label><label className={styles.wide}><span>區域類型</span><select value={selectedLandmarkKind} onChange={(event) => { const kind = event.target.value as MapLandmarkKind; const label = areaLabelForKind(selectedLandmark.label, resolveMapLandmarkKind(selectedLandmark), kind); commit((draft) => { Object.assign(draft.landmarks[selectedLandmarkSelection.itemIndex], { kind, label }); }); }}>{MAP_LANDMARK_KINDS.map((kind) => <option key={kind} value={kind}>{PLACEMENT_LABELS[kind]}</option>)}</select></label></>}
          {selectedAccess && <><label className={styles.wide}><span>顯示名稱</span><input value={selectedAccess.label} onChange={(event) => updateAccess({ label: event.target.value }, `field:${activeKey}:label`)} /></label><label><span>類型</span><select value={selectedAccess.kind} onChange={(event) => updateAccess({ kind: event.target.value as MapAccessKind })}><option value="entrance">入口</option><option value="exit">出口</option><option value="both">出入兩用</option></select></label><label><span>方向</span><select value={selectedAccess.direction} onChange={(event) => updateAccess({ direction: event.target.value as MapAccessDirection })}>{MAP_ACCESS_DIRECTIONS.map((direction) => <option key={direction} value={direction}>{ACCESS_DIRECTION_LABELS[direction]}</option>)}</select></label></>}
          {selectedService && <><label className={styles.wide}><span>類型</span><select value={selectedService.kind} onChange={(event) => updateService({ kind: event.target.value as MapServicePointKind })}>{MAP_SERVICE_POINT_KINDS.map((kind) => <option key={kind} value={kind}>{MAP_FACILITY_TYPE_LABELS[kind]}</option>)}</select></label><label className={styles.wide}><span>名稱（選填）</span><input value={selectedService.label ?? ""} maxLength={MAP_SERVICE_POINT_LABEL_LIMIT} placeholder={MAP_FACILITY_TYPE_LABELS[selectedService.kind]} onChange={(event) => updateService({ label: event.target.value }, `field:${activeKey}:label`)} /></label></>}
          {selectedSpaceMark && selection?.kind === "space-mark" && <><label className={styles.wide}><span>類型</span><select value={selectedSpaceMark.kind} onChange={event => { const itemIndex = selection.itemIndex; commit(draft => { draft.spaceMarks![itemIndex].kind = event.target.value as MapSpaceMarkKind; }); }}>{MAP_SPACE_MARK_KINDS.map(kind => <option key={kind} value={kind}>{MAP_SPACE_MARK_LABELS[kind]}</option>)}</select></label><p className={styles.hint}>此標記不會改動攤位名單。</p></>}
          {selectedNote && selection?.kind === "note" && <><label className={styles.wide}><span>註記文字</span><textarea value={selectedNote.text} maxLength={MAP_NOTE_MAX_LENGTH} rows={3} onChange={event => { const itemIndex = selection.itemIndex; commit(draft => { draft.notes![itemIndex].text = event.target.value; }, `field:${activeKey}:text`); }} /></label><p className={styles.hint}>最多 120 字、3 行；時段依這張地圖的活動日填寫。</p></>}
          {selectedPath && selection?.kind === "path" && <div>{selectedPath.points.map((point, index) => <div className={styles.fields} key={index}>{numberField(`箭頭頂點 ${index + 1} X`, point.x, value => updatePathPoints(selection.itemIndex, selectedPath.points.map((item, position) => position === index ? { ...item, x: clamp(value, 0, layout.width) } : item), `field:${activeKey}:vertex:${index}:x`))}{numberField(`箭頭頂點 ${index + 1} Y`, point.y, value => updatePathPoints(selection.itemIndex, selectedPath.points.map((item, position) => position === index ? { ...item, y: clamp(value, 0, layout.height) } : item), `field:${activeKey}:vertex:${index}:y`))}<button disabled={selectedPath.points.length <= 2} onClick={() => updatePathPoints(selection.itemIndex, selectedPath.points.filter((_, position) => position !== index))}>移除頂點 {index + 1}</button>{index < selectedPath.points.length - 1 && <button disabled={selectedPath.points.length >= MAP_PATH_MAX_POINTS} onClick={() => { const next = selectedPath.points[index + 1]; const points = selectedPath.points.map(item => ({ ...item })); points.splice(index + 1, 0, { x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 }); updatePathPoints(selection.itemIndex, points); }}>插入頂點</button>}</div>)}</div>}
          <div className={styles.fields}>
            {numberField("X", selectedPoint?.x ?? selectedRect?.x ?? 0, (value) => selectedPoint ? updatePoint({ x: value }, `field:${activeKey}:x`) : updateRect({ x: value }, `field:${activeKey}:x`))}
            {numberField("Y", selectedPoint?.y ?? selectedRect?.y ?? 0, (value) => selectedPoint ? updatePoint({ y: value }, `field:${activeKey}:y`) : updateRect({ y: value }, `field:${activeKey}:y`))}
            {selectedRect && numberField("寬", selectedRect.width, (value) => updateRect({ width: value }, `field:${activeKey}:width`), selection.kind === "path" && selectedRect.width === 0)}
            {selectedRect && numberField("高", selectedRect.height, (value) => updateRect({ height: value }, `field:${activeKey}:height`), selection.kind === "path" && selectedRect.height === 0)}
          </div>
          {shapeSelection && selectedShape && <><button onClick={() => startShapeDrawing(shapeSelection)}>重新描繪多邊形</button>{selectedShape.points && <><button onClick={() => { const target = shapeSelection; commit(draft => { delete (rectFor(draft, target) as MapShape).points; }); }}>改成矩形</button><details><summary>多邊形頂點（{selectedShape.points.length}）</summary>{selectedShape.points.map((point, index) => <div className={styles.fields} key={index}>{numberField(`頂點 ${index + 1} X`, point.x, value => updateShapePoints(shapeSelection, selectedShape.points!.map((p, i) => i === index ? { ...p, x: value } : p), `field:vertex:${activeKey}:${index}:x`))}{numberField(`頂點 ${index + 1} Y`, point.y, value => updateShapePoints(shapeSelection, selectedShape.points!.map((p, i) => i === index ? { ...p, y: value } : p), `field:vertex:${activeKey}:${index}:y`))}<button disabled={selectedShape.points!.length <= 3} onClick={() => updateShapePoints(shapeSelection, selectedShape.points!.filter((_, i) => i !== index))}>移除頂點 {index + 1}</button><button disabled={selectedShape.points!.length >= 200} onClick={() => { const points = selectedShape.points!.map(p => ({ ...p })); const next = points[(index + 1) % points.length]; points.splice(index + 1, 0, { x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 }); updateShapePoints(shapeSelection, points); }}>插入頂點</button></div>)}</details></>}</>}
          {selection.kind !== "floor" && <button className={styles.remove} onClick={removeSelection}>移除此元素</button>}
          <p className={styles.hint}>{selectedLandmarkKind === "enterprise" ? "拖曳移動或縮放時會貼齊相鄰企業攤；按住 Alt 可暫停吸附。" : isPointSelection(selection) ? "拖曳會直接更新預覽。" : "拖曳物件可移動，拖曳四角可調整大小。"}{selection.kind !== "floor" && " 按 Delete 可移除選取的元素。"}</p>
        </>}
        </div>
        </>}
      </aside>
    </div>
    </div>
  </section></MapEditorSurface>;
}
