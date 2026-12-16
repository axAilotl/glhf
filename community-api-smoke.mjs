// Exercise the real index, owner controls and per-post storage on an isolated
// local Worker. This creates a full page of listings, so use local Wrangler.
import assert from "node:assert/strict";
import { startRun, makeEvent, playEvent } from "./run.js";
import { newCapture, appendCapture } from "./tape.js";
import { normalizeMap } from "./shared-map.js";

const root = new URL(process.argv[2] || "http://127.0.0.1:8787");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(root.hostname));
const prefix = crypto.randomUUID().slice(0, 8);
const links = new Map();

async function request(path, method = "GET", body, headers = {}, status = 200) {
  const response = await fetch(new URL(path, root), {
    method,
    body: JSON.stringify(body),
    headers: {
      Origin: root.origin,
      "Content-Type": "application/json",
      ...headers,
    },
  });
  assert.equal(response.status, status, method + " " + path);
  return response.json();
}
async function publish(kind, data, title, listed, step) {
  const link = await request(
    "/api/share/" + kind,
    "POST",
    {
      title: prefix + " " + title,
      data,
      listed,
      step,
    },
    {},
    201,
  );
  link.path = "/api/share/" + kind + "/" + link.id;
  links.set(link.id, link);
  return link;
}
const owner = (post) => ({ "X-GLHF-Owner": post.owner });
const change = (post, listed) =>
  request(post.path, "PATCH", { listed }, owner(post));
async function remove(post) {
  await request(post.path, "DELETE", undefined, owner(post));
  links.delete(post.id);
}
function feed(kind, options = {}) {
  const search = new URLSearchParams({ kind, q: prefix, ...options });
  return request("/api/community?" + search);
}
const reaction = { "X-GLHF-Reaction": crypto.randomUUID().replaceAll("-", "") };
const like = (post) => request(post.path + "/like", "PUT", undefined, reaction);

try {
  for (const url of ["/community", "/community/"]) {
    const page = await fetch(new URL(url, root));
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<title>Community · GLHF<\/title>/);
  }
  const run = startRun({
    layout: "Cubicle Farm",
    count: 9,
    brief: "Brief stays off the card",
  });
  const map = normalizeMap(run);
  const privateMap = await publish("map", map, "Private");
  assert.equal(privateMap.listed, false);
  await like(privateMap);
  await request(privateMap.path, "PATCH", { listed: true }, {}, 404);
  await request(
    privateMap.path,
    "PATCH",
    { listed: "true" },
    owner(privateMap),
    400,
  );
  assert.deepEqual(await feed("map"), { items: [], next: null });
  assert.deepEqual((await request(privateMap.path)).data, map);
  assert.equal((await change(privateMap, true)).listed, true);
  const cards = (await feed("map")).items;
  assert.equal(cards.length, 1);
  assert.equal(cards[0].likes, 1);
  assert.deepEqual(cards[0].board, map);
  await change(privateMap, false);
  assert.equal((await feed("map")).items.length, 0);
  assert.deepEqual((await request(privateMap.path)).data, map);
  console.log(
    "Unlisted links, explicit consent, owner controls and private likes passed.",
  );

  const tape = newCapture(run);
  appendCapture(
    tape,
    playEvent(
      run,
      makeEvent(run, "say", { text: "Dialogue stays off the card" }, "Agent"),
    ),
  );
  const clip = await publish("replay", tape, "Lift tour", true, 1);
  const replay = (await feed("replay")).items[0];
  assert.deepEqual(replay, {
    kind: "replay",
    id: clip.id,
    title: prefix + " Lift tour",
    board: map,
    step: 1,
    bot: run.bot,
    goal: run.goal,
    layout: run.layout,
    actions: 1,
    created: replay.created,
    likes: 0,
  });
  assert.ok(Number.isSafeInteger(replay.created));
  assert.equal(
    (await request(clip.path)).data.events[0].text,
    "Dialogue stays off the card",
  );
  assert.equal((await feed("map")).items.length, 0);
  await remove(clip);
  assert.equal((await feed("replay")).items.length, 0);
  await request(clip.path, "GET", undefined, {}, 404);
  console.log(
    "Replay metadata, selected action, isolated feeds and revocation passed.",
  );

  const maps = [];
  for (let i = 0; i < 13; i++)
    maps.push(await publish("map", map, "Map " + i, true));
  const earliest = maps[0];
  const recent = await feed("map");
  assert.equal(recent.items.length, 12);
  assert.ok(recent.next);
  const last = await feed("map", { cursor: recent.next });
  assert.equal(last.next, null);
  assert.equal(last.items.length, 1);
  assert.equal(
    new Set([...recent.items, ...last.items].map((x) => x.id)).size,
    13,
  );
  assert.equal(
    (await feed("map", { q: prefix + " MAP 12" })).items[0].id,
    maps[12].id,
  );
  // Two simultaneous retries from one visitor still contribute one heart.
  await Promise.all([like(earliest), like(earliest)]);
  const top = await feed("map", { sort: "top" });
  assert.equal(top.items[0].id, earliest.id);
  assert.equal(top.items[0].likes, 1);
  assert.equal(
    (await feed("map", { sort: "top", cursor: top.next })).items.length,
    1,
  );
  await request(earliest.path + "/like", "DELETE", undefined, reaction);
  assert.ok(
    (await feed("map", { sort: "top" })).items.every((c) => c.likes === 0),
  );
  await request("/api/community?cursor=broken", "GET", undefined, {}, 400);
  console.log("Two-page browsing, search, likes and sorting passed.");
} finally {
  await Promise.all(Array.from(links.values(), remove));
}
assert.deepEqual(await feed("map"), { items: [], next: null });
