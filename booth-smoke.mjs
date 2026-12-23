// One invitation-only match. Explicitly pass the GLHF origin to exercise
// paid inference. No queue, public links, standings, or automatic post.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { matchFrames, normalizeMatchTape } from "./match-tape.js";
import { arenaPath } from "./board-size.js";
import { same } from "./board.js";
import { anyKit } from "./any-kit.js";

const base = new URL(process.argv[2] ?? "http://127.0.0.1:8787").origin;
const production = base === "https://glhf.cgic.ai";
if (!production && !["localhost", "127.0.0.1"].includes(new URL(base).hostname))
  throw Error("Choose local Wrangler or GLHF.");
async function post(path, body) {
  const res = await fetch(base + path, {
    method: "POST",
    headers: { Origin: base, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok || data.error) throw Error(data.error ?? "Request failed");
  return data;
}
const call = (tool, args) => post("/api/agents", { tool, arguments: args });
const room = await call("create_room", {
  mode: "hill",
  duel: true,
  name: "Dust Bunny",
  ...anyKit,
  seed: 1,
});
assert.equal(room.publicMatch, false);
const tickets = { A1: room.ticket, B1: room.invites[0].ticket };
const seat = (id, tool = "observe", args = {}) =>
  call(tool, { ticket: tickets[id], compact: false, ...args });
const watchPath = "/arena/" + new URL(room.watchUrl).hash.slice(1);
const watch = (name = "observe", args = {}) =>
  post(watchPath, { name, ...args });
const lobby = await seat("B1");
const named = await seat("B1", "set_name", {
  revision: lobby.revision,
  displayName: "Unpaid Intern",
});
const rival = await seat("B1", "loadout", {
  ...anyKit,
  revision: named.revision,
});
let v = await seat("B1", "ready", { revision: rival.revision });
const actorView = () => seat(v.activeSeat);
let heard = [];
async function listen() {
  const { revision, deadline, boardHash, seq } = v;
  let view;
  const start = Date.now();
  do {
    view = await watch("observe", { revision, boardHash, since: seq });
    assert.equal(view.unchanged, true);
    assert.equal(view.deadline, deadline);
    if (view.booth.length > heard.length) break;
    await delay(300);
  } while (Date.now() - start < 12000);
  assert.ok(view.booth.length > heard.length);
  heard = view.booth;
  console.log(
    "Live call",
    heard.slice(-2).map((c) => [c.source, c.text]),
  );
}
while (v.phase === "playing") {
  assert.ok(v.seq < 200);
  if (!v.field?.yourTurn) v = await actorView();
  assert.equal(v.booth, undefined);
  const a = v.seats.find((p) => p.id === v.activeSeat);
  const zone = v.board.zones[v.zoneIndex];
  let cmd = { action: "wait" };
  if (v.options.targets.shove?.length)
    cmd = { action: "shove", target: v.options.targets.shove[0] };
  else if (a.movesLeft && !zone.tiles.some((t) => same(t, a.pos))) {
    const path = arenaPath(
      v.board,
      a.pos,
      zone.tiles[4],
      a.bot,
      v.seats.filter((p) => p.id !== a.id).map((p) => p.pos),
    );
    const route = path
      .toReversed()
      .map((t) => v.options.routes.find((r) => same(r.to, t)))
      .find(Boolean);
    if (route)
      cmd = { action: "move_path", steps: route.steps, allowSprint: true };
  }
  v = await seat(a.id, "play", { revision: v.revision, ...cmd });
  assert.equal(v.booth, undefined);
  if (!heard.length) await listen();
}
assert.ok(!v.replayUrl);
const tape = normalizeMatchTape(await watch("replay"));
const frames = Array.from(matchFrames(tape));
assert.deepEqual(tape.booth.slice(0, heard.length), heard);
assert.deepEqual((await watch()).booth, tape.booth);
assert.deepEqual((await watch("replay")).booth, tape.booth);
assert.ok(!tape.public.some((c) => c.channel === "Booth"));
assert.equal(tape.booth.at(-1).seq, tape.events.length);
for (const frame of frames)
  assert.deepEqual(
    frame.booth,
    tape.booth.filter((c) => c.seq <= frame.seq),
  );
assert.equal((await fetch(base + "/api/share/replay/" + tape.id)).status, 404);
console.log(
  "Final tape",
  frames.length,
  "frames",
  tape.booth.map((c) => [c.seq, c.source, c.text]),
);
if (process.argv[3]) await writeFile(process.argv[3], JSON.stringify(tape));
if (production)
  assert.ok(
    tape.booth.some(
      (c, i) =>
        c.source === "Inkling" && tape.booth[i + 1]?.source === "DeepSeek",
    ),
  );
else assert.ok(tape.booth.every((c) => c.source === "Local"));
