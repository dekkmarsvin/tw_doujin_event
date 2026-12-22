import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { after } from "node:test";
import { createServer, isRunnableDevEnvironment } from "vite";

const vite = await createServer({ configFile: false, root: process.cwd(), server: { middlewareMode: true }, appType: "custom", environments: { ssr: {} }, logLevel: "silent" });
const environment = vite.environments.ssr;
if (!isRunnableDevEnvironment(environment)) throw new Error("Vite SSR test environment is not runnable.");
const records = await environment.runner.import("/app/circle-records.ts");
const overrides = await environment.runner.import("/app/circle-overrides.ts");
const messages = await environment.runner.import("/app/circle-override-messages.ts");
const notices = await environment.runner.import("/app/event-notice.ts");
after(() => vite.close());

const payload = JSON.parse(await readFile(new URL("../fixtures/events/sample/circles.json", import.meta.url), "utf8"));
const base = records.buildCircleCatalog(payload);

/** A circle that actually holds placements, so detaching would be observable. */
const placed = base.circles.find((circle) => (base.recordsByCircleId.get(circle.id)?.length ?? 0) > 1);
assert.ok(placed, "fixture needs a circle with more than one placement");
assert.deepEqual(base.circles.filter((circle) => circle.media.length > 0), []);

function envelope(list) {
  return { schema: "circle-overrides/1", eventId: "sample", generatedAt: "2026-08-13T00:00:00.000Z", revision: 1, overrides: list };
}

function withFields(circleId, fields) {
  return envelope([{ circleId, updatedAt: "2026-08-13T00:00:00.000Z", fields }]);
}

test("notice input validates its bounded text, kind and optional HTTPS link", () => {
  const input = { kind: "important", text: " 說".trim().repeat(200), url: " https://example.test/notice " };
  assert.deepEqual(notices.parseEventNoticeInput(input), { ...input, url: input.url.trim() });
  for (const [change, problem] of [
    [{ text: "說".repeat(201) }, "說明最多 200 字。"],
    [{ text: "  " }, "請填寫公告說明。"],
    [{ kind: "warning" }, "請選擇公告類型。"],
    [{ url: "http://example.test" }, "連結必須是 https:// 開頭的網址。"],
    [{ url: "javascript:alert(1)" }, "連結必須是 https:// 開頭的網址。"],
    [{ url: "https://example.test/" + "a".repeat(500) }, "連結最多 500 字。"],
  ]) {
    assert.equal(notices.eventNoticeInputProblem({ ...input, ...change }), problem);
    assert.equal(notices.parseEventNoticeInput({ ...input, ...change }), null);
  }
  assert.deepEqual(notices.parseEventNoticeInput({ kind: "info", text: " 公告 ", url: "" }), { kind: "info", text: "公告", url: "" });
});

test("overlay preserves a valid notice and drops only malformed or absent notices", () => {
  const notice = { kind: "important", text: "活動取消", url: "https://example.test/notice", updatedAt: "2026-10-24T00:00:00.000Z" };
  const document = withFields(placed.id, { saleInfo: "仍有補充資料" });
  assert.deepEqual(overrides.parseCircleOverridesPayload({ ...document, notice }).notice, notice);
  assert.deepEqual(notices.parseEventNotice({ ...notice, url: undefined }), { kind: notice.kind, text: notice.text, updatedAt: notice.updatedAt });
  for (const malformed of [null, { ...notice, kind: "warning" }, { ...notice, text: " " }, { ...notice, url: "http://example.test" }, { ...notice, updatedAt: "yesterday" }]) {
    const parsed = overrides.parseCircleOverridesPayload({ ...document, notice: malformed });
    assert.deepEqual(parsed.overrides, document.overrides);
    assert.equal(Object.hasOwn(parsed, "notice"), false);
  }
  assert.equal(Object.hasOwn(overrides.parseCircleOverridesPayload(document), "notice"), false);
});

/**
 * The validator accepts any HTTPS image address (ADR-0052), so the CSP has to
 * admit the same set or an accepted image would be blocked in the reader's
 * browser with nothing to show for it. What must not come back is a wider
 * scheme: `http:` or a bare `*` would let a saved address downgrade the page.
 */
test("the served CSP admits the same HTTPS images the validator accepts", async () => {
  const headers = await readFile(new URL("../public/_headers", import.meta.url), "utf8");
  const policy = headers.match(/Content-Security-Policy: ([^\r\n]+)/)?.[1];
  assert.ok(policy, "_headers must declare a Content-Security-Policy");
  const imgSrc = policy.split(";").map((directive) => directive.trim()).find((directive) => directive.startsWith("img-src "));
  assert.ok(imgSrc, "the policy must declare img-src");

  const sources = imgSrc.split(/\s+/).slice(1);
  assert.ok(sources.includes("https:"), "img-src must admit the HTTPS images the validator accepts");
  assert.deepEqual(sources.sort(), ["'self'", "data:", "https:"]);
});

const ANALYTICS_ORIGIN = "https://static.cloudflareinsights.com";

/**
 * Cloudflare Web Analytics is injected by the edge, so `script-src` has to admit
 * the beacon or every page load logs a CSP error and reports nothing.
 *
 * The source has to be the bare origin. Automatic injection loads a versioned
 * path (`/beacon.min.js/v31edd…`) and a CSP source expression whose path does
 * not end in `/` matches that one path only, so the value the Cloudflare FAQ
 * prints — `https://static.cloudflareinsights.com/beacon.min.js`, written for
 * the manually embedded snippet — blocks the injected tag. Assert the absence of
 * a path, because adding one looks like tightening and is actually a breakage.
 *
 * `connect-src` is deliberately not widened: with a `version` in its
 * `data-cf-beacon` payload the beacon reports to this origin's own
 * `/cdn-cgi/rum`, which `'self'` already covers. Only the manual snippet talks
 * to `cloudflareinsights.com`.
 */
test("the CSP admits the injected analytics beacon by origin, not by path", async () => {
  const headers = await readFile(new URL("../public/_headers", import.meta.url), "utf8");
  const policies = [...headers.matchAll(/Content-Security-Policy: ([^\r\n]+)/g)].map((match) => match[1]);
  assert.ok(policies.length > 0, "_headers must declare a Content-Security-Policy");

  for (const policy of policies) {
    const directives = policy.split(";").map((directive) => directive.trim());
    const scriptSrc = directives.find((directive) => directive.startsWith("script-src "));
    assert.ok(scriptSrc, "the policy must declare script-src");
    // Compared whole-token with `===` rather than by substring: a source that
    // merely contains the origin (`https://static.cloudflareinsights.com.evil`,
    // or the path-scoped `…/beacon.min.js`) is a different source expression and
    // must not satisfy this. Splitting on whitespace first is what makes each
    // element one complete source.
    const sources = scriptSrc.split(/\s+/).slice(1);
    assert.ok(sources.some((source) => source === ANALYTICS_ORIGIN),
      "script-src must admit the beacon origin; a path-scoped source misses the versioned URL");

    const connectSrc = directives.find((directive) => directive.startsWith("connect-src "));
    assert.deepEqual(connectSrc?.split(/\s+/).slice(1), ["'self'"],
      "automatic injection reports to this origin's /cdn-cgi/rum, so connect-src must not be widened");
  }
});

/**
 * The portal needs Cloudflare Turnstile; the reader must not carry the widening.
 * Cloudflare combines every matching `_headers` rule rather than letting the
 * more specific one win, so the portal rule has to remove the site-wide policy
 * by name and restate it — and a restated policy is a policy that can drift.
 * Assert the exact relationship instead of the text.
 */
test("the circle and organizer CSPs are the site-wide one plus exactly the Turnstile sources", async () => {
  const headers = await readFile(new URL("../public/_headers", import.meta.url), "utf8");
  const policies = [...headers.matchAll(/Content-Security-Policy: ([^\r\n]+)/g)].map((match) => match[1]);
  const [sitewide, ...portals] = policies;
  assert.equal(portals.length, 2, "_headers must declare circle and organizer portal policies");

  const directives = (policy) => new Map(policy.split(";").map((directive) => directive.trim())
    .filter(Boolean).map((directive) => [directive.split(/\s+/)[0], directive.split(/\s+/).slice(1)]));
  const base = directives(sitewide);
  const lines = headers.split(/\r?\n/);
  const TURNSTILE = "https://challenges.cloudflare.com";

  for (const [index, route] of ["/circle*", "/organizer*"].entries()) {
    const rule = lines.findIndex((line) => line.trim() === route);
    assert.ok(rule >= 0, `the portal policy must be scoped to ${route}`);
    assert.equal(lines[rule + 1].trim(), "! Content-Security-Policy",
      "without removing the inherited header both policies are enforced, which blocks the widget");

    const widened = directives(portals[index]);
    assert.deepEqual([...widened.keys()].sort(), [...base.keys(), "frame-src"].sort());
    assert.deepEqual(widened.get("frame-src"), [TURNSTILE]);
    assert.deepEqual(widened.get("script-src"), [...base.get("script-src"), TURNSTILE]);

    for (const [name, sources] of widened) {
      if (name === "frame-src" || name === "script-src") continue;
      assert.deepEqual(sources, base.get(name), `${route} ${name} must not differ from the site-wide policy`);
      assert.equal(sources.includes(TURNSTILE), false, `${name} must not admit ${TURNSTILE}`);
    }
  }
});

test("a circle cannot author its own name", () => {
  // ADR-0010 removed the name from identity allocation. It remains locked
  // because it still keys booth matching against the organizer's lists (ADR-0007).
  // Refused outright rather than accepted-and-ignored, so a client sending one
  // learns the field is not authorable.
  assert.equal(overrides.isCircleOverrideFields({ name: "完全不同的名字" }), false);
  assert.equal(overrides.parseCircleOverridesPayload(withFields(placed.id, { name: "x" })).overrides.length, 0);

  // A payload mixing an authorable field with the name is refused whole, not
  // partially applied.
  assert.equal(overrides.isCircleOverrideFields({ saleInfo: "有效", name: "x" }), false);
});

test("an override never moves a circle off its booth placements", () => {
  // The booth-matching indexes are built from the reviewed sources. This pins
  // that the merge seam stays downstream of them: whatever a circle writes, the
  // placement rows are organizer data and must come through byte-identical.
  const edited = records.buildCircleCatalog(payload, withFields(placed.id, {
    saleInfo: "新刊 300 元", referencedWorks: ["完全不同的作品"], pen: "另一個筆名",
  }));

  assert.equal(edited.records.length, base.records.length);
  assert.equal(edited.placements.length, base.placements.length);
  assert.equal(edited.circles.length, base.circles.length);
  assert.equal(edited.recordsByCircleId.get(placed.id).length, base.recordsByCircleId.get(placed.id).length);
  assert.equal(edited.circlesById.get(placed.id).name, base.circlesById.get(placed.id).name, "the name is not authorable");

  assert.deepEqual(
    edited.recordsByCircleId.get(placed.id).map((record) => record.placement),
    base.recordsByCircleId.get(placed.id).map((record) => record.placement),
  );
});

test("an absent overlay produces exactly the reviewed catalog", () => {
  const withEmpty = records.buildCircleCatalog(payload, envelope([]));
  assert.equal(withEmpty.records.length, base.records.length);
  assert.deepEqual(withEmpty.records[0], base.records[0]);
  assert.deepEqual(records.buildCircleCatalog(payload, undefined).records[0], base.records[0]);
});

test("circle-authored content names who typed it, never the organizer", () => {
  const edited = records.buildCircleCatalog(payload, withFields(placed.id, { saleInfo: "新刊 300 元" }));
  const circle = edited.circlesById.get(placed.id);

  const self = circle.sources.find((source) => source.provider === "由社團填寫");
  assert.ok(self, "an override must add its own provenance entry");
  assert.equal(self.contentType, "circle");
  assert.equal(self.status, "unverified");
  assert.equal(self.url, "", "circle-authored content has no external page to link");
  assert.equal(circle.updatedAt, "2026-08-13T00:00:00.000Z");

  // The organizer source is still present and still first.
  assert.equal(edited.recordsByCircleId.get(placed.id)[0].sources[0].provider, "活動主辦單位");
  assert.equal(base.circlesById.get(placed.id).sources.some((source) => source.provider === "由社團填寫"), false);
});

test("edited text flows into the derived read model and becomes searchable", () => {
  const edited = records.buildCircleCatalog(payload, withFields(placed.id, {
    saleInfo: "限定壓克力吊飾",
    circleCategory: "原創作品",
    referencedWorks: ["蔚藍檔案"],
    specialTags: ["新刊"],
  }));
  const circle = edited.circlesById.get(placed.id);

  assert.equal(circle.saleInfo, "限定壓克力吊飾");
  assert.equal(circle.description, "限定壓克力吊飾");
  assert.equal(circle.circleCategory, "原創作品");
  assert.ok(circle.categories.includes("原創作品"));
  assert.equal(circle.work, "蔚藍檔案");
  assert.ok(circle.categories.includes("蔚藍檔案"));
  assert.ok(circle.categories.includes("新刊"));

  const record = edited.recordsByCircleId.get(placed.id)[0];
  assert.ok(records.circleSearchText(record).includes("限定壓克力吊飾"));
});

test("an override replaces a list wholesale instead of merging it", () => {
  const edited = records.buildCircleCatalog(payload, withFields(placed.id, { specialTags: ["只剩這個"] }));
  assert.deepEqual(edited.circlesById.get(placed.id).specialTags, ["只剩這個"]);
});

test("R15 and unknown legacy ratings preserve the whole overlay and its other fields", () => {
  const fields = { ageRatings: ["全年齡", "R15", "R18", "舊分級"], specialTags: ["自由題材"], saleInfo: "販售內容", links: [{ kind: "website", provider: "官方網站", url: "https://circle.example/" }], thumbnail: { sourceUrl: "", url: "https://circle.example/image.png", provider: "作者" } };
  assert.equal(overrides.isCircleOverrideFields(fields), true);
  const edited = records.buildCircleCatalog(payload, withFields(placed.id, fields));
  const circle = edited.circlesById.get(placed.id);
  assert.deepEqual(circle.ageRatings, fields.ageRatings);
  assert.deepEqual(circle.specialTags, fields.specialTags);
  assert.equal(circle.saleInfo, fields.saleInfo);
  assert.equal(circle.externalLinks[0].url, fields.links[0].url);
  assert.equal(circle.media[0].url, fields.thumbnail.url);
});

test("one field authority defines inherit, replace and clear encodings", () => {
  assert.deepEqual(overrides.CIRCLE_OVERRIDE_FIELD_KEYS, [
    "pen", "saleInfo", "circleCategory", "referencedWorks", "creatorTypes", "workTypes", "ageRatings", "specialTags", "links", "thumbnail", "catalogImages", "shareImage",
  ]);

  let fields = {};
  assert.equal(overrides.circleOverrideFieldMode(fields, "pen"), "inherit");
  fields = { ...fields, pen: "刊登筆名" };
  assert.equal(overrides.circleOverrideFieldMode(fields, "pen"), "replace");
  fields = overrides.clearCircleOverrideField(fields, "pen");
  assert.equal(overrides.circleOverrideFieldMode(fields, "pen"), "clear");
  fields = overrides.inheritCircleOverrideField(fields, "pen");
  assert.equal(overrides.circleOverrideFieldMode(fields, "pen"), "inherit");

  assert.deepEqual(overrides.clearCircleOverrideField({}, "links"), { links: [] });
  assert.deepEqual(overrides.clearCircleOverrideField({}, "thumbnail"), { thumbnail: null });
  assert.deepEqual(overrides.clearCircleOverrideField({}, "specialTags"), { specialTags: [] });
  assert.deepEqual(overrides.clearCircleOverrideField({}, "catalogImages"), { catalogImages: [] });
});

test("every editable field projects empty base, replace and clear from the same authority", () => {
  const replacementThumbnail = { url: "https://i.imgur.com/replacement.png", sourceUrl: "https://example.com/replacement", provider: "replacement" };
  const valueOf = {
    pen: (circle) => circle.pen,
    saleInfo: (circle) => circle.saleInfo,
    circleCategory: (circle) => circle.circleCategory,
    referencedWorks: (circle) => circle.referencedWorks,
    creatorTypes: (circle) => circle.creatorTypes,
    workTypes: (circle) => circle.workTypes,
    ageRatings: (circle) => circle.ageRatings,
    specialTags: (circle) => circle.specialTags,
    links: (circle) => circle.externalLinks,
    thumbnail: (circle) => circle.media.filter(({ kind }) => kind === "thumbnail").map(({ url, sourceUrl, provider }) => ({ url, sourceUrl, provider })),
    catalogImages: (circle) => circle.media.filter(({ kind }) => kind === "catalog").map(({ url, previewUrl, width, height }) => ({ url, previewUrl, width, height })),
  };
  const replacementPage = { url: "https://media.example/page.jpg", previewUrl: "https://media.example/page-card.jpg", width: 2000, height: 1400 };
  const replacement = {
    pen: "replacement pen",
    saleInfo: "replacement sale",
    circleCategory: "原創作品",
    referencedWorks: ["replacement work"],
    creatorTypes: ["replacement creator"],
    workTypes: ["replacement type"],
    ageRatings: ["replacement rating"],
    specialTags: ["replacement tag"],
    links: [{ provider: "replacement", kind: "website", url: "https://example.com/replacement" }],
    thumbnail: replacementThumbnail,
    catalogImages: [replacementPage],
  };
  const emptyBase = { pen: "", saleInfo: "", circleCategory: "", referencedWorks: [], creatorTypes: [], workTypes: [], ageRatings: [], specialTags: [], links: [], thumbnail: [], catalogImages: [] };

  // Share metadata is projected into HTML, covered in circle-share-image.
  for (const key of overrides.CIRCLE_OVERRIDE_FIELD_KEYS.filter(key => key !== "shareImage")) {
    const inherited = records.buildCircleCatalog(payload, withFields(placed.id, {})).circlesById.get(placed.id);
    assert.deepEqual(valueOf[key](inherited), emptyBase[key], `${key} must inherit the empty official base`);

    const replacementFields = { [key]: replacement[key] };
    assert.equal(overrides.isCircleOverrideFields(replacementFields), true, `${key} replacement must validate`);
    const replaced = records.buildCircleCatalog(payload, withFields(placed.id, replacementFields)).circlesById.get(placed.id);
    const expectedReplacement = key === "thumbnail" ? [replacementThumbnail] : replacement[key];
    assert.deepEqual(valueOf[key](replaced), expectedReplacement, `${key} must publish circle-authored data`);

    const clearedFields = overrides.clearCircleOverrideField(replacementFields, key);
    assert.equal(overrides.circleOverrideFieldMode(clearedFields, key), "clear", `${key} must expose clear mode`);
    assert.equal(overrides.isCircleOverrideFields(clearedFields), true, `${key} tombstone must validate`);
    const cleared = records.buildCircleCatalog(payload, withFields(placed.id, clearedFields)).circlesById.get(placed.id);
    assert.deepEqual(valueOf[key](cleared), emptyBase[key], `${key} must clear circle-authored data`);

    const restoredFields = overrides.inheritCircleOverrideField(clearedFields, key);
    const restored = records.buildCircleCatalog(payload, withFields(placed.id, restoredFields)).circlesById.get(placed.id);
    assert.deepEqual(valueOf[key](restored), emptyBase[key], `${key} must return to the official-only base`);
  }
});

test("explicit tombstones clear circle-authored text, links and thumbnail", () => {
  const cleared = records.buildCircleCatalog(payload, withFields(placed.id, { pen: "", links: [] }));
  assert.equal(cleared.circlesById.get(placed.id).pen, "");
  assert.deepEqual(cleared.circlesById.get(placed.id).externalLinks, []);
  const thumbnail = { url: "https://i.imgur.com/self.png", sourceUrl: "https://example.com/self", provider: "社團本人" };
  const supplied = records.buildCircleCatalog(payload, withFields(placed.id, { thumbnail }));
  assert.deepEqual(supplied.circlesById.get(placed.id).media.map(({ url }) => url), [thumbnail.url]);

  const clearedThumbnail = records.buildCircleCatalog(payload, withFields(placed.id, { thumbnail: null }));
  assert.deepEqual(clearedThumbnail.circlesById.get(placed.id).media, []);

  assert.equal(overrides.isCircleOverrideFields({ pen: "", links: [], thumbnail: null }), true);
});

test("removing a tombstone returns the field to the empty official base", () => {
  const inherited = overrides.inheritCircleOverrideField({ links: [] }, "links");
  const catalog = records.buildCircleCatalog(payload, withFields(placed.id, inherited));
  assert.deepEqual(catalog.circlesById.get(placed.id).externalLinks, []);
});

test("one malformed entry is dropped without discarding the rest", () => {
  const parsed = overrides.parseCircleOverridesPayload(envelope([
    { circleId: placed.id, updatedAt: "2026-08-13T00:00:00.000Z", fields: { saleInfo: "有效" } },
    { circleId: "ff47-broken", updatedAt: "2026-08-13T00:00:00.000Z", fields: { saleInfo: 42 } },
  ]));
  assert.equal(parsed.overrides.length, 1);
  assert.equal(parsed.overrides[0].circleId, placed.id);
});

test("rejects a malformed envelope outright", () => {
  assert.equal(overrides.parseCircleOverridesPayload(null), null);
  assert.equal(overrides.parseCircleOverridesPayload({ ...envelope([]), schema: "circle-overrides/2" }), null);
  assert.equal(overrides.parseCircleOverridesPayload({ ...envelope([]), revision: "1" }), null);
  assert.equal(overrides.parseCircleOverridesPayload({ ...envelope([]), overrides: {} }), null);
});

test("refuses fields the circle may not author", () => {
  // Placements and provenance are organizer authority; accepting them would let
  // a circle relocate itself or forge official attribution.
  assert.equal(overrides.isCircleOverrideFields({ placements: { 1: ["A01"] } }), false);
  assert.equal(overrides.isCircleOverrideFields({ sources: [] }), false);
  assert.equal(overrides.isCircleOverrideFields({ id: "ff47-other" }), false);
  assert.equal(overrides.isCircleOverrideFields({ sourceRow: 12 }), false);
  assert.equal(overrides.isCircleOverrideFields({ name: "改名" }), false);
  assert.equal(overrides.isCircleOverrideFields({ "": "x", 任意欄位: "y" }), false, "an empty field name does not hide the others");
});

test("a circle category must come from the active event catalog", () => {
  assert.equal(overrides.isCircleOverrideFields({ circleCategory: "原創作品" }), true);
  assert.equal(overrides.isCircleOverrideFields({ circleCategory: "不在目錄中的分類" }), false);
  assert.equal(overrides.isCircleOverrideFields({ circleCategory: "" }), true);
  assert.equal(overrides.parseCircleOverridesPayload(withFields(placed.id, { circleCategory: "不在目錄中的分類" })).overrides.length, 0);
});

test("enforces length caps so one circle cannot bloat every reader's download", () => {
  const { pen, saleInfo, listItems, listItemLength, links, serializedFields } = overrides.OVERRIDE_LIMITS;
  assert.equal(overrides.isCircleOverrideFields({ pen: "x".repeat(pen) }), true);
  assert.equal(overrides.isCircleOverrideFields({ pen: "x".repeat(pen + 1) }), false);
  assert.equal(overrides.isCircleOverrideFields({ saleInfo: "x".repeat(saleInfo + 1) }), false);
  assert.equal(overrides.isCircleOverrideFields({ specialTags: Array(listItems + 1).fill("t") }), false);
  assert.equal(overrides.isCircleOverrideFields({ specialTags: ["x".repeat(listItemLength + 1)] }), false);
  assert.equal(overrides.isCircleOverrideFields({
    links: Array(links + 1).fill({ provider: "X", kind: "social", url: "https://example.com/a" }),
  }), false);
  assert.ok(JSON.stringify({ saleInfo: "x".repeat(saleInfo) }).length < serializedFields);
});

test("only https links and https image addresses are accepted", () => {
  const link = (url) => overrides.isCircleOverrideFields({ links: [{ provider: "官方網站", kind: "website", url }] });
  assert.equal(link("https://example.com/a"), true);
  assert.equal(link("http://example.com/a"), false);
  assert.equal(link("javascript:alert(1)"), false);
  assert.equal(link("data:text/html,hi"), false);
  assert.equal(link("not a url"), false);

  const thumb = (url) => overrides.isCircleOverrideFields({
    thumbnail: { url, sourceUrl: "https://drive.google.com/file/d/x", provider: "Google Drive" },
  });
  assert.equal(thumb("https://drive.google.com/thumbnail?id=x"), true);
  // The host allowlist is gone (ADR-0052); the protocol rule is not.
  assert.equal(thumb("https://images.example/pixel.png"), true);
  assert.equal(thumb("http://drive.google.com/thumbnail?id=x"), false);
  assert.equal(thumb("javascript:alert(1)"), false);
});

test("rejects a link kind outside the catalog vocabulary", () => {
  assert.equal(overrides.isCircleOverrideFields({
    links: [{ provider: "X", kind: "official", url: "https://example.com/a" }],
  }), false);
});

/**
 * The editor blocks saving whenever it can name a problem, so its idea of valid
 * has to match the validator the write route runs. Stricter, and an author is
 * told to fix a field the server would have accepted. Looser, and they get the
 * shared 400 with no clue which row caused it — the exact failure the per-field
 * messages exist to prevent. Compared directly rather than restating either rule.
 */
const URL_CASES = [
  "https://example.com/circle",
  "https://images.example/file/abc",
  "http://example.com/insecure",
  "javascript:alert(1)",
  "data:text/html,hi",
  "example.com/no-protocol",
  "",
  "   ",
];

test("the editor accepts a link URL exactly when the validator does", () => {
  for (const url of URL_CASES) {
    assert.equal(
      messages.linkUrlProblem(url) === "",
      overrides.isCircleOverrideFields({ links: [{ provider: "p", kind: "social", url }] }),
      `disagreement on ${JSON.stringify(url)}`,
    );
  }
});

test("the editor accepts a thumbnail URL exactly when the validator does", () => {
  for (const url of [...URL_CASES, "https://any-host.example/img.png"]) {
    assert.equal(
      messages.thumbnailUrlProblem(url) === "",
      overrides.isCircleOverrideFields({ thumbnail: { url, sourceUrl: "https://example.com/s", provider: "p" } }),
      `disagreement on ${JSON.stringify(url)}`,
    );
  }
});

test("a thumbnail may carry no source page and no credit", () => {
  // The circle's own artwork has no page to cite (ADR-0053); a stated source
  // is still held to the same protocol rule as every other link.
  const url = "https://images.example/own.png";
  assert.equal(overrides.isCircleOverrideFields({ thumbnail: { url, sourceUrl: "", provider: "" } }), true);
  assert.equal(overrides.isCircleOverrideFields({ thumbnail: { url, sourceUrl: "", provider: "委託：某繪師" } }), true);
  assert.equal(overrides.isCircleOverrideFields({ thumbnail: { url, sourceUrl: "http://images.example/s", provider: "" } }), false);
  assert.match(overrides.circleOverrideFieldsProblem({ thumbnail: { url: "", sourceUrl: "", provider: "" } }), /圖片網址/);
});

test("any HTTPS host is usable as a thumbnail address", () => {
  assert.equal(messages.thumbnailUrlProblem("https://any-host.example/img.png"), "");
});

test("an empty URL reads as missing rather than malformed", () => {
  assert.match(messages.linkUrlProblem(""), /請填寫/);
  assert.match(messages.thumbnailUrlProblem("   "), /請填寫/);
});
