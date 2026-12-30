import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { listOrganizerEvents, type OrganizerEventSummary } from "../organizer-client";
import { PUBLISHED_EVENTS, getPublishedEvent, parseEventDefinition, type EventDefinition } from "../event-catalog";
import { listWithdrawnEvents } from "../circle-editor-client";
import { DeleteDraftButton } from "./admin-delete-draft";
import { EventVisibilityButton } from "./admin-event-visibility";
import { eventsByProximity, taipeiDate } from "../event-calendar";
import { adminHref } from "./admin-navigation";
import { ADMIN_REFRESH_INTERVAL, useAdminReviewQueue } from "./use-admin-review-queue";
import { useVisibleRefresh } from "./use-visible-refresh";
import { useAdminSiteStatus } from "./use-admin-site-status";
import { adminDate, ServiceResults } from "./admin-service-status";
import { groupAdminEvents, activityTime, candidateCalendar, candidateHref, editionStandings, type EditionStanding } from "./admin-event-groups";
import { STATUS_LABEL } from "../organizer/organizer-shared";
import type { ReviewQueue } from "../circle-editor-client";
import styles from "../circle-portal/portal.module.css";
import ui from "./admin-app.module.css";

export function AdminOverview() {
  const queue = useAdminReviewQueue();
  return <AdminDashboard mode="overview" queueState={queue} />;
}
export function AdminPublicationPanel() { return <AdminDashboard mode="publication" />; }
export function AdminEventPanel() {
  const queue = useAdminReviewQueue();
  return <AdminDashboard mode="list" queueState={queue} />;
}

function AdminDashboard({ queueState, mode }: { queueState?: ReturnType<typeof useAdminReviewQueue>; mode: "overview" | "publication" | "list" }) {
  const overview = mode === "overview";
  const operations = useAdminSiteStatus();
  const [candidates, setCandidates] = useState<OrganizerEventSummary[] | null>(null);
  const [withdrawn, setWithdrawn] = useState<EventDefinition[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [today] = useState(() => taipeiDate(Date.now()));
  const sequence = useRef({ value: 0 });
  const loadCandidates = useCallback(async () => {
    const request = ++sequence.current.value;
    try {
      const [answer, hidden] = await Promise.all([listOrganizerEvents(), mode === "list" ? listWithdrawnEvents() : { events: [] }]);
      if (request !== sequence.current.value) return;
      setWithdrawn(hidden.events.map(({ definition, references }) => parseEventDefinition(definition, references)));
      setCandidates(answer.events);
      setError(""); setUpdatedAt(Date.now());
    } catch (failure) { if (request === sequence.current.value) setError(failure instanceof Error ? failure.message : "無法取得活動工作版次。"); }
  }, [mode]);
  useEffect(() => { const requests = sequence.current; queueMicrotask(() => void loadCandidates()); return () => { ++requests.value; }; }, [loadCandidates]);
  const draftDeleted = (id: string) => {
    setCandidates(current => current?.filter(item => item.id !== id) ?? null);
    setNotice("草稿已刪除。");
    void loadCandidates();
  };
  // The queue refreshes itself; the dashboard keeps its other two reads on the same rhythm.
  useVisibleRefresh(() => { void operations.load(true); void loadCandidates(); }, ADMIN_REFRESH_INTERVAL);
  const queue = queueState?.queue;
  const counts = queue?.claimCounts ?? [];
  const { data } = operations;
  const knownEvents = eventsByProximity(PUBLISHED_EVENTS, today);
  const submitted = candidates?.filter(item => item.status === "submitted" || item.status === "approved").sort((a, b) => (a.createdAt ?? a.updatedAt) - (b.createdAt ?? b.updatedAt));
  return <>
    {/* Under 活動管理 the selected tab already names this view; only the overview titles itself. */}
    {overview && <div className={ui.title}><h2 id="overview-heading">管理總覽</h2></div>}
    {overview && <div className={ui.summary} aria-label="待審工作">
      <a href="/organizer?application">活動申請<strong>{queue ? queue.organizer.applications : "—"}</strong></a>
      <a href={adminHref("events", { view: "publication" })}>活動內容<strong>{queue ? queue.organizer.submissions : "—"}</strong></a>
      <a href={adminHref("circles", { view: "claims" })}>社團認領<strong>{queue?.pendingClaimCount ?? "—"}</strong></a>
    </div>}
    <div className={mode === "list" ? ui.eventDashboard : ui.dashboard} id={overview ? "overview" : undefined}>
      <div>
        {mode === "list" ? <>
          {queueState?.loadError && <><p className={styles.error} role="alert">待審摘要更新失敗：{queueState.loadError}</p>
            {queueState.updatedAt && <p className={ui.status}>待審摘要更新於 {adminDate(queueState.updatedAt)}</p>}</>}
          {error && <><p className={styles.error} role="alert">活動內容更新失敗：{error}</p>{updatedAt && <p className={ui.status}>活動內容更新於 {adminDate(updatedAt)}</p>}</>}
          {notice && <p role="status" className={styles.notice}>{notice}</p>}
          <AdminEventList onDraftDeleted={draftDeleted} candidates={candidates} withdrawn={withdrawn} readFailed={!!error} queue={queue} today={today} />
        </> : <section className={styles.card} aria-labelledby="tasks-heading"><h3 id="tasks-heading">需要處理</h3>
          {queueState?.loadError && <><p className={styles.error} role="alert">待審摘要更新失敗：{queueState.loadError}</p>
            {queueState.updatedAt && <p className={ui.status}>待審摘要更新於 {adminDate(queueState.updatedAt)}</p>}</>}
          <ul className={ui.rows}>
            {overview && queue && queue.organizer.applications > 0 && <li><div><strong>活動申請</strong><small>{queue.organizer.applications} 件待審</small></div><a href="/organizer?application">前往審核</a></li>}
            {submitted?.map(item => <li key={item.id}><div><strong>{item.tentativeName}</strong><small>{item.status === "approved" ? "發布未完成" : "活動內容待審"}{item.edition ? ` · 第 ${item.edition} 版` : ""}</small></div>
              <a href={candidateHref(item.id, true)}>{item.status === "approved" ? "前往發布" : "前往審核"}</a></li>)}
            {overview && counts.filter(item => item.pending > 0).map(item => <li key={`claim:${item.eventId}`}><div><strong>{getPublishedEvent(item.eventId)?.name ?? item.eventId}</strong><small>社團認領 {item.pending} 件</small></div>
              <a href={adminHref("circles", { view: "claims", event: item.eventId })}>審核認領</a></li>)}
          </ul>
          {!candidates && !error && <p>活動內容載入中…</p>}
          {error && <><p className={styles.error} role="alert">活動內容更新失敗：{error}</p>{updatedAt && <p className={ui.status}>活動內容更新於 {adminDate(updatedAt)}</p>}</>}
          {submitted?.length === 0 && !error && <p>目前沒有待審活動內容。</p>}
          {!overview && <p><a href="/organizer?application">活動申請審核</a> · <a href="/organizer">前往主辦工作區</a></p>}
        </section>}
        {overview && <section className={styles.card} aria-labelledby="published-heading"><h3 id="published-heading">已公開活動</h3>
          <ul className={ui.rows}>{knownEvents.map(({ event, label }) => <li key={event.id}><div><strong>{event.name}</strong><small>{label} · 已公開</small></div>
            <a href={`/events/${encodeURIComponent(event.id)}/`}>查看公開頁</a></li>)}</ul>
          <p><a href={adminHref("events")}>完整活動總表</a></p>
        </section>}
      </div>
      {mode !== "list" && <div>
        <section className={styles.card} aria-labelledby="operations-heading"><h3 id="operations-heading">營運狀態</h3>
          {data ? <dl className={ui.facts}>
            <div><dt>活動申請</dt><dd>{{ closed: "暫停申請", invite_only: "僅限邀請", public: "公開申請" }[data.settings.organizerApplicationMode]}</dd></div>
            <div><dt>發布作業</dt><dd>{data.settings.publicationEnabled ? "運作中" : "已暫停"}</dd></div>
            <div><dt>帳號通知</dt><dd>{data.settings.accountNotificationsEnabled ? "開啟" : "已關閉"}</dd></div>
            <div><dt>待審通知</dt><dd>{data.settings.adminReviewNotificationsEnabled ? "開啟" : "已關閉"}</dd></div>
          </dl> : <p>{operations.error ? "無法取得營運設定。" : "載入中…"}</p>}
          {data?.publicationMode === "disabled" && <p>此環境未啟用發布能力。</p>}
          <p><a href={adminHref("settings")}>前往網站設定</a></p>
          {operations.error && <><p className={styles.error} role="alert">營運狀態更新失敗：{operations.error}</p>
            {operations.updatedAt && <p className={ui.status}>營運狀態更新於 {adminDate(operations.updatedAt)}</p>}</>}
        </section>
        <section className={styles.card} aria-labelledby="services-heading"><div className={ui.actionRow}><h3 id="services-heading">服務檢查</h3>
          <button type="button" className={styles.secondaryButton} disabled={!data || operations.checking} onClick={() => void operations.checkServices()}>{operations.checking ? "檢查中…" : "檢查服務"}</button></div>
          {data ? <ServiceResults data={data} checking={operations.checking} /> : <p>無法確認</p>}
        </section>
      </div>}
    </div>
  </>;
}

function AdminEventList({ onDraftDeleted, candidates, withdrawn, readFailed, queue, today }: { onDraftDeleted: (id: string) => void; candidates: OrganizerEventSummary[] | null; withdrawn: EventDefinition[]; readFailed: boolean; queue: ReviewQueue | null | undefined; today: string }) {
  const groups = groupAdminEvents(candidates ?? [], PUBLISHED_EVENTS, today, withdrawn);
  // Groups arrive current first; ended ones sit under a divider once something precedes them.
  const firstEnded = groups.findIndex(group => activityTime(group.calendar, today) === "已結束");
  return <div className={ui.eventList} aria-label="完整活動總表">
    {!candidates && <p>{readFailed ? "無法取得工作版次。" : "工作版次載入中…"}</p>}
    {groups.map((group, index) => {
      const standings = editionStandings(group);
      const live = group.editions.find(item => standings.get(item.id) === "live");
      const shown = group.editions.filter(item => standings.get(item.id) !== "earlier");
      const earlier = group.editions.filter(item => standings.get(item.id) === "earlier");
      const edition = (item: OrganizerEventSummary) => <EditionItem key={item.id} item={item} groupName={group.name} standing={standings.get(item.id)!} onDraftDeleted={onDraftDeleted} />;
      return <Fragment key={group.id}>{index === firstEnded && index > 0 && <p className={ui.groupDivider}>已結束</p>}<article className={`${styles.card} ${ui.eventRow}`} aria-label={group.name}>
      <header><h3>{group.name}</h3><p>{group.calendar.label}{activityTime(group.calendar, today) !== group.calendar.label && ` · ${activityTime(group.calendar, today)}`}</p>{group.published?.venue && <p>{group.published.venue}</p>}</header>
      <div className={ui.eventVersions}>
        <section aria-label="目前公開內容"><h4>目前公開內容</h4>{group.published ? <>
          <p>已公開{live?.edition ? ` · 第 ${live.edition} 版` : ""}</p><p>{group.calendar.label}</p><div className={ui.detailActions}><a href={`/events/${encodeURIComponent(group.eventId!)}/`}>查看公開頁</a>
            {PUBLISHED_EVENTS.length > 1 && <EventVisibilityButton eventId={group.eventId!} name={group.name} restore={false} />}</div>
        </> : group.withdrawn ? <><p>已停止公開</p><EventVisibilityButton eventId={group.eventId!} name={group.name} restore /></>
          : <p>尚未公開</p>}</section>
        <section aria-label="工作版次"><h4>工作版次</h4>{group.editions.length ? <>
          {shown.length > 0 && <ul className={ui.editions}>{shown.map(edition)}</ul>}
          {earlier.length > 0 && <details className={ui.earlierEditions}><summary>較早版本 {earlier.length} 筆</summary><ul className={ui.editions}>{earlier.map(edition)}</ul></details>}
        </> : <p>{!candidates ? readFailed ? "無法取得工作版次。" : "載入中…" : "無工作區"}</p>}</section>
      </div>
      <div className={ui.eventWork}><p className={ui.eventCounts}><span>內容待審 {candidates ? group.editions.filter(item => item.status === "submitted").length : "—"}</span>
        <span>認領待審 {queue?.claimCounts ? queue.claimCounts.find(item => item.eventId === group.eventId)?.pending ?? 0 : "—"}</span>
      </p>
      {group.eventId && <div className={ui.detailActions}>
        {!!queue?.claimCounts?.find(item => item.eventId === group.eventId)?.pending && <a href={adminHref("circles", { view: "claims", event: group.eventId })}>審核認領</a>}
      </div>}</div>
    </article></Fragment>;
    })}
  </div>;
}

const STANDING_LABEL: Partial<Record<EditionStanding, string>> = { live: "公開中", earlier: "舊版" };

function EditionItem({ item, groupName, standing, onDraftDeleted }: { item: OrganizerEventSummary; groupName: string; standing: EditionStanding; onDraftDeleted: (id: string) => void }) {
  const label = item.edition ? `第 ${item.edition} 版` : "版次未提供";
  // Abandoned keeps its own words; superseded published editions read as 舊版.
  const status = (item.status === "abandoned" ? undefined : STANDING_LABEL[standing]) ?? STATUS_LABEL[item.status];
  return <li className={ui[`edition_${standing}`]}>
    {standing === "earlier" ? <strong>{label} · {status}</strong> : <strong>{label} <span className={ui.editionStatus}>{status}</span></strong>}
    {item.tentativeName !== groupName && <span>{item.tentativeName}</span>}
    {standing !== "earlier" && <span>{candidateCalendar(item).label}</span>}
    <div className={ui.detailActions}>{standing === "failed" ? <><a href={candidateHref(item.id, true)}>查看處理方式</a><a href={candidateHref(item.id)}>開啟工作區</a></>
      : <><a href={candidateHref(item.id)}>開啟工作區</a>{standing !== "earlier" && <a href={candidateHref(item.id, true)}>審核與發布</a>}</>}
      {(item.status === "draft" || item.status === "changes_requested") && <DeleteDraftButton item={item} onDeleted={onDraftDeleted} />}</div>
  </li>;
}
