/** Types, labels and helpers shared by the organizer workspace panels.
 *
 * These left `organizer-app.tsx` with the panels that use them (#224). They
 * are the pieces more than one panel needs, so they belong beside the panels
 * rather than inside whichever file happened to hold them first.
 */
import { useEffect, useState } from "react";
import { PortalError } from "../circle-editor-client";
import { type OrganizerEventDetail, type OrganizerEventSummary } from "../organizer-client";
import { type OrganizerVenueCatalog } from "../organizer-venue-catalog";
import { type OrganizerEventDraft, type OrganizerValidationIssue } from "../organizer-event";
import { type OrganizerWorkspaceSection } from "../organizer-workspace";
import { getMapTemplateMetadata, hasMapTemplateRecognizer, listMapTemplateOptions } from "../map-template-registry";

export type Notice = { kind: "idle" | "busy" | "ok" | "error"; message: string };
export type PendingNavigation = { description: string; run: () => void };
export const IDLE: Notice = { kind: "idle", message: "" };
export const SECTION_LABEL: Record<OrganizerWorkspaceSection, string> = {
  event: "活動",
  venue: "場館與場地",
  import: "攤位名單",
  map: "地圖",
  review: "檢查與發布",
};
export const organizerSectionLabel = (detail: OrganizerEventDetail, section: OrganizerWorkspaceSection) =>
  detail.event.operation === "AMEND" && section === "import" ? "名單修正" : SECTION_LABEL[section];
export const READINESS_LABEL = {
  complete: "已完成",
  available: "可開始",
  needs_attention: "需要處理",
  blocked: "需先完成前面步驟",
} as const;

/** Every step in the top progress bar states its concrete readiness or what
 * blocks it, instead of leaving a generic "需先完成前面步驟" or "需要處理". */
export function organizerSectionStateLabel(
  detail: Pick<OrganizerEventDetail, "event" | "workspace"> & Partial<Pick<OrganizerEventDetail, "draft" | "import">>,
  item: OrganizerEventDetail["workspace"]["readiness"]["sections"][number],
) {
  const { readiness } = detail.workspace;
  const sections = Object.fromEntries(readiness.sections.map((s) => [s.id, s.state])) as Record<OrganizerWorkspaceSection, typeof item.state>;
  const sectionBlockers = readiness.blockers.filter((b) => b.section === item.id && b.code !== "validation_required" && b.code !== "submission_required");

  if (item.id === "event") {
    if (item.state === "complete") return "已完成";
    if (sectionBlockers.length > 0) {
      const allMissing = sectionBlockers.every((b) => b.code.startsWith("missing_") || b.code === "invalid_source_url");
      return allMissing ? `缺 ${sectionBlockers.length} 項` : `待修正 ${sectionBlockers.length} 項`;
    }
    return READINESS_LABEL[item.state];
  }

  if (item.id === "venue") {
    if (item.state === "complete") return "已完成";
    if (detail.draft && detail.draft.venue.assignments.length === 0) return "尚未選擇場地";
    if (sectionBlockers.length > 0) {
      const allMissing = sectionBlockers.every((b) => b.code.startsWith("missing_"));
      return allMissing ? (sectionBlockers.length === 1 && sectionBlockers[0].code === "missing_venue" ? "尚未選擇場地" : `缺 ${sectionBlockers.length} 項`) : `待修正 ${sectionBlockers.length} 項`;
    }
    return READINESS_LABEL[item.state];
  }

  if (item.id === "import") {
    const amend = detail.event.operation === "AMEND";
    if (item.state === "complete") {
      return !amend && detail.import ? `已完成（${detail.import.rows.length.toLocaleString()} 筆）` : "已完成";
    }
    if (item.state === "available") return amend ? "可開始" : "尚未匯入";
    if (item.state === "needs_attention") return sectionBlockers.length > 0 ? `待修正 ${sectionBlockers.length} 項` : "需要處理";
    if (sections.event !== "complete" && sections.venue !== "complete") return "需先填活動與場地";
    return sections.event !== "complete" ? "需先完成活動" : "需先選擇場地";
  }

  if (item.id === "map") {
    const expectedMaps = detail.draft ? detail.draft.event.days.length * detail.draft.venue.assignments.length : 0;
    const missingMaps = sectionBlockers.filter((b) => b.code === "missing_map").length;
    const missingBooths = sectionBlockers.filter((b) => b.code === "missing_booth").reduce((sum, b) => sum + (b.count ?? 0), 0);
    if (item.state === "complete") return expectedMaps > 0 ? `已完成（${expectedMaps} 張）` : "已完成";
    if (item.state === "available") return expectedMaps > 0 ? `待建立 ${expectedMaps} 張` : "可開始";
    if (item.state === "needs_attention") {
      if (missingMaps > 0 && expectedMaps > 0) return `已建 ${Math.max(0, expectedMaps - missingMaps)}/${expectedMaps} 張`;
      if (missingBooths > 0) return `待補畫 ${missingBooths} 攤`;
      return sectionBlockers.length > 0 ? `待修正 ${sectionBlockers.length} 項` : "需要處理";
    }
    if (sections.event !== "complete") return "需先完成活動";
    if (sections.venue !== "complete") return "需先選擇場地";
    return detail.import ? "需先修正名單" : "需先匯入名單";
  }

  // review
  if (item.state === "complete") return "已完成";
  if (item.state === "blocked") {
    if (sections.event !== "complete") return "需先完成活動";
    if (sections.venue !== "complete") return "需先選擇場地";
    if (sections.import !== "complete") return detail.import ? "需先修正名單" : "需先匯入名單";
    const missingMaps = readiness.blockers.filter((b) => b.section === "map" && b.code === "missing_map").length;
    return missingMaps > 0 ? `差 ${missingMaps} 張地圖` : "需先修正地圖";
  }
  const status = detail.event.status;
  if (status === "submitted") return "審閱中";
  if (status === "approved") return "等待發布";
  if (status === "publishing") return "發布中";
  if ((status === "draft" || status === "changes_requested")
    && !readiness.blockers.some((blocker) => blocker.code === "validation_required")) return "檢查通過";
  return READINESS_LABEL[item.state];
}
export const STATUS_LABEL: Record<OrganizerEventSummary["status"], string> = {
  draft: "草稿",
  changes_requested: "要求修改",
  submitted: "審閱中",
  approved: "已核准，等待發布",
  publishing: "發布中",
  published: "已發布",
  failed: "發布失敗",
  abandoned: "已終止修正",
};

export const ROLE_LABEL: Record<string, string> = { owner: "成員", editor: "成員", admin: "網站管理者", system: "系統" };
export const STEP_LABEL: Record<OrganizerValidationIssue["step"], string> = {
  event: "活動",
  venue: "場館與場地",
  import: "攤位名單",
  map: "地圖",
  preview: "預覽",
};

/** What picking this template actually does, in the two terms the organizer
 * feels: whether an uploaded floor plan can be recognized, and what the saved
 * map is checked against. */
export function mapTemplatePreview(template: string) {
  const option = listMapTemplateOptions().find((item) => item.id === template);
  const metadata = getMapTemplateMetadata(template);
  const shape = metadata.expectedRows === null || metadata.expectedSlots === null
    ? `${metadata.rowLabel}與${metadata.slotLabel}數量依你畫的版面。`
    : `${metadata.rowLabel}，共 ${metadata.expectedRows} 排、${metadata.expectedSlots} 個${metadata.slotLabel}。`;
  return {
    summary: option?.summary ?? "沿用通用檢查；上傳配置圖後手動編輯攤位。",
    recognizer: hasMapTemplateRecognizer(template) ? "可自動辨識配置圖" : "需手動編輯配置圖",
    shape,
  };
}

export function message(error: unknown) {
  return error instanceof PortalError || error instanceof Error ? error.message : "操作失敗，請稍後再試。";
}

export function organizerVenueSpaceLabel(catalog: OrganizerVenueCatalog, venueSpaceId: string) {
  for (const venue of catalog.venues) {
    const space = venue.spaces.find((item) => item.id === venueSpaceId);
    if (space) return `${venue.name}・${space.name}`;
  }
  return "原場地已不存在";
}

/** Maps are addressed by the day's stable id, which is what the workspace
 * stores and what a map summary comes back with. It is not what the day is
 * called, so nothing showing a map to a person may print it. */
export function organizerDayLabel(days: readonly { id: string; label: string }[], periodKey: string) {
  return days.find((day) => day.id === periodKey)?.label ?? "原活動日已不存在";
}

/** How the organizer workspace says a validation problem.
 *
 * The map validator serves two control surfaces and knows neither: it has
 * booth codes and nothing else -- no day label, no space name, no import file
 * -- so the sentence it can write is necessarily the poorer one. The wording
 * for this surface is built here, where that context exists, and both the
 * 待修正清單 sidebar and the 檢查與發布 check card read it from one place rather than
 * showing two descriptions of the same problem side by side (#223). */
export function organizerIssueMessage(
  issue: { code: string; message: string; target?: string; step?: string; section?: string; boothCodes?: readonly string[]; count?: number },
  catalog: OrganizerVenueCatalog,
  draft: OrganizerEventDraft,
) {
  /* missing_booth is raised by the import step as well, where it means a
   * source row carries no booth code -- a different problem with a different
   * repair. The map wording is therefore keyed on the step as well as the
   * code, never on the code alone. The two shapes the workspace holds a
   * problem in name that step differently: a validation issue carries `step`,
   * a readiness blocker carries `section`. */
  const onMap = (issue.step ?? issue.section) === "map";
  const booths = issue.count ?? issue.boothCodes?.length;
  if (onMap && issue.code === "unknown_booth") {
    return `地圖有 ${booths ?? "部分"} 個攤位代碼未出現在同一天、同一場地的匯入資料。`;
  }
  if (onMap && issue.code === "missing_booth") {
    return `匯入資料有 ${booths ?? "部分"} 個攤位代碼未出現在這份地圖。`;
  }
  if (issue.code === "missing_space_import" && issue.target) {
    return `匯入資料沒有包含 ${organizerVenueSpaceLabel(catalog, issue.target)} 的攤位。`;
  }
  if (issue.code === "missing_map" && issue.target) {
    const [dayId, venueSpaceId] = issue.target.split("/");
    const day = draft.event.days.find((item) => item.id === dayId);
    return `缺少 ${day?.label ?? "活動日"}・${organizerVenueSpaceLabel(catalog, venueSpaceId)} 的地圖。`;
  }
  if (issue.target && issue.code.startsWith("stale_import_")) {
    return `${organizerVenueSpaceLabel(catalog, issue.target)}：${issue.message}`;
  }
  return issue.message;
}

export function takeLoginToken() {
  const url = new URL(window.location.href);
  const token = url.searchParams.get("login");
  if (!token) return null;
  url.searchParams.delete("login");
  window.history.replaceState(null, "", url);
  return token;
}

export function useDesktopViewport() {
  const [isDesktop, setIsDesktop] = useState(() => window.matchMedia("(min-width: 1040px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1040px)");
    const update = () => setIsDesktop(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return isDesktop;
}
