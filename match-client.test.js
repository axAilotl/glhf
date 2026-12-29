// The page side of a match, against a real room held in memory. Only the board
// on screen and the page around it are stand-ins.
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { makeArena } from "./arenas.js";
import { buildRoomPayload } from "./compact-view.js";
import { lobbyState, seatRequest, seatView } from "./match-room.js";
import { matchTape } from "./match-tape.js";

const page = (globalThis.page = { toasts: [], refusals: [] });
const stubs = {
  "/ui.js": `export const toast = (t) => page.toasts.push(t),
    refusal = (t) => page.refusals.push(t), icon = () => "<svg></svg>",
    safe = (x) => String(x ?? "").replaceAll("<", "&lt;"), modal = {},
    show = () => {}, $ = () => null;`,
  "/navigation.js": "export const keepGameOpen = (on) => (page.kept = on);",
  "/mixer.js": `export const music = (on) => (page.music = on),
    sound = () => {};`,
  "/match-screen.js": `export const closeMatch = () => (page.match = null),
    renderMatch = (state, api) => (page.match = { state, api });`,
};
registerHooks({
  load(url, context, next) {
    if (url.includes("node_modules")) return next(url, context);
    const name = Object.keys(stubs).find((s) => url.endsWith(s));
    return name || url.endsWith(".css")
      ? { format: "module", source: stubs[name] ?? "", shortCircuit: true }
      : next(url, context);
  },
});
globalThis.document = { hidden: false, addEventListener() {} };
const { createMatchClient } = await import("./match-client.js");
const { endControls, extraControls, titleBar, turnClock } =
  await import("./match-hud.js");

// A duel with both seats ready, and the reply POST /arena would give its host.
function duel() {
  const room = lobbyState({
    board: makeArena({ mode: "hill", size: "compact", seed: 4 }),
    teamSize: 1,
    hostSeat: "A1",
    opener: "A",
    controls: { A1: "Human", B1: "Human" },
  });
  const local = { room, rows: [], sent: [], untimed: false };
  local.play = async (id, name, args) => {
    const who = id === "A1" ? "host" : id;
    const result = await seatRequest(local.room, who, false, name, {
      revision: local.room.revision,
      ...args,
    });
    if (result.initial) local.rows = [{ delta: result.initial }];
    local.rows.push(...(result.deltas ?? []));
    return result;
  };
  local.request = async ({ name, ...args }) => {
    if (local.fail) return local.fail();
    local.sent.push({ name, ...args });
    if (name === "replay") return matchTape(local.room, local.rows);
    let result, error;
    try {
      if (name !== "observe") result = await local.play("A1", name, args);
    } catch (e) {
      error = e.message;
    }
    const { payload } = await buildRoomPayload({
      ...{ r: local.room, who: "host", mcp: false, name, args },
      ...{ result, error, seatView },
      listFrames: async (after) =>
        local.rows.filter((row) => row.event?.seq > after),
    });
    return local.untimed ? { ...payload, deadline: null } : payload;
  };
  return local;
}
function connect(local, extra = {}) {
  const kept = [];
  const client = createMatchClient({
    request: local.request,
    connected: () => !local.gone,
    lost: (e) => (local.lost = e.message),
    header() {},
    lobby: (s) => (page.lobby = s),
    exit() {},
    exitLabel: "Back to setup",
    films: {
      keep: (tape) => kept.push(tape),
      save() {},
      watch: (tape, done) => (page.closeReplay = done),
      share() {},
    },
    ...extra,
  });
  return { client, kept };
}
async function launched(extra) {
  const local = duel();
  for (const id of ["A1", "B1"]) {
    await local.play(id, "ready");
  }
  const made = connect(local, extra);
  await made.client.poll();
  assert.equal(page.lobby.phase, "lobby");
  assert.equal(await made.client.update("launch"), true);
  return { local, ...made };
}
const settled = () => new Promise((done) => setTimeout(done, 20));

test("the page follows a room by its cursor and plays every frame once", async () => {
  const { local, client } = await launched();
  assert.equal(page.match.state.phase, "playing");
  assert.ok(page.kept && page.music);
  const walk = client.state.options.routes.find((r) => r.steps.length > 1);
  assert.ok(
    await page.match.api.play({
      ...{ action: "move_path", steps: walk.steps },
      allowSprint: !!walk.sprint,
    }),
  );
  assert.deepEqual(
    page.match.api.frames.map((f) => f.seq),
    walk.steps.map((_, i) => i + 1),
  );
  await page.match.api.play({ action: "wait" });
  await local.play("B1", "play", { action: "wait" });
  const { seq, revision, runId } = client.state;
  await client.poll();
  const asked = local.sent.at(-1);
  assert.deepEqual(
    [asked.name, asked.since, asked.revision, asked.runId, asked.boardHash],
    ["observe", seq, revision, runId, client.state.board.hash],
  );
  assert.deepEqual(
    page.match.api.frames.map((f) => f.lastEvent.seat),
    ["B1"],
  );
  assert.equal(client.state.seq, local.room.seq);
  assert.deepEqual(
    client.state.seats.map((a) => a.pos),
    local.room.state.seats.map((a) => a.pos),
  );
  const shown = page.match;
  await client.poll();
  assert.equal(page.match, shown);
});

test("a refused play says why, and one change runs at a time", async () => {
  const { client } = await launched();
  page.refusals.length = 0;
  assert.equal(await client.update("play", { action: "nonsense" }), false);
  assert.equal(page.refusals.length, 1);
  const first = client.update("play", { action: "wait" });
  assert.equal(await client.update("play", { action: "wait" }), false);
  assert.equal(await first, true);
  assert.equal(page.refusals.length, 1);
});

test("a room put back to an earlier turn replaces the match, its chat and its film", async () => {
  const { local, client } = await launched();
  const before = structuredClone({ room: local.room, rows: local.rows });
  await client.update("say", { channel: "All", text: "Taken back" });
  await client.update("play", { action: "wait" });
  assert.equal(client.state.comms.length, 1);
  await page.match.api.download();
  await settled();
  const films = () => local.sent.filter((b) => b.name === "replay").length;
  assert.equal(films(), 1);
  const { revision } = client.state;
  // An older reply is late news.
  await client.act(async () => ({ ...client.state, revision: 1, seq: 0 }));
  assert.equal(client.state.revision, revision);
  const undo = () => {
    Object.assign(local, structuredClone(before));
    local.room.revision = revision + 1;
    local.room.runId = "f".repeat(32);
    return local.request({ name: "observe" });
  };
  assert.equal(await client.act(undo), true);
  assert.equal(client.state.seq, 0);
  assert.equal(client.state.activeSeat, "A1");
  assert.deepEqual(client.state.comms, []);
  assert.deepEqual(page.match.api.frames, []);
  await page.match.api.download();
  await settled();
  assert.equal(films(), 2);
});

test("a finished match is kept once, by whoever runs the page", async () => {
  const { local, client, kept } = await launched({ rematch() {} });
  assert.ok(page.match.api.rematch);
  while (local.room.state.phase === "playing")
    await local.play(local.room.state.activeSeat, "play", { action: "wait" });
  await client.poll();
  await settled();
  client.render();
  await settled();
  assert.equal(client.state.phase, "ended");
  assert.equal(kept.length, 1);
  assert.equal(kept[0].events.length, local.room.seq);
  assert.ok(page.match.api.share);
  // The room is left alone while its recording plays.
  page.match.api.watch();
  await settled();
  const asked = local.sent.length;
  await client.poll();
  assert.equal(await client.update("rematch"), false);
  assert.equal(local.sent.length, asked);
  page.closeReplay();
  await client.poll();
  assert.equal(local.sent.length, asked + 1);
});

test("a page without sharing or a rematch offers neither and can add controls", async () => {
  let pressed = 0;
  const { client } = await launched({
    films: { keep() {}, save() {}, watch() {} },
    tools: (s) => [
      { text: "Restart", run: () => pressed++ },
      { text: "Undo", run() {}, disabled: !s.seq },
    ],
  });
  const { api } = page.match;
  assert.ok(!api.share && !api.rematch);
  assert.equal(api.exitLabel, "Back to setup");
  api.tools[0].run();
  assert.equal(pressed, 1);
  const bar = endControls(api);
  assert.match(bar, /data-extra="0" >.*Restart/);
  assert.match(bar, /data-extra="1" disabled>.*Undo/);
  assert.doesNotMatch(bar, /Share|Rematch/);
  assert.equal(extraControls(), "");
  await client.update("play", { action: "wait" });
  assert.equal(page.match.api.tools[1].disabled, false);
});

test("a room that is gone is reported and not asked again", async () => {
  const { local, client } = await launched();
  let asked = 0;
  const fails = (text) => async () => {
    asked++;
    throw Error(text);
  };
  const lost = [];
  const { client: late } = connect({
    request: fails("This invitation has expired."),
    get gone() {
      return lost.length > 0;
    },
    set lost(text) {
      lost.push(text);
    },
  });
  await late.poll();
  await late.poll();
  assert.deepEqual([asked, lost], [1, ["This invitation has expired."]]);
  // A match on screen outlives a bad connection.
  local.fail = fails("Failed to fetch");
  await client.poll();
  assert.equal(asked, 2);
  assert.equal(local.lost, undefined);
});

test("a turn with a deadline counts down on this page's clock", async () => {
  const { local, client } = await launched();
  const left = client.state.deadline - Date.now();
  assert.ok(left > 15_000 && left <= 20_000);
  const { deadline } = client.state;
  await client.update("say", { channel: "All", text: "Hi" });
  assert.equal(client.state.deadline, deadline);
  const s = { ...client.state, deadline: 100_000 };
  assert.deepEqual(turnClock(s, 82_000), { text: "18s", urgent: false });
  assert.deepEqual(turnClock(s, 95_500), { text: "Grace 05s", urgent: true });
  assert.deepEqual(turnClock(s, 101_000), { text: "00s", urgent: true });
  assert.match(titleBar(client.state), /id="match-time"/);
  assert.ok(local.room.deadline);
});

test("a room in the page waits for the board and rests on the player's turn", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const { local, client } = await launched({ local: true });
  const asked = () => local.sent.length;
  const before = asked();
  await client.poll();
  assert.equal(asked(), before);
  await client.update("play", { action: "wait" });
  assert.equal(client.state.activeSeat, "B1");
  // The board still shows the player's own play.
  const shown = asked();
  await client.poll();
  assert.equal(asked(), shown);
  now = 5000;
  await client.poll();
  assert.equal(asked(), shown + 1);
});

test("a match without a deadline says No limit", async () => {
  const { local, client } = await launched();
  local.untimed = true;
  await client.update("play", { action: "wait" });
  assert.equal(client.state.phase, "playing");
  assert.equal(client.state.deadline, null);
  assert.deepEqual(turnClock(client.state, Date.now()), {
    text: "No limit",
    urgent: false,
  });
});
