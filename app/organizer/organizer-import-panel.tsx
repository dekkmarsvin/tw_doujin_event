import { useEditorSaveStatus } from "../workspace-save-status";
/** 攤位匯入：欄位對應、預覽逐列修正、已存清單與場館目錄新增。
 *
 * 由 `organizer-app.tsx` 拆出（#224）。該檔原本是 1870 行的單檔，面板
 * 彼此無關卻共處一室，讀一個面板要先略過另外四個。
 */
import { RequiredMark } from "./organizer-field-guidance";
import { createOrganizerVenue, createOrganizerVenueSpace, putOrganizerImport, type OrganizerEventDetail, type OrganizerMapLocation } from "../organizer-client";
import { organizerSourceLabel } from "../organizer-event";
import { buildOrganizerImportMetadata, buildOrganizerImportSample, findOrganizerListedBoothCodes, isOrganizerImportMappingTooLarge, isValidOrganizerBoothCodeWidth, listImportColumnValues, prepareOrganizerImport, previewOrganizerBoothSplits, suggestOrganizerBoothCodeWidth, suggestOrganizerHeaderColumns, suggestOrganizerImportValueTarget, toOrganizerCsv, type OrganizerImportFieldMapping, type OrganizerImportMapping, type OrganizerImportOverrideField, type OrganizerImportOverrides, type OrganizerRejectedImportRow } from "../organizer-import";
import { normalizeOrganizerVenueSourceUrl, type OrganizerVenueCatalogSpace, type OrganizerVenueCatalogVenue, type OrganizerVenueSpaceAreaMode } from "../organizer-venue-catalog";
import { readOrganizerWorkbook, type OrganizerWorkbookSheet } from "../organizer-workbook";
import { IDLE, message, organizerVenueSpaceLabel, type Notice } from "./organizer-shared";
import { SavedImportList } from "./organizer-roster-editor";
import { CrossDayCircles } from "./organizer-cross-day-circles";
import { RosterDialog } from "./organizer-roster-dialog";
import { PortalError } from "../circle-editor-client";
import { VenueLayerGuide } from "./organizer-venue-layers";
import styles from "./organizer.module.css";
import { useEffect, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { ActionNotice, useActionFeedback } from "./organizer-feedback";

type MappingChoice = { column: number | null; fixed: string };
type AreaChoice = { mode: "none" | "fixed" | "column"; column: number | null; fixed: string };
type ExcludedImportRow = { sourceRow: number; boothCode: string; circleName: string };

const MISSING_CODE: Record<OrganizerImportOverrideField, string> = {
  dayId: "missing_day", venueSpaceId: "missing_venue_space", areaId: "missing_area",
  boothCode: "missing_booth", circleName: "missing_circle", stableKey: "",
};


function downloadText(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

type ImportPanelProps = {
  detail: OrganizerEventDetail;
  onChanged: () => Promise<void>;
  onSection: (section: "venue") => void;
  onNextSection?: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onSaveReady: (save: (() => Promise<boolean>) | null) => void;
  onLocate: (location: OrganizerMapLocation) => void;
};

export function ImportPanel(props: ImportPanelProps) {
  const [importing, setImporting] = useState(false);
  const { detail } = props;
  if (detail.import && !importing) {
    return <SavedImportList {...props} onImport={() => setImporting(true)} />;
  }
  return <ImportWizard {...props} canBack={Boolean(detail.import)} onBack={() => setImporting(false)} />;
}

function ImportWizard({ detail, onChanged, onSection, onDirtyChange, onSaveReady, canBack, onBack }: ImportPanelProps & { canBack: boolean; onBack: () => void }) {
  const [leaving, setLeaving] = useState(false);
  const [expectedVersion, setExpectedVersion] = useState(detail.event.version);
  const [conflict, setConflict] = useState(false);
  const [reloadingConflict, setReloadingConflict] = useState(false);
  const [committed, setCommitted] = useState(false);
  const [previewGroup, setPreviewGroup] = useState<"ready" | "rejected" | "excluded">("ready");
  const [previewPage, setPreviewPage] = useState(0);
  const [fileName, setFileName] = useState("");
  const [mappingOpen, setMappingOpen] = useState(false);
  const [showScopeMapping, setShowScopeMapping] = useState(false);
  const { notice: loadNotice, fail: loadFailed } = useActionFeedback();
  const readFeedback = useActionFeedback();
  const saveFeedback = useActionFeedback();
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  useEditorSaveStatus(!!bytes, saveFeedback.notice.kind === "busy", detail.event.updatedAt);
  const [sheets, setSheets] = useState<OrganizerWorkbookSheet[]>([]);
  const [sheetName, setSheetName] = useState("");
  const [headerRow, setHeaderRow] = useState(1);
  const onlySpace = detail.draft.venue.assignments.length === 1 ? detail.draft.venue.assignments[0] : null;
  const onlyDay = detail.draft.event.days.length === 1 ? detail.draft.event.days[0] : null;
  const [day, setDay] = useState<MappingChoice>({ column: null, fixed: onlyDay?.id ?? "" });
  const [venueSpace, setVenueSpace] = useState<MappingChoice>({ column: null, fixed: onlySpace?.venueSpaceId ?? "" });
  const [area, setArea] = useState<AreaChoice>({ mode: "none", column: null, fixed: "" });
  const [boothColumn, setBoothColumn] = useState<number | null>(null);
  const [circleColumn, setCircleColumn] = useState<number | null>(null);
  const [boothCodeMode, setBoothCodeMode] = useState<"single" | "delimited" | "fixed-width">("single");
  const [boothCodeWidth, setBoothCodeWidth] = useState("");
  const [stableColumn, setStableColumn] = useState<number | null>(null);
  const [dayValueMap, setDayValueMap] = useState<Record<string, string>>({});
  const [spaceValueMap, setSpaceValueMap] = useState<Record<string, string>>({});
  const [areaGeneration] = useState(detail.event.version);
  const [overrides, setOverrides] = useState<OrganizerImportOverrides>({});
  const [excluded, setExcluded] = useState<readonly ExcludedImportRow[]>([]);
  const [metadata, setMetadata] = useState<Awaited<ReturnType<typeof buildOrganizerImportMetadata>> | null>(null);
  useEffect(() => {
    const dirty = !!bytes;
    onDirtyChange(dirty);
    // Import requires the explicit final confirmation, never an implicit navigation save.
    onSaveReady(null);
    const warn = (event: BeforeUnloadEvent) => { if (dirty) event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => { onDirtyChange(false); onSaveReady(null); window.removeEventListener("beforeunload", warn); };
  }, [bytes, onDirtyChange, onSaveReady]);

  const requiresAreaMapping = detail.draft.venue.assignments.some((assignment) => assignment.areaMode !== "none");

  if (!conflict && detail.event.version > expectedVersion) {
    setExpectedVersion(detail.event.version);
  }

  const applyAutoMapping = (targetSheet: OrganizerWorkbookSheet | undefined, targetHeaderRow: number) => {
    setOverrides({});
    setExcluded([]);
    setPreviewPage(0);
    setDayValueMap({});
    setSpaceValueMap({});
    setBoothCodeWidth("");
    setBoothCodeMode("single");
    if (!targetSheet || targetHeaderRow < 1 || targetHeaderRow >= targetSheet.rows.length) {
      setBoothColumn(null);
      setCircleColumn(null);
      setStableColumn(null);
      setMappingOpen(true);
      return;
    }
    const headerCells = targetSheet.rows[targetHeaderRow - 1]?.cells ?? [];
    const guessed = suggestOrganizerHeaderColumns(headerCells);
    setBoothColumn(guessed.boothCode);
    setCircleColumn(guessed.circleName);
    setStableColumn(guessed.stableKey);
    const nextDay: MappingChoice = guessed.day !== null
      ? { column: guessed.day, fixed: onlyDay?.id ?? "" }
      : { column: null, fixed: onlyDay?.id ?? "" };
    const nextSpace: MappingChoice = guessed.venueSpace !== null
      ? { column: guessed.venueSpace, fixed: onlySpace?.venueSpaceId ?? "" }
      : { column: null, fixed: onlySpace?.venueSpaceId ?? "" };
    setDay(nextDay);
    setVenueSpace(nextSpace);
    setArea(requiresAreaMapping && guessed.area !== null
      ? { mode: "column", column: guessed.area, fixed: "" }
      : { mode: "none", column: null, fixed: "" });
    const missingCore = guessed.boothCode === null || guessed.circleName === null
      || (nextDay.column === null && !nextDay.fixed)
      || (nextSpace.column === null && !nextSpace.fixed);
    setMappingOpen(missingCore);
  };

  const sourceLabel = organizerSourceLabel(detail.draft.officialSource);
  useEffect(() => {
    if (!bytes) { setMetadata(null); return; }
    let ignore = false;
    void buildOrganizerImportMetadata({ bytes, fileName, worksheet: sheetName === "CSV" ? null : sheetName, sourceDescription: sourceLabel })
      .then((result) => { if (!ignore) setMetadata(result); })
      .catch((error) => { if (!ignore) loadFailed(message(error)); });
    return () => { ignore = true; };
  }, [bytes, fileName, sheetName, sourceLabel, loadFailed]);

  const sheet = useMemo(() => sheets.find((item) => item.name === sheetName) ?? null, [sheets, sheetName]);
  const header = useMemo(() => sheet?.rows[headerRow - 1]?.cells ?? [], [sheet, headerRow]);
  const editable = detail.event.status === "draft" || detail.event.status === "changes_requested";
  const assignments = detail.draft.venue.assignments;
  const catalog = detail.venueCatalog;
  const days = detail.draft.event.days;
  const areaModeByVenueSpace = useMemo(() => Object.fromEntries(assignments.map((assignment) => [
    assignment.venueSpaceId, assignment.areaMode ?? "imported",
  ])), [assignments]);
  const assignedSpaces = useMemo(() => assignments.map((assignment) => ({
    id: assignment.venueSpaceId,
    label: organizerVenueSpaceLabel(catalog, assignment.venueSpaceId),
    name: catalog.venues.flatMap((venue) => venue.spaces).find((space) => space.id === assignment.venueSpaceId)?.name,
  })), [assignments, catalog]);
  const venueSpaceValues = useMemo(() => {
    const nameCounts = new Map<string, number>();
    assignedSpaces.forEach(({ name }) => { if (name) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1); });
    return Object.fromEntries(assignedSpaces.flatMap(({ id, label, name }) => [
      [id, id], [label, id], ...(name && nameCounts.get(name) === 1 ? [[name, id]] : []),
    ]));
  }, [assignedSpaces]);
  const dayValues = useMemo(() => Object.fromEntries(days.flatMap((item) => [[item.id, item.id], [item.label, item.id]])), [days]);
  const validDayValueMap = useMemo(() => {
    const validIds = new Set(days.map((item) => item.id));
    return Object.fromEntries(Object.entries(dayValueMap).filter(([, target]) => validIds.has(target)));
  }, [dayValueMap, days]);
  const validSpaceValueMap = useMemo(() => {
    const validIds = new Set(assignedSpaces.map((space) => space.id));
    return Object.fromEntries(Object.entries(spaceValueMap).filter(([, target]) => validIds.has(target)));
  }, [spaceValueMap, assignedSpaces]);
  const effectiveDayValues = useMemo(() => ({ ...dayValues, ...validDayValueMap }), [dayValues, validDayValueMap]);
  const dayColumnValues = useMemo(() => sheet && day.column !== null
    ? listImportColumnValues({ rows: sheet.rows, headerRow, column: day.column, knownValues: dayValues })
    : [], [sheet, headerRow, day.column, dayValues]);
  const exactSpaceColumnValues = useMemo(() => sheet && venueSpace.column !== null
    ? listImportColumnValues({ rows: sheet.rows, headerRow, column: venueSpace.column, knownValues: venueSpaceValues })
    : [], [sheet, headerRow, venueSpace.column, venueSpaceValues]);
  /* 「P3」 rarely spells 「P3倉庫」 in full. A value that starts exactly one
   * space's name is preselected and marked 建議 rather than 自動, so it reads
   * as a guess to check, and it is applied like any other choice. */
  const spaceSuggestions = useMemo(() => {
    const options = assignedSpaces.flatMap(({ id, name }) => (name ? [{ id, name }] : []));
    return Object.fromEntries(exactSpaceColumnValues.flatMap((item) => {
      const target = item.autoTarget ? null : suggestOrganizerImportValueTarget(item.value, options);
      return target ? [[item.value, target]] : [];
    }));
  }, [exactSpaceColumnValues, assignedSpaces]);
  const spaceColumnValues = useMemo(() => exactSpaceColumnValues
    .map((item) => (Object.hasOwn(spaceSuggestions, item.value)
      ? { ...item, autoTarget: spaceSuggestions[item.value], suggested: true } : item))
    .sort((a, b) => Number(a.autoTarget !== null) - Number(b.autoTarget !== null) || b.count - a.count || a.value.localeCompare(b.value, "zh-Hant")),
  [exactSpaceColumnValues, spaceSuggestions]);
  const effectiveSpaceValues = useMemo(() => ({ ...venueSpaceValues, ...spaceSuggestions, ...validSpaceValueMap }),
    [venueSpaceValues, spaceSuggestions, validSpaceValueMap]);
  /* A configured space no source value points at gets no booths, and that
   * blocks submission. Said once every value has a target: while some are
   * still open, the space may simply be the one they are about to pick. A row
   * moved to a space in step 3 gives that space booths too, so it counts. */
  const spacesWithoutValues = useMemo(() => {
    if (venueSpace.column === null) return [];
    const targets = spaceColumnValues.map((item) => (Object.hasOwn(validSpaceValueMap, item.value) ? validSpaceValueMap[item.value] : item.autoTarget));
    if (targets.some((target) => !target)) return [];
    const removed = new Set(excluded.map((row) => row.sourceRow));
    const corrected = Object.entries(overrides)
      .filter(([sourceRow]) => !removed.has(Number(sourceRow)))
      .flatMap(([, fields]) => (fields?.venueSpaceId ? [fields.venueSpaceId] : []));
    const covered = new Set([...targets, ...corrected]);
    return assignedSpaces.filter((space) => !covered.has(space.id));
  }, [venueSpace.column, spaceColumnValues, validSpaceValueMap, assignedSpaces, overrides, excluded]);

  const areaColumnOutOfRange = requiresAreaMapping && area.mode === "column"
    && (area.column === null || area.column < 0 || area.column >= header.length);
  const fixedWidthText = boothCodeWidth.trim();
  const parsedBoothCodeWidth = fixedWidthText === "" ? undefined : Number(fixedWidthText);
  const fixedWidthInvalid = boothCodeMode === "fixed-width" && fixedWidthText !== "" && !isValidOrganizerBoothCodeWidth(parsedBoothCodeWidth);

  const mapping = useMemo<OrganizerImportMapping | null>(() => {
    if (boothColumn === null || circleColumn === null || areaColumnOutOfRange) return null;
    const fieldMapping = (choice: MappingChoice, values?: Record<string, string>): OrganizerImportFieldMapping =>
      choice.column === null ? { fixed: choice.fixed } : { column: choice.column, ...(values ? { values } : {}) };
    const areaMapping: OrganizerImportFieldMapping | undefined = !requiresAreaMapping || area.mode === "none"
      ? undefined
      : area.mode === "fixed"
        ? (area.fixed.trim() ? { fixed: area.fixed } : undefined)
        : (area.column !== null ? { column: area.column } : undefined);
    return {
      day: fieldMapping(day, day.column === null ? undefined : effectiveDayValues),
      venueSpace: fieldMapping(venueSpace, venueSpace.column === null ? undefined : effectiveSpaceValues),
      ...(areaMapping ? { area: areaMapping } : {}),
      boothCode: { column: boothColumn }, circleName: { column: circleColumn },
      boothCodeMode, ...(boothCodeMode === "fixed-width" && parsedBoothCodeWidth !== undefined ? { boothCodeWidth: parsedBoothCodeWidth } : {}),
      ...(stableColumn === null ? {} : { stableKey: { column: stableColumn } }),
    };
  }, [day, venueSpace, area, areaColumnOutOfRange, boothColumn, circleColumn, stableColumn, requiresAreaMapping, effectiveDayValues, effectiveSpaceValues, boothCodeMode, parsedBoothCodeWidth]);
  const mappingTooLarge = useMemo(() => (mapping ? isOrganizerImportMappingTooLarge(mapping) : false), [mapping]);

  const boothPreview = useMemo(() => sheet && boothColumn !== null
    ? previewOrganizerBoothSplits({
      rows: sheet.rows,
      headerRow,
      boothColumn,
      circleColumn,
      mode: boothCodeMode,
      width: boothCodeMode === "fixed-width" ? parsedBoothCodeWidth : undefined,
    })
    : null, [sheet, headerRow, boothColumn, circleColumn, boothCodeMode, parsedBoothCodeWidth]);

  const suggestedWidth = useMemo(() => sheet && boothColumn !== null
    ? suggestOrganizerBoothCodeWidth(sheet.rows.slice(headerRow).map((row) => String(row.cells[boothColumn] ?? ""))) : null,
  [sheet, boothColumn, headerRow]);
  const listedCodes = useMemo(() => sheet && boothColumn !== null
    ? findOrganizerListedBoothCodes(sheet.rows.slice(headerRow).map((row) => String(row.cells[boothColumn] ?? ""))) : null,
  [sheet, boothColumn, headerRow]);
  const excludedRows = useMemo(() => excluded.map((row) => row.sourceRow), [excluded]);
  const prepared = useMemo(() => {
    if (!sheet || !mapping) return null;
    try {
      return { ok: true as const, ...prepareOrganizerImport({ rows: sheet.rows, headerRow, mapping, areaModeByVenueSpace, areaAssignments: assignments, areaGeneration, overrides, excludedRows }) };
    } catch (error) {
      return { ok: false as const, message: message(error) };
    }
  }, [sheet, headerRow, mapping, areaModeByVenueSpace, assignments, areaGeneration, overrides, excludedRows]);
  const result = prepared?.ok ? prepared : null;

  // Automatically surface rejected rows when a fresh result carries rejections and the user hasn't picked another group.
  const rejectedCount = result?.rejected.length ?? 0;
  const [lastRejectedCount, setLastRejectedCount] = useState(0);
  if (rejectedCount !== lastRejectedCount) {
    setLastRejectedCount(rejectedCount);
    if (rejectedCount > 0 && lastRejectedCount === 0) {
      setPreviewGroup("rejected");
      setPreviewPage(0);
    } else if (rejectedCount === 0 && previewGroup === "rejected") {
      setPreviewGroup("ready");
      setPreviewPage(0);
    }
  }

  const derived = useMemo(() => {
    const spaces = new Map<string, Map<string, number>>();
    for (const row of result?.rows ?? []) {
      const areas = spaces.get(row.venueSpaceId) ?? new Map<string, number>();
      areas.set(row.areaId, (areas.get(row.areaId) ?? 0) + 1);
      spaces.set(row.venueSpaceId, areas);
    }
    return [...spaces].map(([venueSpaceId, areas]) => ({
      venueSpaceId,
      declared: assignments.some((assignment) => assignment.venueSpaceId === venueSpaceId),
      areas: [...areas]
        .map(([id, rows]) => ({ id, rows }))
        .sort((a, b) => a.id.localeCompare(b.id, "en")),
    })).sort((a, b) => a.venueSpaceId.localeCompare(b.venueSpaceId, "en"));
  }, [assignments, result]);
  const derivedBlocked = derived.some((space) => !space.declared);
  // Import replaces the whole booth list, so a configured space this file never
  // mentions ends up with no booths and no areas. That is legitimate mid-work,
  // but the organizer should see it here rather than meet it as an error after
  // saving.
  const uncovered = result
    ? assignments
      .filter((assignment) => !derived.some((space) => space.venueSpaceId === assignment.venueSpaceId))
      .map((assignment) => organizerVenueSpaceLabel(catalog, assignment.venueSpaceId))
    : [];

  const sample = useMemo(() => buildOrganizerImportSample({
    days: days.map((item) => ({ id: item.id, label: item.label })),
    spaces: assignedSpaces.map((space) => ({ id: space.id, label: space.label, divided: areaModeByVenueSpace[space.id] !== "none" })),
    requiresArea: requiresAreaMapping,
  }), [days, assignedSpaces, areaModeByVenueSpace, requiresAreaMapping]);

  const correct = (sourceRow: number, field: OrganizerImportOverrideField, value: string) => {
    saveFeedback.clear();
    setOverrides((current) => ({ ...current, [sourceRow]: { ...current[sourceRow], [field]: value } }));
  };
  const remove = (row: ExcludedImportRow) => {
    saveFeedback.clear();
    setExcluded((current) => [...current, { sourceRow: row.sourceRow, boothCode: row.boothCode, circleName: row.circleName }]);
  };
  const restore = (sourceRow: number) => {
    saveFeedback.clear();
    setExcluded((current) => current.filter((row) => row.sourceRow !== sourceRow));
  };

  const select = (label: string, value: MappingChoice, setValue: (value: MappingChoice) => void, fixedHint: string, fixedOptions?: Array<{ value: string; label: string }>) => <fieldset className={styles.mappingField}>
    <legend>{label}</legend>
    <div>
      <label className={styles.subLabel}>來源欄位
        <select value={value.column === null ? "fixed" : String(value.column)} onChange={(event) => setValue(event.target.value === "fixed" ? { ...value, column: null } : { ...value, column: Number(event.target.value) })}>
          <option value="fixed">所有列相同</option>
          {header.map((name, index) => <option value={index} key={index}>{index + 1}. {String(name || "（空白）")}</option>)}
        </select>
      </label>
      {value.column === null && <label className={styles.subLabel}>固定值
        {fixedOptions
          ? <select value={value.fixed} onChange={(event) => setValue({ ...value, fixed: event.target.value })}><option value="">請選擇</option>{fixedOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}</select>
          : <input placeholder={fixedHint} value={value.fixed} onChange={(event) => setValue({ ...value, fixed: event.target.value })} />}
      </label>}
    </div>
  </fieldset>;

  const dayOptions = days.map((item) => ({ value: item.id, label: `${item.id}・${item.label}` }));
  const spaceOptions = assignedSpaces.map((space) => ({ value: space.id, label: space.label }));
  const undividedSpaceSet = useMemo(() => new Set(result?.undividedSpaces ?? []), [result]);
  const showAreaColumn = Boolean(mapping?.area)
    || (result?.rejected.some((row) => row.codes.includes("missing_area") || row.codes.includes("invalid_area_name")) ?? false);
  const columns = showAreaColumn ? 9 : 8;
  const chooseDay = (next: MappingChoice) => {
    if (next.column !== day.column) setDayValueMap({});
    setDay(next);
  };
  const chooseVenueSpace = (next: MappingChoice) => {
    if (next.column !== venueSpace.column) setSpaceValueMap({});
    setVenueSpace(next);
  };
  const valueMappingBlock = (
    title: string,
    fieldLabel: string,
    values: Array<{ value: string; count: number; autoTarget: string | null; suggested?: boolean }>,
    valueMap: Record<string, string>,
    setValueMap: Dispatch<SetStateAction<Record<string, string>>>,
    options: Array<{ value: string; label: string }>,
    footer?: ReactNode,
  ) => {
    if (values.length === 0) return null;
    /* Values that already match are listed too, preselected and marked 自動.
     * Listing only the ones left to choose made an exact match look like a
     * space the dropdown had forgotten. Choosing the automatic target again,
     * or clearing an override, falls back to the automatic match. */
    const selectedTarget = (item: { value: string; autoTarget: string | null }) =>
      (Object.hasOwn(valueMap, item.value) ? valueMap[item.value] : item.autoTarget ?? "");
    const remaining = values.filter((item) => !selectedTarget(item)).length;
    const untouched = values.filter((item) => item.autoTarget && !Object.hasOwn(valueMap, item.value));
    const suggested = untouched.filter((item) => item.suggested).length;
    const automatic = untouched.length - suggested;
    return <div className={styles.valueMapping}>
      <div className={styles.valueMappingHead}>
        <strong>{title}</strong>
        <span className={remaining > 0 ? styles.fieldError : undefined}>
          {remaining > 0 ? `${remaining} 個來源值尚未對應` : "已全數對應"}{automatic > 0 ? `・${automatic} 個自動對應` : ""}{suggested > 0 ? `・${suggested} 個建議，請確認` : ""}
        </span>
      </div>
      <div className={styles.valueMappingGrid}>
        {values.map((item) => {
          const isAutomatic = !!item.autoTarget && !Object.hasOwn(valueMap, item.value);
          return <label key={item.value} className={styles.valueMappingRow}>
            <span><strong>{item.value}{isAutomatic && <em className={item.suggested ? `${styles.autoMatch} ${styles.suggestedMatch}` : styles.autoMatch}>{item.suggested ? "建議" : "自動"}</em>}</strong><small>{item.count} 列</small></span>
            <select aria-label={`來源${fieldLabel}「${item.value}」對應`} value={selectedTarget(item)}
              onChange={(event) => {
                const target = event.target.value;
                setValueMap((current) => {
                  if (!target || target === item.autoTarget) {
                    const next = { ...current };
                    delete next[item.value];
                    return next;
                  }
                  return { ...current, [item.value]: target };
                });
              }}>
              {!item.autoTarget && <option value="">尚未對應</option>}
              {options.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
            </select>
          </label>;
        })}
      </div>
      {footer}
    </div>;
  };
  /* 移除 exists to break a tie: the contract gives it one use, which is that a
   * duplicated booth can be resolved by taking the other row out. A row with
   * nothing wrong with it has no use for it, and 170 destructive buttons beside
   * 170 correct rows are noise and risk rather than an affordance (#225). */
  const flagged = new Set((result?.issues ?? []).map((issue) => issue.row).filter((row) => row !== undefined));

  const count = previewGroup === "ready" ? result?.rows.length ?? 0 : previewGroup === "rejected" ? result?.rejected.length ?? 0 : excluded.length;
  const previewPages = Math.max(1, Math.ceil(count / 100));
  const currentPage = Math.min(previewPage, previewPages - 1);
  const start = currentPage * 100;
  const leave = () => {
    void onChanged().then(onBack).catch(error => loadFailed(message(error)));
  };
  const submit = async () => {
    if (!result || !metadata || !mapping || mappingTooLarge || conflict || committed) return;
    const work = async () => {
      try {
        const saved = await putOrganizerImport(detail.event.id, {
          expectedVersion,
          source: { ...metadata, mapping },
          rows: result.rows,
          deriveAreas: { areaLabels: result.areaLabels, undividedSpaces: result.undividedSpaces },
        });
        setExpectedVersion(saved.version); setCommitted(true); setBytes(null); onDirtyChange(false);
      } catch (error) {
        if (error instanceof PortalError && error.status === 409) setConflict(true);
        throw error;
      }
      try { await onChanged(); } catch (error) { throw new Error(`名單已匯入，但重新讀取失敗：${message(error)}`); }
    };
    if (await saveFeedback.run(work(), "名單已匯入。")) onBack();
  };
  const unmappedDayValues = dayColumnValues.filter((item) => !(Object.hasOwn(validDayValueMap, item.value) ? validDayValueMap[item.value] : item.autoTarget)).length;
  const unmappedSpaceValues = spaceColumnValues.filter((item) => !(Object.hasOwn(validSpaceValueMap, item.value) ? validSpaceValueMap[item.value] : item.autoTarget)).length;
  const missingFixedDay = day.column === null && !day.fixed;
  const missingFixedSpace = venueSpace.column === null && !venueSpace.fixed;
  const mappingIncompleteReason = !sheet ? null
    : boothColumn === null && circleColumn === null ? "請選擇「攤位代碼」與「社團名稱」欄位。"
    : boothColumn === null ? "請選擇「攤位代碼」欄位。"
    : circleColumn === null ? "請選擇「社團名稱」欄位。"
    : missingFixedDay ? "請選擇活動日，或指定活動日來源欄位。"
    : missingFixedSpace ? "請選擇場地，或指定場地來源欄位。"
    : areaColumnOutOfRange ? "請重新選擇展區欄位。"
    : fixedWidthInvalid || (boothCodeMode === "fixed-width" && parsedBoothCodeWidth === undefined) ? "請輸入固定字元數（1–80）。"
    : unmappedDayValues > 0 ? `尚有 ${unmappedDayValues} 個活動日來源值未對應。`
    : unmappedSpaceValues > 0 ? `尚有 ${unmappedSpaceValues} 個場地來源值未對應。`
    : null;

  const canCollapseDefaultScope = Boolean(
    onlyDay && day.column === null && day.fixed === onlyDay.id
    && onlySpace && venueSpace.column === null && venueSpace.fixed === onlySpace.venueSpaceId
    && !requiresAreaMapping,
  );

  const submitBlockedReason = !result ? mappingIncompleteReason ?? (prepared && !prepared.ok ? prepared.message : "請先選擇檔案。")
    : mappingTooLarge ? "欄位對應內容過大，請縮短或減少來源檔中的場地／活動日別名。"
    : derivedBlocked ? "檔案包含尚未加入活動的場地，請先前往「場館與場地」新增或調整欄位對應。"
    : result.rejected.length > 0 ? `尚有 ${result.rejected.length} 筆待修正資料，請在「待修正」分頁補齊或排除後再匯入。`
    : result.rows.length === 0 ? "目前沒有可匯入的攤位資料。"
    : null;

  return <section className={`${styles.panel} ${styles.importWizard}`} onChangeCapture={() => saveFeedback.clear()}>
    <div className={styles.panelHead}>
      <div>
        <h3>{detail.import ? "重新匯入攤位名單" : "匯入攤位名單"}</h3>
        <p>選擇 CSV 或 Excel（.xlsx）檔案，系統會自動對應常見欄位並直接預覽結果。</p>
      </div>
      {canBack && <button type="button" className={styles.ghost} disabled={saveFeedback.pending || readFeedback.pending} onClick={() => bytes ? setLeaving(true) : onBack()}>返回已存名單</button>}
    </div>
    <ActionNotice notice={loadNotice} />
    <fieldset className={styles.formFields} disabled={saveFeedback.pending || !editable || conflict || committed} aria-label="匯入檔案與欄位對應">
      <div className={styles.importFileFields}>
        <label>來源檔案（.csv / .xlsx）<input type="file" disabled={readFeedback.pending} accept=".csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" onChange={event => {
          const file = event.target.files?.[0]; if (!file) return;
          void readFeedback.run(readOrganizerWorkbook(file).then(workbook => {
            const firstSheet = workbook.sheets[0];
            setFileName(file.name); setBytes(workbook.bytes); setSheets(workbook.sheets);
            setSheetName(firstSheet?.name ?? ""); setHeaderRow(1);
            applyAutoMapping(firstSheet, 1);
            return workbook;
          }), "檔案已讀取。");
        }} />{fileName && <small>目前檔案：{fileName}</small>}<ActionNotice notice={readFeedback.notice} /></label>
        {sheets.length >= 2 && <label>工作表<select value={sheetName} onChange={event => {
          const nextName = event.target.value;
          const nextSheet = sheets.find((item) => item.name === nextName);
          setSheetName(nextName);
          applyAutoMapping(nextSheet, headerRow);
        }}>{sheets.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}</select></label>}
        {sheet && <label>標題列<input type="number" min={1} max={Math.max(1, (sheet.rows.length ?? 1) - 1)} value={headerRow} onChange={event => {
          const nextRow = Number(event.target.value);
          setHeaderRow(nextRow);
          applyAutoMapping(sheet, nextRow);
        }} /></label>}
      </div>

      {!sheet ? <div className={styles.sample}><h4>填寫範例與範本下載</h4><ImportSampleCard sample={sample} fileBase={detail.draft.event.id ?? "event"} /></div> : <>
        <details className={styles.importMappingAccordion} open={mappingOpen || Boolean(mappingIncompleteReason)} onToggle={(event) => setMappingOpen((event.currentTarget as HTMLDetailsElement).open)}>
          <summary>
            <span>
              <strong>欄位對照與拆碼設定</strong>
              {mappingIncompleteReason
                ? <em className={styles.fieldError}> · {mappingIncompleteReason}</em>
                : <small> · 已對應：攤位「{String(header[boothColumn!] || `第 ${boothColumn! + 1} 欄`)}」、社團「{String(header[circleColumn!] || `第 ${circleColumn! + 1} 欄`)}」{boothCodeMode === "delimited" ? "（自動分隔多攤）" : boothCodeMode === "fixed-width" ? `（每 ${boothCodeWidth} 字一碼）` : ""}</small>}
            </span>
            <span className={styles.accordionHint}>{mappingOpen || Boolean(mappingIncompleteReason) ? "收合設定" : "展開調整"}</span>
          </summary>
          <div className={styles.importMappingBody}>
            <details className={styles.sample}><summary>查看檔案前 5 列與下載範本 · {fileName}</summary>
              <div className={styles.sampleTable}><table><thead><tr>{header.map((name, index) => <th key={index}>{index + 1}. {String(name)}</th>)}</tr></thead><tbody>{sheet.rows.slice(headerRow, headerRow + 5).map(row => <tr key={row.sourceRow}>{row.cells.map((cell, index) => <td key={index}>{String(cell ?? "")}</td>)}</tr>)}</tbody></table></div>
              <ImportSampleCard sample={sample} fileBase={detail.draft.event.id ?? "event"} />
            </details>

            {canCollapseDefaultScope && !showScopeMapping ? <div className={styles.scopeDefaultBar}>
              <span>預設套用至：<strong>{onlyDay!.label} · {assignedSpaces[0]?.label}（無分區）</strong></span>
              <button type="button" className={styles.textButton} onClick={() => setShowScopeMapping(true)}>改由檔案欄位指定</button>
            </div> : <div className={styles.mappingGrid}>
              {select("活動日", day, chooseDay, "活動日代碼", dayOptions)}
              {select("場地", venueSpace, chooseVenueSpace, "場地", spaceOptions)}
              {requiresAreaMapping ? <>
                <fieldset className={styles.mappingField}>
                  <legend>展區（選填）</legend>
                  <div>
                    <label className={styles.subLabel}>來源欄位
                      <select aria-invalid={areaColumnOutOfRange || undefined}
                        value={area.mode === "column" ? (area.column !== null && area.column < header.length ? String(area.column) : "") : area.mode}
                        onChange={(event) => {
                          const value = event.target.value;
                          if (value === "") setArea({ mode: "column", column: null, fixed: "" });
                          else if (value === "none") setArea({ mode: "none", column: null, fixed: "" });
                          else if (value === "fixed") setArea((current) => ({ mode: "fixed", column: null, fixed: current.fixed }));
                          else setArea({ mode: "column", column: Number(value), fixed: "" });
                        }}>
                        {areaColumnOutOfRange && <option value="">請重新選擇展區欄</option>}
                        <option value="none">沒有分區（預設）</option>
                        <option value="fixed">所有列相同</option>
                        {header.map((name, index) => <option value={index} key={index}>{index + 1}. {String(name || "（空白）")}</option>)}
                      </select>
                      {areaColumnOutOfRange && <small role="alert" className={styles.fieldError}>原展區欄超出目前工作表欄數，請重新選擇或改選「沒有分區」。</small>}
                    </label>
                    {area.mode === "fixed" && <label className={styles.subLabel}>固定值
                      <input placeholder="展區名稱（留空視為無分區）" value={area.fixed}
                        onChange={(event) => setArea({ mode: "fixed", column: null, fixed: event.target.value })} />
                    </label>}
                  </div>
                </fieldset>
                <div className={styles.mappingEscape}><VenueLayerGuide /></div>
              </> : <fieldset className={`${styles.derivedField} ${styles.mappingField}`}>
                <legend>展區</legend>
                <div><div className={styles.subLabel}>固定值<strong>無分區</strong></div></div>
              </fieldset>}
              {valueMappingBlock("活動日對應", "活動日", dayColumnValues, validDayValueMap, setDayValueMap, dayOptions)}
              {valueMappingBlock("場地對應", "場地", spaceColumnValues, validSpaceValueMap, setSpaceValueMap, spaceOptions, <>
                {spacesWithoutValues.length > 0 && <p className={styles.issueWarning}>{spacesWithoutValues.map((space) => space.label).join("、")} 沒有對應的來源值，匯入後沒有攤位，也無法送審。這次沒用到的場地，請到場館與場地移除。</p>}
                <p className={styles.mappingEscape}>選項裡沒有這個場地，或要移除沒用到的場地？<button type="button" className={styles.textButton} onClick={() => onSection("venue")}>前往場館與場地</button></p>
              </>)}
            </div>}

            <div className={styles.mappingGrid}>
              <ColumnSelect label="攤位代碼（必填）" value={boothColumn} header={header} required onChange={setBoothColumn} />
              <ColumnSelect label="社團名稱（必填）" value={circleColumn} header={header} required onChange={setCircleColumn} />
              <ColumnSelect label="主辦內部編號（選填）" value={stableColumn} header={header} onChange={setStableColumn} />
            </div>

            <div className={styles.importGrid}>
              <label>攤位代碼格式<select value={boothCodeMode} onChange={(event) => { setBoothCodeMode(event.target.value as typeof boothCodeMode); setBoothCodeWidth(""); }}>
                <option value="single">一列一個代碼</option><option value="delimited">用分隔符號分開（A01、A02）</option><option value="fixed-width">固定字元數連寫（A01A02）</option>
              </select>
              {boothCodeMode === "delimited" && <small>支援空白、逗號、頓號、分號與斜線。</small>}
              {boothCodeMode === "single" && listedCodes && <><small role="status">有 {listedCodes.count} 列在同一格寫了多個代碼，例如「{listedCodes.example}」。</small>
                <button type="button" className={styles.ghost} onClick={() => { setBoothCodeMode("delimited"); setBoothCodeWidth(""); }}>改用分隔符號分開</button></>}
              {boothCodeMode === "single" && !listedCodes && suggestedWidth !== null && <small role="status">名單可能含合併攤位；例如每 {suggestedWidth} 個字元為一碼。請核對格式再儲存。</small>}
              </label>
              {boothCodeMode === "fixed-width" && <label>每個代碼的字元數<input type="number" min={1} max={80} aria-invalid={fixedWidthInvalid || undefined} value={boothCodeWidth} onChange={(event) => setBoothCodeWidth(event.target.value)} />
                {fixedWidthInvalid && <small role="alert" className={styles.fieldError}>請輸入 1–80 的整數。</small>}
                <small>請核對原始名單後填入；不會自動套用。</small>
                {suggestedWidth !== null && <button type="button" className={styles.ghost} onClick={() => setBoothCodeWidth(String(suggestedWidth))}>確認使用建議的 {suggestedWidth} 個字元</button>}
              </label>}
            </div>

            {boothPreview && boothPreview.rowCount > 0 && boothPreview.multiRowCount > 0 && <div className={styles.boothPreview}>
              <strong role="status">拆碼預覽：{boothPreview.rowCount} 列 → {boothPreview.boothCount} 攤（{boothPreview.multiRowCount} 列多攤位{boothPreview.invalidRowCount > 0 ? `，${boothPreview.invalidRowCount} 列無法拆分` : ""}）</strong>
            </div>}
          </div>
        </details>

        {boothCodeMode === "single" && listedCodes && <div className={styles.delimitedPrompt} role="status">
          <span>偵測到 {listedCodes.count} 列在同一格寫了多個代碼（例如「{listedCodes.example}」），目前維持一列一碼，避免誤拆含空白的代碼。</span>
          <button type="button" className={styles.secondary} onClick={() => { setBoothCodeMode("delimited"); setBoothCodeWidth(""); }}>確認改用分隔符號拆碼</button>
        </div>}
        {boothCodeMode === "single" && !listedCodes && suggestedWidth !== null && <div className={styles.delimitedPrompt} role="status">
          <span>名單可能含連寫合併攤位（例如每 {suggestedWidth} 個字元一碼），請核對原始名單後決定是否拆碼。</span>
          <button type="button" className={styles.secondary} onClick={() => { setBoothCodeMode("fixed-width"); setBoothCodeWidth(String(suggestedWidth)); }}>改為每 {suggestedWidth} 字元拆碼</button>
        </div>}

        {mappingTooLarge && <p role="alert" className={styles.issueError}>欄位對應內容過大，請縮短或減少來源檔中的場地／活動日別名。</p>}
        {prepared && !prepared.ok && <p role="alert" className={styles.issueError}>{prepared.message}</p>}

        {result && <div className={styles.importPreviewSection}>
          <div className={styles.validationSummary}>
            <b>預覽結果：{result.rows.length} 筆可匯入 · {result.boothCount} 個攤位代碼</b>
            <span className={result.rejected.length > 0 ? styles.fieldError : undefined}>{result.rejected.length} 筆待修正</span>
            {excluded.length > 0 && <span>{excluded.length} 筆已排除</span>}
          </div>
          <CrossDayCircles rows={result.rows} detail={detail} />
          {derived.filter(space => !space.declared).map(space => <p role="alert" className={styles.issueError} key={space.venueSpaceId}>請先在「場館與場地」加入 {space.venueSpaceId}，或展開上方欄位對應修正來源欄位。</p>)}
          {result.issues.filter(issue => issue.severity === "warning").slice(0, 10).map(issue => <p key={`${issue.code}-${issue.row}`} role="status" className={styles.issueWarning}>{issue.message}</p>)}
          <div className={styles.previewTabs} role="group" aria-label="預覽資料">
            <button type="button" aria-pressed={previewGroup === "ready"} onClick={() => { setPreviewGroup("ready"); setPreviewPage(0); }}>可匯入 {result.rows.length}</button>
            <button type="button" aria-pressed={previewGroup === "rejected"} onClick={() => { setPreviewGroup("rejected"); setPreviewPage(0); }}>待修正 {result.rejected.length}</button>
            <button type="button" aria-pressed={previewGroup === "excluded"} onClick={() => { setPreviewGroup("excluded"); setPreviewPage(0); }}>已排除 {excluded.length}</button>
          </div>
          <div className={`${styles.importPreview} ${styles.previewTable}`}><table><thead><tr><th>來源列</th><th>活動日</th><th>場地</th>{showAreaColumn && <th>展區</th>}<th>攤位</th><th>攤數</th><th>社團</th><th>主辦內部編號</th><th /></tr></thead>
            <tbody>{previewGroup === "rejected" && result.rejected.slice(start, start + 100).map(row => <RejectedImportRow key={row.sourceRow} row={row} columns={columns} dayOptions={dayOptions} spaceOptions={spaceOptions} requiresArea={showAreaColumn} areaModeByVenueSpace={areaModeByVenueSpace} overrides={overrides[row.sourceRow]}
              duplicate={result.issues.find(issue => issue.severity === "error" && issue.row === row.sourceRow)?.message ?? null} onCorrect={(field, value) => correct(row.sourceRow, field, value)} onRemove={() => remove(row)} />)}
            {previewGroup === "ready" && result.rows.slice(start, start + 100).map(row => <tr key={row.sourceRow}><td>{row.sourceRow}</td><td>{days.find(day => day.id === row.dayId)?.label ?? row.dayId}</td><td>{organizerVenueSpaceLabel(catalog, row.venueSpaceId)}</td>{showAreaColumn && <td>{areaModeByVenueSpace[row.venueSpaceId] === "none" || undividedSpaceSet.has(row.venueSpaceId) ? "無分區" : result.areaLabels[row.venueSpaceId]?.[row.areaId] ?? row.areaId}</td>}<td>{row.codes.join("、")}</td><td>{row.codes.length}</td><td>{row.circleName}</td><td>{row.stableKey ?? "—"}</td><td>{flagged.has(row.sourceRow) && <button type="button" className={styles.ghost} onClick={() => remove({ ...row, boothCode: row.codes.join("、") })}>排除</button>}</td></tr>)}
            {previewGroup === "excluded" && excluded.slice(start, start + 100).map(row => <tr key={row.sourceRow}><td>{row.sourceRow}</td><td colSpan={showAreaColumn ? 3 : 2} /><td>{row.boothCode}</td><td /><td>{row.circleName}</td><td /><td><button type="button" className={styles.ghost} onClick={() => restore(row.sourceRow)}>恢復</button></td></tr>)}
            </tbody></table>{count === 0 && <p>沒有{previewGroup === "rejected" ? "待修正" : previewGroup === "excluded" ? "已排除" : "可匯入"}的資料。</p>}</div>
          <div className={styles.rosterTools}><span>第 {currentPage + 1} / {previewPages} 頁</span><button type="button" className={styles.ghost} disabled={currentPage === 0} onClick={() => setPreviewPage(currentPage - 1)}>上一頁</button><button type="button" className={styles.ghost} disabled={currentPage + 1 >= previewPages} onClick={() => setPreviewPage(currentPage + 1)}>下一頁</button>
            {result.rejected.length > 0 && <button type="button" className={styles.textButton} onClick={() => {
              setExcluded(current => [...current, ...result.rejected.map(row => ({ sourceRow: row.sourceRow, boothCode: row.boothCode, circleName: row.circleName }))]);
              setPreviewGroup("ready"); setPreviewPage(0);
            }}>排除全部待修正資料（{result.rejected.length} 筆）</button>}
            {(Object.keys(overrides).length > 0 || excluded.length > 0) && <button type="button" className={styles.textButton} onClick={() => { setOverrides({}); setExcluded([]); }}>清除所有手動修改</button>}
          </div>
          {detail.import && <p className={styles.issueWarning}>確認後將以這 {result.rows.length} 筆取代目前的 {detail.import.rows.length} 筆名單。</p>}
          {uncovered.length > 0 && <p className={styles.issueWarning}>{uncovered.join("、")} 未包含在這份檔案中；匯入後將沒有攤位。</p>}
        </div>}

        <div className={styles.formActions}>
          <button
            type="button"
            disabled={saveFeedback.pending || !metadata}
            aria-disabled={Boolean(submitBlockedReason) || undefined}
            onClick={() => {
              if (submitBlockedReason) {
                if (mappingIncompleteReason) setMappingOpen(true);
                else if (result && result.rejected.length > 0) { setPreviewGroup("rejected"); setPreviewPage(0); }
                return;
              }
              void submit();
            }}
          >{saveFeedback.pending ? "匯入中…" : detail.import ? "確認取代名單" : "確認匯入名單"}</button>
          {canBack && <button type="button" className={styles.ghost} disabled={saveFeedback.pending} onClick={() => bytes ? setLeaving(true) : onBack()}>取消</button>}
          {submitBlockedReason && <span role="status" className={styles.error}>{submitBlockedReason}</span>}
        </div>
      </>}
    </fieldset>
    <ActionNotice notice={saveFeedback.notice} />
    {committed && !saveFeedback.pending && <button type="button" onClick={leave}>重新讀取名單</button>}
    {conflict && <div role="alert" className={styles.conflictBox}>
      <p>活動資料或名單已被更新，目前選取的檔案、欄位對應與手動修改仍保留。請先讀取最新版本後再確認匯入。</p>
      <div className={styles.row}>
        <button type="button" disabled={reloadingConflict} onClick={() => {
          setReloadingConflict(true);
          void onChanged().then(() => { setConflict(false); saveFeedback.clear(); })
            .catch((error) => loadFailed(message(error)))
            .finally(() => setReloadingConflict(false));
        }}>{reloadingConflict ? "讀取中…" : "讀取最新版本並繼續"}</button>
        {canBack && <button type="button" className={styles.ghost} disabled={reloadingConflict} onClick={leave}>放棄並返回已存名單</button>}
      </div>
    </div>}
    {leaving && <RosterDialog title="放棄匯入內容？" onClose={() => setLeaving(false)}><p>已儲存的名單不受影響。</p><div className={styles.row}><button type="button" onClick={leave}>放棄並返回名單</button><button type="button" className={styles.secondary} onClick={() => setLeaving(false)}>繼續匯入</button></div></RosterDialog>}
  </section>;
}

function RejectedImportRow({ row, columns, dayOptions, spaceOptions, requiresArea, areaModeByVenueSpace, overrides, duplicate, onCorrect, onRemove }: {
  row: OrganizerRejectedImportRow;
  columns: number;
  dayOptions: Array<{ value: string; label: string }>;
  spaceOptions: Array<{ value: string; label: string }>;
  requiresArea: boolean;
  areaModeByVenueSpace: Record<string, OrganizerVenueSpaceAreaMode>;
  overrides: Readonly<Partial<Record<OrganizerImportOverrideField, string>>> | undefined;
  duplicate: string | null;
  onCorrect: (field: OrganizerImportOverrideField, value: string) => void;
  onRemove: () => void;
}) {
  const shown = (field: OrganizerImportOverrideField, fallback: string) => overrides?.[field] ?? fallback;
  // Corrections commit on blur rather than on every keystroke: the import model
  // collapses whitespace, which would eat the space still being typed.
  const cell = (field: OrganizerImportOverrideField, fallback: string, label: string) =>
    <td className={row.codes.includes(MISSING_CODE[field])
      || (field === "areaId" && row.codes.includes("invalid_area_name"))
      || (field === "circleName" && row.codes.includes("invalid_circle_name")) ? styles.issueCell : undefined}>
      <input aria-label={`來源列 ${row.sourceRow} 的${label}`} defaultValue={shown(field, fallback)}
        onBlur={(event) => {
          const next = event.target.value;
          if (next !== shown(field, fallback)) onCorrect(field, next);
        }}
        onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) event.currentTarget.blur(); }} />
    </td>;
  const choice = (field: "dayId" | "venueSpaceId", fallback: string, label: string, options: Array<{ value: string; label: string }>) => {
    const current = shown(field, fallback);
    return <td className={row.codes.includes(MISSING_CODE[field]) ? styles.issueCell : undefined}>
      <select aria-label={`來源列 ${row.sourceRow} 的${label}`} value={current} onChange={(event) => onCorrect(field, event.target.value)}>
        <option value="">尚未選擇</option>
        {/* A value the file supplied but the event never declared stays visible rather than reading as an empty cell. */}
        {current && !options.some((option) => option.value === current) && <option value={current}>{current}</option>}
        {options.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
      </select>
    </td>;
  };
  return <>
    <tr className={styles.issueRow}>
      <td>{row.sourceRow}</td>
      {choice("dayId", row.dayId, "活動日", dayOptions)}
      {choice("venueSpaceId", row.venueSpaceId, "場地", spaceOptions)}
      {requiresArea && (areaModeByVenueSpace[row.venueSpaceId] === "none" ? <td>無分區</td> : cell("areaId", row.areaId, "展區"))}
      {cell("boothCode", row.boothCode, "攤位代碼")}
      <td>—</td>
      {cell("circleName", row.circleName, "社團名稱")}
      <td>{row.stableKey ?? "—"}</td>
      <td className={styles.rowAction}><button type="button" className={styles.ghost} onClick={onRemove}>排除</button></td>
    </tr>
    {duplicate && <tr className={styles.duplicateNote}><td colSpan={columns}>{duplicate}</td></tr>}
  </>;
}

function ColumnSelect({ label, value, header, required = false, onChange }: {
  label: string; value: number | null; header: readonly unknown[]; required?: boolean; onChange: (value: number | null) => void;
}) {
  return <label className={styles.mappingField}>{label}<select aria-label={label} required={required} value={value === null ? "" : String(value)} onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))}><option value="">尚未選擇</option>{header.map((name, index) => <option value={index} key={index}>{index + 1}. {String(name || "（空白）")}</option>)}</select></label>;
}

/** What this file is supposed to look like. It used to vanish the moment a
 * file was picked, which is exactly when the columns are being matched against
 * it. Two downloads, because a blank sheet to fill in and a worked example to
 * read are different needs (#221 3.2, 3.3). */
function ImportSampleCard({ sample, fileBase }: { sample: { header: string[]; rows: string[][] }; fileBase: string }) {
  return <>
    <p>每列填一個社團在一天的攤位；同一天有多個攤位時，代碼寫在同一格並用頓號分開。主辦內部編號可留空。活動日與場地請使用本活動的值；欄位順序可以不同，選好檔案後再對應。</p>
    <div className={styles.sampleTable}>
      <table><thead><tr>{sample.header.map((name) => <th key={name}>{name}</th>)}</tr></thead>
        <tbody>{sample.rows.map((row) => <tr key={row.join("/")}>{row.map((cell, index) => <td key={index}>{cell}</td>)}</tr>)}</tbody></table>
    </div>
    <div className={styles.sampleActions}>
      <button type="button" className={styles.secondary} onClick={() => downloadText(`${fileBase}-攤位名單.csv`, toOrganizerCsv([sample.header]), "text/csv;charset=utf-8")}>下載空白 CSV</button>
      <button type="button" className={styles.ghost} onClick={() => downloadText(`${fileBase}-攤位名單填寫範例.csv`, toOrganizerCsv([sample.header, ...sample.rows]), "text/csv;charset=utf-8")}>下載填寫範例</button>
    </div>
  </>;
}
export function VenueCatalogCreator({ candidateId, venue, onCreated, onCancel }: {
  candidateId: string;
  venue: OrganizerVenueCatalogVenue | null;
  onCreated: (venue: OrganizerVenueCatalogVenue | null, space: OrganizerVenueCatalogSpace) => void;
  onCancel: () => void;
}) {
  const [venueName, setVenueName] = useState("");
  const [venueUrl, setVenueUrl] = useState("");
  const [venueAddress, setVenueAddress] = useState("");
  const [spaceName, setSpaceName] = useState("");
  const [spaceUrl, setSpaceUrl] = useState("");
  const [defaultAreaMode, setDefaultAreaMode] = useState<OrganizerVenueSpaceAreaMode>("imported");
  const [notice, setLocalNotice] = useState<Notice>(IDLE);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  /* 「全館」 rarely has a page of its own, and an organizer usually has one
   * official address. Leaving the space blank inherits the venue's URL
   * instead of asking for the same thing twice; the row still carries an
   * official HTTPS source, which is what the contract asks for (#219). */
  const inheritedUrl = venue?.sourceUrl ?? venueUrl.trim();
  /* noValidate because the browser bubble is not this app's error surface:
   * every other field on this page answers inline, under the field it is
   * about. Owning the check here means owning all five, not two. */
  return <form className={styles.catalogCreator} noValidate onSubmit={(event) => {
    event.preventDefault();
    const errors: Record<string, string> = {};
    if (!venue) {
      if (!venueName.trim()) errors.venueName = "請填寫場館名稱。";
      const source = normalizeOrganizerVenueSourceUrl(venueUrl);
      if (!source) errors.venueUrl = source === undefined ? "場館官方網址必須是 https:// 開頭的網址。" : "請填寫場館官方網址。";
      if (!venueAddress.trim()) errors.venueAddress = "請填寫場館地址。";
    }
    if (!spaceName.trim()) errors.spaceName = "請填寫場地名稱。";
    if (normalizeOrganizerVenueSourceUrl(spaceUrl) === undefined) {
      errors.spaceUrl = "場地官方網址必須是 https:// 開頭的網址；留空會沿用場館網址。";
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) { setLocalNotice(IDLE); return; }
    setLocalNotice({ kind: "busy", message: "建立中…" });
    const action = venue
      ? createOrganizerVenueSpace(candidateId, venue.id, { name: spaceName, sourceUrl: spaceUrl, defaultAreaMode })
        .then(({ space }) => ({ venue: null, space }))
      : createOrganizerVenue(candidateId, {
        name: venueName,
        sourceUrl: venueUrl,
        address: venueAddress,
        initialSpace: { name: spaceName, sourceUrl: spaceUrl, defaultAreaMode },
      }).then(({ venue: created, space }) => ({ venue: { ...created, spaces: [space] }, space }));
    void action.then(({ venue: created, space }) => {
      setLocalNotice({ kind: "ok", message: "已建立並選取。" });
      onCreated(created, space);
    }).catch((error) => setLocalNotice({ kind: "error", message: message(error) }));
  }}>
    <div className={styles.panelHead}><div><h4>{venue ? `新增 ${venue.name} 的場地` : "建立新場館"}</h4><p>建立後會立即出現在下方選單中。</p></div></div>
    <div className={styles.formGrid}>
      {!venue && <>
        <label><span>場館名稱<RequiredMark /></span><input aria-label="場館名稱" required maxLength={120} aria-invalid={fieldErrors.venueName ? true : undefined} value={venueName} onChange={(event) => setVenueName(event.target.value)} />{fieldErrors.venueName && <small className={styles.fieldError}>{fieldErrors.venueName}</small>}</label>
        <label><span>場館官方網址<RequiredMark /></span><input aria-label="場館官方網址" required type="url" placeholder="https://" aria-invalid={fieldErrors.venueUrl ? true : undefined} value={venueUrl} onChange={(event) => setVenueUrl(event.target.value)} />{fieldErrors.venueUrl && <small className={styles.fieldError}>{fieldErrors.venueUrl}</small>}</label>
        <label><span>場館地址<RequiredMark /></span><input aria-label="場館地址" required maxLength={200} aria-invalid={fieldErrors.venueAddress ? true : undefined} value={venueAddress} onChange={(event) => setVenueAddress(event.target.value)} />
          {fieldErrors.venueAddress ? <small className={styles.fieldError}>{fieldErrors.venueAddress}</small> : <small>貼上場館官方網站上的完整地址。</small>}</label>
      </>}
      <label><span>場地名稱<RequiredMark /></span><input aria-label="場地名稱" required maxLength={120} placeholder="例如：全館、1F 展場" aria-invalid={fieldErrors.spaceName ? true : undefined} value={spaceName} onChange={(event) => setSpaceName(event.target.value)} />{fieldErrors.spaceName && <small className={styles.fieldError}>{fieldErrors.spaceName}</small>}</label>
      <label>場地官方網址（選填）<input type="url" placeholder="https://" aria-invalid={fieldErrors.spaceUrl ? true : undefined} value={spaceUrl} onChange={(event) => setSpaceUrl(event.target.value)} />
        {fieldErrors.spaceUrl
          ? <small className={styles.fieldError}>{fieldErrors.spaceUrl}</small>
          : <small>{inheritedUrl ? `留空沿用場館網址：${inheritedUrl}` : "留空沿用場館官方網址，不必重打一次。"}</small>}</label>
      <label>新活動的預設展區方式<select value={defaultAreaMode} onChange={(event) => setDefaultAreaMode(event.target.value as OrganizerVenueSpaceAreaMode)}>
        <option value="imported">由攤位名單帶入展區</option><option value="none">無分區</option>
      </select></label>
    </div>
    <div className={styles.row}><button type="submit" disabled={notice.kind === "busy"}>{venue ? "新增並選取" : "建立並選取"}</button><button type="button" className={styles.ghost} onClick={onCancel}>取消</button></div>
    {notice.message && <p className={notice.kind === "error" ? styles.issueError : undefined}>{notice.message}</p>}
  </form>;
}
