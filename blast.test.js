import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { blastTiles, shell } from "./blast.js";
import { LAYERS, has, same } from "./board.js";
import { situation } from "./director.js";
import { fieldGuide } from "./field-guide.js";
import { kitDetails } from "./gear-facts.js";
import { step } from "./game.js";
import { matchOptions, playMatch } from "./match.js";
import { matchGear } from "./match-effects.js";
import { lobbyState, seatRequest } from "./match-room.js";
import {
  frameDelta,
  matchFrames,
  matchTape,
  normalizeMatchTape,
} from "./match-tape.js";
import { worldEffects } from "./match-world.js";
import { seed } from "./patrol.js";
import { makeEvent, playEvent, startRun } from "./run.js";
import { soloGear } from "./solo-effects.js";
import { appendCapture, frames, newCapture, normalizeTape } from "./tape.js";
import { readySeat } from "./any-kit.js";

const json = (x) => JSON.parse(JSON.stringify(x));
const impacts = (list) => list.filter((e) => e.kind === "impact");

function room(mode, stage) {
  const r = lobbyState({ hostSeat: null, generate: { mode }, opener: "A" });
  for (const { id } of r.state.seats) {
    seatRequest(r, id, false, "loadout", {
      revision: r.revision,
      bot: id[1] === "1" ? "Reboot" : "Faxwell",
      weapon: id[1] === "1" ? "Mortar" : "Glock",
      utility: "Bubble",
    });
    readySeat(r, id, false);
  }
  seatRequest(r, "host", false, "launch", { revision: r.revision });
  const s = r.state;
  // Teammates differ, but every count below starts from the same 7 HP.
  for (const a of s.seats) a.hp = a.maxHP = 7;
  const none = { walls: [], voids: [], crates: [], props: [] };
  s.board = { ...s.board, ...none };
  Object.assign(s, {
    crates: [],
    crateHP: [],
    pickups: [],
    repairs: [],
    boosts: [],
    ammoPacks: [],
  });
  for (const u of s.patrol) u.pos = null;
  stage(s, Object.fromEntries(s.seats.map((a) => [a.id, a])));
  return r;
}
const play = (s, action, target) =>
  playMatch(s, { action, ...(target && { target }) }).at(-1);
function land(s) {
  while (s.marks.length) s = play(s, "wait");
  return s;
}
const hp = (s) => Object.fromEntries(s.seats.map((a) => [a.id, a.hp]));

function solo(changes = {}, visitors = []) {
  const s = startRun({
    ...Object.fromEntries(LAYERS.map((k) => [k, []])),
    theme: "warehouse",
    layout: "Custom",
    floors: 2,
    ramps: [[10, 9]],
    liveAI: false,
    start: [3, 5],
    packageAt: [0, 0, 1],
    dock: [14, 0],
    bot: "Tread",
    weapon: "Mortar",
    utility: "Forklift",
    ...changes,
  });
  s.visitors = visitors;
  return seed(s);
}

test("a shell covers nine tiles on one floor and leaves out walls, gaps and the edge", () => {
  const board = { width: 20, height: 20, floors: 2, walls: [], voids: [] };
  const open = blastTiles(board, shell([5, 5, 1]));
  assert.equal(open.length, 9);
  assert.deepEqual(open[0], { at: [5, 5, 1], damage: 4 });
  assert.ok(open.slice(1).every((t) => t.damage === 2 && t.at[2] === 1));
  assert.equal(new Set(open.map((t) => String(t.at))).size, 9);
  assert.equal(blastTiles(board, shell([0, 0])).length, 4);
  const cut = { ...board, walls: [[4, 4]], voids: [[6, 5, 1]] };
  assert.equal(blastTiles(cut, shell([5, 5])).length, 8);
  assert.equal(blastTiles(cut, shell([5, 5, 1])).length, 8);
  assert.deepEqual(blastTiles(board, { at: [5, 5], remaining: 1 }), [
    { at: [5, 5], damage: 4 },
  ]);
});

test("4 in the middle and 2 around it hit friend, foe, shooter, shield and crates alike", () => {
  let s = room("hill", (s, { A1, A2, B1, B2 }) => {
    A1.pos = [5, 5];
    B1.pos = [6, 6];
    A2.pos = [7, 7];
    B2.pos = [6, 6, 1];
    Object.assign(A2, { shield: 9, shieldHP: 2 });
    s.crates = [
      [6, 5],
      [5, 7],
      [8, 6],
    ];
    s.crateHP = [2, 3, 1];
  }).state;
  s = play(s, "use", [6, 6]);
  assert.equal(s.round, 1);
  while (s.round === 1) s = play(s, "wait");
  assert.deepEqual(hp(s), { A1: 7, B1: 7, A2: 7, B2: 7 });
  assert.equal(s.marks[0].remaining, 1);
  s = land(s);
  assert.equal(s.round, 3);
  assert.deepEqual(hp(s), { A1: 5, B1: 3, A2: 7, B2: 7 });
  assert.deepEqual(s.lastEvent.shieldHits, [{ id: "A2", remaining: 0 }]);
  assert.deepEqual(s.crates, [
    [5, 7],
    [8, 6],
  ]);
  assert.deepEqual(s.crateHP, [1, 1]);
  assert.deepEqual(
    s.lastEvent.blasts[0].hits.map((h) => [h.id, h.damage]),
    [
      ["B1", 4],
      ["A1", 2],
      ["A2", 2],
    ],
  );
});

test("each shell hits once, separate shells add up", () => {
  const s = room("hill", (s, { A1, A2, B1, B2 }) => {
    A1.pos = [5, 5];
    B1.pos = [1, 1];
    A2.pos = [1, 9];
    B2.pos = [12, 9];
    s.marks = [shell([5, 5]), shell([6, 5]), shell([9, 5])];
    for (const m of s.marks) m.remaining = 1;
    s.lastEvent = { seat: "A1", action: "wait" };
  }).state;
  worldEffects(s);
  assert.deepEqual(hp(s), { A1: 1, B1: 7, A2: 7, B2: 7 });
  assert.equal(s.lastEvent.blasts.length, 3);
});

test("a passenger dropped by a disabled courier is not hit by the same shell", () => {
  const s = room("escort", (s, { A1, A2 }) => {
    const [w] = s.workers;
    for (const u of s.workers.slice(1)) u.pos = null;
    A1.pos = [5, 5];
    A1.hp = 4;
    A2.pos = [12, 9];
    A1.carry = { id: w.id, name: w.name, kind: "worker", hp: w.hp };
    w.pos = null;
    s.marks = [{ ...shell([5, 5]), remaining: 1 }];
    s.lastEvent = { seat: "A1", action: "wait" };
  }).state;
  const [w] = s.workers;
  const before = w.hp;
  worldEffects(s);
  assert.equal(s.seats[0].hp, 0);
  assert.ok(
    blastTiles(s.board, shell([5, 5])).some((t) => same(t.at, w.pos)),
    "lands inside the area",
  );
  assert.equal(w.hp, before);
  assert.deepEqual(
    s.lastEvent.blasts[0].hits.map((h) => h.id),
    ["A1"],
  );
});

test("seats read the area, the damage and the landing round as facts", () => {
  let s = room("hill", (s, { A1, A2, B1, B2 }) => {
    A1.pos = [5, 5];
    B1.pos = [8, 6];
    A2.pos = [1, 1];
    B2.pos = [1, 9];
    s.board.walls = [[9, 7]];
    s.crates = [[7, 7]];
    s.crateHP = [3];
  }).state;
  const { area, targets } = matchOptions(s);
  assert.ok(targets.use.length);
  assert.equal(area.use.offsets.length, 9);
  assert.deepEqual(area.use.offsets[0], { by: [0, 0], damage: 4 });
  assert.equal(area.use.landsAfterRound, 2);
  assert.equal(matchOptions(play(s, "swap")).area, undefined);
  s = play(s, "use", [8, 6]);
  for (const round of [1, 2]) {
    while (s.round < round) s = play(s, "wait");
    const me = s.seats.find((a) => a.id === s.activeSeat);
    const field = fieldGuide(s, me, matchOptions(s), {
      deadline: 0,
      revision: 1,
    });
    const [due] = field.hazards;
    assert.equal(due.landsAfterRound, 2);
    assert.deepEqual([due.damage, due.around.damage], [4, 2]);
    assert.deepEqual(due.tiles, [[8, 6]]);
    assert.equal(due.around.tiles.length, 7);
    const rows = field.L0.split("\n").map((row) => row.slice(7, 10));
    // B1 stands in the middle, the crate and the wall keep their symbols.
    assert.equal(rows[5], "mmm");
    assert.match(rows[6], /^m[X+@]m$/);
    assert.equal(rows[7], "%m#");
  }
  s = land(s);
  assert.equal(s.round, 3);
  assert.match(kitDetails("Mortar"), /4 damage.*2 on each of the eight/);
});

test("the picture shows exactly the units a shell hit, live and in a recording", () => {
  const r = room("escort", (s, { A1, A2 }) => {
    for (const u of s.workers) u.pos = null;
    s.workers[0].pos = [9, 5];
    A1.pos = [5, 5];
    A2.pos = [11, 5];
    // It walks up and shoves A2 towards the area every round.
    Object.assign(s.patrol[0], { pos: [13, 5], tier: 3 });
  });
  const live = [r.state],
    entries = [{ delta: frameDelta(null, r.state) }];
  const go = (action, target) => {
    entries.push(
      ...seatRequest(r, r.state.activeSeat, false, "play", {
        action,
        target,
        revision: r.revision,
      }).deltas,
    );
    live.push(r.state);
  };
  go("use", [8, 5]);
  while (r.state.marks.length) go("wait");
  const list = impacts(matchGear(live.at(-2), live.at(-1)));
  assert.equal(list.length, 1);
  assert.equal(list[0].tiles.length, 9);
  assert.deepEqual(
    list[0].hits.map((h) => h.id),
    ["W1"],
  );
  // A2 was shoved into the area in the same step, so its loss is a bump.
  const A2 = r.state.seats.find((a) => a.id === "A2");
  assert.ok(has(list[0].tiles, A2.pos));
  assert.ok(
    matchGear(live.at(-2), live.at(-1)).some(
      (e) => e.kind === "bump" && e.id === "A2",
    ),
  );
  while (r.state.phase === "playing") go("wait");
  const taped = normalizeMatchTape(json(matchTape(r, entries)));
  const shown = [...matchFrames(taped)];
  const seen = shown
    .slice(1)
    .flatMap((s, i) => impacts(matchGear(shown[i], s)));
  assert.deepEqual(seen, list);
  assert.ok(shown.some((s) => s.marks.some((m) => m.splash === 2)));
});

test("solo: the same area hits courier, worker, picketer and crate, and the capture agrees", () => {
  let s = solo({ workers: [[4, 4]], crates: [[4, 6]] }, [[5, 5]]);
  s.patrol[0].stun = 2;
  const tape = newCapture(s),
    live = [s];
  const go = (action, target) => {
    const args = { action, ...(target && { target }) };
    s = playEvent(s, makeEvent(s, "play", args, "Human"));
    appendCapture(tape, s);
    live.push(s);
  };
  const before = s;
  go("use", [4, 5]);
  go("wait");
  assert.equal(s.integrity, before.integrity);
  go("wait");
  assert.equal(s.integrity, before.integrity - 2);
  assert.deepEqual(s.workerHP, [2]);
  assert.deepEqual(s.crateHP, [1]);
  assert.equal(s.cleared, 1);
  assert.equal(s.blasts.length, 9);
  const gear = (list) =>
    list.slice(1).map((next, i) => impacts(soloGear(list[i], next)));
  const effects = gear(live);
  assert.deepEqual(gear([...frames(normalizeTape(json(tape)))]), effects);
  assert.deepEqual(
    effects
      .at(-1)[0]
      .hits.map((h) => h.id)
      .sort(),
    ["P0", "me", "worker4,4"],
  );
});

test("solo: a live picket order sees the whole area and when it lands", () => {
  let s = solo({ liveAI: true }, [[9, 5]]);
  s = step(s, "use", [6, 5]);
  const { report } = situation({ ...s, lastOrder: null }, "use");
  assert.equal(report.countdown[0].tiles.length, 9);
  assert.equal(report.countdown[0].landsAfterRound, s.turn + 1);
});

test("recordings from before the area replay the single tile they recorded", () => {
  const old = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL("fixtures/pre-mortar-blast.json.gz", import.meta.url),
      ),
    ),
  );
  // Both were played with a unit and a crate standing beside the mark.
  const match = [...matchFrames(normalizeMatchTape(old.match))];
  const hits = match
    .slice(1)
    .flatMap((s, i) => impacts(matchGear(match[i], s)));
  assert.equal(hits.length, 1);
  assert.equal(hits[0].tiles, undefined);
  assert.deepEqual(hits[0].at, [8, 5]);
  assert.deepEqual(
    hits[0].hits.map((h) => h.id),
    ["B1"],
  );
  const shots = [...frames(normalizeTape(old.solo))];
  const solos = shots
    .slice(1)
    .flatMap((s, i) => impacts(soloGear(shots[i], s)));
  assert.deepEqual(solos, [{ kind: "impact", wait: 40, at: [4, 5], hits: [] }]);
  for (const s of [...match, ...shots])
    for (const m of s.marks)
      assert.equal(blastTiles(s.board ?? s, m).length, 1);
});
