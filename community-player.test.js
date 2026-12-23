// The page around a public recording, up to the moment the player takes over.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { gunzipSync } from "node:zlib";

const edges = {
  "navigation.js": `export const daily = false, returnToPreviousPage = () => {};`,
  "mixer.js": `export const installMixer = () => {};`,
  "reaction.js": `export const likeButton = () => {};`,
  "match-replay.js": `export const watchMatch = () => lab.open();`,
  "ui.js": `export const modal = { addEventListener() {} }, show = () => {},
    $ = () => ({ before() {} });`,
};
registerHooks({
  load(url, context, next) {
    const source = edges[url.split("/").at(-1)];
    return source === undefined
      ? next(url, context)
      : { format: "module", source, shortCircuit: true };
  },
});
const fixture = new URL("fixtures/pre-3v3.json.gz", import.meta.url);
const { tape } = JSON.parse(gunzipSync(readFileSync(fixture))).ctf;

let visits = 0;
async function titleOf(item, search = "") {
  globalThis.location = {
    ...{ search, origin: "http://localhost" },
    pathname: "/replay/" + tape.id,
  };
  globalThis.document = { createElement: () => ({}) };
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => structuredClone({ data: tape, ...item }),
  });
  const opened = new Promise((open) => (globalThis.lab = { open }));
  await import("./community-player.js?visit=" + ++visits);
  await opened;
  return document.title;
}

test("the page of an Arena replay doesn't name the winner before Play", async () => {
  const auto = { auto: true, title: "Quill vs Raven · A wins 2–1" };
  const title = await titleOf(auto);
  assert.match(title, / vs .+ · Return to Sender · /);
  assert.doesNotMatch(title, /wins|\d–\d/);
  // Whoever shares a replay by hand picks the title.
  assert.equal(
    await titleOf({ title: "Look at this" }),
    "Look at this · Community · GLHF",
  );
});
