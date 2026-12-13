import type { EventDefinition } from "./event-catalog";
import type { EventMapLayout } from "./event-map";
import type { OverviewBuilding, VenueOverviewRecord } from "./venue-overview.mjs";

export type ReaderOverview = Pick<VenueOverviewRecord, "venueId" | "viewBox" | "layers" | "buildings"> & {
  /** Stacked floor buttons share one physical roof. */
  floorBuildingId?: string;
};

const pier = "venue-ac2dcb26-164f-4e43-bd42-918dabb59511";
const expo = "taipei-expo-park-zhengyan-hall";
const hall1 = "taipei-nangang-exhibition-center-hall-1";
const hall2 = "taipei-nangang-exhibition-center-hall-2";

// North-up orientation sketches for earlier publications without a campus layer.
// https://www.expopark.taipei/FieldInfo_Detail.aspx?n=205&s=1
const zhengyan: ReaderOverview = {
  venueId: expo,
  viewBox: { width: 460, height: 340 },
  layers: {
    areas: [
      { id: "park", kind: "park", rect: { x: 96, y: 0, width: 364, height: 340 } },
      { id: "plaza", kind: "plaza", rect: { x: 105, y: 72, width: 269, height: 220 } },
      { id: "court", kind: "courtyard", rect: { x: 257, y: 106, width: 62, height: 166 } },
    ],
    roads: [
      { id: "yumen", width: 18, points: [{ x: 102, y: 0 }, { x: 86, y: 340 }], label: "玉門街", labelAt: { x: 94, y: 191 }, labelAngle: -87 },
      { id: "minzu", width: 20, points: [{ x: 0, y: 302 }, { x: 460, y: 302 }], label: "民族西路", labelAt: { x: 212, y: 302 } },
      { id: "zhongshan", width: 22, points: [{ x: 407, y: 0 }, { x: 371, y: 340 }], label: "中山北路三段", labelAt: { x: 389, y: 169 }, labelAngle: -84 },
    ],
    rail: [{ id: "red", color: "red", points: [{ x: 66, y: 0 }, { x: 49, y: 340 }],
      stations: [{ id: "yuanshan", code: "R14", name: "圓山站", color: "red", x: 63, y: 54 }] }],
    landmarks: [
      { id: "park", kind: "label", x: 236, y: 40, label: "花博公園圓山園區" },
      { id: "court", kind: "label", x: 288, y: 189, label: "中庭廣場" },
    ],
  },
  buildings: [
    { id: "expo", venueSpaceId: "zhengyan-exhibition-area", label: "爭艷館", roof: "flat", kind: "hall", orientation: "vertical",
      rect: { x: 141, y: 106, width: 102, height: 153 },
      points: [{ x: 141, y: 106 }, { x: 243, y: 106 }, { x: 243, y: 259 }, { x: 162, y: 259 }, { x: 162, y: 208 }, { x: 141, y: 208 }] },
    { id: "arcade", label: "長廊", roof: "flat", kind: "context", orientation: "vertical", rect: { x: 327, y: 106, width: 34, height: 153 } },
  ],
};

// https://www.tainex.com.tw/venue/showgrounds/1/1 and /2/1
function nangang(venueId: string): ReaderOverview {
  const first = venueId === hall1;
  const floors = ["4f", "1f"].map((floor, index): OverviewBuilding => ({
    id: floor, venueSpaceId: `${venueId}-${floor}`, label: floor.toUpperCase(),
    roof: "floor", kind: "hall", orientation: "horizontal",
    rect: { x: first ? 294 : 93, y: 115 + index * 58, width: 104, height: 34 },
  }));
  return {
    venueId, floorBuildingId: first ? "hall1" : "hall2", viewBox: { width: 500, height: 330 },
    layers: {
      areas: [
        { id: "park", kind: "park", rect: { x: 86, y: 21, width: 135, height: 39 } },
        { id: "grounds", kind: "plaza", rect: { x: 45, y: 75, width: 390, height: 165 } },
      ],
      roads: [
        { id: "jingmao", width: 24, points: [{ x: 252, y: 0 }, { x: 232, y: 330 }], label: "經貿二路", labelAt: { x: 243, y: 153 }, labelAngle: -87 },
        { id: "nangang", width: 22, points: [{ x: 0, y: 251 }, { x: 500, y: 263 }], label: "南港路一段", labelAt: { x: 118, y: 254 } },
        { id: "sanchong", width: 16, points: [{ x: 43, y: 0 }, { x: 29, y: 251 }], label: "三重路", labelAt: { x: 35, y: 156 }, labelAngle: -87 },
      ],
      rail: [
        { id: "brown", color: "brown", points: [{ x: 248, y: 0 }, { x: 236, y: 228 }, { x: 300, y: 239 }], stations: [] },
        { id: "blue", color: "blue", points: [{ x: 0, y: 322 }, { x: 246, y: 295 }, { x: 300, y: 239 }],
          stations: [{ id: "tainex", code: "BL23", secondaryCode: "BR24", secondaryColor: "brown", name: "南港展覽館站", secondaryName: "南港展覽館站", color: "blue", x: 300, y: 239 }] },
      ],
      landmarks: [
        { id: "park", kind: "label", x: 154, y: 45, label: "三重世貿公園" },
        { id: "hall", kind: "label", x: first ? 346 : 145, y: 103, label: first ? "南港展覽館 1 館" : "南港展覽館 2 館" },
      ],
    },
    buildings: [
      { id: "hall1", label: first ? "" : "南港展覽館 1 館", kind: "context", roof: "flat", orientation: "horizontal",
        rect: { x: 265, y: 70, width: 191, height: 156 },
        points: [{ x: 265, y: 70 }, { x: 456, y: 70 }, { x: 408, y: 226 }, { x: 265, y: 226 }] },
      { id: "hall2", label: first ? "南港展覽館 2 館" : "", kind: "context", roof: "flat", orientation: "horizontal", rect: { x: 74, y: 86, width: 142, height: 140 } },
      ...floors,
    ],
  };
}

export function readerOverview(event: Pick<EventDefinition, "venueAssignments" | "venueOverview">): ReaderOverview | null {
  if (event.venueOverview) return event.venueOverview;
  const id = event.venueAssignments[0]?.venueId;
  const plan = id === expo ? zhengyan : id === hall1 || id === hall2 ? nangang(id) : null;
  return plan && event.venueAssignments.every(space =>
    space.venueId === id && plan.buildings.some(b => b.venueSpaceId === space.venueSpaceId)) ? plan : null;
}

export function venueOrientation(venueId: string, layout?: Pick<EventMapLayout, "floor" | "accessPoints">, buildingId?: string) {
  const doors = layout?.accessPoints.filter(point => point.kind !== "exit") ?? [];
  const entry = doors.find(p => /^(一般入口|一般出入口|正門|主要入口|主入口)$/.test(p.label.trim()))
    ?? doors.find(p => /^(入口|出入口)$/.test(p.label.trim()));
  // A left camera turn moves the artwork clockwise. Pier-2's schematic
  // straightens the P3 → P2 axis (~116° bearing) to run horizontally.
  if (venueId === pier) {
    const hint = buildingId === "bike" ? "bikeDirection" : buildingId === "b4" ? "b4Direction" : "pierDirection";
    return { north: -26, turn: 90, hint, entry } as const;
  }
  if (venueId === expo) return { north: 0, turn: 90, hint: "expoDirection", entry } as const;
  if (venueId !== hall1 && venueId !== hall2) return null;
  // Jingmao 2nd Rd faces the west edge of Hall 1 and east edge of Hall 2.
  // Keep north up unless the main entrance corroborates a quarter turn.
  const first = venueId === hall1;
  const floor = layout?.floor;
  const rotated = entry && floor && Math.abs(entry.y - floor.y - (first ? 0 : floor.height)) < floor.height * 0.1;
  if (rotated) return { north: 0, turn: 90, hint: first ? "jingmaoUp" : "jingmaoDown", entry } as const;
  return { north: 0, turn: 0, hint: first ? "jingmaoLeft" : "jingmaoRight", entry } as const;
}
