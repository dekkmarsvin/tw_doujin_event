import assert from "node:assert/strict";
import test, { after } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, isRunnableDevEnvironment } from "vite";

const vite = await createServer({ configFile: false, root: process.cwd(), server: { middlewareMode: true }, appType: "custom", environments: { ssr: {} }, logLevel: "silent" });
const environment = vite.environments.ssr;
if (!isRunnableDevEnvironment(environment)) throw new Error("Vite SSR test environment is not runnable.");
const { CircleDetails, CircleMediaGallery, DayItinerary, SearchResults } = await environment.runner.import("/app/event-workspace-panels.tsx");
const { PublicationPreview } = await environment.runner.import("/app/circle-portal/portal-app.tsx");
const { getEventDefinition } = await environment.runner.import("/app/event-catalog.ts");
const { LocaleProvider } = await environment.runner.import("/app/i18n/locale-context.tsx");
after(() => vite.close());

const source = {
  provider: "活動主辦單位", contentType: "official", label: "官方攤位清單",
  url: "https://event.example/booths", fetchedAt: "2026-08-14T00:00:00.000Z", status: "linked",
};
const circle = {
  id: "c-preview", name: "預覽社團", description: "", categories: [], circleCategory: "原創", pen: "作者",
  work: "長篇作品", creatorTypes: [], ageRatings: [], workTypes: [], referencedWorks: [], saleInfo: "完整販售資訊",
  specialTags: ["新刊"], media: [{ id: "media-1", url: "https://image.example/a.png", sourceUrl: "https://circle.example/source", provider: "社團本人", alt: "代表圖" }],
  externalLinks: [{ kind: "website", provider: "官方網站", url: "https://circle.example/" }],
  updatedAt: "2026-08-14T00:00:00.000Z", sources: [source],
};
const record = {
  id: "ff47-A01", recordId: "ff47-A01-0", code: "A01", name: circle.name, pen: circle.pen,
  genre: "原創", tags: ["新刊"], day: 1, hall: "A", x: 0, y: 0, tone: "coral", work: circle.work,
  note: "", sources: [source], circle,
  placement: { id: "ff47-A01-0", eventId: "ff47", circleId: circle.id, day: 1, area: "A", boothCode: "A01", status: "active", tone: "coral" },
};
const callbacks = {
  onClose() {}, onOpenFull() {}, onSelectShared() {}, onToggleFavorite() {}, onTogglePlan() {},
  onSetNext() {}, onUpdateFavorite() {}, onCreateGroup() {},
};

test("read-only publication preview keeps all content but removes keyboard activation", () => {
  const markup = renderToStaticMarkup(React.createElement(CircleDetails, {
    record, sharedRecords: [record], favorite: null, plan: null, groups: [], readOnly: true, ...callbacks,
  }));

  assert.match(markup, /完整販售資訊/);
  assert.match(markup, /https:\/\/circle\.example\//);
  assert.equal([...markup.matchAll(/<button\b/g)].length, [...markup.matchAll(/<button\b[^>]*\bdisabled=""/g)].length);
  assert.equal([...markup.matchAll(/<a\b/g)].length, [...markup.matchAll(/<a\b[^>]*aria-disabled="true"[^>]*tabindex="-1"/g)].length);
});

test("a picture with no stated source shows the credit alone, or nothing", () => {
  // Only the gallery footer: the 資料來源 list below it carries its own
  // 原始來源 link for the organizer row, which this rule does not touch.
  const gallery = (media) => renderToStaticMarkup(React.createElement(CircleDetails, {
    record: { ...record, circle: { ...circle, media: [media] } },
    sharedRecords: [], favorite: null, plan: null, groups: [], ...callbacks,
  })).split("galleryFooter")[1].split("detailBody")[0];

  // Provenance is optional on an upload (ADR-0053), and an empty link is not a
  // link: with nothing to point at the row keeps the credit and drops the
  // anchor; with no credit either it says nothing (ADR-0036).
  const credited = gallery({ id: "m", url: "https://image.example/a.png", sourceUrl: "", provider: "委託：某繪師", alt: "代表圖" });
  assert.match(credited, /委託：某繪師/);
  assert.doesNotMatch(credited, /原始來源/);

  const bare = gallery({ id: "m", url: "https://image.example/a.png", sourceUrl: "", provider: "", alt: "代表圖" });
  assert.doesNotMatch(bare, /原始來源/);
  assert.match(gallery(circle.media[0]), /原始來源/);
});

test("sale-sheet pages load card previews where they are small and open whole where they are read", () => {
  const cut = { id: "cut", kind: "thumbnail", url: "https://image.example/cut.png", sourceUrl: "", provider: "", alt: "代表圖" };
  const page = { id: "page", kind: "catalog", url: "https://image.example/page.jpg", previewUrl: "https://image.example/page-card.jpg", width: 2000, height: 1400, sourceUrl: "", provider: "", alt: "品書第 1 張" };
  const render = (media, extra = {}) => renderToStaticMarkup(React.createElement(CircleDetails, {
    record: { ...record, circle: { ...circle, media } }, sharedRecords: [], favorite: null, plan: null, groups: [], ...callbacks, ...extra,
  }));

  const full = render([cut, page]);
  const rail = full.split("galleryRail")[1].split("</div>")[0];
  assert.deepEqual([...rail.matchAll(/<img src="([^"]+)"/g)].map(([, src]) => src), [cut.url, page.previewUrl], "the rail shows each page's card preview");

  const reading = render([page]);
  assert.match(reading, /<img src="https:\/\/image\.example\/page\.jpg"/, "the full view loads the page itself");
  assert.match(reading, /<a [^>]*href="https:\/\/image\.example\/page\.jpg"[^>]*aria-label="開啟原圖：品書第 1 張"[^>]*><img src="https:\/\/image\.example\/page\.jpg"/, "and the page itself opens it at full size");
  assert.doesNotMatch(reading, /<span>開啟原圖<\/span>/, "with no separate link to hunt for");

  const panel = render([page], { compact: true, floating: true });
  assert.match(panel, /<img src="https:\/\/image\.example\/page-card\.jpg"/, "the side panel loads the card preview");
  assert.doesNotMatch(panel, /page\.jpg"/);
});

test("a selection past the end of a shrunk gallery reads as its last picture everywhere", () => {
  const item = (n) => ({ id: `p${n}`, kind: "catalog", url: `https://image.example/${n}.jpg`, previewUrl: `https://image.example/${n}-card.jpg`, sourceUrl: "", provider: "", alt: `第 ${n} 張` });
  // Page 3 was selected, then removed in the editor.
  const markup = renderToStaticMarkup(React.createElement(CircleMediaGallery, {
    media: [item(1), item(2)], activeIndex: 2, compact: false, onActiveIndex() {},
  }));
  assert.match(markup, />2 \/ 2</, "the counter never runs past the list");
  assert.match(markup, /<img src="https:\/\/image\.example\/2\.jpg"/);
  const pressed = [...markup.matchAll(/aria-label="顯示第 (\d) 張圖片" aria-pressed="(true|false)"/g)].map(([, n, state]) => [n, state]);
  assert.deepEqual(pressed, [["1", "false"], ["2", "true"]], "and the rail marks the picture shown");

  const moves = [];
  const gallery = CircleMediaGallery({ media: [item(1), item(2)], activeIndex: 2, compact: false, onActiveIndex: (index) => moves.push(index) });
  const controls = [];
  const collect = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(collect);
    if (node.props?.["aria-label"] === "上一張圖片" || node.props?.["aria-label"] === "下一張圖片") controls.push(node);
    collect(node.props?.children);
  };
  collect(gallery);
  controls.forEach((control) => control.props.onClick());
  assert.deepEqual(moves, [0, 0], "both arrows step from the picture shown, not from the stale position");
});

test("informative results identify circle-authored summaries without trust wording", () => {
  const circleSource = {
    provider: "由社團填寫", contentType: "circle", label: "", url: "",
    fetchedAt: "2026-08-27T00:00:00.000Z", status: "unverified",
  };
  const authoredRecord = {
    ...record,
    sources: [source, circleSource],
    circle: { ...circle, sources: [source, circleSource] },
  };
  const markup = renderToStaticMarkup(React.createElement(SearchResults, {
    records: [authoredRecord], catalogStatus: "ready", catalogError: "", selectedId: null,
    favoriteIds: new Set(), favoriteGroupLabels: new Map(), plans: new Map(),
    density: "informative", mediaCount: 1, query: "", activeFilters: [], matchReasons: new Map(), advancedSearchActive: false,
    onSelect() {}, onToggleFavorite() {}, onResetAdvancedSearch() {}, onClearFilters() {}, onClearQuery() {},
  }));

  assert.match(markup, /原創 · 長篇作品/);
  assert.match(markup, /由社團填寫/);
  assert.doesNotMatch(markup, /尚未驗證|社團自述/);
});

/**
 * #140. A cancelled or moved placement has to be readable as such wherever a
 * reader meets it, in words rather than in colour alone, and a move points at
 * the new booth only when the organizer's data actually carries one.
 */
const retired = (status, code, name) => ({
  ...record, id: `ff47-${code}`, recordId: `ff47-${code}-0`, code, name,
  circle: { ...circle, id: `c-${code}`, name },
  placement: { ...record.placement, id: `ff47-${code}-0`, circleId: `c-${code}`, boothCode: code, status },
});
const cancelledRecord = retired("cancelled", "B02", "退出社團");
const movedRecord = retired("moved", "B03", "移動社團");
const destinationRecord = { ...retired("active", "C09", "移動社團"), circle: movedRecord.circle };

test("a retired placement is named in the result list, not only shaded", () => {
  const markup = renderToStaticMarkup(React.createElement(SearchResults, {
    records: [cancelledRecord, movedRecord], catalogStatus: "ready", catalogError: "", selectedId: null,
    favoriteIds: new Set(), favoriteGroupLabels: new Map(), plans: new Map(),
    density: "informative", mediaCount: 0, query: "", activeFilters: [], matchReasons: new Map(), advancedSearchActive: false,
    onSelect() {}, onToggleFavorite() {}, onResetAdvancedSearch() {}, onClearFilters() {}, onClearQuery() {},
  }));

  assert.match(markup, /已取消參展/);
  assert.match(markup, /已移動攤位/);
});

test("circle details say a booth is no longer a destination and offer the new one", () => {
  const cancelled = renderToStaticMarkup(React.createElement(CircleDetails, {
    record: cancelledRecord, sharedRecords: [cancelledRecord], favorite: null, plan: null, groups: [], ...callbacks,
  }));
  assert.match(cancelled, /已取消參展/);
  assert.doesNotMatch(cancelled, /看新攤位/);

  const moved = renderToStaticMarkup(React.createElement(CircleDetails, {
    record: movedRecord, sharedRecords: [movedRecord], movedDestination: destinationRecord, favorite: null, plan: null, groups: [], ...callbacks,
  }));
  assert.match(moved, /已移動攤位/);
  assert.match(moved, /看新攤位 C09/);

  const strandedMarkup = renderToStaticMarkup(React.createElement(CircleDetails, {
    record: movedRecord, sharedRecords: [movedRecord], favorite: null, plan: null, groups: [], ...callbacks,
  }));
  assert.match(strandedMarkup, /沒有公布新位置/, "an unknown destination is stated, never guessed");
  assert.doesNotMatch(strandedMarkup, /看新攤位/);
});

test("an itinerary entry keeps its plan state and still reads as retired", () => {
  const markup = renderToStaticMarkup(React.createElement(DayItinerary, {
    day: 1,
    entries: [{ eventId: "ff47", day: 1, circleId: cancelledRecord.circle.id, status: "planned", routeOrder: 0, purchaseMemo: "", budget: null, updatedAt: "2026-08-30" }],
    recordsById: new Map([[cancelledRecord.circle.id, cancelledRecord]]),
    onSelect() {}, onMove() {}, onMoveTo() {}, onVisit() {}, onRemove() {}, onUpdatePurchase() {},
  }));

  assert.match(markup, /待前往 · 已取消參展/);
});

test("the shared circle details follow the interface language and leave the circle's own words alone", () => {
  const authored = {
    ...movedRecord,
    circle: { ...movedRecord.circle, creatorTypes: ["繪師", "自創類型"], ageRatings: ["R18"], workTypes: ["女性向"], externalLinks: [{ kind: "catalog", provider: "官方網站", url: "https://circle.example/" }] },
  };
  const markup = renderToStaticMarkup(React.createElement(LocaleProvider, { initial: "en" }, React.createElement(CircleDetails, {
    record: authored, sharedRecords: [authored], movedDestination: destinationRecord, favorite: null, plan: null, groups: [], embedded: true, ...callbacks,
  })));

  assert.match(markup, /原創 · Illustrator, 自創類型 · 作者/, "known options are translated, a circle's own wording is kept");
  assert.match(markup, /#Female-oriented/);
  assert.match(markup, /See new booth C09/);
  assert.match(markup, /href="\/circle\?event=ff47&amp;circle=c-B03&amp;lang=en"/, "the claim link keeps the language");
  assert.match(markup, /移動社團|完整販售資訊|官方網站/);
  assert.doesNotMatch(markup, /已移動攤位|看新攤位|資料來源|認領/);
});

test("the circle's preview lists every booth, two on the same day included", () => {
  const at = (boothCode) => ({ ...record, code: boothCode, recordId: boothCode, placement: { ...record.placement, id: boothCode, boothCode } });
  const markup = renderToStaticMarkup(React.createElement(PublicationPreview, { event: getEventDefinition("sample"), records: [at("D39"), at("D40")] }));
  assert.match(markup, /攤位：[^<]*D39、D40。以下預覽 DAY 1 D39，其他攤位的內容相同。/);
});
