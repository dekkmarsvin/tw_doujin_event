import { useEditorSaveStatus } from "../workspace-save-status";
/** 地圖面板：固定編輯器外框、各活動日 × 場地頁籤、配置圖上傳與儲存。 */
import { createBlankEventMapLayout, type EventMapLayout, type MapRect } from "../event-map";
import { EMPTY_MAP_AUTHORING, type MapAuthoringState } from "../map-authoring-state";
import { MAP_IMAGE_MAX_BYTES } from "../map-contribution-files";
import MapLayoutEditor, { type MapEditorFocusTarget } from "../map-layout-editor";
import { MapEditorSurface } from "../map-editor-surface";
import { createVenueBuildingLayout, venueBuildingFor } from "../venue-buildings";
import { resolveCandidateAuthoringScope } from "../event-authoring-scope";
import { hasMapTemplateRecognizer, recognizeMapTemplate } from "../map-template-registry";
import { createOrganizerMap, listOrganizerMaps, readOrganizerMap, readOrganizerMapBackground, saveOrganizerMap, uploadOrganizerMapBackground, type OrganizerEventDetail, type OrganizerMapDetail, type OrganizerMapSummary, type OrganizerMapLocation } from "../organizer-client";

import { useModalFocus } from "../use-modal-focus";
import { message, organizerDayLabel, organizerVenueSpaceLabel } from "./organizer-shared";
import styles from "./organizer.module.css";
import editorStyles from "../map-layout-editor.module.css";
import { ActionNotice, useActionFeedback } from "./organizer-feedback";
import { MapPlanCrop, cropMapPlan } from "./map-plan-crop";

const MAP_PLAN_TYPES = ["image/jpeg", "image/png", "image/webp"];
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

function layoutHasContent(layout: EventMapLayout | null) {
  return !!layout && (layout.rows.length > 0 || layout.pillars.length > 0
    || layout.accessPoints.length > 0 || layout.landmarks.length > 0 || (layout.servicePoints?.length ?? 0) > 0
    || (layout.spaceMarks?.length ?? 0) > 0 || (layout.notes?.length ?? 0) > 0 || (layout.paths?.length ?? 0) > 0);
}

function canCropPlan(layout: EventMapLayout | null, authoring: MapAuthoringState) {
  if (!layout) return true;
  return !layoutHasContent(layout) && !layout.floor.points && !layout.areaRegions?.length && !authoring.guides.length
    && layout.floor.x === 0 && layout.floor.y === 0 && layout.floor.width === layout.width && layout.floor.height === layout.height;
}

function MapConfirmDialog({ confirm, onConfirm, onCancel }: {
  confirm: { title: string; description: string; confirmLabel: string };
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLElement | null>(null);
  useModalFocus(true, dialog, onCancel);
  return <div className={styles.dialogBackdrop}>
    <section ref={dialog} className={styles.navigationDialog} role="dialog" aria-modal="true"
      aria-labelledby="map-confirm-title" aria-describedby="map-confirm-description" tabIndex={-1}>
      <h3 id="map-confirm-title">{confirm.title}</h3>
      <p id="map-confirm-description">{confirm.description}</p>
      <div className={styles.dialogActions}>
        <button type="button" onClick={onConfirm}>{confirm.confirmLabel}</button>
        <button type="button" className={styles.ghost} onClick={onCancel}>取消</button>
      </div>
    </section>
  </div>;
}

function imageDataUrl(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("無法讀取配置圖。"));
    reader.readAsDataURL(file);
  });
}

function loadOrganizerMapImage(source: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("配置圖格式無法解析。"));
    image.src = source;
  });
}

export function OrganizerMapPanel({ detail, onChanged, onSection, onNextSection, location, onDirtyChange, onSaveReady }: {
  detail: OrganizerEventDetail;
  onChanged: () => Promise<void>;
  onSection: (section: "import" | "venue") => void;
  onNextSection?: () => void;
  location: OrganizerMapLocation | null;
  onDirtyChange: (dirty: boolean) => void;
  onSaveReady: (save: (() => Promise<boolean>) | null) => void;
}) {
  const [maps, setMaps] = useState<OrganizerMapSummary[]>([]);
  const [mapsLoaded, setMapsLoaded] = useState(false);
  const [loadingMap, setLoadingMap] = useState(false);
  const [selected, setSelected] = useState<OrganizerMapSummary | null>(null);
  const [periodKey, setPeriodKey] = useState(detail.draft.event.days[0]?.id ?? "");
  const [venueSpaceId, setVenueSpaceId] = useState(detail.draft.venue.assignments[0]?.venueSpaceId ?? "");
  const [layout, setLayout] = useState<EventMapLayout | null>(null);
  const [focusTarget, setFocusTarget] = useState<MapEditorFocusTarget | null>(null);
  const [authoring, setAuthoring] = useState<MapAuthoringState>(EMPTY_MAP_AUTHORING);
  const [background, setBackground] = useState("");
  const [pendingBackground, setPendingBackground] = useState<File | null>(null);
  const [crop, setCrop] = useState<{ file: File; source: string; width: number; height: number; generation: number } | null>(null);
  const [cropError, setCropError] = useState("");
  const [edited, setEdited] = useState(false);
  const planMenuRef = useRef<HTMLDetailsElement | null>(null);
  const initialAutoOpened = useRef(false);
  const openGeneration = useRef(0);
  const consumedLocationNonce = useRef<number | null>(null);

  const { notice: loadNotice, fail: loadFailed } = useActionFeedback();
  const planFeedback = useActionFeedback();
  const { clear: clearPlanFeedback } = planFeedback;
  const planGeneration = useRef(0);
  const clearPlanNotice = useCallback(() => { planGeneration.current += 1; setCrop(null); setCropError(""); clearPlanFeedback(); }, [clearPlanFeedback]);
  const [saveResult, setSaveResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [savingMap, setSavingMap] = useState(false);
  const [confirm, setConfirm] = useState<
    { title: string; description: string; confirmLabel: string; run: () => void } | null
  >(null);
  const [savedVersion, setSavedVersion] = useState(detail.event.version);
  const expectedVersion = Math.max(savedVersion, detail.event.version);
  const editable = detail.event.status === "draft" || detail.event.status === "changes_requested";
  const assignment = detail.draft.venue.assignments.find((item) => item.venueSpaceId === venueSpaceId);
  const totalImportedRows = detail.import?.rows.length ?? 0;
  const importedRows = detail.import?.rows.filter((row) => row.dayId === periodKey && row.venueSpaceId === venueSpaceId).length ?? 0;

  useEffect(() => {
    const closeMenu = (event: PointerEvent) => {
      if (planMenuRef.current?.open && !planMenuRef.current.contains(event.target as Node)) planMenuRef.current.open = false;
    };
    document.addEventListener("pointerdown", closeMenu);
    return () => document.removeEventListener("pointerdown", closeMenu);
  }, []);

  const scope = useMemo(() => {
    const rows = detail.import?.rows ?? [];
    const resolved = resolveCandidateAuthoringScope({ candidateId: detail.event.id, draft: detail.draft, importedRows: rows }, periodKey, venueSpaceId);
    return resolved ? { ...resolved, groups: rows.filter(row => row.dayId === periodKey && row.venueSpaceId === venueSpaceId).map(row => ({ codes: row.codes, circleName: row.circleName })) } : null;
  }, [detail.event.id, detail.draft, detail.import, periodKey, venueSpaceId]);

  const reload = useCallback(async () => {
    const fetched = (await listOrganizerMaps(detail.event.id, true)).maps;
    setMaps(fetched);
    setMapsLoaded(true);
    return fetched;
  }, [detail.event.id]);

  useEffect(() => { queueMicrotask(() => { void reload().catch((error) => loadFailed(message(error))); }); }, [reload, loadFailed]);

  const unsaved = !!layout && (edited || !selected || !!pendingBackground);
  useEditorSaveStatus(unsaved, savingMap, detail.event.updatedAt);
  useEffect(() => {
    onDirtyChange(unsaved);
    const warn = (event: BeforeUnloadEvent) => { if (unsaved) event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => { onDirtyChange(false); window.removeEventListener("beforeunload", warn); };
  }, [unsaved, onDirtyChange]);

  const discarding = (run: () => void) => {
    if (!unsaved) { run(); return; }
    setConfirm({
      title: "尚有未儲存變更",
      description: "這張地圖有還沒儲存的變更，切換過去就會丟掉。",
      confirmLabel: "放棄變更並切換",
      run,
    });
  };

  const savedTargetForScope = useCallback((targetPeriod = periodKey, targetSpace = venueSpaceId): OrganizerMapSummary | null => {
    if (selected && selected.periodKey === targetPeriod && selected.venueSpaceId === targetSpace) return selected;
    return maps.find((item) => item.periodKey === targetPeriod && item.venueSpaceId === targetSpace) ?? null;
  }, [selected, periodKey, venueSpaceId, maps]);

  const open = useCallback(async (map: Pick<OrganizerMapSummary, "id">) => {
    const generation = ++openGeneration.current;
    setLoadingMap(true);
    try {
      const next: OrganizerMapDetail = (await readOrganizerMap(detail.event.id, map.id)).map;
      if (openGeneration.current !== generation) return null;
      setFocusTarget(null);
      setSelected(next);
      setPeriodKey(next.periodKey);
      setVenueSpaceId(next.venueSpaceId);
      setLayout(next.layout);
      setAuthoring(next.authoring ?? EMPTY_MAP_AUTHORING);
      setPendingBackground(null);
      setEdited(false);
      setBackground("");
      setSaveResult(null);
      clearPlanNotice();
      const plan = await readOrganizerMapBackground(detail.event.id, map.id);
      if (openGeneration.current === generation && plan) {
        setBackground(await imageDataUrl(plan));
      }
      return next;
    } finally {
      if (openGeneration.current === generation) setLoadingMap(false);
    }
  }, [detail.event.id, clearPlanNotice]);

  // Auto-open the active tab's saved map when entering the panel, unless a specific location target is handling it.
  useEffect(() => {
    if (!mapsLoaded || initialAutoOpened.current) return;
    initialAutoOpened.current = true;
    if (location && location.candidateId === detail.event.id && consumedLocationNonce.current !== location.nonce) return;
    const match = maps.find((item) => item.periodKey === periodKey && item.venueSpaceId === venueSpaceId) ?? maps[0];
    if (!match) return;
    let ignore = false;
    queueMicrotask(() => {
      if (!ignore) void open(match).catch((error) => loadFailed(message(error)));
    });
    return () => { ignore = true; };
  }, [mapsLoaded, maps, periodKey, venueSpaceId, location, detail.event.id, open, loadFailed]);

  useEffect(() => {
    if (!location || location.candidateId !== detail.event.id || !mapsLoaded) return;
    if (consumedLocationNonce.current === location.nonce) return;
    consumedLocationNonce.current = location.nonce;
    let ignore = false;
    queueMicrotask(() => {
      if (ignore) return;
      const targetMap = location.mapId
        ? maps.find((m) => m.id === location.mapId) ?? { id: location.mapId }
        : maps.find((m) => m.periodKey === location.periodKey && m.venueSpaceId === location.venueSpaceId);
      if (targetMap) {
        void open(targetMap).then((loaded) => {
          if (!ignore && loaded && location.code) setFocusTarget({ kind: "slot", ref: location.code, nonce: location.nonce });
        }).catch(error => { if (!ignore) loadFailed(message(error)); });
      } else if (location.periodKey && location.venueSpaceId) {
        openGeneration.current += 1;
        setLoadingMap(false);
        setSelected(null);
        setPeriodKey(location.periodKey);
        setVenueSpaceId(location.venueSpaceId);
        setLayout(null);
        setAuthoring(EMPTY_MAP_AUTHORING);
        setPendingBackground(null);
        setBackground("");
        setEdited(false);
        setSaveResult(null);
        clearPlanNotice();
      }
    });
    return () => { ignore = true; };
  }, [location, mapsLoaded, maps, detail.event.id, open, loadFailed, clearPlanNotice]);

  const selectScopeTab = (nextPeriod: string, nextSpace: string) => {
    if (nextPeriod === periodKey && nextSpace === venueSpaceId) return;
    discarding(() => {
      const existing = maps.find((item) => item.periodKey === nextPeriod && item.venueSpaceId === nextSpace);
      if (existing) {
        // Keep previous scope and layout coherent until the read succeeds; on error nothing desynchronizes.
        void open(existing).catch((error) => loadFailed(message(error)));
      } else {
        openGeneration.current += 1;
        setLoadingMap(false);
        setSelected(null);
        setPeriodKey(nextPeriod);
        setVenueSpaceId(nextSpace);
        setLayout(null);
        setAuthoring(EMPTY_MAP_AUTHORING);
        setPendingBackground(null);
        setBackground("");
        setEdited(false);
        setSaveResult(null);
        clearPlanNotice();
      }
    });
  };

  const startWith = (next: EventMapLayout) => {
    const destination = savedTargetForScope();
    setSelected(destination);
    setPendingBackground(null);
    setEdited(Boolean(destination));
    setBackground("");
    setSaveResult(null);
    clearPlanNotice();
    setLayout(next);
    setAuthoring(EMPTY_MAP_AUTHORING);
  };

  const startBlank = () => {
    if (!assignment) return;
    if (planMenuRef.current) planMenuRef.current.open = false;
    const blank = () => startWith(createBlankEventMapLayout(assignment.mapTemplate, 1600, 1000));
    if (!layoutHasContent(layout) && authoring.guides.length === 0 && !background) { blank(); return; }
    setConfirm({
      title: "清空畫布重來",
      description: savedTargetForScope()
        ? "畫面上的攤位、輔助線與底圖顯示會清掉；未按儲存前，伺服器上已儲存的那份地圖仍保留。"
        : "畫面上的攤位、輔助線與配置圖會清掉，這張地圖還沒有儲存過。",
      confirmLabel: "清空重來",
      run: blank,
    });
  };

  const copyFromMap = (sourceMap: OrganizerMapSummary) => {
    if (planMenuRef.current) planMenuRef.current.open = false;
    discarding(() => {
      const destination = savedTargetForScope();
      void readOrganizerMap(detail.event.id, sourceMap.id).then(({ map: source }) => {
        setSelected(destination);
        setLayout(structuredClone(source.layout));
        setAuthoring(structuredClone(source.authoring ?? EMPTY_MAP_AUTHORING));
        setPendingBackground(null);
        setBackground("");
        setEdited(true);
        setSaveResult(null);
        clearPlanNotice();
      }).catch((error) => loadFailed(message(error)));
    });
  };

  const runFile = async (file: File, generation: number, rect?: MapRect) => {
    const current = () => planGeneration.current === generation;
    if (!assignment) throw new Error("請先選擇場地。");
    if (file.size > MAP_IMAGE_MAX_BYTES || !MAP_PLAN_TYPES.includes(file.type)) {
      throw new Error("配置圖需為 JPG、PNG 或 WebP，且不可超過 10MB。");
    }
    let source = await imageDataUrl(file);
    let image = await loadOrganizerMapImage(source);
    if (!current()) return "";
    const empty = canCropPlan(layout, authoring);
    if (empty && !rect) {
      setCropError("");
      setCrop({ file, source, width: image.naturalWidth, height: image.naturalHeight, generation });
      return "";
    }
    const whole = !rect || (rect.x === 0 && rect.y === 0 && rect.width === image.naturalWidth && rect.height === image.naturalHeight);
    if (rect) {
      file = await cropMapPlan(file, image, rect);
      if (file.size > MAP_IMAGE_MAX_BYTES) throw new Error("裁切後的配置圖超過 10MB，請框選較小範圍。");
      source = await imageDataUrl(file);
      image = await loadOrganizerMapImage(source);
      if (!current()) return "";
    }
    const target = savedTargetForScope();
    let next: EventMapLayout | null = null;
    let traced = "";
    if (empty) {
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("瀏覽器無法建立圖片分析畫布。");
      context.drawImage(image, 0, 0);
      const recognizes = whole && !layout && hasMapTemplateRecognizer(assignment.mapTemplate);
      next = recognizes
        ? recognizeMapTemplate(assignment.mapTemplate, context.getImageData(0, 0, canvas.width, canvas.height)).layout
        : createBlankEventMapLayout(assignment.mapTemplate, canvas.width, canvas.height);
      traced = recognizes ? "已套用地圖模板辨識結果。" : "";
    }
    if (target) {
      await uploadOrganizerMapBackground(detail.event.id, target.id, file);
      if (current()) { setSelected(target); setBackground(source); setPendingBackground(null); if (next) { setLayout(next); setAuthoring(EMPTY_MAP_AUTHORING); setEdited(true); } }
      return `${traced}配置圖已儲存。`;
    }
    if (!current()) return "";
    if (next) { setSelected(null); setLayout(next); setAuthoring(EMPTY_MAP_AUTHORING); setEdited(false); }
    setBackground(source);
    setPendingBackground(file);
    return `${traced}儲存地圖時會一起存下配置圖。`;
  };

  const handlePlanFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (planMenuRef.current) planMenuRef.current.open = false;
    if (!file) return;
    const load = () => {
      const generation = ++planGeneration.current;
      void planFeedback.run(runFile(file, generation), (done) => done, () => planGeneration.current === generation);
    };
    if (!background) { load(); return; }
    setConfirm({
      title: "更換配置圖",
      description: "換成剛選的這張底圖後，原本那張配置圖不會保留。",
      confirmLabel: "換成新底圖",
      run: load,
    });
  };

  const saveMap = useCallback(async (): Promise<boolean> => {
    if (!editable || savingMap || !layout) return false;
    if (!layoutHasContent(layout)) {
      setSaveResult({ ok: false, text: "先放入攤位、設施或註記，才能儲存。" });
      return false;
    }
    setSavingMap(true);
    try {
      const target = savedTargetForScope();
      let saved: OrganizerMapSummary;
      if (target) {
        const result = await saveOrganizerMap(detail.event.id, target.id, { expectedVersion, expectedMapRevision: target.mapRevision, layout, authoring });
        setSavedVersion(result.version);
        saved = { ...target, mapRevision: result.mapRevision };
      } else {
        const created = await createOrganizerMap(detail.event.id, { expectedVersion, periodKey, venueSpaceId, layout, authoring });
        setSavedVersion(created.version);
        saved = (await readOrganizerMap(detail.event.id, created.draftId)).map;
      }
      setSelected(saved);
      if (pendingBackground) {
        try {
          await uploadOrganizerMapBackground(detail.event.id, saved.id, pendingBackground);
          setPendingBackground(null);
        } catch (error) {
          throw new Error(`地圖已儲存，但配置圖沒有存上：${message(error)}`);
        }
      }
      setEdited(false);
      await onChanged();
      await reload();
      setSaveResult({ ok: true, text: "已儲存" });
      return true;
    } catch (error) {
      setSaveResult({ ok: false, text: message(error) });
      return false;
    } finally {
      setSavingMap(false);
    }
  }, [editable, savingMap, layout, savedTargetForScope, detail.event.id, expectedVersion, authoring, periodKey, venueSpaceId, pendingBackground, onChanged, reload]);

  useEffect(() => {
    onSaveReady(editable && layout && layoutHasContent(layout) ? () => saveMap() : null);
    return () => onSaveReady(null);
  }, [editable, layout, saveMap, onSaveReady]);

  const expectedScopes = useMemo(() => detail.draft.event.days.flatMap((day) =>
    detail.draft.venue.assignments.map((space) => {
      const savedMap = maps.find((m) => m.periodKey === day.id && m.venueSpaceId === space.venueSpaceId) ?? null;
      const scopeTarget = `${day.id}/${space.venueSpaceId}`;
      const scopeBlockers = detail.workspace.readiness.blockers.filter(
        (b) => b.section === "map" && b.target === scopeTarget && b.code !== "missing_map",
      );
      const requiredCodes = new Set(
        (detail.import?.rows ?? [])
          .filter((r) => r.dayId === day.id && r.venueSpaceId === space.venueSpaceId)
          .flatMap((r) => r.codes),
      );
      let stateLabel = "尚未建立";
      let stateTone: "missing" | "attention" | "done" = "missing";
      if (savedMap) {
        const drawn = savedMap.boothCodes ? new Set(savedMap.boothCodes) : null;
        const missingCount = drawn ? [...requiredCodes].filter((code) => !drawn.has(code)).length : 0;
        if (missingCount > 0) {
          stateLabel = `待畫 ${missingCount} 碼`;
          stateTone = "attention";
        } else if (scopeBlockers.length > 0) {
          stateLabel = `待修正 ${scopeBlockers.length} 項`;
          stateTone = "attention";
        } else {
          stateLabel = "已完成";
          stateTone = "done";
        }
      }
      const label = detail.draft.venue.assignments.length > 1
        ? `${day.label} · ${organizerVenueSpaceLabel(detail.venueCatalog, space.venueSpaceId)}`
        : day.label;
      return { periodKey: day.id, venueSpaceId: space.venueSpaceId, label, savedMap, stateLabel, stateTone };
    }),
  ), [detail.draft.event.days, detail.draft.venue.assignments, detail.venueCatalog, detail.import, detail.workspace.readiness.blockers, maps]);

  const sameSpaceMaps = maps.filter((item) => item.venueSpaceId === venueSpaceId && item.periodKey !== periodKey);
  const mapSectionDone = !unsaved && detail.workspace.readiness.sections.some((item) => item.id === "map" && item.state === "complete");

  const headerTabs = expectedScopes.length > 0 ? <div className={editorStyles.scopeTabs} role="tablist" aria-label="各活動日與場地地圖">
    {expectedScopes.map((item) => {
      const active = item.periodKey === periodKey && item.venueSpaceId === venueSpaceId;
      return <button
        type="button"
        role="tab"
        key={`${item.periodKey}:${item.venueSpaceId}`}
        aria-selected={active}
        disabled={loadingMap || savingMap}
        className={active ? editorStyles.scopeTabActive : editorStyles.scopeTab}
        onClick={() => selectScopeTab(item.periodKey, item.venueSpaceId)}
      >
        <strong>{item.label}</strong>
        <small data-tone={active && unsaved ? "attention" : item.stateTone}>{active && loadingMap ? "讀取中…" : active && unsaved ? "未儲存" : item.stateLabel}</small>
      </button>;
    })}
  </div> : <div className={editorStyles.surfaceTitle}><strong>地圖編輯器</strong></div>;

  const planMenu = <details ref={planMenuRef} className={editorStyles.toolDropdown}>
    <summary>{background ? "底圖與版面 ▾" : "上傳底圖／複製 ▾"}</summary>
    <div className={`${editorStyles.toolDropdownMenu} ${editorStyles.menuAlignRight}`}>
      <label className={editorStyles.menuFileItem}>
        {background ? "更換配置圖（底圖）" : "上傳配置圖（底圖）"}
        <input type="file" accept="image/jpeg,image/png,image/webp" disabled={!editable || !assignment || planFeedback.pending || savingMap} onChange={handlePlanFileChange} />
      </label>
      {sameSpaceMaps.map((map) => <button type="button" key={map.id} disabled={!editable} onClick={() => copyFromMap(map)}>
        複製自「{organizerDayLabel(detail.draft.event.days, map.periodKey)}」
      </button>)}
      <div className={editorStyles.menuDivider} />
      <button type="button" disabled={!editable || !assignment} onClick={startBlank}>清空畫布重來</button>
    </div>
  </details>;

  const nextAction = mapSectionDone && onNextSection
    ? <button type="button" onClick={onNextSection}>前往檢查與發布</button>
    : null;

  const currentTarget = savedTargetForScope();
  const saveConfig = layout ? {
    label: currentTarget ? "儲存地圖" : "建立這張地圖",
    disabled: !editable || loadingMap || !layoutHasContent(layout) || !unsaved,
    busy: savingMap,
    error: saveResult?.ok === false || planFeedback.notice.kind === "error",
    message: savingMap ? "儲存中…"
      : loadingMap ? "讀取地圖中…"
      : planFeedback.notice.kind === "busy" ? "讀取配置圖中…"
      : planFeedback.notice.kind === "error" ? planFeedback.notice.message
      : saveResult?.text ?? (!layoutHasContent(layout) ? "先畫攤位或設施才能儲存" : unsaved ? "尚未儲存" : "已儲存"),
    onSave: () => { void saveMap(); },
  } : undefined;

  const venueBuilding = venueBuildingFor(venueSpaceId);
  const activeScopeTitle = `${organizerDayLabel(detail.draft.event.days, periodKey)} · ${organizerVenueSpaceLabel(detail.venueCatalog, venueSpaceId)}`;

  // Rendered inside MapEditorSurface's <dialog> so full-window showModal() top-layer never traps them behind its backdrop.
  const modalOverlay = (confirm || crop) ? <>
    {confirm && <MapConfirmDialog confirm={confirm} onCancel={() => setConfirm(null)}
      onConfirm={() => { setConfirm(null); confirm.run(); }} />}
    {crop && <MapPlanCrop source={crop.source} width={crop.width} height={crop.height} busy={planFeedback.pending} error={cropError}
      onCancel={() => { setCrop(null); clearPlanNotice(); }}
      onApply={rect => {
        const request = crop;
        setCropError("");
        void planFeedback.run(runFile(request.file, request.generation, rect), text => text, () => planGeneration.current === request.generation).then(ok => {
          if (planGeneration.current !== request.generation) return;
          if (ok) setCrop(null);
          else setCropError("配置圖未套用，請重新框選或取消後重試。");
        });
      }} />}
  </> : null;

  return <section className={styles.mapWorkspaceSection} aria-label="各活動日的場地地圖">
    <ActionNotice notice={loadNotice} />
    {layout ? <MapLayoutEditor
      key={`${periodKey}:${venueSpaceId}`}
      layout={layout}
      title={activeScopeTitle}
      headerTabs={headerTabs}
      planMenu={planMenu}
      nextAction={nextAction}
      overlay={modalOverlay}
      save={saveConfig}
      recognitionEnabled={editable}
      recognitionPaused={savingMap || loadingMap || planFeedback.pending}
      scope={scope}
      areaLabels={assignment?.areaLabels}
      venueBuilding={venueBuilding}
      focusTarget={focusTarget}
      authoring={authoring}
      backgroundImageUrl={background || undefined}
      onChange={(next, nextAuthoring) => {
        if (planFeedback.pending && canCropPlan(layout, authoring)) clearPlanNotice();
        setLayout(next); setAuthoring(nextAuthoring); setEdited(true); setSaveResult(null);
      }}
    /> : <MapEditorSurface title={activeScopeTitle} headerTabs={headerTabs} nextAction={nextAction} overlay={modalOverlay}>
      <div className={editorStyles.emptyCanvasShell} inert={Boolean(modalOverlay) || undefined}>
        {expectedScopes.length === 0 ? <div className={editorStyles.startCard}>
          <h3>尚未完成活動日期或場地設定</h3>
          <p>請先選擇活動使用的日期與場地，再建立各場地的攤位地圖。</p>
          <div className={editorStyles.startCardActions}>
            <button type="button" className={editorStyles.savePrimary} onClick={() => onSection("venue")}>前往場館與場地</button>
          </div>
        </div> : totalImportedRows === 0 ? <div className={editorStyles.startCard}>
          <h3>先匯入攤位名單，再建立地圖</h3>
          <p>匯入名單後，編輯器右側會自動列出這張地圖應畫的攤位代碼與完成進度。</p>
          <div className={editorStyles.startCardActions}>
            <button type="button" className={editorStyles.savePrimary} onClick={() => onSection("import")}>前往攤位名單</button>
          </div>
        </div> : <div className={editorStyles.startCard}>
          <h3>{loadingMap ? `正在讀取「${activeScopeTitle}」的地圖…` : `建立「${activeScopeTitle}」的地圖`}</h3>
          {!loadingMap && <>
            <p>{importedRows > 0 ? `本範圍共有 ${importedRows} 筆社團攤位名單。請選擇開始方式：` : "目前名單在此活動日與場地沒有攤位資料；仍可先建立場地地圖。"}</p>
            <div className={editorStyles.startCardActions}>
              <label className={`${editorStyles.startFilePrimary} ${(!editable || !assignment || planFeedback.pending) ? editorStyles.startDisabled : ""}`}>
                {planFeedback.pending ? "讀取配置圖中…" : "上傳配置圖開始"}
                <input type="file" accept="image/jpeg,image/png,image/webp" disabled={!editable || !assignment || planFeedback.pending} onChange={handlePlanFileChange} />
              </label>
              <button type="button" disabled={!editable || !assignment} onClick={startBlank}>建立空白畫布</button>
              {venueBuilding && <button type="button" disabled={!editable || !assignment} onClick={() => { if (assignment) startWith(createVenueBuildingLayout(assignment.mapTemplate, venueBuilding)); }}>從場館建築開始</button>}
              {sameSpaceMaps.map((map) => <button type="button" key={map.id} disabled={!editable} onClick={() => copyFromMap(map)}>
                從「{organizerDayLabel(detail.draft.event.days, map.periodKey)}」複製版面
              </button>)}
            </div>
            <small>支援 JPG、PNG、WebP（10MB 以內），上傳後可框選裁切範圍並在底圖上描摹攤位。</small>
            <ActionNotice notice={planFeedback.notice} />
          </>}
        </div>}
      </div>
    </MapEditorSurface>}
  </section>;
}

/** The sample never leaves the browser either; it is written from event data on the spot. */
