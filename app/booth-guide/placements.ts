import type { EventDefinition } from "../event-catalog";
import type { CircleViewRecord } from "../circle-records";

/** The portal supplies only this circle's placements; retired booths are not destinations. */
export function guidePlacements(event: EventDefinition, circleId: string, records: CircleViewRecord[]) {
  // One guide per day and venue: a circle's booths there belong on one picture.
  return event.days.flatMap(day => event.venueAssignments.map(venue => ({
    id: `${day.id}/${venue.venueSpaceId}`, day: day.id, venue,
    placements: records.map(record => record.placement).filter(placement =>
      placement.eventId === event.id && placement.circleId === circleId && placement.day === day.id &&
      placement.status === "active" && venue.areaIds.includes(placement.area)),
  }))).filter(choice => choice.placements.length > 0);
}
