import assert from "node:assert/strict";
import test, { after } from "node:test";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { build } from "vite";
import { hmacSign } from "../app/portal-crypto.ts";
import { readLocalPortalEnvironment } from "../scripts/local-portal-environment.mjs";
import { publishFixtures } from "./support/api.mjs";
import { applyMigrations } from "./support/d1-migrations.mjs";

// When a reader closes or reloads the page, Workers drops everything their
// request was still doing. The next request on the same instance must not
// depend on that dropped work. Only the real runtime behaves this way, so the
// backend runs inside it here, behind a caller that leaves half way.

// `x-hold` names the read a request gets stuck on, until its caller leaves.
const APP = `
import { authFor, circleFor, guard } from "/functions/_portal.ts";
import { discoveryResponse } from "/functions/_discovery.ts";
let hold = "", held = false, app;
const reach = async (name) => { if (hold && name.endsWith(hold)) { held = true; await scheduler.wait(60_000); } };
export default { async fetch(request, env) {
  const { pathname } = new URL(request.url);
  if (pathname === "/held") return Response.json(held);
  hold = request.headers.get("x-hold") ?? "";
  app ??= { ...env,
    DB: { prepare: (sql) => env.DB.prepare(sql), batch: async (statements) => { await reach("batch"); return env.DB.batch(statements); } },
    EVENT_DATA: { get: async (key) => { await reach(key); return env.EVENT_DATA.get(key); } },
    ASSETS: { fetch: async (asset) => { await reach(new URL(asset.url).pathname); return Response.json({ circlePageAssets: "", pageAssets: "" }); } },
  };
  if (pathname.startsWith("/events/")) return discoveryResponse(app, request);
  return guard(() => pathname === "/api/auth/session" ? authFor({ request, env: app }).session(request)
    : circleFor({ request, env: app }).publicOverrides(request, "sample"));
} };`;
const CALLER = `export default { async fetch(request, env) {
  if (!request.headers.has("x-hold")) return env.APP.fetch(request);
  const leaving = new AbortController();
  const answer = env.APP.fetch(request, { signal: leaving.signal }).then(() => "answered", () => "left");
  while (!await (await env.APP.fetch("https://app.test/held")).json()) await scheduler.wait(5);
  leaving.abort();
  return new Response(await answer);
} };`;

const bundle = await build({ configFile: false, root: process.cwd(), logLevel: "silent",
  plugins: [{ name: "app-entry", resolveId: (id) => id.endsWith("virtual:app") ? "\0app" : null, load: (id) => id === "\0app" ? APP : null }],
  build: { write: false, minify: false, target: "esnext", lib: { entry: "virtual:app", formats: ["es"], fileName: "app" }, rollupOptions: { output: { codeSplitting: false } } } });
const script = [bundle].flat()[0].output[0].code;
const env = await readLocalPortalEnvironment();
const cookie = `__Host-ff47_session=session-1.${await hmacSign(env.SESSION_SECRET, "session-1")}`;
const running = [];
after(() => Promise.all(running.map((instance) => instance.dispose())));

/** A fresh instance that has served nothing yet. */
async function freshInstance() {
  const instance = new Miniflare(convertV4MiniflareOptions({ workers: [
    { name: "caller", modules: true, compatibilityDate: "2026-05-22", script: CALLER, serviceBindings: { APP: "app" } },
    { name: "app", modules: true, compatibilityDate: "2026-05-22", script, bindings: env, d1Databases: { DB: "cancelled" }, r2Buckets: { EVENT_DATA: "cancelled" } },
  ] }));
  running.push(instance);
  const database = await instance.getD1Database("DB", "app");
  await applyMigrations(database);
  await publishFixtures(await instance.getR2Bucket("EVENT_DATA", "app"), ["sample"], { eventEndsAt: "2099-09-02T23:59:59.999+08:00" });
  const now = Date.now();
  await database.batch([
    database.prepare("INSERT INTO accounts (id, email, created_at) VALUES ('account-1', 'member@example.test', ?1)").bind(now),
    database.prepare("INSERT INTO sessions (id, account_id, created_at, expires_at, last_seen_at) VALUES ('session-1', 'account-1', ?1, ?2, ?1)").bind(now, now + 60_000),
  ]);
  return (path, hold) => instance.dispatchFetch(`https://app.test${path}`, { headers: { cookie, ...(hold ? { "x-hold": hold } : {}) } });
}

for (const [what, path, hold] of [
  ["signing-in state survives a reader who left during start-up", "/api/auth/session", "batch"],
  ["circle content survives a reader who left while the catalog loaded", "/data/events/sample/overrides.json", "/circles.json"],
  ["an event page survives a reader who left while it was built", "/events/sample/", "/circles.json"],
  ["an event page survives a reader who left while its assets loaded", "/events/sample/", "/discovery-assets.json"],
]) test(what, async () => {
  const get = await freshInstance();
  assert.equal(await (await get(path, hold)).text(), "left");
  const next = await get(path);
  assert.equal(next.status, 200, await next.text());
});
