import type { EventDefinition } from "./event-catalog";
import type { EventMapLayout } from "./event-map";
import { hakka } from "./hakka-overview";
import type { OverviewBuilding, VenueOverviewRecord } from "./venue-overview.mjs";
import { zhengyan } from "./zhengyan-overview";

export type ReaderOverview = Pick<VenueOverviewRecord, "venueId" | "viewBox" | "layers" | "buildings"> & {
  /** Stacked floor buttons share one physical roof. */
  floorBuildingId?: string;
  /** Keep the station and hall in frame on tall, narrow screens. */
  portrait?: { x: number; width: number };
};

const pier = "venue-ac2dcb26-164f-4e43-bd42-918dabb59511";
const expo = zhengyan.venueId;
const hall1 = "taipei-nangang-exhibition-center-hall-1";
const hall2 = "taipei-nangang-exhibition-center-hall-2";

// https://www.tainex.com.tw/venue/showgrounds/1/1 and /2/1
// North up, about 1.3 m per unit. Footprints, the park and the Wenhu line follow Google Maps.
function nangang(venueId: string): ReaderOverview {
  const first = venueId === hall1;
  const hall = first ? { x: 272, y: 72, width: 143, height: 156 } : { x: 94, y: 126, width: 132, height: 115 };
  const floors = ["4f", "1f"].map((floor, index): OverviewBuilding => ({
    id: floor, venueSpaceId: `${venueId}-${floor}`, label: floor.toUpperCase(),
    roof: "floor", kind: "hall", orientation: "horizontal",
    rect: { x: hall.x + (hall.width - 104) / 2, y: hall.y + 38 + index * 42, width: 104, height: 32 },
  }));
  return {
    venueId, floorBuildingId: first ? "hall1" : "hall2", viewBox: { width: 500, height: 330 },
    layers: {
      areas: [
        { id: "park", kind: "park", rect: { x: 49, y: 8, width: 182, height: 48 } },
        { id: "hall2-grounds", kind: "plaza", rect: { x: 84, y: 118, width: 150, height: 126 } },
        { id: "hall1-grounds", kind: "plaza", rect: { x: 262, y: 62, width: 168, height: 182 } },
      ],
      roads: [
        { id: "jingmao", width: 24, points: [{ x: 246, y: 0 }, { x: 235, y: 330 }], label: "經貿二路", labelAt: { x: 241, y: 165 }, labelAngle: -88 },
        { id: "nangang", width: 22, points: [{ x: 0, y: 251 }, { x: 500, y: 263 }], label: "南港路一段", labelAt: { x: 118, y: 254 } },
        { id: "sanchong", width: 16, points: [{ x: 37, y: 0 }, { x: 32, y: 251 }], label: "三重路", labelAt: { x: 34.5, y: 156 }, labelAngle: -89 },
      ],
      rail: [
        { id: "brown", color: "brown", points: [{ x: 266, y: 0 }, { x: 262, y: 224 }, { x: 271, y: 240 }, { x: 290, y: 248 }, { x: 323, y: 250 }], stations: [] },
        { id: "blue", color: "blue", points: [{ x: 323, y: 250 }, { x: 314, y: 293 }, { x: 296, y: 318 }, { x: 275, y: 332 }],
          stations: [{ id: "tainex", code: "BL23", secondaryCode: "BR24", secondaryColor: "brown", name: "南港展覽館站", secondaryName: "南港展覽館站", color: "blue", x: 323, y: 250 }] },
      ],
      landmarks: [
        { id: "park", kind: "label", x: 140, y: 32, label: "三重世貿公園" },
        // LaLaport sits about 120 m north of the frame, east of the Wenhu line.
        { id: "lalaport", kind: "label", x: 333, y: 16, label: "↑ LaLaport 南港" },
        { id: "hall", kind: "label", x: hall.x + hall.width / 2, y: hall.y + 22, label: first ? "南港展覽館 1 館" : "南港展覽館 2 館" },
      ],
    },
    buildings: [
      { id: "hall1", label: first ? "" : "南港展覽館 1 館", kind: "context", roof: "flat", orientation: "vertical",
        rect: { x: 272, y: 72, width: 143, height: 156 } },
      { id: "hall2", label: first ? "南港展覽館 2 館" : "", kind: "context", roof: "flat", orientation: "horizontal", rect: { x: 94, y: 126, width: 132, height: 115 } },
      ...floors,
    ],
  };
}

export function readerOverview(event: Pick<EventDefinition, "venueAssignments" | "venueOverview">): ReaderOverview | null {
  if (event.venueOverview) return event.venueOverview;
  const id = event.venueAssignments[0]?.venueId;
  const plan = id === expo ? zhengyan : id === hakka.venueId ? hakka : id === hall1 || id === hall2 ? nangang(id) : null;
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
  if (venueId === hakka.venueId) {
    // Upright plans put the hall's south-east end (~147° bearing) at the top.
    // The official drawing is landscape and a quarter turn off, so no flight for it.
    const floor = layout?.floor;
    return floor && floor.width > floor.height ? null : { north: 0, turn: -147, hint: "hakkaDirection", entry } as const;
  }
  if (venueId !== hall1 && venueId !== hall2) return null;
  // Jingmao 2nd Rd faces the west edge of Hall 1 and east edge of Hall 2.
  // Keep north up unless the main entrance corroborates a quarter turn.
  const first = venueId === hall1;
  const floor = layout?.floor;
  const rotated = entry && floor && Math.abs(entry.y - floor.y - (first ? 0 : floor.height)) < floor.height * 0.1;
  if (rotated) return { north: 0, turn: 90, hint: first ? "jingmaoUp" : "jingmaoDown", entry } as const;
  return { north: 0, turn: 0, hint: first ? "jingmaoLeft" : "jingmaoRight", entry } as const;
}
