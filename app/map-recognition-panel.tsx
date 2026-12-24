import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { pointTo } from "./circle-portal/point-to";
import type { EventMapLayout, MapRect } from "./event-map";
import type { LayoutReport } from "./map-auto-recognition/build-layout";
import type { RecognitionInput } from "./map-auto-recognition/editor";
import type { MapAuthoringState } from "./map-authoring-state";
import { adoptRecognitionDraft, recognitionChoiceKey, type RecognitionChoice } from "./map-recognition-draft";
import { adoptRecognitionPreview, recognitionWarnings, type RecognitionPreview } from "./map-recognition-review";
import { parseRowPaste, rowPastePrompt, rowPasteReport, segmentCodes, setPasteLineFrame, type PasteLineError, type PastedSegment } from "./map-row-paste";
import styles from "./map-recognition-panel.module.css";

type Props = { active: boolean; layout: EventMapLayout; authoring: MapAuthoringState; backgroundImageUrl: string; boothCodes: readonly string[]; paused?: boolean; onApply: (layout: EventMapLayout) => void };
type Candidate = { choice: RecognitionChoice; title: string; detail: string; rect: MapRect };
const bounds = (rects: MapRect[]): MapRect => {
  const x = Math.min(...rects.map(rect => rect.x)), y = Math.min(...rects.map(rect => rect.y));
  return { x, y, width: Math.max(...rects.map(rect => rect.x + rect.width)) - x, height: Math.max(...rects.map(rect => rect.y + rect.height)) - y };
};

/** Preview stays outside the saved layout. Cancel workers when their context
 * changes, and recheck conflicts before the editor records one undo step.
 * `paused` holds adoption while the map is being saved or its plan replaced:
 * an edit landing mid-save would be marked saved without being stored. */
export default function MapRecognitionPanel({ active, layout, authoring, backgroundImageUrl, boothCodes, paused = false, onApply }: Props) {
  const id = useId();
  const roster = boothCodes.join("\n");
  const [list, setList] = useState(roster);
  const [source, setSource] = useState<HTMLImageElement | null>(null);
  const [crop, setCrop] = useState<MapRect | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [applyMessage, setApplyMessage] = useState("");
  const [preview, setPreview] = useState<RecognitionPreview | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [focus, setFocus] = useState<string | null>(null);
  const [showNumbers, setShowNumbers] = useState(true);
  const [base, setBase] = useState({ layout, authoring });
  const [pasteText, setPasteText] = useState("");
  const [pasteErrors, setPasteErrors] = useState<PasteLineError[]>([]);
  const [unframed, setUnframed] = useState<PastedSegment[]>([]);
  const [framing, setFraming] = useState<PastedSegment | null>(null);
  const [frameDraft, setFrameDraft] = useState<MapRect | null>(null);
  // The text the current preview was built from; editing it retires that preview.
  const [pasteBuilt, setPasteBuilt] = useState<string | null>(null);
  const [wasActive, setWasActive] = useState(active);
  const worker = useRef<Worker | null>(null);
  const pendingApply = useRef(false);
  const generation = useRef(0);
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);
  const svg = useRef<SVGSVGElement | null>(null);
  const listSection = useRef<HTMLDetailsElement | null>(null);
  const listField = useRef<HTMLTextAreaElement | null>(null);
  const itemButtons = useRef(new Map<string, HTMLButtonElement>());
  const checklist = useRef<HTMLDivElement | null>(null);
  const cancel = () => { generation.current++; worker.current?.terminate(); worker.current = null; setBusy(false); };
  const invalidate = () => { cancel(); pendingApply.current = false; setPreview(null); setSelected([]); setFocus(null); setMessage(""); setApplyMessage(""); setFraming(null); setFrameDraft(null); setPasteBuilt(null); };
  if (wasActive !== active) {
    setWasActive(active); setApplyMessage("");
  }
  if (base.layout !== layout || base.authoring !== authoring) {
    // Only our own adoption pre-advances BOTH bases to the exact outgoing
    // layout. Every other edit, including authoring-only undo, retires it.
    if (preview || busy) setMessage("地圖已變更，請重新辨識。");
    setBase({ layout, authoring }); setBusy(false); setPreview(null); setSelected([]); setFocus(null); setApplyMessage("");
  }
  useLayoutEffect(() => {
    pendingApply.current = false;
    // Retire queued responses during commit, before another Worker event can
    // publish a report for a map or authoring state that has already changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { generation.current++; worker.current?.terminate(); worker.current = null; };
  }, [layout, authoring]);
  useEffect(() => {
    if (!active) return;
    let current = true;
    const image = new Image();
    image.onload = () => { if (current) setSource(image); };
    image.onerror = () => { if (current) setMessage("配置圖讀取失敗，請重新上傳配置圖。"); };
    image.src = backgroundImageUrl;
    return () => { current = false; image.onload = null; image.onerror = null; };
  }, [backgroundImageUrl, active]);
  const report = preview?.base === layout ? preview.report : null;
  const candidates = useMemo((): Candidate[] => !report ? [] : [
    ...report.layout.rows.map((row, index) => row.label.startsWith("?")
      ? { choice: { kind: "row" as const, index }, title: `未配對區塊 ${row.label.slice(1)} · ${row.slots.length} 格`, detail: "採用後需重新編號。", rect: bounds(row.slots.map(slot => slot.rect)) }
      : { choice: { kind: "row" as const, index }, title: `${row.label} 排 · ${row.slots.length} 攤`, detail: `${report.rows[index]?.nameRead ? "" : "圖上沒讀到排名，依格數推測 · "}${report.rows[index]?.numbering ?? "請核對編號方向"}`, rect: bounds(row.slots.map(slot => slot.rect)) }),
    ...report.layout.pillars.map((rect, index) => ({ choice: { kind: "pillar" as const, index }, title: `柱子 ${index + 1}`, detail: "核對位置與大小", rect })),
    ...report.layout.accessPoints.map((door, index) => ({ choice: { kind: "access" as const, index }, title: `出入口 ${index + 1}`, detail: "採用後請核對類型與方向", rect: { x: door.x - 10, y: door.y - 10, width: 20, height: 20 } })),
    ...report.layout.landmarks.map((area, index) => ({ choice: { kind: "landmark" as const, index }, title: `區域 ${index + 1}（待命名）`, detail: "採用後請填寫名稱與類型", rect: area.rect })),
  ], [report]);
  const conflicts = useMemo(() => new Map(candidates.map(item => {
    if (preview?.adopted.includes(recognitionChoiceKey(item.choice))) return [recognitionChoiceKey(item.choice), ""];
    const result = adoptRecognitionDraft(layout, report!.layout, [item.choice]);
    return [recognitionChoiceKey(item.choice), result.ok ? "" : result.errors.join(" ")];
  })), [candidates, layout, report, preview]);
  const itemState = (key: string) => preview?.adopted.includes(key) ? "adopted" : conflicts.get(key) ? "conflict" : selected.includes(key) ? "selected" : "pending";
  const stateLabel = { adopted: "已採用", conflict: "衝突", selected: "已勾選", pending: "待核對" };
  const warnings = report ? recognitionWarnings(report, layout) : [];
  const proposedCodes = new Set(report?.layout.rows.flatMap(row => row.slots.map(slot => slot.code)) ?? []);
  const matchedRows = report?.layout.rows.filter(row => !row.label.startsWith("?")) ?? [];
  const provisionalSlots = report?.layout.rows.filter(row => row.label.startsWith("?")).reduce((sum, row) => sum + row.slots.length, 0) ?? 0;
  const existingCodes = new Set(layout.rows.flatMap(row => row.slots.map(slot => slot.code)));
  const missing = boothCodes.filter(code => !proposedCodes.has(code) && !existingCodes.has(code));
  const chosen = candidates.filter(item => { const key = recognitionChoiceKey(item.choice); return selected.includes(key) && !preview?.adopted.includes(key); });
  const focused = candidates.find(item => recognitionChoiceKey(item.choice) === focus)?.rect;
  const listMissing = !list.trim();
  // The list lives in a collapsible section; a press on the held-back run button opens it and lands there.
  // Opened on the element itself: React state would lag the section's own toggle and miss a quick reopen.
  const askForList = () => { if (listSection.current) listSection.current.open = true; pointTo(listField.current); };
  const locateItem = (key: string) => {
    const button = itemButtons.current.get(key), container = checklist.current;
    if (!button || !container) return;
    setFocus(key); setFraming(null);
    // Scroll only the checklist. scrollIntoView would also move the entire
    // Organizer page and take the source image away from the reader.
    const target = button.getBoundingClientRect(), box = container.getBoundingClientRect();
    container.scrollTop += target.top - box.top - container.clientHeight / 2 + target.height / 2;
    button.focus({ preventScroll: true });
  };
  const drawing = selecting || !!framing;
  const view = focused && !drawing ? { x: focused.x - 20, y: focused.y - 20, width: focused.width + 40, height: focused.height + 40 } : { x: 0, y: 0, width: layout.width, height: layout.height };
  const run = () => {
    if (busy || paused) return;
    invalidate(); setSelecting(false);
    if (!source) return;
    const rect = crop ?? { x: 0, y: 0, width: source.naturalWidth, height: source.naturalHeight };
    if (rect.width * rect.height > 7_000_000) { setMessage("辨識範圍超過 700 萬像素，請框選較小範圍。"); return; }
    const token = generation.current;
    try {
      const canvas = document.createElement("canvas"); canvas.width = rect.width; canvas.height = rect.height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("無法讀取圖片");
      context.drawImage(source, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height);
      const data = context.getImageData(0, 0, rect.width, rect.height).data;
      const input: RecognitionInput = { image: { width: rect.width, height: rect.height, data: new Uint8Array(data.buffer) }, sourceRect: rect, sourceSize: { width: source.naturalWidth, height: source.naturalHeight }, targetSize: layout, template: layout.template, boothList: list };
      const task = new Worker(new URL("./map-recognition.worker.ts", import.meta.url), { type: "module" });
      worker.current = task; setBusy(true);
      task.onmessage = (event: MessageEvent<{ report?: LayoutReport; error?: string }>) => {
        if (token !== generation.current) return;
        task.terminate(); worker.current = null; setBusy(false);
        if (event.data.report?.valid) { setPreview({ base: layout, report: event.data.report, adopted: [] }); setMessage("請逐排核對位置、排號與編號方向，再勾選採用。"); }
        else setMessage(event.data.error ?? "辨識結果無法建立地圖，請縮小範圍後再試。");
      };
      task.onerror = () => { if (token === generation.current) { cancel(); setMessage("辨識中斷，請縮小範圍後再試。"); } };
      task.postMessage(input, [data.buffer]);
    } catch { cancel(); setMessage("無法辨識這張圖片，請重新上傳或縮小範圍後再試。"); }
  };
  /* Pasted lines enter the same review as recognition, so they are checked
   * against the current map and adopted in batches the same way. */
  const buildPaste = (text: string) => {
    if (!source || busy) return;
    invalidate(); setSelecting(false);
    const parsed = parseRowPaste(text);
    const built = rowPasteReport(parsed.segments, layout, { width: source.naturalWidth, height: source.naturalHeight });
    setPasteErrors([...parsed.errors, ...built.errors].sort((a, b) => a.line - b.line));
    setUnframed(built.unframed);
    if (built.report) { setPreview({ base: layout, report: built.report, adopted: [] }); setPasteBuilt(text); setMessage("請逐段核對位置與編號方向，再勾選採用。"); }
    else if (!parsed.segments.length && !parsed.errors.length) setMessage("請先貼上排段。");
  };
  const copyPrompt = () => {
    if (!source) return;
    if (!navigator.clipboard) { setMessage("無法存取剪貼簿，請改用支援的瀏覽器。"); return; }
    navigator.clipboard.writeText(rowPastePrompt({ width: source.naturalWidth, height: source.naturalHeight }, boothCodes))
      .then(() => setMessage("已複製提示詞。連同配置圖一起交給 LLM，再把回覆貼到下方。"), () => setMessage("無法存取剪貼簿，請改用支援的瀏覽器。"));
  };
  const point = (event: PointerEvent<SVGSVGElement>) => {
    const node = svg.current!, matrix = node.getScreenCTM();
    const p = node.createSVGPoint(); p.x = event.clientX; p.y = event.clientY;
    const mapped = matrix ? p.matrixTransform(matrix.inverse()) : p;
    return { x: Math.max(0, Math.min(source!.naturalWidth, mapped.x / layout.width * source!.naturalWidth)), y: Math.max(0, Math.min(source!.naturalHeight, mapped.y / layout.height * source!.naturalHeight)) };
  };
  const moveCrop = (event: PointerEvent<SVGSVGElement>) => {
    if (!drawing || !source || drag.current?.id !== event.pointerId) return null;
    const start = drag.current, end = point(event);
    const x = Math.floor(Math.min(start.x, end.x)), y = Math.floor(Math.min(start.y, end.y));
    const rect = { x, y, width: Math.max(1, Math.ceil(Math.max(start.x, end.x)) - x), height: Math.max(1, Math.ceil(Math.max(start.y, end.y)) - y) };
    if (framing) setFrameDraft(rect); else setCrop(rect);
    return rect;
  };
  const apply = () => {
    if (!preview || !report || busy || paused || pendingApply.current) return;
    const result = adoptRecognitionPreview(layout, preview, chosen.map(item => item.choice));
    if (!result.ok) { setApplyMessage(`沒有採用任何項目：${result.errors.join(" ")}`); return; }
    pendingApply.current = true;
    cancel(); setBase({ layout: result.layout, authoring }); setPreview(result.preview);
    setSelected([]); setMessage(""); setApplyMessage(`已加入 ${chosen.length} 項，可用「復原」一次撤回。`);
    onApply(result.layout);
  };
  // Keep this group's keyboard actions away from the surrounding canvas shortcuts.
  // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
  return <div className={styles.panel} role="group" aria-label="配置圖辨識" onKeyDown={event => event.stopPropagation()}>
    {/* The editor's recognition tool owns visibility; keep inputs and results mounted between visits. */}
    <div className={styles.body}>
      <p>依配置圖與攤位清單推測位置。攤位數相符仍可能排錯方向，請核對後採用。</p>
      <div className={styles.controls}>
        <button type="button" disabled={!source || busy} aria-pressed={selecting} onClick={() => { invalidate(); setSelecting(!selecting); }}>框選辨識範圍</button>
        <button type="button" disabled={!source || busy} onClick={() => { invalidate(); setCrop(null); setSelecting(false); }}>使用整張圖</button>
        <span>{source ? `${source.naturalWidth} × ${source.naturalHeight} 像素` : "讀取配置圖中…"}{crop ? ` · 範圍 ${crop.width} × ${crop.height}` : ""}</span>
        <button type="button" disabled={!source || busy || paused} aria-disabled={listMissing || undefined} aria-describedby={listMissing ? `${id}-list-gate` : undefined} onClick={() => listMissing ? askForList() : run()}>{busy ? "辨識中…" : "辨識配置圖"}</button>
        {busy && <button type="button" onClick={() => { invalidate(); setMessage("已取消辨識。"); }}>取消辨識</button>}
      </div>
      {paused && <p>儲存或讀取配置圖中，辨識與採用暫停，請稍候。</p>}
      <details ref={listSection} open={!roster} className={listMissing ? styles.gate : undefined}><summary>辨識用攤位清單（{boothCodes.length} 個活動攤位）</summary>
        {listMissing && <p id={`${id}-list-gate`} className={styles.gateNote}>{roster ? "請輸入要辨識的攤位代碼或範圍。" : "這個活動日與場地還沒有攤位名單；請先匯入，或在這裡輸入攤位代碼。"}</p>}
        <p>修改此處不會變更活動名單。</p>
        <label>攤位代碼或範圍<textarea ref={listField} value={list} rows={4} onChange={event => { invalidate(); setList(event.target.value); }} /></label>
        {!!roster && <button type="button" onClick={() => { invalidate(); setList(roster); }}>重新帶入活動清單</button>}
      </details>
      <details><summary>貼上排段</summary>
        <p>每行一段攤位：排標籤、起始代碼~結束代碼、起始代碼所在的一端（上下左右），可再加外框 x y 寬 高（配置圖像素）。例：A A17~A32 上 120 360 24 220。可先複製提示詞，連同配置圖交給 LLM 標記。</p>
        <div className={styles.controls}><button type="button" disabled={!source} onClick={copyPrompt}>複製提示詞</button></div>
        <label>排段<textarea value={pasteText} rows={6} spellCheck={false} onChange={event => {
          // Line numbers and the preview belong to the text they were built from.
          if (pasteBuilt !== null) invalidate();
          setPasteText(event.target.value); setUnframed([]); setPasteErrors([]); setFraming(null); setFrameDraft(null);
        }} /></label>
        <div className={styles.controls}><button type="button" disabled={!source || busy || !pasteText.trim()} onClick={() => buildPaste(pasteText)}>建立預覽</button></div>
        {!!pasteErrors.length && <ul className={styles.pasteErrors}>{pasteErrors.map(error => <li key={`${error.line}-${error.message}`}>第 {error.line} 行：{error.message}</li>)}</ul>}
        {!!unframed.length && <div><p>這些行沒有外框，請在下方配置圖框出整段攤位：</p>
          {unframed.map(segment => <div key={segment.line} className={styles.controls}><span>第 {segment.line} 行 · {segment.label} 排 {segmentCodes(segment)}</span>
            <button type="button" aria-pressed={framing?.line === segment.line} onClick={() => { setSelecting(false); setFocus(null); setFrameDraft(null); setFraming(framing?.line === segment.line ? null : segment); }}>框選</button></div>)}
        </div>}
      </details>
      {message && <p role="status">{message}</p>}
      {framing && <p>在下方配置圖拖曳框住第 {framing.line} 行（{segmentCodes(framing)}）的整段攤位，放開即完成。</p>}
      {selecting && <p>在下方配置圖拖曳框選，或輸入原圖像素範圍。圖上沒有排名時，請在「辨識用攤位清單」只保留範圍內的攤位。</p>}
      {source && selecting && <div className={styles.controls}>{(["x", "y", "width", "height"] as const).map((axis, index) => <label key={axis}>{["左側", "上緣", "寬度", "高度"][index]}<input type="number" min={index < 2 ? 0 : 1} value={(crop ?? { x: 0, y: 0, width: source.naturalWidth, height: source.naturalHeight })[axis]} onChange={event => {
        const next = { ...(crop ?? { x: 0, y: 0, width: source.naturalWidth, height: source.naturalHeight }), [axis]: Math.max(index < 2 ? 0 : 1, Math.round(Number(event.target.value))) };
        next.x = Math.min(next.x, source.naturalWidth - 1); next.y = Math.min(next.y, source.naturalHeight - 1);
        next.width = Math.min(next.width, source.naturalWidth - next.x); next.height = Math.min(next.height, source.naturalHeight - next.y); setCrop(next);
      }} /></label>)}</div>}
      <div className={styles.review}>
        <div><div className={styles.controls}><button type="button" onClick={() => setFocus(null)}>查看全圖</button><label><input type="checkbox" checked={showNumbers} onChange={event => setShowNumbers(event.target.checked)} />顯示推測編號</label></div>
          <svg ref={svg} className={drawing ? styles.crop : styles.preview} role="group" aria-label="辨識草稿預覽" viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`} onPointerDown={event => { if (!drawing || !source || event.button !== 0) return; event.preventDefault(); drag.current = { ...point(event), id: event.pointerId }; event.currentTarget.setPointerCapture(event.pointerId); }} onPointerMove={moveCrop} onPointerUp={event => { const rect = moveCrop(event); drag.current = null; if (framing && rect && rect.width >= 3 && rect.height >= 3) { const text = setPasteLineFrame(pasteText, framing.line, rect); setPasteText(text); buildPaste(text); } if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }} onPointerCancel={() => { drag.current = null; }}>
            <image href={backgroundImageUrl} x="0" y="0" width={layout.width} height={layout.height} preserveAspectRatio="none" />
            {!drawing && candidates.map(item => {
              const key = recognitionChoiceKey(item.choice), state = itemState(key);
              const row = item.choice.kind === "row" ? report?.layout.rows[item.choice.index] : null;
              const unmatched = !!row?.label.startsWith("?");
              const label = `${state === "adopted" ? "✓ " : ""}${row?.label ?? item.title} · ${stateLabel[state]}${unmatched ? " · 未配對" : ""}`;
              return <g key={key} className={styles.candidate} data-choice={key} data-review-state={state} data-unmatched={unmatched || undefined} data-numbers={showNumbers} role="button" tabIndex={0} aria-label={`定位 ${item.title}，${stateLabel[state]}${unmatched ? "，未配對" : ""}`} aria-pressed={focus === key} onClick={() => locateItem(key)} onKeyDown={event => {
                if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); locateItem(key); }
              }}>
                <title>{label}</title>
                <rect {...item.rect} fill="none" pointerEvents="all" />
                {row ? row.slots.map(slot => <g key={slot.code}><rect className={styles.slot} {...slot.rect} vectorEffect="non-scaling-stroke" />{showNumbers && <text data-inferred-code={slot.code} x={slot.rect.x + slot.rect.width / 2} y={slot.rect.y + slot.rect.height / 2} textAnchor="middle" dominantBaseline="central" fontSize={Math.min(slot.rect.height * .7, slot.rect.width / (slot.code.length * .65))}>{slot.code}</text>}</g>) : <rect className={styles.slot} {...item.rect} vectorEffect="non-scaling-stroke" />}
                <text className={styles.rowStatus} x={item.rect.x} y={Math.max(10, item.rect.y - 3)} fontSize={Math.min(12, row?.slots[0]?.rect.height ?? 12)}>{label}</text>
              </g>;
            })}
            {focused && <rect {...focused} className={styles.focusedRect} fill="none" stroke="#202a35" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />}
            {framing && frameDraft && source && <rect x={frameDraft.x / source.naturalWidth * layout.width} y={frameDraft.y / source.naturalHeight * layout.height} width={frameDraft.width / source.naturalWidth * layout.width} height={frameDraft.height / source.naturalHeight * layout.height} fill="#3f7a5e20" stroke="#3f7a5e" strokeWidth={2} />}
            {crop && source && <rect x={crop.x / source.naturalWidth * layout.width} y={crop.y / source.naturalHeight * layout.height} width={crop.width / source.naturalWidth * layout.width} height={crop.height / source.naturalHeight * layout.height} fill="#3f7a5e20" stroke="#3f7a5e" strokeWidth={2} />}
          </svg>
        </div>
        {report && <div ref={checklist} className={styles.checklist}>
          <p>已配對 {matchedRows.length} 排 · {matchedRows.reduce((n, row) => n + row.slots.length, 0)} 攤{provisionalSlots > 0 ? ` · 未配對 ${provisionalSlots} 格` : ""} · 已勾選 {selected.length} 項 · 已採用 {preview?.adopted.length ?? 0} 項</p><p>只加入勾選項目；既有攤位與設施會保留。</p>
          {candidates.map(item => { const key = recognitionChoiceKey(item.choice), conflict = conflicts.get(key), state = itemState(key); return <div key={key} className={styles.item} data-choice={key} data-review-state={state} data-focused={focus === key || undefined}>
            <div><button ref={node => { if (node) itemButtons.current.set(key, node); else itemButtons.current.delete(key); }} type="button" aria-pressed={focus === key} onClick={() => { setSelecting(false); setFraming(null); setFocus(key); }}>查看 {item.title}</button><label><input type="checkbox" disabled={!!conflict || state === "adopted"} aria-label={`已核對 ${item.title}`} aria-describedby={`${id}-${key}${conflict ? ` ${id}-${key}-error` : ""}`} checked={state === "adopted" || selected.includes(key)} onChange={event => { setApplyMessage(""); setSelected(event.target.checked ? [...selected, key] : selected.filter(value => value !== key)); }} />已核對</label><span id={`${id}-${key}`} className={styles.state}>{state === "adopted" ? "✓ " : ""}{stateLabel[state]}</span></div>
            <small>{item.detail}</small>{conflict && <p id={`${id}-${key}-error`} className={styles.error}>{conflict}</p>}
          </div>; })}
        </div>}
      </div>
      {report && <>
        {!!missing.length && <details><summary>尚未涵蓋的活動攤位（{missing.length}）</summary><p>{missing.join("、")}</p></details>}
        {!!warnings.length && <details><summary>辨識提醒（{warnings.length}）</summary><ul>{warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></details>}
        <div className={styles.controls}><button type="button" disabled={!chosen.length || busy || paused} onClick={apply}>採用已核對項目（{chosen.length}）</button><button type="button" onClick={invalidate}>捨棄辨識結果</button></div>
        {applyMessage && <p role="status" className={styles.applyMessage}>{applyMessage}</p>}
      </>}
    </div>
  </div>;
}
