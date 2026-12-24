import type { EventDefinition } from "../event-catalog";
import { dayDateLabel, eventDayCalendarDate, fullDateRange, shortDate } from "../event-calendar";
import { circlePath, PUBLIC_ORIGIN } from "../seo";
import { localizedHref, type Locale } from "../i18n/locale";

type Venue = Pick<EventDefinition["venueAssignments"][number], "venueName" | "venueSpaceName">;

/** The official facts a callout card and its post state about one booth. */
export function boothFacts(event: EventDefinition, dayId: string | number, venue: Venue, circleId: string, locale: Locale) {
  const day = event.days.find(item => String(item.id) === String(dayId))!;
  const iso = eventDayCalendarDate(event, dayId);
  const full = iso ? dayDateLabel(iso, locale) : day.dateLabel;
  // 8/22（六）; English has no bracketed weekday and is already short.
  const weekday = /[（(].*$/.exec(full)?.[0];
  return {
    day: event.days.length > 1 && day.label !== day.dateLabel ? day.label : "",
    date: iso && weekday ? `${shortDate(iso, locale)}${weekday}` : full,
    fullDate: iso ? `${fullDateRange(iso, iso, locale)}${weekday ?? ""}` : full,
    // 「全館」 only means something next to the building's own name.
    venue: venue.venueSpaceName === "全館" ? venue.venueName : venue.venueSpaceName,
    url: localizedHref(`${PUBLIC_ORIGIN}${circlePath(event.id, circleId)}`, locale),
    hashtag: `#${(event.aliases?.[0] ?? event.name).replace(/[^\p{L}\p{N}_]/gu, "")}`,
  };
}
