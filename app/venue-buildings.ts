import { createBlankEventMapLayout, type EventMapLayout, type MapPoint } from "./event-map";
import { polygonBounds, type MapShape } from "./map-shape-geometry";

/** The parts of a hall that stay put from one event to the next, drawn as a
 * small map of its own. Entrances are left out: each event picks its own. */
export type VenueBuilding = Pick<EventMapLayout, "width" | "height" | "floor" | "pillars" | "landmarks"> & Required<Pick<EventMapLayout, "servicePoints">>;

const tenth = (value: number) => Math.round(value * 10) / 10;

/** 客家文化中心 5F 展場。依竣工圖 A2-07 屋頂展覽場所平面圖（111 年 8 月，第 1 版）
 * https://ssl.thcp.org.tw/uploads/articles/3jmFK3EnXv72urguT9Qxmxl2nBD3HS.pdf
 * Written in centimetres from the centre of the hall, x and y as printed on the
 * drawing; `at` turns that a quarter turn left, the way events draw this hall. */
function hakka5F(): VenueBuilding {
  const CM_PER_UNIT = 2.5, MARGIN = 60, HALF_X = 2055, HALF_Y = 1728;
  const at = (x: number, y: number): MapPoint => ({ x: tenth((y + HALF_Y) / CM_PER_UNIT + MARGIN), y: tenth((HALF_X - x) / CM_PER_UNIT + MARGIN) });
  const box = (x0: number, y0: number, x1: number, y1: number) => polygonBounds([at(x0, y0), at(x1, y1)]);
  const polygon = (points: [number, number][]): MapShape => {
    const placed = points.map(([x, y]) => at(x, y));
    return { ...polygonBounds(placed), points: placed };
  };
  const arc = (radius: number, from: number, to: number, steps: number) => Array.from({ length: steps + 1 }, (_, index): [number, number] => {
    const angle = (from + (to - from) * index / steps) * Math.PI / 180;
    return [radius * Math.cos(angle), radius * Math.sin(angle)];
  });
  const wall = (id: string, rect: MapShape) => ({ id, kind: "blocked" as const, label: "", rect });
  return {
    width: 2 * (HALF_Y / CM_PER_UNIT + MARGIN), height: 2 * (HALF_X / CM_PER_UNIT + MARGIN),
    floor: box(-HALF_X, -HALF_Y, HALF_X, HALF_Y),
    pillars: [-1, 1].flatMap(right => [-1, 1].flatMap(down => [[2030, 1700], [1480, 1700], [2030, 1150]].map(([x, y]) => box(right * x - 22, down * y - 22, right * x + 22, down * y + 22))))
      .map((rect, index) => ({ id: `pillar-${index + 1}`, ...rect })),
    // Walls carry no name: the marks below already say what is behind them.
    landmarks: [
      // Each stairwell is drawn together with the plant room behind it.
      wall("stairwell-b", box(1315, -380, HALF_X, 381)),
      wall("stairwell-a", box(-HALF_X, -444, -1302, 443)),
      wall("lift", polygon([[450, -275], [698, -275], [722, -200], [737, -137], [750, 0], [737, 137], [722, 200], [698, 275], [450, 275]])),
      // The opening in the floor: the round well and the flight that leaves it.
      wall("spiral-stair", polygon([...arc(353, 138, 222, 12), ...arc(172, 222, 498, 32)])),
      wall("restroom-men", polygon([[1315, 381], [1315, 711], [1523, 711], [1523, 696], [1330, 696], [1330, 381]])),
      wall("restroom-women", polygon([[1673, 711], [1883, 711], [1883, 381], [1868, 381], [1868, 696], [1673, 696]])),
      // The store room is used by events, so only its partition is drawn.
      wall("store-1", box(-1431, 443, -1416, 555)),
      wall("store-2", box(-1431, 877, -1416, HALF_Y)),
    ],
    servicePoints: [
      { id: "men", kind: "toilet", label: "男廁", ...at(1440, 546) },
      { id: "women", kind: "toilet", label: "女廁", ...at(1790, 546) },
      { id: "stairs-b", kind: "stairs", ...at(1500, 0) },
      { id: "stairs-a", kind: "stairs", ...at(-1480, 0) },
      { id: "stairs-spiral", kind: "stairs", label: "旋轉樓梯", ...at(-230, 0) },
      { id: "lift", kind: "elevator", ...at(560, 0) },
    ],
  };
}

/** 花博公園爭艷館。L 形外框、柱數與廁所依官網的爭艷館展區平面配置圖
 * https://www.expopark.taipei/FieldInfo_Detail.aspx?n=205&s=1
 * That sheet is a small scan marked "about", so the pillar lines and the depth
 * of the missing corner are the ones the FF47 and PF45 plans agree on. In
 * metres from the south-west corner, x to the north and y to the east, the way
 * events draw this hall. */
function expoDome(): VenueBuilding {
  const UNITS_PER_M = 20, MARGIN = 170, LENGTH = 106, WIDTH = 60, CORNER = { x: 30.6, y: 12.5 };
  const at = (x: number, y: number): MapPoint => ({ x: tenth(x * UNITS_PER_M + MARGIN), y: tenth(y * UNITS_PER_M + MARGIN) });
  const outline = [at(CORNER.x, 0), at(LENGTH, 0), at(LENGTH, WIDTH), at(0, WIDTH), at(0, CORNER.y), at(CORNER.x, CORNER.y)];
  const lines = [0.3, 15.6, 30.6, 43.2, 55.8, 68.3, 80.9, 93.6, 105.05];
  // 1.9 m square and flush with the walls; those in the south walls show only in part.
  const pillar = (x: number, y: number) => polygonBounds([at(Math.max(x - 0.95, y < CORNER.y ? CORNER.x : 0), y - 0.95), at(x + 0.95, y + 0.95)]);
  return {
    width: 2 * MARGIN + LENGTH * UNITS_PER_M, height: 2 * MARGIN + WIDTH * UNITS_PER_M,
    floor: { ...polygonBounds(outline), points: outline },
    pillars: [...lines.slice(2).map((x) => pillar(x, 0.95)), ...lines.slice(0, 3).map((x) => pillar(x, 13.5)), ...[32.4, 59.05].flatMap((y) => lines.map((x) => pillar(x, y)))]
      .map((rect, index) => ({ id: `pillar-${index + 1}`, ...rect })),
    landmarks: [],
    // Both restrooms are just outside the hall, against its south and north ends.
    servicePoints: [
      { id: "south", kind: "toilet", ...at(-3, 44) },
      { id: "north", kind: "toilet", ...at(LENGTH + 6.5, 11) },
    ],
  };
}

/** 駁二藝術特區的倉庫。依開拓動漫 2026 駁二動漫祭攤位配置圖，底圖是各倉庫的建築圖
 * https://www.f-2.com.tw/wp-content/uploads/2026/11/2026_FFK_map_2400x1152_sRGB.jpg
 * In pixels of that sheet, the same way up; two corners make a box. The organizer moves
 * its own partitions and store rooms every year, so only what the 2024, 2025 and
 * 2026 sheets all show is here. */
function pier2(outline: [number, number][], walls: Record<string, [number, number][]>, more: { pillars?: [number, number][]; toilet?: [number, number] } = {}): VenueBuilding {
  const SCALE = 2, MARGIN = 100, PILLAR = 4;
  const left = Math.min(...outline.map(([x]) => x)), top = Math.min(...outline.map(([, y]) => y));
  const at = (x: number, y: number): MapPoint => ({ x: tenth((x - left) * SCALE + MARGIN), y: tenth((y - top) * SCALE + MARGIN) });
  const shape = (corners: [number, number][]): MapShape => {
    const placed = corners.map(([x, y]) => at(x, y));
    return { ...polygonBounds(placed), ...(corners.length > 2 ? { points: placed } : {}) };
  };
  const floor = shape(outline);
  return {
    width: floor.width + 2 * MARGIN, height: floor.height + 2 * MARGIN, floor,
    pillars: (more.pillars ?? []).map(([x, y], index) => ({ id: `pillar-${index + 1}`, ...shape([[x - PILLAR, y - PILLAR], [x + PILLAR, y + PILLAR]]) })),
    landmarks: Object.entries(walls).map(([id, corners]) => ({ id, kind: "blocked", label: "", rect: shape(corners) })),
    servicePoints: more.toilet ? [{ id: "toilet", kind: "toilet", ...at(...more.toilet) }] : [],
  };
}

const BUILDINGS: ReadonlyMap<string, VenueBuilding> = new Map([
  ["taipei-hakka-cultural-center-5f-exhibition-hall", hakka5F()],
  ["zhengyan-exhibition-area", expoDome()],
  // 駁二 P2。左牆兩處內縮；上方兩間房與斜牆的控制室、下牆的設備櫃不開放。
  ["venue-space-eadbca63-d6ff-4e2c-ba17-babddf136acd", pier2(
    [[82, 80.5], [450.5, 80.5], [450.5, 1123.5], [82, 1123.5], [82, 1043], [98.5, 1043], [98.5, 965], [82, 965], [82, 318], [98.5, 318], [98.5, 241], [82, 241]],
    { "top-left": [[82, 80.5], [110.5, 241]], "top-right": [[381.5, 80.5], [450.5, 80.5], [450.5, 321], [417.5, 321], [381.5, 241]], cabinets: [[222.5, 1109], [364.5, 1123.5]] },
  )],
  // 駁二 P3。下方中間兩格有時是倉庫、有時是攤位，不算建築。
  ["venue-space-19eb8f3b-741d-484d-a1d8-f31a0fac33b1", pier2(
    [[556.5, 81], [923, 81], [923, 1117], [556.5, 1117], [556.5, 318], [573, 318], [573, 241], [556.5, 241]],
    { "bottom-left": [[556.5, 1038.5], [706, 1117]], "bottom-right": [[848.5, 1043], [923, 1117]] },
  )],
  // 駁二 B4。電機／消防機房裡側有一間從場內進出的廁所。
  ["venue-space-b5f160f6-1aca-40d3-aaca-beed918fc405", pier2(
    [[1378.5, 101], [1621, 101], [1621, 1083], [1378.5, 1083]],
    { "plant-room": [[1378.5, 101], [1467.5, 101], [1467.5, 203.5], [1428, 203.5], [1428, 165], [1378.5, 165]] },
    { toilet: [1393, 183] },
  )],
  // 駁二自行車倉庫。中央一排 13 根柱子，右下長條房間不開放。
  ["venue-space-d8ffcedb-e0f7-4ced-bcd6-b4de6c2a912e", pier2(
    [[1822, 105], [2281, 105], [2281, 1023], [1822, 1023]],
    { "bottom-right": [[2202, 552.5], [2281, 1023]] },
    { pillars: Array.from({ length: 13 }, (_, index): [number, number] => [2051.5, 169 + 65.6 * index]) },
  )],
]);

export function venueBuildingFor(venueSpaceId: string): VenueBuilding | null {
  return BUILDINGS.get(venueSpaceId) ?? null;
}

/**
 * Fits a building to the map's own outline and swaps it in for the outline,
 * pillars and walls. Booths, entrances, notes and other areas are the event's
 * and stay as they are; a service already marked nearby is not marked twice,
 * and one that falls off a closely cropped plan is left out.
 * The result is ordinary map content: later changes here never reach it.
 */
export function applyVenueBuilding(layout: EventMapLayout, building: VenueBuilding): EventMapLayout {
  const { floor: from } = building, { floor: to } = layout;
  const scaleX = to.width / from.width, scaleY = to.height / from.height;
  const point = ({ x, y }: MapPoint) => ({ x: tenth(to.x + (x - from.x) * scaleX), y: tenth(to.y + (y - from.y) * scaleY) });
  const place = ({ x, y, width, height, points }: MapShape): MapShape => {
    const placed = (points ?? [{ x, y }, { x: x + width, y: y + height }]).map(point);
    return { ...polygonBounds(placed), ...(points ? { points: placed } : {}) };
  };
  const services = layout.servicePoints ?? [];
  const added = building.servicePoints.map((service) => ({ ...service, id: globalThis.crypto.randomUUID(), ...point(service) }))
    .filter(({ kind, x, y }) => x >= 0 && y >= 0 && x <= layout.width && y <= layout.height
      && !services.some((marked) => marked.kind === kind && Math.hypot(marked.x - x, marked.y - y) < to.width / 5));
  return {
    ...layout,
    floor: place(from),
    pillars: building.pillars.map(({ id, ...rect }) => ({ id, ...place(rect) })),
    landmarks: [
      ...layout.landmarks.filter(({ kind }) => kind !== "blocked"),
      ...building.landmarks.map((landmark) => ({ ...landmark, id: globalThis.crypto.randomUUID(), rect: place(landmark.rect) })),
    ],
    ...(services.length || added.length ? { servicePoints: [...services, ...added] } : {}),
  };
}

/** A new map that starts from the building instead of an empty canvas. */
export function createVenueBuildingLayout(template: string, building: VenueBuilding): EventMapLayout {
  return applyVenueBuilding({ ...createBlankEventMapLayout(template, building.width, building.height), floor: building.floor }, building);
}
