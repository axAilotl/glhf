import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { recordedResult } from "./publication.js";
import { context, storage } from "./test-worker.js";

const { Publication, routeShare } = await import("./share-worker.js");

const { ctf } = JSON.parse(
  gunzipSync(
    readFileSync(new URL("fixtures/pre-3v3.json.gz", import.meta.url)),
  ),
);
const id = "c".repeat(32);
const site = "http://glhf.test/replay/" + id;

// A match published before links kept the winner to themselves, behind the real
// request path.
async function oldLink() {
  const data = ctf.tape;
  const title = "Quill vs Raven · " + recordedResult(data);
  const db = storage();
  await db.put({
    ...{ auto: true, listed: true, step: 0 },
    preview: { title, arena: true, description: title },
    part0: new TextEncoder().encode(
      JSON.stringify({ kind: "replay", title, data, auto: true }),
    ),
  });
  const writes = [];
  const put = db.put;
  db.put = (...args) => (writes.push(args), put(...args));
  const post = new Publication(context(id, db), {});
  const env = {
    SHARES: { getByName: () => post },
    ASSETS: {
      fetch: async (at) =>
        new URL(at.url ?? at).pathname === "/"
          ? new Response("<head><title>GLHF</title></head>")
          : new Response(null, { status: 404 }),
    },
  };
  const open = (path) =>
    routeShare(new Request(site + path), env, new URL(site + path));
  return { open, title, writes };
}

test("a link from before is described again without the winner, once", async () => {
  const { open, title, writes } = await oldLink();
  assert.match(title, / · (Draw|[AB] wins) \d/);
  for (let i = 0; i < 2; i++) {
    const page = await (await open("")).text();
    assert.match(page, /"og:title" content="Quill vs Raven · GLHF replay"/);
    assert.ok(!page.includes(title));
  }
  assert.equal(writes.length, 1);
});

test("a card that was drawn with the winner on it is not served again", async (t) => {
  const { open } = await oldLink();
  const { caches } = globalThis;
  t.after(() => (globalThis.caches = caches));
  const old = new URL(site + "/card.png");
  old.pathname = "/_cards/v1" + old.pathname;
  const asked = [];
  globalThis.caches = {
    default: {
      async match(key) {
        asked.push(key);
        return key === old.href ? new Response("old card") : undefined;
      },
    },
  };
  // There is no typeface here, so drawing a new card stops at that.
  await assert.rejects(open("/card.png"), /Missing card assets/);
  assert.equal(asked.length, 1);
});
