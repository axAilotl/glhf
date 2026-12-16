// Exercise the real index, owner controls and per-post storage on an isolated
// local Worker. This creates a full page of listings, so use local Wrangler.
import assert from "node:assert/strict";
import { startRun, makeEvent, playEvent } from "./run.js";
import { newCapture, appendCapture } from "./tape.js";
import { normalizeMap } from "./shared-map.js";
import { makeArena } from "./arenas.js";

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

// Social crawlers read the initial HTML and request the image separately,
// without a browser, a session or the owner's credentials.
async function socialCard(path, title, description) {
  const url = new URL(path, root);
  const page = await fetch(url);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.doesNotMatch(html, /(?:Brief|Dialogue) stays off the card/);
  const tags = Object.fromEntries(
    Array.from(
      html.matchAll(
        /<meta\s+(?:name|property)="([^"]+)"\s+content="([^"]*)"/gi,
      ),
      ([, key, value]) => [key, value],
    ),
  );
  assert.equal(tags["og:url"], url.href);
  assert.equal(tags["twitter:card"], "summary_large_image");
  assert.match(tags["og:image"], /^https?:\/\//);
  assert.equal(tags["twitter:image"], tags["og:image"]);
  for (const key of ["og", "twitter"]) {
    assert.match(tags[key + ":title"], title);
    assert.match(tags[key + ":description"], description);
  }
  const image = new URL(tags["og:image"].replaceAll("&amp;", "&"));
  assert.equal(image.origin, root.origin);
  for (const method of ["HEAD", "GET"]) {
    const response = await fetch(image, { method, redirect: "error" });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/png");
    const png = Buffer.from(await response.arrayBuffer());
    if (method === "HEAD") assert.equal(png.length, 0);
    else {
      assert.equal(png.toString("hex", 0, 8), "89504e470d0a1a0a");
      assert.equal(png.readUInt32BE(16), 1200);
      assert.equal(png.readUInt32BE(20), 630);
    }
  }
  return image;
}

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
  const title = 'Lift "A" & <B>';
  const clip = await publish("replay", tape, title, true, 1);
  const replay = (await feed("replay")).items[0];
  assert.deepEqual(replay, {
    kind: "replay",
    id: clip.id,
    title: prefix + " " + title,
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
  const path = "/replay/" + clip.id + "?at=1";
  const image = await socialCard(
    path,
    /Lift &quot;A&quot; &amp; &lt;B&gt;/,
    /Cubicle Farm/,
  );
  await remove(clip);
  const revoked = await fetch(new URL(path, root));
  assert.equal(revoked.status, 404);
  assert.doesNotMatch(await revoked.text(), /og:image|twitter:image/);
  assert.equal((await fetch(image)).status, 404);
  assert.equal((await feed("replay")).items.length, 0);
  await request(clip.path, "GET", undefined, {}, 404);
  console.log(
    "Replay metadata, selected action, isolated feeds and revocation passed.",
  );

  const arena = { ...makeArena(), title: 'North & "South"' };
  const unlisted = await publish("map", arena, "Overtime");
  await socialCard(
    "/map/" + unlisted.id,
    /Overtime/,
    /North &amp; &quot;South&quot;/,
  );
  console.log("Replay and map social cards served full-size PNG images.");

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
