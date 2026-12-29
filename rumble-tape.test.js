import test from "node:test";
import assert from "node:assert/strict";
import { makeArena, normalizeArena } from "./arenas.js";
import { bots, utilities, weapons } from "./catalog.js";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { matchFacts } from "./match-facts.js";
import {
  frameDelta,
  matchFrames,
  matchTape,
  normalizeMatchTape,
} from "./match-tape.js";
import { footprintFor, rosterFor, sidesOf } from "./roster.js";

const seatFields = [
  "redeploys",
  "place",
  "knockouts",
  "out",
  "slipped",
  "guard",
  "boost",
  "packUses",
  "walked",
];
const json = (value) => JSON.parse(JSON.stringify(value));
const player = (id, i) => ({
  id,
  team: id[0],
  bot: bots[i % bots.length],
  name: "Player " + id,
  weapon: weapons[i % weapons.length],
  utility: utilities[i % utilities.length],
  control: "Agent",
});
// Turns a list of match states into the tape a room would publish.
function record(states, opener) {
  const entries = states.map((s, i) => {
    if (!i) return { delta: frameDelta(null, s) };
    const { round, turnIndex } = states[i - 1];
    const event = { ...s.lastEvent, seq: i, round, turnIndex, remaining: 0 };
    return { delta: frameDelta(states[i - 1], s), event };
  });
  return matchTape(
    {
      state: states.at(-1),
      runId: "0".repeat(32),
      created: 0,
      brief: "",
      opener,
      comms: [
        { channel: "All", seat: "A1", round: 1, seq: 0, at: null, text: "Hi" },
      ],
    },
    entries,
  );
}

// Three made-up frames with every field that rumble and the new gear need.
function rumble(count = 12) {
  const ids = rosterFor("rumble", count);
  const teams = sidesOf("rumble", count);
  const last = ids.at(-1);
  const size = footprintFor("rumble", count);
  const start = {
    ...createMatch(
      makeArena({ mode: "rumble", size, seed: 4 }),
      ids.map(player),
    ),
    grease: [],
  };
  const event = { action: "wait", sprint: false, message: "Waited." };
  const played = {
    ...start,
    turnIndex: 2,
    activeSeat: ids[1],
    nextSeats: ids.slice(2),
    score: Object.fromEntries(teams.map((t, i) => [t, i])),
    grease: [{ at: [4, 4], owner: last, remaining: 2 }],
    lastEvent: { ...event, seat: ids[0] },
    seats: start.seats.map((a) =>
      a.id === last
        ? {
            ...a,
            redeploys: 2,
            knockouts: 1,
            slipped: 1,
            guard: 2,
            boost: 3,
            packUses: 4,
            walked: 1,
            cooldowns: { leap: 3 },
          }
        : a,
    ),
  };
  const ended = {
    ...played,
    phase: "ended",
    activeSeat: null,
    nextSeats: [],
    winner: teams.at(-1),
    reason: "Last robot standing.",
    grease: [],
    lastEvent: {
      ...event,
      seat: ids[1],
      disabled: ["A1", "DA1"],
      closed: ids.slice(0, -1),
    },
    seats: played.seats.map((a, i) => ({
      ...a,
      place: count - i,
      ...(a.id !== last && { out: true, redeploys: 0, hp: 0, pos: null }),
    })),
  };
  return [start, played, ended];
}

test("a 12-seat recording keeps every score letter, seat and new field", () => {
  const states = rumble();
  const tape = record(states, "L");
  const clean = normalizeMatchTape(json(tape));
  // Nothing was dropped on the way in, and a second pass changes nothing.
  assert.deepEqual(clean.deltas, json(tape.deltas));
  assert.deepEqual(normalizeMatchTape(json(clean)), clean);
  const frames = [...matchFrames(clean)];
  for (const [i, s] of states.entries()) {
    assert.deepEqual(frames[i].score, s.score);
    assert.deepEqual(Object.keys(frames[i].score), [..."ABCDEFGHIJKL"]);
    assert.deepEqual(frames[i].seats, json(s.seats));
    assert.deepEqual(frames[i].grease, s.grease);
  }
  assert.equal(frames[1].score.L, 11);
  assert.deepEqual(frames[1].seats[11].cooldowns, { leap: 3 });
  // Only what changed is stored.
  assert.deepEqual(Object.keys(clean.deltas[1].seats), ["11"]);
  assert.equal(frames.at(-1).winner, "L");
  assert.deepEqual(clean.events, json(tape.events));
  assert.equal(frames.at(-1).lastEvent.closed.length, 11);
});

test("two returns in one step and a slip by its own shot are recorded", () => {
  const board = makeArena({ mode: "rumble", size: "compact", seed: 4 });
  const s = structuredClone(
    createMatch(
      board,
      rosterFor("rumble", 4).map((id) => ({
        ...player(id, 0),
        utility: "Bubble",
        weapon: "Grease Gun",
      })),
    ),
  );
  // Neither is on the board. B1 has 1 HP to come back with, onto grease.
  for (const a of s.seats.slice(1, 3))
    Object.assign(a, { hp: 0, pos: null, redeploys: 3, knockouts: 1 });
  s.seats[1].maxHP = 1;
  s.grease = [{ at: board.returns.B[0][0], remaining: 2 }];
  const states = [s];
  const go = (cmd) =>
    states.push(...playMatch(states.at(-1), cmd, undefined, false, () => 1));
  go({ action: "wait" });
  assert.equal(states.at(-1).activeSeat, "C1");
  go({ action: "wait" });
  const [near] = matchOptions(states.at(-1)).targets.use.filter(
    ([x, y]) =>
      Math.max(
        Math.abs(x - states.at(-1).seats[3].pos[0]),
        Math.abs(y - states.at(-1).seats[3].pos[1]),
      ) === 1,
  );
  go({ action: "use", target: near });
  // Only a finished match is recorded.
  while (states.at(-1).phase === "playing") go({ action: "wait" });
  const { events } = normalizeMatchTape(json(record(states, "A")));
  assert.deepEqual([events[0].returned, events[0].respawn], [["B1"], "C1"]);
  assert.deepEqual(events[0].disabled, ["B1"]);
  assert.equal(events[2].stop, "damage");
  assert.deepEqual(
    events[2].slips.map(({ id }) => id),
    ["D1"],
  );
});

test("every rumble size records, and bad sides or values are refused", () => {
  for (const n of [2, 3, 7])
    assert.equal(
      [...matchFrames(normalizeMatchTape(json(record(rumble(n), "B"))))].at(-1)
        .seats.length,
      n,
    );
  const refused = (change, count = 12) => {
    const tape = json(record(rumble(count), "A"));
    change(tape);
    assert.throws(() => normalizeMatchTape(tape), /Invalid multiplayer/);
  };
  refused((t) => (t.initial.opener = "D"), 3);
  refused((t) => (t.deltas[2].winner = "D"), 3);
  refused((t) => delete t.deltas[1].score.L);
  refused((t) => (t.deltas[1].seats[12] = { hp: 1 }));
  refused((t) => (t.deltas[1].seats["011"] = { hp: 1 }));
  refused((t) => (t.deltas[1].grease = [{ at: [999, 1] }]));
  refused((t) => (t.events[1].closed = ["M1"]));
  refused((t) => (t.events[1].closed = []));
  refused((t) => (t.events[1].returned = ["A1"]));
  refused((t) =>
    Object.assign(t.events[1], { returned: ["M1"], respawn: "A1" }),
  );
  refused((t) => (t.deltas[1].zoneIndex = 0));
  for (const [key, value] of [
    ["place", 13],
    ["place", 0],
    ["redeploys", -1],
    ["knockouts", 1e4],
    ["out", 1],
    ["slipped", 99],
    ["guard", 99],
    ["boost", "3"],
    ["packUses", 99],
  ])
    refused((t) => (t.deltas[2].seats[11][key] = value));
});

test("side D scores a knock-out for a decoy, and its own robot is none", () => {
  const states = rumble(4);
  const tape = record(states, "A");
  const kos = (disabled) => {
    tape.events[1] = { ...tape.events[1], seat: "D1", disabled };
    return matchFacts(tape, 0).seats.find((a) => a.id === "D1").kos;
  };
  assert.equal(kos(["DA1"]), 1);
  assert.equal(kos(["D1"]), 0);
  assert.equal(kos(["A1", "DB1"]), 2);
});

// A short duel on a board that every check accepts.
function duel() {
  const board = makeArena({ mode: "hill", seed: 1, recipe: "packing" });
  const states = [createMatch(board, ["A1", "B1"].map(player))];
  while (states.at(-1).phase === "playing") {
    const s = states.at(-1);
    const [walk] = matchOptions(s).routes;
    states.push(
      ...playMatch(
        s,
        walk && states.length % 3
          ? { action: "move_path", steps: walk.steps ?? walk.path }
          : { action: "wait" },
      ),
    );
  }
  assert.deepEqual(normalizeArena(board), board);
  return record(states, "A");
}

test("a match without the new fields records none of them", () => {
  const tape = duel();
  const clean = normalizeMatchTape(json(tape));
  assert.deepEqual(clean.deltas, json(tape.deltas));
  for (const { grease, seats = {} } of clean.deltas) {
    assert.equal(grease, undefined);
    for (const seat of Object.values(seats))
      for (const key of seatFields) assert.ok(!Object.hasOwn(seat, key), key);
  }
  for (const s of matchFrames(clean)) assert.ok(!("grease" in s));
});

test("a duel keeps the new gear's fields and only its own two scores", () => {
  const plain = normalizeMatchTape(json(duel()));
  const tape = json(plain);
  const used = { slipped: 1, guard: 2, boost: 3, packUses: 4 };
  const grease = [{ at: [4, 4], owner: "A1", remaining: 2 }];
  tape.deltas[1].grease = grease;
  tape.deltas[1].seats = {
    ...tape.deltas[1].seats,
    1: { ...used, cooldowns: { leap: 3 } },
  };
  const frame = [...matchFrames(normalizeMatchTape(json(tape)))][1];
  assert.deepEqual(frame.grease, grease);
  assert.deepEqual(frame.seats[1].cooldowns, { leap: 3 });
  for (const key in used) assert.equal(frame.seats[1][key], used[key]);

  const stray = json(plain);
  stray.deltas[0].score.C = 9;
  assert.equal(
    JSON.stringify(normalizeMatchTape(stray)),
    JSON.stringify(plain),
  );
  const three = json(record(rumble(3), "A"));
  const clean = JSON.stringify(normalizeMatchTape(json(three)));
  three.deltas[0].score.D = 9;
  assert.equal(JSON.stringify(normalizeMatchTape(three)), clean);
});
