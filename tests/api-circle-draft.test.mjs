import assert from "node:assert/strict";
import { File } from "node:buffer";
import test, { after } from "node:test";
import { ADMIN, startApi } from "./support/api.mjs";

// A circle fills in its details while its claim waits for review. Nothing it
// writes is public, readable by anyone else or able to touch what is already
// stored for the circle until the claim is approved; the approval publishes it.
// The tests run in order and share the circles' state.
const api = await startApi("api-circle-draft");
const apiFetch = globalThis.fetch;
after(() => api.close());
const { published } = api;

const NORTH = "c-900001"; // in sample
const SOUTH = "c-900002"; // in sample
const OTHER_EVENT_CIRCLE = "c-900003"; // in sample-two
const admin = await api.signIn(ADMIN);
const owner = await api.signIn("owner@example.test");
const rival = await api.signIn("other@example.test");
const stranger = await api.signIn("third@example.test");

const at = (path, event) => event ? `${path}?event=${event}` : path;
async function claim(cookie, circleId, event) {
  const response = await api.call("POST", at("/api/claims", event), { cookie, body: { circleId, evidenceUrl: "https://example.test/page" } });
  assert.equal(response.status, 201, await response.clone().text());
  return (await response.json()).id;
}
async function decide(claimId, decision, event) {
  const response = await api.call("POST", at("/api/admin/claims", event), { cookie: admin, body: { claimId, decision } });
  assert.equal(response.status, 200, await response.clone().text());
}
const save = (cookie, circleId, fields, event) => api.call("PUT", at(`/api/circle/${circleId}/overrides`, event), { cookie, body: { fields } });
const read = async (cookie, circleId, event) => {
  const response = await api.call("GET", at(`/api/circle/${circleId}/overrides`, event), { cookie });
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
};

function pictureForm() {
  const form = new FormData();
  form.set("file", new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1])], "a.png", { type: "image/png" }));
  return form;
}

test("what a circle writes before approval stays private and is published by the approval", async () => {
  const claimId = await claim(owner, NORTH);
  const rivalClaim = await claim(rival, NORTH);
  const saved = await save(owner, NORTH, { saleInfo: "新刊 300 元", pen: "北風" });
  assert.equal(saved.status, 200, await saved.clone().text());
  assert.equal((await saved.json()).pending, true, "the answer says it is not public yet");

  assert.equal(await published(NORTH), undefined);
  assert.deepEqual((await read(owner, NORTH)).fields, { saleInfo: "新刊 300 元", pen: "北風" });
  assert.deepEqual((await read(rival, NORTH)).fields, {}, "another claimant sees none of it");
  const preview = await api.call("POST", `/api/circle/${NORTH}/preview`, { cookie: owner, body: { fields: { saleInfo: "預覽" } } });
  assert.equal(preview.status, 200, await preview.clone().text());

  for (const [method, path, body] of [
    ["GET", "overrides"], ["PUT", "overrides", { fields: { saleInfo: "冒名" } }], ["POST", "preview", { fields: {} }],
  ]) {
    assert.equal((await api.call(method, `/api/circle/${NORTH}/${path}`, { cookie: stranger, body })).status, 403, `${method} ${path} without a claim`);
    assert.equal((await api.call(method, `/api/circle/${NORTH}/${path}?event=sample-two`, { cookie: owner, body })).status, 403, `${method} ${path} in another event`);
  }

  await decide(claimId, "approve");
  assert.deepEqual(await published(NORTH), { saleInfo: "新刊 300 元", pen: "北風" }, "readers have it as soon as the claim is approved");
  assert.deepEqual((await read(owner, NORTH)).fields, { saleInfo: "新刊 300 元", pen: "北風" });

  // The other claim is still pending; its draft must not reach the owner's page.
  assert.equal((await save(rival, NORTH, { saleInfo: "搶先" })).status, 200);
  assert.equal((await published(NORTH)).saleInfo, "新刊 300 元");
  assert.equal((await read(owner, NORTH)).fields.saleInfo, "新刊 300 元");
  const conflict = await api.call("POST", "/api/admin/claims", { cookie: admin, body: { claimId: rivalClaim, decision: "approve" } });
  assert.equal(conflict.status, 409);
  assert.equal((await published(NORTH)).saleInfo, "新刊 300 元", "an approval that failed publishes nothing");
});

test("pictures, visibility and deletion wait for the approval", async () => {
  await claim(owner, SOUTH);
  const form = pictureForm();
  form.set("preview", new File([new Uint8Array([0xff, 0xd8, 0xff, 1])], "a.jpg", { type: "image/jpeg" }));
  for (const [method, path, body] of [
    ["POST", "thumbnail", form], ["POST", "catalog-image", form], ["GET", "thumbnail"],
    ["POST", "visibility", { hidden: true }], ["DELETE", "overrides", { confirm: SOUTH }],
  ]) assert.equal((await api.call(method, `/api/circle/${SOUTH}/${path}`, { cookie: owner, body })).status, 403, `${method} ${path}`);
  assert.deepEqual((await api.thumbnails.list()).objects, []);

  const picture = "https://media.example.test/events/sample/circles/c-900001/a.jpg";
  for (const fields of [
    { thumbnail: { url: picture, sourceUrl: "", provider: "" } },
    { catalogImages: [{ url: picture, previewUrl: picture, width: 10, height: 10 }] },
  ]) assert.equal((await save(owner, SOUTH, fields)).status, 400, Object.keys(fields)[0]);
  assert.deepEqual((await read(owner, SOUTH)).fields, {});
});

test("a refused claim publishes nothing, and claiming again keeps what was written", async () => {
  const mine = await api.call("GET", "/api/claims", { cookie: owner });
  const first = (await mine.json()).claims.find((item) => item.circleId === SOUTH).id;
  assert.equal((await save(owner, SOUTH, { saleInfo: "補件前寫的" })).status, 200);
  await decide(first, "reject");
  assert.equal(await published(SOUTH), undefined);
  assert.equal((await save(owner, SOUTH, { saleInfo: "婉拒後" })).status, 403);

  const again = await claim(owner, SOUTH);
  assert.equal((await read(owner, SOUTH)).fields.saleInfo, "補件前寫的");
  assert.equal((await api.call("DELETE", `/api/claims/${again}`, { cookie: owner, body: {} })).status, 200);
  assert.equal((await save(owner, SOUTH, { saleInfo: "撤回後" })).status, 403);
  assert.equal(await published(SOUTH), undefined);
});

test("a new claimant neither sees nor changes what the previous owner left until it is approved", async () => {
  const event = "sample-two";
  const previous = await claim(owner, OTHER_EVENT_CIRCLE, event);
  await decide(previous, "approve", event);
  const picture = await (await api.call("POST", at(`/api/circle/${OTHER_EVENT_CIRCLE}/thumbnail`, event), { cookie: owner, body: pictureForm() })).json();
  const before = { saleInfo: "前任內容", thumbnail: picture.thumbnail };
  const kept = await api.call("PUT", at(`/api/circle/${OTHER_EVENT_CIRCLE}/overrides`, event), { cookie: owner, body: { fields: before, hostedThumbnailKey: picture.uploadKey } });
  assert.equal(kept.status, 200, await kept.clone().text());
  await decide(previous, "revoke", event);

  const next = await claim(rival, OTHER_EVENT_CIRCLE, event);
  assert.deepEqual((await read(rival, OTHER_EVENT_CIRCLE, event)).fields, {});
  assert.equal((await save(rival, OTHER_EVENT_CIRCLE, { saleInfo: "現任內容" }, event)).status, 200);
  const stored = () => api.database.prepare("SELECT fields_json FROM circle_overrides WHERE event_id = ? AND circle_id = ?")
    .bind(event, OTHER_EVENT_CIRCLE).first("fields_json");
  assert.deepEqual(JSON.parse(await stored()), before);
  assert.ok(await api.thumbnails.head(picture.uploadKey));
  // Uploading opens with the approval, so what the clean-up removes is settled before it.
  const seen = [];
  api.env.THUMBNAILS = new Proxy(api.thumbnails, { get(target, key) {
    if (key !== "list") return typeof target[key] === "function" ? target[key].bind(target) : target[key];
    return async (...options) => {
      seen.push(await api.database.prepare("SELECT status FROM circle_claims WHERE id = ?").bind(next).first("status"));
      return target.list(...options);
    };
  } });
  await decide(next, "approve", event);
  api.env.THUMBNAILS = api.thumbnails;
  assert.deepEqual(seen, ["pending"], "a picture the new owner adds right after the approval is never among them");
  assert.deepEqual(await published(OTHER_EVENT_CIRCLE, event), { saleInfo: "現任內容" }, "exactly what the new owner wrote, with nothing of the previous one");
  assert.equal(await api.thumbnails.head(picture.uploadKey), null, "a picture the page no longer shows is not left at its public address");
});

test("deleting the account erases what was written for a claim that was refused", async () => {
  const email = "second@example.test";
  const second = await api.signIn(email);
  const refused = await claim(second, SOUTH);
  assert.equal((await save(second, SOUTH, { saleInfo: "只有我看得到" })).status, 200);
  await decide(refused, "reject");
  assert.equal((await api.call("DELETE", "/api/account", { cookie: second, body: { confirm: email } })).status, 200);
  const kept = await api.database.prepare("SELECT * FROM circle_claims WHERE id = ?").bind(refused).first();
  assert.equal(kept.status, "rejected", "the decision stays on record");
  assert.doesNotMatch(JSON.stringify(kept), /只有我看得到/);
});

test("a claim that verifies itself with a code publishes too", async () => {
  const claimId = await claim(stranger, SOUTH);
  assert.equal((await save(stranger, SOUTH, { saleInfo: "驗證碼認領" })).status, 200);
  const code = "sample-23456789BC";
  const { sha256Hex } = await api.load("/app/portal-crypto.ts");
  await api.database.prepare("UPDATE circle_claims SET target_url = 'https://circle.example/', challenge_token_hash = ?, challenge_expires_at = ? WHERE id = ?")
    .bind(await sha256Hex(code), Date.now() + 60_000, claimId).run();
  globalThis.fetch = async (input, init) => String(input).startsWith("https://circle.example/") ? new Response(`<p>${code}</p>`) : apiFetch(input, init);
  const leftover = `events/sample/circles/${SOUTH}/${"a".repeat(64)}.png`;
  await api.thumbnails.put(leftover, "previous owner's");
  const verified = await api.call("POST", `/api/claims/${claimId}/challenge`, { cookie: stranger, body: {} });
  globalThis.fetch = apiFetch;
  assert.deepEqual(await verified.json(), { verified: true });
  assert.equal((await published(SOUTH)).saleInfo, "驗證碼認領");
  assert.equal(await api.thumbnails.head(leftover), null);
});

test("content published from a claim that was refused once leaves no copy behind when it is deleted", async () => {
  const current = await api.database.prepare("SELECT id FROM circle_claims WHERE event_id = 'sample' AND circle_id = ? AND status = 'verified'").bind(SOUTH).first("id");
  await decide(current, "revoke");
  const member = await api.signIn("member@example.test");
  const refused = await claim(member, SOUTH);
  assert.equal((await save(member, SOUTH, { saleInfo: "補件兩次的內容" })).status, 200);
  await decide(refused, "reject");
  await decide(await claim(member, SOUTH), "approve");
  assert.deepEqual(await published(SOUTH), { saleInfo: "補件兩次的內容" });

  assert.equal((await api.call("DELETE", `/api/circle/${SOUTH}/overrides`, { cookie: member, body: { confirm: SOUTH } })).status, 200);
  const claims = await api.database.prepare("SELECT * FROM circle_claims").all();
  assert.doesNotMatch(JSON.stringify(claims.results), /補件兩次的內容/);
});
