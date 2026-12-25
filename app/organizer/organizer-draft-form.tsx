import { useEditorSaveStatus } from "../workspace-save-status";
/** 活動草稿表單：基本設定、活動日、場館與場地、地圖模板。
 *
 * 由 `organizer-app.tsx` 拆出（#224）。該檔原本是 1870 行的單檔，面板
 * 彼此無關卻共處一室，讀一個面板要先略過另外四個。
 */
import { EVENT_ALIAS_MAX_COUNT } from "../event-aliases";
import { getMapTemplateShape, listMapTemplateOptions, type MapTemplateShape } from "../map-template-registry";
import { saveOrganizerEvent, type OrganizerEventDetail } from "../organizer-client";
import { nextOrganizerEventDay, ORGANIZER_DEFAULT_SOURCE_LABEL, organizerPendingVenueSelections, validateOrganizerEventDraft, type OrganizerEventDraft } from "../organizer-event";
import { validateOrganizerVenueCatalogAssignments, type OrganizerVenueCatalog, type OrganizerVenueSpaceAreaMode } from "../organizer-venue-catalog";
import { VenueCatalogCreator } from "./organizer-import-panel";
import { OrganizerReferencePanel } from "./organizer-reference-panel";
import { EventImageField } from "./organizer-event-image";
import { EventScheduleField } from "./organizer-event-schedule";
import { mapTemplatePreview, message } from "./organizer-shared";
import { OrganizerVenueAddressPanel, OrganizerVenueReferencePanel } from "./organizer-venue-reference-panel";
import { VenueLayerGuide } from "./organizer-venue-layers";
import styles from "./organizer.module.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { validateOrganizerReferences, type OrganizerReferenceCatalog } from "../organizer-reference-catalog";
import { FieldGuidance, GuidedField, RequiredMark, focusOrganizerField, organizerIssueTarget, type FieldRequest } from "./organizer-field-guidance";

const emptyVenueAssignment = (): OrganizerEventDraft["venue"]["assignments"][number] => ({
  venueId: "", venueSpaceId: "", areaIds: [], mapTemplate: "TAIWAN_GENERIC_V1", areaMode: "imported",
});

export function DraftForm({
  detail, section, nextSectionLabel, onAdvance, onSecondarySaved,
  onChanged, onDirtyChange, onSaveReady, onDraftStateChange, fieldRequest,
}: {
  detail: OrganizerEventDetail;
  section: "event" | "venue";
  fieldRequest?: FieldRequest | null;
  nextSectionLabel?: string;
  onAdvance?: () => void;
  onSecondarySaved?: (version: number) => Promise<void>;
  onChanged: () => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
  onSaveReady?: (save: (() => Promise<boolean>) | null) => void;
  onDraftStateChange?: (draft: OrganizerEventDraft, dirty: boolean, catalog: OrganizerVenueCatalog, references: OrganizerReferenceCatalog) => void;
}) {
  const form = useRef<HTMLElement>(null);
  const [referenceCatalog, setReferenceCatalog] = useState(detail.referenceCatalog ?? { organizers: [], categories: [] });
  useEffect(() => {
    if (fieldRequest && form.current) focusOrganizerField(form.current, fieldRequest.target);
  }, [fieldRequest]);
  const [draft, setDraft] = useState(detail.draft);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  useEditorSaveStatus(dirty, saving, detail.event.updatedAt);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [expectedVersion, setExpectedVersion] = useState(detail.event.version);
  const [loadedVersion, setLoadedVersion] = useState(detail.event.version);
  const [venueCatalog, setVenueCatalog] = useState(detail.venueCatalog);
  const [catalogAction, setCatalogAction] = useState<null | { kind: "venue" } | { kind: "space"; venueId: string; assignmentIndex: number }>(null);
  const editable = detail.event.operation !== "AMEND" && (detail.event.status === "draft" || detail.event.status === "changes_requested");
  if (!dirty && loadedVersion !== detail.event.version && detail.event.version >= expectedVersion) {
    setLoadedVersion(detail.event.version);
    setExpectedVersion(detail.event.version);
    setDraft(detail.draft);
    setVenueCatalog(detail.venueCatalog);
    setReferenceCatalog(detail.referenceCatalog ?? { organizers: [], categories: [] });
  }
  useEffect(() => {
    onDirtyChange(dirty);
    const warn = (event: BeforeUnloadEvent) => { if (dirty) event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => { window.removeEventListener("beforeunload", warn); onDirtyChange(false); };
  }, [dirty, onDirtyChange]);
  useEffect(() => { onDraftStateChange?.(draft, dirty, venueCatalog, referenceCatalog); }, [draft, dirty, onDraftStateChange, venueCatalog, referenceCatalog]);
  const update = (mutate: (current: OrganizerEventDraft) => OrganizerEventDraft) => {
    setDirty(true);
    setResult(null);
    setDraft((current) => mutate(structuredClone(current)));
  };
  const venueAssignments = draft.venue.assignments.length > 0 ? draft.venue.assignments : [emptyVenueAssignment()];
  const updateVenue = (mutate: (current: OrganizerEventDraft) => OrganizerEventDraft) => update((next) => {
    if (next.venue.assignments.length === 0) next.venue.assignments.push(emptyVenueAssignment());
    return mutate(next);
  });

  const venueIssues = useMemo(() => section === "venue"
    ? [...organizerPendingVenueSelections(draft), ...validateOrganizerVenueCatalogAssignments(draft.venue.assignments, venueCatalog)]
    : [], [section, draft, venueCatalog]);
  const allIssues = useMemo(() => [
    ...validateOrganizerEventDraft(draft),
    ...validateOrganizerReferences(draft, referenceCatalog),
    ...validateOrganizerVenueCatalogAssignments(draft.venue.assignments, venueCatalog),
  ].map(issue => ({ ...issue, target: organizerIssueTarget(issue, draft) })), [draft, referenceCatalog, venueCatalog]);
  const sectionIssues = useMemo(() => allIssues.filter(issue => issue.step === section && issue.severity === "error"), [allIssues, section]);

  const locate = useCallback((target: string) => {
    setAttempted(true);
    if (form.current) focusOrganizerField(form.current, target);
  }, []);

  const save = useCallback(async (after?: (version: number) => Promise<void>, requireComplete = false) => {
    if (requireComplete) {
      setAttempted(true);
      if (sectionIssues.length > 0) {
        const firstTarget = sectionIssues.find(issue => issue.target)?.target;
        if (firstTarget && form.current) focusOrganizerField(form.current, firstTarget);
        setResult({ ok: false, text: `尚有 ${sectionIssues.length} 項必填未完成，請先補齊標示紅字的欄位。` });
        return false;
      }
    } else if (venueIssues.length > 0) {
      setAttempted(true);
      const firstTarget = venueIssues.map(issue => organizerIssueTarget(issue, draft)).find(Boolean);
      if (firstTarget && form.current) focusOrganizerField(form.current, firstTarget);
      setResult({ ok: false, text: "請先完成場館與場地選擇，才能儲存。" });
      return false;
    }
    if (!dirty && requireComplete) {
      if (after) await after(expectedVersion);
      return true;
    }
    setSaving(true);
    setResult(null);
    let saved: Awaited<ReturnType<typeof saveOrganizerEvent>>;
    try {
      saved = await saveOrganizerEvent(detail.event.id, expectedVersion, draft);
    } catch (error) {
      setSaving(false);
      setResult({ ok: false, text: message(error) });
      return false;
    }
    setDirty(false);
    setExpectedVersion(saved.version);
    try {
      await onChanged();
      if (after) await after(saved.version);
      setResult({ ok: true, text: "已儲存。" });
      return true;
    } catch (error) {
      setResult({ ok: false, text: `已儲存，但後續動作未完成：${message(error)}` });
      return false;
    } finally {
      setSaving(false);
    }
  }, [detail.event.id, dirty, draft, expectedVersion, onChanged, sectionIssues, venueIssues]);

  useEffect(() => {
    onSaveReady?.(venueIssues.length > 0 ? null : () => save());
    return () => onSaveReady?.(null);
  }, [onSaveReady, save, venueIssues.length]);

  const canAdvanceClean = !dirty && sectionIssues.length === 0 && Boolean(onAdvance);

  return <FieldGuidance value={{ issues: allIssues, attempted, target: fieldRequest?.target }}><section ref={form} onChangeCapture={() => form.current?.querySelectorAll("[data-field-highlight]").forEach(item => item.removeAttribute("data-field-highlight"))} className={styles.panel}>
    <div className={styles.panelHead}><div><h3>{section === "event" ? "活動基本資料" : "場館與場地"}</h3>
      <p>{section === "event" ? "填寫活動名稱、代碼、官方公告來源、舉辦日期，以及主辦單位與社團分類目錄。" : "選擇活動使用的場館與場地；同一場館若使用多樓層或展廳，可分別加入。"}</p></div></div>
    <fieldset className={styles.formFields} disabled={saving} aria-label={section === "event" ? "活動基本資料欄位" : "場館與場地欄位"}>
    {section === "event" ? <div className={styles.formGrid}>
        <GuidedField target="event.name" required={true}>活動名稱<input disabled={!editable} value={draft.event.name} onChange={(event) => update((next) => { next.event.name = event.target.value; return next; })} /><small>例如：秋日同人交流會 2026</small></GuidedField>
        <div className={styles.full} data-organizer-field="event.aliases"><div className={styles.panelHead}><h4>活動別稱（選填）</h4><button type="button" className={styles.secondary}
          disabled={!editable || (draft.event.aliases?.length ?? 0) >= EVENT_ALIAS_MAX_COUNT}
          onClick={() => update((next) => { next.event.aliases = [...(next.event.aliases ?? []), ""]; return next; })}>新增別稱</button></div>
          <small>讀者常用的其他稱呼，例如：FF47、開拓動漫祭 47。第一個會當作簡稱。</small>
          {(draft.event.aliases ?? []).map((alias, index) => <div className={styles.inlineFields} key={index}>
            <GuidedField target={`event.aliases.${index}`} required={false}>別稱 {index + 1}<input disabled={!editable} value={alias} onChange={(event) => update((next) => { next.event.aliases![index] = event.target.value; return next; })} /></GuidedField>
            <button type="button" className={styles.dangerText} disabled={!editable} aria-label={`移除別稱 ${index + 1}`} onClick={() => update((next) => { next.event.aliases!.splice(index, 1); return next; })}>移除</button>
          </div>)}
        </div>
        <GuidedField target="event.id" required={true}>活動代碼<input disabled={!editable || detail.event.eventIdLocked} value={draft.event.id ?? ""} onChange={(event) => update((next) => { next.event.id = event.target.value || null; return next; })} /><small>{detail.event.eventIdLocked ? "首次送審後已鎖定" : "例如：autumn-doujin-2026。使用小寫英數字與連字號；首次送審後不能修改。"}</small></GuidedField>
        <GuidedField target="officialSource.url" required={true}>官方公告網址<input disabled={!editable} required type="url" value={draft.officialSource.url ?? ""} onChange={(event) => update((next) => { next.officialSource.url = event.target.value || null; return next; })} /><small>貼上主辦單位的活動頁或公告貼文網址。</small></GuidedField>
        <label>來源名稱（選填）<input disabled={!editable} placeholder={ORGANIZER_DEFAULT_SOURCE_LABEL} value={draft.officialSource.label} onChange={(event) => update((next) => { next.officialSource.label = event.target.value; return next; })} /><small>留空時顯示「{ORGANIZER_DEFAULT_SOURCE_LABEL}」。</small></label>
        <EventImageField candidateId={detail.event.id} image={draft.event.image} editable={editable}
          onChange={(image) => update((next) => { if (image) next.event.image = image; else delete next.event.image; return next; })} />
        <div className={styles.full} data-organizer-field="event.days"><div className={styles.panelHead}><h4>活動日<RequiredMark /></h4><button type="button" className={styles.secondary} disabled={!editable} onClick={() => update((next) => { next.event.days.push(nextOrganizerEventDay(next.event.days, new Date())); return next; })}>新增一天</button></div>
          {draft.event.days.map((day, index) => <div className={styles.inlineFields} key={`${index}-${day.id}`}>
            <GuidedField target={`event.days.${index}.date`} required={true}>{day.label || `第 ${index + 1} 天`}<input disabled={!editable} aria-label={`${day.label || `第 ${index + 1} 天`}日期`} type="date" value={day.date} onChange={(event) => update((next) => { next.event.days[index].date = event.target.value; return next; })} /></GuidedField>
            <details className={styles.dayAdvanced}><summary>改這一天的名稱或代碼</summary>
              <GuidedField target={`event.days.${index}.label`} required={true}>名稱<input disabled={!editable} aria-label={`第 ${index + 1} 天名稱`} value={day.label} onChange={(event) => update((next) => { next.event.days[index].label = event.target.value; return next; })} /></GuidedField>
              <GuidedField target={`event.days.${index}.id`} required={true}>代碼<input disabled={!editable} aria-label={`第 ${index + 1} 天代碼`} value={day.id} onChange={(event) => update((next) => { next.event.days[index].id = event.target.value; return next; })} /><small>攤位名單用這個代碼指到這一天，通常不需要改。</small></GuidedField>
            </details>
            <button type="button" className={styles.dangerText} disabled={!editable} onClick={() => update((next) => { next.event.days.splice(index, 1); return next; })}>移除</button>
          </div>)}
          {draft.event.days.length === 0 && <div className={styles.inlineEmpty}><p>尚未設定活動日期。</p><button type="button" disabled={!editable} onClick={() => update((next) => { next.event.days.push(nextOrganizerEventDay(next.event.days, new Date())); return next; })}>建立第一個活動日</button></div>}
        </div>
        <EventScheduleField items={draft.event.schedule ?? []} editable={editable}
          onChange={(schedule) => update((next) => { next.event.schedule = schedule; return next; })} />
        <OrganizerReferencePanel candidateId={detail.event.id} expectedVersion={expectedVersion}
          catalog={referenceCatalog} onCatalogChange={setReferenceCatalog} selection={draft.references} editable={editable}
          eventSourceUrl={draft.officialSource.url ?? ""}
          onChange={(references) => update((next) => ({ ...next, references }))} />
    </div> : <div data-organizer-field="venue.assignments">
      <div role="group" aria-label="活動日期" className={styles.venueDates}>
        {draft.event.days.map((day, index) => <label key={`${index}-${day.id}`}>{day.label || `第 ${index + 1} 天`}
          <input type="date" aria-label={`${day.label || `第 ${index + 1} 天`}日期`} value={day.date} readOnly />
        </label>)}
      </div>
      <p>{draft.event.days.length > 0 ? "以下場館與場地套用至所有活動日。" : "尚未設定活動日期，請先到「活動」填寫。"}</p>
      {detail.missingVenueReferences?.map((entry) => <OrganizerVenueReferencePanel key={entry.id}
        entry={entry} candidateId={detail.event.id} expectedVersion={expectedVersion}
        disabled={!editable || dirty} onCreated={onChanged} />)}
      {detail.missingVenueAddresses?.map((entry) => <OrganizerVenueAddressPanel key={entry.id}
        entry={entry} candidateId={detail.event.id} expectedVersion={expectedVersion}
        disabled={dirty || (detail.event.status !== "draft" && detail.event.status !== "changes_requested")} onCreated={onChanged} />)}
      <div className={styles.panelHead}>
        <h4>活動場館與場地</h4>
        <button type="button" className={styles.ghost} disabled={!editable} onClick={() => setCatalogAction({ kind: "venue" })}>建立新場館</button>
      </div>
      {catalogAction && <VenueCatalogCreator
        candidateId={detail.event.id}
        venue={catalogAction.kind === "space" ? venueCatalog.venues.find((item) => item.id === catalogAction.venueId) ?? null : null}
        onCancel={() => setCatalogAction(null)}
        onCreated={(createdVenue, space) => {
          setVenueCatalog((current) => ({
            venues: createdVenue
              ? [...current.venues, createdVenue]
              : current.venues.map((venue) => venue.id === space.venueId ? { ...venue, spaces: [...venue.spaces, space] } : venue),
          }));
          update((next) => {
            const emptyIndex = next.venue.assignments.findIndex((assignment) => !assignment.venueId && !assignment.venueSpaceId);
            const assignmentIndex = catalogAction.kind === "space" ? catalogAction.assignmentIndex
              : emptyIndex >= 0 ? emptyIndex : next.venue.assignments.length;
            const selected = {
              venueId: space.venueId,
              venueSpaceId: space.id,
              areaIds: space.defaultAreaMode === "none" ? ["ALL"] : [],
              mapTemplate: "TAIWAN_GENERIC_V1",
              areaMode: space.defaultAreaMode,
            };
            if (assignmentIndex < next.venue.assignments.length) next.venue.assignments[assignmentIndex] = selected;
            else next.venue.assignments.push(selected);
            return next;
          });
          setCatalogAction(null);
        }}
      />}
      {venueAssignments.map((assignment, index) => {
        const selectedVenue = venueCatalog.venues.find((venue) => venue.id === assignment.venueId);
        const spaces = selectedVenue?.spaces ?? [];
        const selectedSpace = spaces.find((space) => space.id === assignment.venueSpaceId);
        return <div className={styles.venueCard} key={index} data-organizer-field={`venue.assignments.${index}`}>
          <GuidedField target={`venue.assignments.${index}.venueId`} required={true}>場館<select disabled={!editable} value={assignment.venueId} onChange={(event) => updateVenue((next) => {
            const venue = venueCatalog.venues.find((item) => item.id === event.target.value);
            next.venue.assignments[index] = {
              ...next.venue.assignments[index], venueId: venue?.id ?? "", venueSpaceId: "",
              areaIds: [], areaMode: "imported",
            };
            return next;
          })}><option value="">請選擇場館</option>{venueCatalog.venues.map((venue) => <option value={venue.id} key={venue.id}>{venue.name}</option>)}{assignment.venueId && !selectedVenue && <option value={assignment.venueId}>原場館已不存在</option>}</select></GuidedField>
          <GuidedField target={`venue.assignments.${index}.venueSpaceId`} required={true}>場地<select disabled={!editable || !selectedVenue} value={assignment.venueSpaceId} onChange={(event) => updateVenue((next) => {
            const space = spaces.find((item) => item.id === event.target.value);
            next.venue.assignments[index].venueSpaceId = space?.id ?? "";
            next.venue.assignments[index].areaMode = space?.defaultAreaMode ?? "imported";
            next.venue.assignments[index].areaIds = space?.defaultAreaMode === "none" ? ["ALL"] : [];
            delete next.venue.assignments[index].areaLabels;
            return next;
          })}><option value="">請選擇場地</option>{spaces.map((space) => <option value={space.id} key={space.id}>{space.name}</option>)}{assignment.venueSpaceId && !selectedSpace && <option value={assignment.venueSpaceId}>原場地已不存在</option>}</select><small>例如：全館、1F 展場、2F 展場。一個場地一張地圖。</small><button type="button" className={styles.textButton} disabled={!editable || !selectedVenue} onClick={() => selectedVenue && setCatalogAction({ kind: "space", venueId: selectedVenue.id, assignmentIndex: index })}>找不到場地？立即新增</button></GuidedField>
          <label>攤位名單有另外區分展區嗎？<select disabled={!editable || !selectedSpace} value={assignment.areaMode ?? "imported"} onChange={(event) => updateVenue((next) => {
            const areaMode = event.target.value as OrganizerVenueSpaceAreaMode;
            next.venue.assignments[index].areaMode = areaMode;
            next.venue.assignments[index].areaIds = areaMode === "none" ? ["ALL"] : [];
            delete next.venue.assignments[index].areaLabels;
            return next;
          })}><option value="imported">依名單中的展區欄位區分</option><option value="none">沒有分區</option></select><small>{assignment.areaMode === "none" ? "這個場地沒有分區，匯入不用對應展區欄。" : assignment.areaIds.length > 0 ? `已匯入：${assignment.areaIds.map(id => assignment.areaLabels?.[id] || id).join("、")}` : "尚未匯入攤位。"}</small></label>
          <label>地圖模板<select disabled={!editable || !selectedSpace} value={assignment.mapTemplate} onChange={(event) => updateVenue((next) => { next.venue.assignments[index].mapTemplate = event.target.value; return next; })}>
            {listMapTemplateOptions().map((option) => <option value={option.id} key={option.id}>{option.label}</option>)}
            {!listMapTemplateOptions().some((option) => option.id === assignment.mapTemplate) && <option value={assignment.mapTemplate}>{assignment.mapTemplate}</option>}
          </select><MapTemplatePreview template={assignment.mapTemplate} /></label>
          {draft.venue.assignments.length > 0 && <button type="button" className={styles.dangerText} disabled={!editable} onClick={() => update((next) => { next.venue.assignments.splice(index, 1); return next; })}>移除此場地</button>}
        </div>;
      })}
      <button type="button" className={styles.secondary} disabled={!editable || venueAssignments.some((assignment) => !assignment.venueId || !assignment.venueSpaceId)} onClick={() => update((next) => {
        next.venue.assignments.push(emptyVenueAssignment());
        return next;
      })}>再選一個場地</button>
      <VenueLayerGuide open />
    </div>}
    </fieldset>
    {(attempted || venueIssues.length > 0) && sectionIssues.length > 0 && <div className={styles.taskIssues} role="group" aria-label="這個表單尚待完成的項目" aria-live="polite">
      <strong>尚待補齊（點選可直接定位欄位）</strong>
      {sectionIssues.map((issue, index) => <button type="button" className={styles.issueLink} key={`${issue.code}-${index}`} onClick={() => { if (issue.target) locate(issue.target); }}>{issue.message}</button>)}
    </div>}
    <div className={styles.formActions}>
      {onAdvance ? <>
        <button type="button" aria-disabled={editable && !saving && sectionIssues.length > 0 ? true : undefined} disabled={!editable || saving} onClick={() => { void save(async () => { onAdvance(); }, true); }}>
          {saving ? "儲存中…" : canAdvanceClean ? `前往${nextSectionLabel ?? "下一步"}` : `儲存並前往${nextSectionLabel ?? "下一步"}`}
        </button>
        {editable && <button type="button" className={styles.secondary} disabled={saving || !dirty || venueIssues.length > 0} onClick={() => { void save(onSecondarySaved); }}>儲存草稿</button>}
      </> : <button type="button" disabled={!editable || saving || !dirty || venueIssues.length > 0} onClick={() => { void save(onSecondarySaved); }}>{saving ? "儲存中…" : "儲存"}</button>}
      <span aria-live="polite" className={(result && !result.ok) || (attempted && sectionIssues.length > 0) ? styles.error : undefined}>
        {saving ? "儲存中，請稍候。" : result ? result.text
          : venueIssues.length > 0 ? "請先選擇場館與場地，才能儲存。"
          : sectionIssues.length > 0 ? `尚有 ${sectionIssues.length} 項必填未完成（可先儲存草稿，補齊後前往${nextSectionLabel ?? "下一步"}）`
          : dirty ? "尚有未儲存變更" : "已完成並儲存"}
      </span>
    </div>
  </section></FieldGuidance>;
}

/** The schematic is drawn from the same shape validation enforces, so it can
 * only ever show a floor the template would actually accept. Bar height is the
 * row's slot count, which is what makes the short A row and the horizontal W
 * row read as themselves rather than as decoration. */
function MapTemplateSchematic({ shape }: { shape: MapTemplateShape | null }) {
  const width = 240;
  const height = 96;
  if (!shape) {
    return <svg className={styles.schematic} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="沒有固定版面，可自由編輯攤位排列">
      <rect x="1" y="1" width={width - 2} height={height - 2} rx="7" fill="none" stroke="currentColor" strokeDasharray="6 5" opacity=".45" />
      <text x={width / 2} y={height / 2 + 4} textAnchor="middle" fontSize="11" fill="currentColor" opacity=".6">自由編輯</text>
    </svg>;
  }
  const vertical = shape.rows.filter((row) => row.orientation === "vertical");
  const horizontal = shape.rows.filter((row) => row.orientation === "horizontal");
  const tallest = Math.max(...shape.rows.map((row) => row.slots));
  const floor = horizontal.length > 0 ? height - 22 : height - 8;
  const pitch = (width - 16) / vertical.length;
  return <svg className={styles.schematic} viewBox={`0 0 ${width} ${height}`} role="img"
    aria-label={`${shape.rows.length} 個攤位排，共 ${shape.rows.reduce((total, row) => total + row.slots, 0)} 個攤位格`}>
    {vertical.map((row, index) => {
      const bar = (floor - 10) * (row.slots / tallest);
      return <rect key={row.label} x={8 + index * pitch} y={floor - bar} width={Math.max(2, pitch - 3)} height={bar} rx="1.5"
        fill="currentColor" opacity=".38" />;
    })}
    {horizontal.map((row) => <rect key={row.label} x="8" y={floor + 6} width={width - 16} height="7" rx="2"
      fill="currentColor" opacity=".38" />)}
    <text x="8" y={height - 3} fontSize="8" fill="currentColor" opacity=".55">{vertical[0]?.label}–{vertical[vertical.length - 1]?.label} 直排</text>
    {horizontal.length > 0 && <text x={width - 8} y={height - 3} textAnchor="end" fontSize="8" fill="currentColor" opacity=".55">{horizontal.map((row) => row.label).join("、")} 橫排</text>}
  </svg>;
}

function MapTemplatePreview({ template }: { template: string }) {
  const preview = mapTemplatePreview(template);
  return <div className={styles.templatePreview}>
    <MapTemplateSchematic shape={getMapTemplateShape(template)} />
    <p>{preview.summary}</p>
    <ul><li>{preview.recognizer}</li><li>{preview.shape}</li></ul>
  </div>;
}
