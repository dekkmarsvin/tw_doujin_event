import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createServer, isRunnableDevEnvironment } from "vite";

const vite = await createServer({ configFile: false, root: process.cwd(), server: { middlewareMode: true }, appType: "custom", environments: { ssr: {} }, logLevel: "silent" });
const environment = vite.environments.ssr;
if (!isRunnableDevEnvironment(environment)) throw new Error("Vite SSR test environment is not runnable.");
const { parseOrganizerEventDraft, validateOrganizerEventDraft } = await environment.runner.import("/app/organizer-event.ts");
after(async () => { await vite.close(); });

const parsed = (schedule) => parseOrganizerEventDraft({
  schema: "organizer-event-draft/1",
  event: { id: "next-event", name: "下一場活動", days: [{ id: "1", label: "第一天", date: "2026-11-07" }], ...(schedule ? { schedule } : {}) },
  venue: { assignments: [] }, officialSource: { label: "", url: "https://example.com/" },
});
const problems = (schedule) => validateOrganizerEventDraft(parsed(schedule)).filter(({ target }) => target?.startsWith("event.schedule")).map(({ target }) => target);

test("event times are optional and blank rows drop out", () => {
  assert.equal(Object.hasOwn(parsed().event, "schedule"), false);
  assert.equal(JSON.stringify(parsed([{ label: " ", start: "", end: "" }])), JSON.stringify(parsed()));
  const schedule = [{ label: "社團入場", start: "09:30", end: "10:30" }, { label: "活動結束", start: "16:00" }];
  assert.deepEqual(parsed(schedule).event.schedule, schedule);
  assert.deepEqual(problems(schedule), []);
});

test("a half-filled row still saves as a draft but must be completed before review", () => {
  assert.deepEqual(problems([{ label: "社團入場", start: "" }, { label: "", start: "10:30" }, { label: "一般入場", start: "16:00", end: "10:30" }]),
    ["event.schedule.0", "event.schedule.1", "event.schedule.2"]);
  assert.deepEqual(problems(Array.from({ length: 13 }, () => ({ label: "入場", start: "09:00" }))), ["event.schedule"]);
});
