import {
  validateOrganizerEventDraft,
  type OrganizerCandidateStatus,
  type OrganizerEventDraft,
  type OrganizerValidationIssue,
} from "./organizer-event";

export const ORGANIZER_GUIDED_TASKS = ["identity_source", "days", "venue"] as const;
export type OrganizerGuidedTask = typeof ORGANIZER_GUIDED_TASKS[number];

export const ORGANIZER_WORKSPACE_SECTIONS = ["event", "venue", "import", "map", "review"] as const;
export type OrganizerWorkspaceSection = typeof ORGANIZER_WORKSPACE_SECTIONS[number];
type OrganizerWorkspaceSectionState = "complete" | "available" | "needs_attention" | "blocked";

type OrganizerWorkspaceMapScope = { periodKey: string; venueSpaceId: string };

export type OrganizerWorkspaceReadiness = {
  completed: number;
  total: 5;
  suggestedNextSection: OrganizerWorkspaceSection;
  blockers: Array<{ section: OrganizerWorkspaceSection; code: string; message: string; target?: string; count?: number }>;
  sections: Array<{ id: OrganizerWorkspaceSection; state: OrganizerWorkspaceSectionState }>;
};

const IDENTITY_SOURCE_CODES = new Set([
  "missing_name",
  "too_many_aliases",
  "invalid_alias",
  "duplicate_alias",
  "missing_event_id",
  "invalid_event_id",
  "invalid_source_url",
]);
const DAY_CODES = new Set(["missing_days", "invalid_day", "duplicate_day", "too_many_schedule_items", "invalid_schedule_item"]);

export function isOrganizerGuidedTask(value: unknown): value is OrganizerGuidedTask {
  return typeof value === "string" && (ORGANIZER_GUIDED_TASKS as readonly string[]).includes(value);
}

export function isOrganizerWorkspaceSection(value: unknown): value is OrganizerWorkspaceSection {
  return typeof value === "string" && (ORGANIZER_WORKSPACE_SECTIONS as readonly string[]).includes(value);
}

/** 檢查與預覽 was its own section until it merged into review. Stored
 * preferences can still name it, and they resume where it went. */
export function organizerWorkspaceSectionOrDefault(value: unknown): OrganizerWorkspaceSection {
  if (value === "validate") return "review";
  return isOrganizerWorkspaceSection(value) ? value : "event";
}

export function organizerGuidedTaskIssues(
  draft: OrganizerEventDraft,
  task: OrganizerGuidedTask,
): OrganizerValidationIssue[] {
  const issues = validateOrganizerEventDraft(draft).filter((issue) => issue.severity === "error");
  if (task === "identity_source") return issues.filter((issue) => IDENTITY_SOURCE_CODES.has(issue.code));
  if (task === "days") return issues.filter((issue) => DAY_CODES.has(issue.code));
  return issues.filter((issue) => issue.step === "venue");
}

export function organizerOnboardingIssues(draft: OrganizerEventDraft): OrganizerValidationIssue[] {
  return ORGANIZER_GUIDED_TASKS.flatMap((task) => organizerGuidedTaskIssues(draft, task));
}

/** Revalidates persisted import rows whenever the event draft changes. A draft
 * edit must not make old rows silently point at a removed day/space or retain
 * an area that no longer matches the event-specific area mode. */
export function validateOrganizerImportedRowsAgainstDraft(
  draft: OrganizerEventDraft,
  rows: readonly { sourceRow?: number; dayId: string; venueSpaceId: string; areaId: string }[],
): OrganizerValidationIssue[] {
  const days = new Set(draft.event.days.map((day) => day.id));
  const spaces = new Map(draft.venue.assignments.map((assignment) => [assignment.venueSpaceId, assignment]));
  const groups = new Map<string, { issue: OrganizerValidationIssue; count: number }>();
  let omitted = 0;
  const add = (key: string, issue: OrganizerValidationIssue) => {
    const existing = groups.get(key);
    if (existing) {
      existing.count += 1;
      return;
    }
    // A candidate accepts at most 20,000 rows. Bound the response independently
    // so adversarially varied stale identifiers cannot turn one validation into
    // tens of thousands of blockers or a multi-megabyte JSON response.
    if (groups.size >= 100) {
      omitted += 1;
      return;
    }
    groups.set(key, { issue, count: 1 });
  };
  for (const row of rows) {
    const issueBase = { severity: "error" as const, step: "import" as const, row: row.sourceRow, target: row.venueSpaceId };
    if (!days.has(row.dayId)) {
      add(`day\u0000${row.dayId}\u0000${row.venueSpaceId}\u0000${row.areaId}`, {
        ...issueBase, code: "stale_import_day", message: "既有清單的活動日已不在活動設定中，請修正清單並儲存。",
      });
    }
    const assignment = spaces.get(row.venueSpaceId);
    if (!assignment) {
      add(`space\u0000${row.dayId}\u0000${row.venueSpaceId}\u0000${row.areaId}`, {
        ...issueBase, code: "stale_import_space", message: "既有清單的場地已不在活動設定中，請修正清單並儲存。",
      });
      continue;
    }
    if (assignment.areaMode === "none") {
      if (row.areaId !== "ALL") {
        add(`area-mode\u0000${row.dayId}\u0000${row.venueSpaceId}\u0000${row.areaId}`, {
          ...issueBase, code: "stale_import_area_mode", message: "場地已改為無分區，請重新儲存清單以套用無分區設定。",
        });
      }
    } else if (!assignment.areaIds.includes(row.areaId)) {
      add(`area\u0000${row.dayId}\u0000${row.venueSpaceId}\u0000${row.areaId}`, {
        ...issueBase, code: "stale_import_area", message: "既有清單的展區已不在目前的活動設定中，請修正清單並儲存。",
      });
    }
  }
  const issues = [...groups.values()].map(({ issue, count }) => ({
    ...issue,
    message: count > 1 ? `${issue.message}（影響 ${count} 列；${issue.row === 0 ? "含手動群組" : `代表來源列 ${issue.row ?? "未知"}`}。）` : issue.message,
  }));
  if (omitted > 0) {
    issues.push({
      severity: "error", step: "import", code: "stale_import_more",
      message: `另有 ${omitted} 項匯入資料不一致未逐項列出；請修正完整清單並儲存。`,
    });
  }
  return issues;
}

export function getOrganizerWorkspacePrerequisiteIssues(input: {
  draft: OrganizerEventDraft;
  importedRows: number;
  importedVenueSpaceIds?: readonly string[];
  maps: readonly OrganizerWorkspaceMapScope[];
}): OrganizerValidationIssue[] {
  const issues = validateOrganizerEventDraft(input.draft);
  if (input.importedRows === 0) {
    issues.push({
      severity: "error",
      step: "import",
      code: "missing_import",
      message: "請先匯入並確認至少一筆攤位資料。",
    });
  }
  // Areas come from the imported booth list, so this is the first step that
  // can name a space the import never covered.
  if (input.importedRows > 0) {
    const importedSpaces = input.importedVenueSpaceIds ? new Set(input.importedVenueSpaceIds) : null;
    for (const assignment of input.draft.venue.assignments) {
      if (importedSpaces ? importedSpaces.has(assignment.venueSpaceId) : assignment.areaIds.length > 0) continue;
      issues.push({
        severity: "error",
        step: "import",
        code: "missing_space_import",
        target: assignment.venueSpaceId,
        message: "匯入資料沒有包含其中一個已選取場地的攤位。",
      });
    }
  }
  for (const day of input.draft.event.days) {
    for (const assignment of input.draft.venue.assignments) {
      if (!input.maps.some((map) => map.periodKey === day.id && map.venueSpaceId === assignment.venueSpaceId)) {
        issues.push({
          severity: "error",
          step: "map",
          code: "missing_map",
          target: `${day.id}/${assignment.venueSpaceId}`,
          message: `缺少 ${day.label}其中一個已選取場地的地圖。`,
        });
      }
    }
  }
  return issues;
}

export function evaluateOrganizerWorkspaceReadiness(input: {
  draft: OrganizerEventDraft;
  importedRows: number;
  maps: readonly OrganizerWorkspaceMapScope[];
  validationIssues?: readonly OrganizerValidationIssue[];
  currentVersion: number;
  lastValidatedVersion: number | null;
  status: OrganizerCandidateStatus;
}): OrganizerWorkspaceReadiness {
  const issues = (input.validationIssues ?? getOrganizerWorkspacePrerequisiteIssues(input))
    .filter((issue) => issue.severity === "error");
  const eventComplete = !issues.some((issue) => issue.step === "event");
  const venueComplete = !issues.some((issue) => issue.step === "venue");
  const importHasErrors = issues.some((issue) => issue.step === "import");
  const importComplete = input.importedRows > 0 && !importHasErrors;
  const mapComplete = eventComplete && venueComplete && importComplete
    && input.draft.event.days.length > 0 && input.draft.venue.assignments.length > 0
    && !issues.some((issue) => issue.step === "map");
  const validationComplete = issues.length === 0 && input.lastValidatedVersion === input.currentVersion;
  const reviewComplete = input.status === "published";

  const sections: OrganizerWorkspaceReadiness["sections"] = [
    { id: "event", state: eventComplete ? "complete" : "needs_attention" },
    { id: "venue", state: venueComplete ? "complete" : "needs_attention" },
    {
      id: "import",
      state: importComplete ? "complete"
        : input.importedRows > 0 ? "needs_attention"
          : eventComplete && venueComplete ? "available" : "blocked",
    },
    {
      id: "map",
      state: mapComplete ? "complete"
        : eventComplete && venueComplete && importComplete
          ? input.maps.length > 0 ? "needs_attention" : "available"
          : "blocked",
    },
    {
      id: "review",
      state: reviewComplete ? "complete" : input.status === "failed" ? "needs_attention"
        : eventComplete && venueComplete && importComplete && mapComplete ? "available" : "blocked",
    },
  ];

  /* The count travels, the codes do not. A blocker list carrying every booth
   * code would be the multi-megabyte response the cap above exists to avoid,
   * but without the count the sidebar cannot say the same sentence the check
   * card says, and the organizer reads two descriptions of one problem (#223). */
  const blockers: OrganizerWorkspaceReadiness["blockers"] = issues.map((issue) => ({
    section: issue.step === "preview" ? "review" : issue.step,
    code: issue.code,
    message: issue.message,
    ...(issue.target ? { target: issue.target } : {}),
    ...(issue.boothCodes?.length ? { count: issue.boothCodes.length } : {}),
  }));
  if (!validationComplete) {
    blockers.push({
      section: "review",
      code: "validation_required",
      message: "目前這一版尚未通過檢查。",
    });
  }
  if (input.status === "draft" || input.status === "changes_requested") {
    blockers.push({
      section: "review",
      code: "submission_required",
      message: "活動尚未送審。",
    });
  }

  const suggested = sections.find((section) => section.state !== "complete" && section.state !== "blocked")
    ?? sections.find((section) => section.state !== "complete")
    ?? sections[sections.length - 1];
  return {
    completed: sections.filter((section) => section.state === "complete").length,
    total: 5,
    suggestedNextSection: suggested.id,
    blockers,
    sections,
  };
}
