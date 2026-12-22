// staged-data: fixture
//
// What a circle with nothing claimed yet meets: which events it can pick, what
// a search that finds nothing says, and what the claim form asks for. The API
// is answered here so the clock can sit before the fixture events; the real
// claim, review and publication run in portal-circle-claim.
import assert from "node:assert/strict";
import { base, start } from "./support/journey.mjs";

const journey = await start("portal-claim-form");
const BEFORE_EVENTS = Date.parse("2026-08-20T00:00:00Z");
const AFTER_SAMPLE = Date.parse("2026-09-10T00:00:00Z");
const PAGE_URL = "https://www.plurk.com/northwind";
const RECORDED = { provider: "X", url: "https://x.com/northwind" };

async function open({ now = BEFORE_EVENTS, event = "sample", locale = "zh-Hant", links = [], searchStatus = 200 } = {}) {
  const claims = [];
  const page = await journey.page({ url: `${base}/circle?event=${event}&lang=${locale}`, viewport: { width: 375, height: 812 }, routes: async (page) => {
    await page.clock.install({ time: now });
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      const scope = url.searchParams.get("event");
      let status = 200;
      let body = {};
      if (url.pathname === "/api/auth/session") body = { email: "circle@example.test", isAdmin: false, hasOrganizerAccess: false, expiresAt: now + 86_400_000 };
      else if (url.pathname === "/api/account/notification-preferences") body = { version: 1, locale: "zh-Hant" };
      else if (url.pathname === "/api/circle/search") {
        status = searchStatus;
        const found = "北風畫室".includes(url.searchParams.get("q") ?? "") && scope === "sample";
        body = status === 200 ? { circles: found ? [{ id: "c-900001", name: "北風畫室", links, linkCount: links.length }] : [] } : { error: "社團資料暫時無法讀取。" };
      } else if (url.pathname === "/api/claims" && route.request().method() === "POST") {
        claims.push(route.request().postDataJSON());
        status = 201;
        body = { id: "claim-1", status: "pending", challenge: null, targetUrl: null };
      } else if (url.pathname === "/api/claims") body = { claims: [], eventId: scope };
      await route.fulfill({ status, json: body });
    });
  } });
  return { page, claims, eventIds: () => page.locator("#portal-event option").evaluateAll((options) => options.map((option) => option.value)) };
}

try {
  // An account without any claim can reach every event that has not ended.
  {
    const { page, eventIds } = await open();
    await page.locator("#portal-event").waitFor();
    assert.deepEqual(await eventIds(), ["sample", "sample-two"], "both upcoming events can be picked before anything is claimed");
    await page.close();
  }
  {
    const { page, eventIds } = await open({ now: AFTER_SAMPLE, event: "sample-two" });
    await page.locator("#portal-event").waitFor();
    assert.deepEqual(await eventIds(), ["sample-two"], "an ended event without a claim is not offered");
    await page.close();
  }

  // Being in the wrong event says so, and names the way out.
  {
    const { page } = await open({ event: "sample-two" });
    await page.locator("#portal-search").fill("北風");
    await page.clock.runFor(300);
    await page.getByText("在這場活動找不到「北風」。如果是別場活動，請在上方切換。", { exact: true }).waitFor();
    await journey.capture(page, "claim-search-empty");
    await page.locator("#portal-event").selectOption("sample");
    await page.locator("#portal-search").fill("北風");
    await page.clock.runFor(300);
    await page.getByRole("button", { name: "北風畫室", exact: true }).waitFor();
    assert.equal(await page.getByText(/找不到「/).count(), 0);
    await page.close();
  }
  {
    const { page } = await open({ now: AFTER_SAMPLE, event: "sample-two" });
    await page.locator("#portal-search").fill("北風");
    await page.clock.runFor(300);
    await page.getByText("在這場活動找不到「北風」。", { exact: true }).waitFor();
    await page.close();
  }
  // A search that could not run is not the same answer as "not found".
  {
    const { page } = await open({ searchStatus: 503 });
    await page.locator("#portal-search").fill("北風");
    await page.clock.runFor(300);
    await page.getByText("社團資料暫時無法讀取。", { exact: true }).waitFor();
    assert.equal(await page.getByText(/找不到「/).count(), 0);
    await page.close();
  }

  // One required field, and nothing about automatic verification while the
  // circle has no recorded link to verify against.
  for (const [locale, text] of Object.entries({
    "zh-Hant": { field: "社團公開頁面網址", submit: "送出認領" },
    en: { field: "Circle's public page URL", submit: "Submit claim" },
    ja: { field: "サークルの公開ページURL", submit: "管理申請を送信" },
  })) {
    const { page, claims } = await open({ locale });
    await page.locator("#portal-search").fill("北風");
    await page.clock.runFor(300);
    await page.getByRole("button", { name: "北風畫室", exact: true }).click();
    const field = page.getByRole("textbox", { name: text.field, exact: true });
    await field.waitFor();
    assert.equal(await page.locator("#portal-target").count(), 0);
    assert.equal(await page.locator("#portal-note").count(), 0);
    await page.getByRole("button", { name: text.submit, exact: true }).click();
    assert.equal(await field.evaluate((input) => input === document.activeElement), true, "an empty submission leads to the missing address");
    await field.fill("not an address");
    await page.getByRole("button", { name: text.submit, exact: true }).click();
    assert.equal(await field.evaluate((input) => input === document.activeElement), true);
    assert.deepEqual(claims, [], "nothing is sent without a page to check");
    await journey.capture(page, `claim-form-${locale}`);
    await field.fill(PAGE_URL);
    await page.getByRole("button", { name: text.submit, exact: true }).click();
    await page.waitForFunction(() => document.querySelector("[class*=notice]"));
    assert.deepEqual(claims, [{ circleId: "c-900001", evidenceUrl: PAGE_URL }]);
    await page.close();
  }

  // With a recorded link the circle can verify itself, and then owes no other page.
  {
    const { page, claims } = await open({ links: [RECORDED] });
    await page.locator("#portal-search").fill("北風");
    await page.clock.runFor(300);
    await page.getByRole("button", { name: "北風畫室", exact: true }).click();
    await page.getByRole("textbox", { name: "社團公開頁面網址", exact: true }).waitFor();
    await page.getByLabel("驗證用連結（選填）", { exact: true }).selectOption(RECORDED.url);
    assert.equal(await page.getByRole("textbox", { name: "社團公開頁面網址", exact: true }).count(), 0);
    await page.getByRole("button", { name: "送出認領", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("[class*=notice]"));
    assert.deepEqual(claims, [{ circleId: "c-900001", targetUrl: RECORDED.url }]);
    await page.close();
  }
  await journey.finish();
} catch (error) {
  await journey.abort(error);
}
