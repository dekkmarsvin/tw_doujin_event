// staged-data: portal
//
// A circle's introduction page as a reader meets it from a shared link: the
// circle's own content read live, planning that lands in the map's store on
// the right day, and the page still whole when that content cannot be read.
//
// It needs the built site — the page only exists once the discovery build has
// written it — so it runs on the local portal. The circle's content is served
// by intercepting the public overlay, as the other reader journeys do, so the
// scenarios need no sign-in and no claim.
import assert from "node:assert/strict";
import { base, overridesRoute, routes, start } from "./support/journey.mjs";
import { png } from "./support/png.mjs";

const TWO_DAYS = "c-900001"; // 北風畫室, S01 on both days
const ONE_DAY = "c-900002"; // 南星工房, S02 on day 1
const pageOf = (circleId) => new URL(`/events/sample/circles/${circleId}/`, base).toString();
// Sale-sheet pages are hosted over https, so the journey answers that origin
// itself: the first page arrives, the second never does.
const SHEET = "https://pictures.test/sheet-1.jpg";
const LOST_SHEET = "https://pictures.test/sheet-2.jpg";
const sheetRoutes = async (target) => {
  await target.route(SHEET, (route) => route.fulfill({ status: 200, contentType: "image/png", body: png(1200, 850, 0xe4) }));
  await target.route(LOST_SHEET, (route) => route.fulfill({ status: 404, contentType: "text/plain", body: "gone" }));
};
const authored = [{
  circleId: TWO_DAYS,
  updatedAt: "2026-08-20T00:00:00.000+08:00",
  fields: {
    pen: "北風",
    // Long enough to be the tallest card beside the short ones.
    saleInfo: ["新刊 B5／32P 200 元", "會場限定明信片", ...Array.from({ length: 14 }, (unused, index) => `既刊第 ${index + 1} 冊 A5／20P 150 元`)].join("\n"),
    referencedWorks: ["原創"],
    ageRatings: ["全年齡", "R18"],
    links: [{ provider: "X", kind: "social", url: "https://example.com/northwind" }],
    catalogImages: [
      { url: SHEET, previewUrl: SHEET, width: 1200, height: 850 },
      { url: LOST_SHEET, previewUrl: LOST_SHEET, width: 1200, height: 850 },
    ],
  },
}];

const journey = await start("circle-page");
try {
  for (const [path, locale, status] of [
    ["/privacy/", "zh-Hant", 200], ["/privacy/en/", "en", 200], ["/privacy/ja/", "ja", 200],
    ["/events/unknown/", "zh-Hant", 404], ["/s/no-such-share?lang=en", "en", 404],
  ]) {
    const labels = {
      "zh-Hant": ["登入", "帳號", "社團資料"], en: ["Sign in", "Account", "Circle data"], ja: ["ログイン", "アカウント", "サークル情報"],
    }[locale];
    const url = new URL(path, base).href;
    const visit = await journey.page({ url, locale: "en-US", routes: async target => {
      await target.route("**/api/auth/session", route => route.fulfill({ json: { email: "reader@example.test" } }));
    } });
    const response = await visit.reload();
    assert.equal(response.status(), status);
    const header = visit.getByRole("banner");
    const href = locale === "zh-Hant" ? "/circle" : "/circle?lang=" + locale;
    assert.equal(await header.getByRole("link", { name: labels[0], exact: true }).getAttribute("href"), href);
    if (path === "/privacy/en/") await journey.capture(visit, "privacy-guest");
    await visit.evaluate(() => {
      localStorage.setItem("tw-doujin:signed-in", "1");
      window.dispatchEvent(new StorageEvent("storage", { key: "tw-doujin:signed-in", storageArea: localStorage }));
    });
    const avatar = header.getByRole("button", { name: labels[1] });
    assert.equal(await avatar.innerText(), "R");
    await avatar.click();
    const menu = header.getByRole("navigation", { name: labels[1] });
    assert.deepEqual(await menu.getByRole("link").allTextContents(), [labels[2]]);
    assert.equal(await menu.getByRole("link").getAttribute("href"), href);
    if (path === "/privacy/en/") await journey.capture(visit, "privacy-account");
    await menu.getByRole("link").click();
    await visit.waitForURL(new URL(href, base).href);
    await visit.close();
  }
  for (const [kind, url, circleHref, isAdmin] of [
    ["portal", new URL("/portal/", base).href, "/circle", true],
    ["event", new URL("/events/sample/", base).href, "/circle?event=sample", true],
    ["circle", pageOf(TWO_DAYS), "/circle?event=sample&circle=" + TWO_DAYS, false],
  ]) {
    const visit = await journey.page({ url, routes: async target => {
      await target.addInitScript(() => localStorage.setItem("tw-doujin:signed-in", "1"));
      await target.route("**/api/auth/session", route => route.fulfill({ json: { email: "reader@example.test", isAdmin } }));
      await target.route("**/api/claims?*", route => route.fulfill({ json: { claims: [] } }));
    } });
    const header = visit.getByRole("banner");
    const avatar = header.getByRole("button", { name: "帳號" });
    assert.equal(await avatar.innerText(), "R");
    await journey.capture(visit, kind + "-intro-avatar");
    await avatar.click();
    const menu = header.getByRole("navigation", { name: "帳號" });
    assert.deepEqual(await menu.getByRole("link").allTextContents(), isAdmin ? ["社團資料", "主辦工作區", "網站管理"] : ["社團資料"]);
    assert.equal(await menu.getByRole("link", { name: "社團資料" }).getAttribute("href"), circleHref);
    await journey.capture(visit, kind + "-intro-workspaces");
    await visit.keyboard.press("Escape");
    await header.getByRole("combobox").selectOption("en");
    await header.getByRole("button", { name: "Account" }).click();
    const circle = header.getByRole("link", { name: "Circle data", exact: true });
    const destination = new URL(circleHref, base);
    destination.searchParams.set("lang", "en");
    assert.equal(await circle.getAttribute("href"), destination.pathname + destination.search);
    await visit.evaluate(() => {
      localStorage.removeItem("tw-doujin:signed-in");
      window.dispatchEvent(new StorageEvent("storage", { key: "tw-doujin:signed-in", storageArea: localStorage }));
    });
    const login = header.getByRole("link", { name: "Sign in", exact: true });
    await login.waitFor();
    assert.equal(await login.getAttribute("href"), destination.pathname + destination.search);
    await login.click();
    await visit.waitForURL(destination.href);
    await visit.close();
  }
  // Language changes update static and React content without changing authored
  // values or planning. Even words matching a fixed option stay raw in free text.
  const localized = structuredClone(authored);
  localized[0].fields.referencedWorks = ["全年齡"];
  localized[0].fields.specialTags = ["繪師"];
  for (const [locale, width, region, favorite, add, share, rating] of [
    ["en", 390, "About this circle", "Favorite", /^Add to this day/, "Share", "All ages"],
    ["ja", 1440, "サークル紹介", "お気に入りに追加", /^この日のプランに追加/, "共有", "全年齢"],
  ]) {
    const visit = await journey.page({ url: `${pageOf(TWO_DAYS)}?lang=${locale}`, viewport: { width, height: 900 }, routes: routes(overridesRoute("sample", localized), sheetRoutes) });
    const content = visit.getByRole("region", { name: region });
    await content.getByText("繪師", { exact: true }).waitFor();
    await content.getByText("全年齡", { exact: true }).waitFor();
    await content.getByText(rating, { exact: true }).waitFor();
    assert.equal(await visit.locator("html").getAttribute("lang"), locale);
    assert.match(await visit.title(), /北風畫室/);
    assert.equal(await visit.locator("footer a[href^='/privacy/']").getAttribute("href"), `/privacy/${locale}/`);
    const login = new URL(await visit.getByRole("banner").getByRole("link", { name: locale === "en" ? "Sign in" : "ログイン", exact: true }).getAttribute("href"), base);
    assert.deepEqual([login.searchParams.get("lang"), login.searchParams.get("event"), login.searchParams.get("circle")], [locale, "sample", TWO_DAYS]);
    await visit.getByRole("button", { name: favorite, exact: true }).click();
    await visit.getByRole("button", { name: add }).first().click();
    const plan = await visit.evaluate(() => localStorage.getItem("event-map-planning-v1"));
    const next = locale === "en" ? "ja" : "en";
    await visit.getByRole("combobox").selectOption(next);
    await visit.getByRole("status").getByText(next === "ja" ? /プランに追加しました/ : /Added to the/).waitFor();
    assert.equal(await visit.evaluate(() => localStorage.getItem("event-map-planning-v1")), plan);
    await visit.getByRole("combobox").selectOption(locale);
    await visit.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await visit.evaluate(() => { Object.defineProperty(navigator, "share", { value: undefined, configurable: true }); });
    await visit.getByRole("button", { name: share, exact: true }).click();
    await visit.getByRole("status").getByText(locale === "en" ? "Link copied." : "リンクをコピーしました。", { exact: true }).waitFor();
    assert.equal(await visit.evaluate(() => navigator.clipboard.readText()), `${pageOf(TWO_DAYS)}?lang=${locale}`);
    await journey.capture(visit, `circle-page-${locale}-${width}`);
    await visit.locator("li.booth-card a[href*='selectedCircle=']").first().click();
    await visit.locator("[data-slot-code]").first().waitFor();
    const map = new URL(visit.url());
    assert.deepEqual([map.searchParams.get("lang"), map.searchParams.get("event"), map.searchParams.get("selectedCircle")], [locale, "sample", TWO_DAYS]);
    await visit.close();
  }
  // An English browser reads the static pages in English, but the head and the
  // links search engines index stay the canonical Chinese ones.
  for (const [url, english] of [[new URL("/events/sample/", base).href, "Sign in"], [pageOf(TWO_DAYS), "Share"]]) {
    const served = await (await fetch(url)).text();
    const visit = await journey.page({ url, locale: "en-US" });
    await visit.getByText(english, { exact: true }).first().waitFor();
    assert.equal(await visit.evaluate(() => document.documentElement.lang), "en");
    assert.ok(served.includes(`<title>${await visit.title()}</title>`), `${url} keeps the title it was served with`);
    assert.ok(served.includes(`content="${await visit.locator('meta[name="description"]').getAttribute("content")}"`), `${url} keeps its description`);
    assert.deepEqual(await visit.locator('a[href*="lang="]').evaluateAll((links) => links.map((link) => link.getAttribute("href"))), [], `${url} links to canonical addresses`);
    await visit.close();
  }
  const intro = await journey.page({ url: new URL("/portal/?lang=en", base).toString() });
  await intro.getByRole("combobox", { name: "Language", exact: true }).waitFor();
  await intro.locator("a[href='#circle']").click();
  await intro.getByRole("combobox").selectOption("ja");
  await intro.goBack();
  await intro.getByRole("combobox", { name: "Language", exact: true }).waitFor();
  assert.equal(await intro.locator("html").getAttribute("lang"), "en");
  assert.equal(await intro.evaluate(() => localStorage.getItem("ui-locale")), "ja", "history does not overwrite the explicit preference");
  await journey.capture(intro, "portal-intro-language-history");
  await intro.close();
  // 1. What the circle wrote, without opening the map or signing in.
  const page = await journey.page({ url: pageOf(TWO_DAYS), routes: routes(overridesRoute("sample", authored), sheetRoutes) });
  const content = page.getByRole("region", { name: "社團介紹" });
  await content.getByText("新刊 B5／32P 200 元", { exact: false }).waitFor();
  const text = await content.innerText();
  assert.match(text, /北風/, "the pen name is shown");
  assert.match(text, /全年齡\s*R18/, "every stated rating is shown");
  assert.match(text, /由社團填寫 · 最後更新 2026\.08\.20/, "with who wrote it and when");
  assert.equal(await content.getByRole("link", { name: /X/ }).getAttribute("href"), "https://example.com/northwind");

  // The sale sheet comes first, whole, with the page itself one tap away;
  // a page whose bytes never arrive says so and leaves the others standing.
  await content.getByRole("heading", { name: "本次品書", exact: true }).waitFor();
  const sheet = content.getByRole("img", { name: "北風畫室 品書第 1 張" });
  await sheet.waitFor();
  await page.waitForFunction((address) => [...document.images].some((image) => image.src === address && image.complete && image.naturalWidth > 0), SHEET);
  // The page itself opens the original; there is no separate link beside it.
  const sheetLink = content.getByRole("link", { name: "開啟原圖：北風畫室 品書第 1 張", exact: true });
  assert.equal(await sheetLink.getAttribute("href"), SHEET);
  assert.equal(await sheetLink.getByRole("img").count(), 1, "the link is the picture");

  // One scale: a section heading, then a card's title, never smaller than the
  // buttons under them; a short card is not stretched to a long one's height.
  const hierarchy = await page.evaluate(() => {
    const size = (node) => parseFloat(getComputedStyle(node).fontSize);
    const byText = (selector, value) => [...document.querySelectorAll(selector)].find((node) => node.textContent.trim() === value);
    const card = (title) => byText("h3", title).parentElement.getBoundingClientRect().height;
    return {
      section: size(byText("h2", "社團介紹")), card: size(byText("h3", "本次品書")), button: size(byText("button", "收藏社團")),
      sale: card("販售資訊"), details: card("作者與作品"),
    };
  });
  assert.ok(hierarchy.section > hierarchy.card && hierarchy.card >= hierarchy.button, `heading ${hierarchy.section} > card title ${hierarchy.card} >= button ${hierarchy.button}`);
  assert.ok(hierarchy.details < hierarchy.sale - 40, `the short card keeps its own height (${hierarchy.details}px beside ${hierarchy.sale}px)`);
  await content.getByText("第 2 張品書暫時無法顯示。", { exact: true }).waitFor();
  const firstHeading = await content.evaluate((section) => [...section.querySelectorAll("h3")].map((heading) => heading.textContent));
  assert.equal(firstHeading[0], "本次品書", "the sale sheet precedes the rest of the introduction");
  await journey.capture(page, "circle-page-desktop");

  // 2. Two days, so the reader picks one: each day's card carries its own plan
  //    action, and nothing is added for a day they did not choose.
  const cards = page.locator("li.booth-card");
  assert.equal(await cards.count(), 2, "one card per day");
  const dayButtons = page.getByRole("button", { name: /^加入這天行程（/ });
  assert.equal(await dayButtons.count(), 2, "one plan action per day the circle is there");
  assert.equal(await cards.nth(1).getByRole("button", { name: "加入這天行程（9月2日（三））", exact: true }).count(), 1, "the action sits on its own day's card");
  const bar = page.getByRole("group", { name: "收藏與分享" });
  await bar.getByRole("button", { name: "收藏社團", exact: true }).click();
  await cards.nth(1).getByRole("button", { name: "加入這天行程（9月2日（三））", exact: true }).click();
  await bar.getByText("已加入 9月2日（三）行程。", { exact: true }).waitFor();
  await cards.nth(1).getByRole("button", { name: "從這天行程移除（9月2日（三））", exact: true }).waitFor();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("event-map-planning-v1")));
  assert.deepEqual(stored.visitPlans.map(({ eventId, day, circleId }) => [eventId, day, circleId]), [["sample", 2, TWO_DAYS]], "the plan is keyed exactly as the map keys it, numeric day included");
  assert.deepEqual(stored.favorites.map(({ eventId, circleId }) => [eventId, circleId]), [["sample", TWO_DAYS]]);

  // An unfavourite can be taken back with its record intact.
  await bar.getByRole("button", { name: "取消收藏", exact: true }).click();
  await bar.getByRole("button", { name: "復原收藏", exact: true }).click();
  await bar.getByRole("button", { name: "取消收藏", exact: true }).waitFor();

  // Sharing without a share sheet copies the page's own address.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => { Object.defineProperty(navigator, "share", { value: undefined, configurable: true }); });
  await bar.getByRole("button", { name: "分享", exact: true }).click();
  await bar.getByText("已複製連結。", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), pageOf(TWO_DAYS));

  // 3. The map agrees: same store, the chosen day, the right booth.
  await page.getByRole("link", { name: "在地圖查看" }).nth(1).click();
  await page.locator("[data-slot-code]").first().waitFor();
  const map = new URL(page.url());
  assert.deepEqual([map.searchParams.get("day"), map.searchParams.get("selectedCircle"), map.searchParams.get("selectedBooth")], ["2", TWO_DAYS, "S01"]);
  const details = page.locator('aside[aria-label="已選社團詳情"]');
  await details.getByRole("button", { name: "從行程移除", exact: true }).waitFor();
  await details.getByRole("button", { name: "取消收藏", exact: true }).waitFor();
  await journey.capture(page, "circle-page-map-agrees");
  await page.close();

  // 4. One day only: one card, one plan action, nothing to pick. On a phone
  //    the favourite and share actions stay at the foot of the screen.
  const single = await journey.page({ url: pageOf(ONE_DAY), viewport: { width: 390, height: 844 }, routes: overridesRoute("sample", []) });
  await single.getByRole("button", { name: "加入這天行程（9月1日（二））", exact: true }).waitFor();
  assert.equal(await single.getByRole("button", { name: /^加入這天行程（/ }).count(), 1);
  const footBar = await single.getByRole("group", { name: "收藏與分享" }).evaluate((node) => {
    const box = node.getBoundingClientRect();
    return { position: getComputedStyle(node).position, bottom: Math.round(innerHeight - box.bottom) };
  });
  assert.deepEqual(footBar, { position: "fixed", bottom: 0 }, "the bar is pinned to the foot of a phone screen");

  // 4b. A bar grown taller — here by a storage warning above its buttons —
  //     still leaves the page's last line reachable above it.
  const cramped = await journey.page({
    url: pageOf(ONE_DAY),
    viewport: { width: 390, height: 844 },
    routes: routes(overridesRoute("sample", []), (target) => target.addInitScript(() => {
      localStorage.setItem("event-map-planning-v1", JSON.stringify({ schemaVersion: 1 }));
    })),
  });
  const crampedBar = cramped.getByRole("group", { name: "收藏與分享" });
  await crampedBar.getByRole("alert").waitFor();
  await cramped.waitForFunction(() => document.documentElement.style.getPropertyValue("--circle-action-bar-height") !== "");
  await cramped.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const overlap = await cramped.evaluate(() => {
    const bar = document.querySelector('[aria-label="收藏與分享"]').getBoundingClientRect();
    const last = [...document.querySelectorAll("footer a")].at(-1).getBoundingClientRect();
    return { barHeight: Math.round(bar.height), gap: Math.round(bar.top - last.bottom) };
  });
  assert.ok(overlap.barHeight > 120, `the warning makes the bar taller than the old fixed allowance (${overlap.barHeight}px)`);
  assert.ok(overlap.gap >= 0, `the footer's last link clears the bar (${overlap.gap}px)`);
  await journey.capture(cramped, "circle-page-mobile-tall-bar");
  await cramped.close();
  // Nothing written is nothing shown: no empty section, no placeholder picture.
  assert.equal(await single.getByRole("heading", { name: "社團介紹" }).count(), 0, "a circle that wrote nothing has no content section");
  await journey.capture(single, "circle-page-mobile-no-content");
  await single.close();

  // 5. A failed read is said as such, keeps the official facts, and recovers.
  let failing = true;
  const flaky = await journey.page({
    url: pageOf(TWO_DAYS),
    viewport: { width: 390, height: 844 },
    routes: routes(async (target) => {
      await target.route("**/data/events/sample/overrides.json", (route) => (failing
        ? route.fulfill({ status: 503, contentType: "application/json", body: "{}" })
        : route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ schema: "circle-overrides/1", eventId: "sample", generatedAt: "2026-01-01T00:00:00.000+08:00", revision: 1, overrides: authored }) })));
    }),
  });
  await flaky.getByText("社團介紹暫時無法顯示。").waitFor();
  assert.equal(await flaky.getByRole("link", { name: "在地圖查看" }).count(), 2, "the official placements stay");
  await journey.capture(flaky, "circle-page-overlay-failed");
  failing = false;
  await flaky.getByRole("button", { name: "重新讀取", exact: true }).click();
  await flaky.getByText("新刊 B5／32P 200 元", { exact: false }).waitFor();
  await flaky.close();

  // 6. #439: both introduction pages open with the public header. Its "登入"
  //    carries the event, and on a circle's page the circle too, and is whole
  //    on the narrowest phone; showing it asks the server nothing.
  const introduction = new URL("/events/sample/", base).toString();
  for (const [url, login, name] of [
    [introduction, "/circle?event=sample", "event"],
    [pageOf(ONE_DAY), `/circle?event=sample&circle=${ONE_DAY}`, "circle"],
  ]) for (const width of [320, 1440]) {
    const asked = [];
    const visit = await journey.page({ url, viewport: { width, height: 800 }, routes: routes(overridesRoute("sample", []), async (target) => {
      target.on("request", (request) => { if (new URL(request.url()).pathname.startsWith("/api/")) asked.push(new URL(request.url()).pathname); });
    }) });
    const header = visit.getByRole("banner");
    const entry = header.getByRole("link", { name: "登入", exact: true });
    await entry.waitFor();
    assert.equal(await entry.getAttribute("href"), login, `${name} page: 登入 keeps the page's context`);
    assert.equal(await header.getByRole("link", { name: /場刊 Map/ }).getAttribute("href"), "/");
    const box = await entry.boundingBox();
    assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= width, `登入 is whole and pressable at ${width}px: ${JSON.stringify(box)}`);
    assert.equal(await header.evaluate((node) => node.scrollWidth <= node.clientWidth), true, `the header never scrolls sideways at ${width}px`);
    await visit.waitForLoadState("networkidle");
    assert.deepEqual(asked, [], "the header asks the server nothing");
    await journey.capture(visit, `introduction-header-${name}-${width}`);
    if (name === "circle" && width === 320) {
      // Followed on a phone, the circle arrives at its own sign-in.
      await entry.click();
      await visit.getByRole("heading", { name: "登入", exact: true }).waitFor();
      const arrived = new URL(visit.url());
      assert.deepEqual([arrived.pathname, arrived.searchParams.get("event"), arrived.searchParams.get("circle")], ["/circle", "sample", ONE_DAY]);
      // Cloudflare's verification box is drawn by its own script after the
      // form, so the page is measured only once the box is there; otherwise
      // how fast that script arrived decided what this checked. On the
      // narrowest phone the box stays within the email field's width. It sits
      // in a closed shadow root, out of a locator's reach, but its frame is
      // still one of the page's own; the frame loads before it is shown.
      const isChallenge = (frame) => frame.url().startsWith("https://challenges.cloudflare.com/");
      const challenge = await (visit.frames().find(isChallenge) ?? await visit.waitForEvent("framenavigated", { predicate: isChallenge })).frameElement();
      await challenge.waitForElementState("visible");
      const [box, field] = await Promise.all([challenge.boundingBox(), visit.getByLabel("Email", { exact: true }).boundingBox()]);
      assert.ok(box.x >= field.x && box.x + box.width <= field.x + field.width, `the verification box fits the form at 320px: ${JSON.stringify({ box, field })}`);
      await journey.capture(visit, "introduction-header-leads-to-sign-in-320");
    }
    await visit.close();
  }

  // 7. #538: the organizer's event notice heads the map, the browse view and
  //    the circle page, and an open page picks up a cleared notice the next
  //    time it comes back to the foreground — reading the overlay only.
  let notice = { kind: "important", text: "因颱風停辦，第二天活動取消。\n退費方式請見官網。", url: "https://organizer.test/typhoon", updatedAt: "2026-08-21T01:00:00.000Z" };
  const requested = { base: 0, overlay: 0 };
  const noticeRoutes = routes(async (target) => {
    target.on("request", (request) => {
      if (request.url().includes("/circles.json")) requested.base++;
      if (request.url().includes("/overrides.json")) requested.overlay++;
    });
    await target.route("**/data/events/sample/overrides.json", (route) => route.fulfill({ status: 200, contentType: "application/json",
      body: JSON.stringify({ schema: "circle-overrides/1", eventId: "sample", generatedAt: "2026-01-01T00:00:00.000+08:00", revision: notice ? 2 : 3, overrides: [], ...(notice ? { notice } : {}) }) }));
  });
  const resume = (target) => target.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  for (const [view, viewport] of [["map", { width: 1440, height: 900 }], ["map", { width: 390, height: 844 }], ["browse", { width: 390, height: 844 }], ["circle", { width: 390, height: 844 }]]) {
    const target = view === "circle" ? await journey.page({ url: pageOf(TWO_DAYS), viewport, routes: noticeRoutes })
      : view === "map" ? await journey.mapPage({ viewport, routes: noticeRoutes })
        : await journey.page({ params: "&view=browse", viewport, routes: noticeRoutes });
    const banner = target.getByRole("complementary", { name: "主辦公告" });
    await banner.getByText("因颱風停辦", { exact: false }).waitFor();
    assert.equal(await banner.getByRole("link", { name: "詳細資訊" }).getAttribute("href"), notice.url);
    assert.equal(await banner.evaluate((node) => node.scrollWidth <= node.clientWidth), true, `${view} notice fits ${viewport.width}px`);
    await journey.capture(target, `event-notice-${view}-${viewport.width}`);
    if (view === "map" && viewport.width === 390) {
      // The banner takes its room from the map, not from under the bottom sheet.
      const [noticeBox, mapBox] = await Promise.all([banner.boundingBox(), target.locator(".map-region").boundingBox()]);
      assert.ok(noticeBox.y + noticeBox.height <= mapBox.y + 1, `the notice sits above the map: ${JSON.stringify({ noticeBox, mapBox })}`);
    }
    if (view === "circle") {
      const before = { ...requested };
      notice = null;
      await resume(target);
      await banner.waitFor({ state: "detached" });
      assert.equal(requested.base, before.base, "coming back reads no base");
      assert.equal(requested.overlay, before.overlay + 1, "coming back reads the overlay once");
      notice = { kind: "info", text: "入場時間延後一小時。", updatedAt: "2026-08-21T02:00:00.000Z" };
      await target.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); window.dispatchEvent(new Event("online")); });
      await target.getByRole("complementary", { name: "主辦公告" }).getByText("入場時間延後一小時。").waitFor();
      assert.equal(requested.overlay, before.overlay + 2, "a resume and a reconnect at once share one read");
      assert.equal(await target.getByRole("link", { name: "詳細資訊" }).count(), 0, "no link, no link words");
    }
    await target.close();
  }

  await journey.finish();
} catch (error) {
  await journey.abort(error);
}
