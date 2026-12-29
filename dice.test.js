// Chance on the real rules: a slip on grease and a Glizzy's damage. Only a
// play that was accepted rolls, everything it rolled is on its event, and no
// preview rolls or gives a result away.
import test from "node:test";
import assert from "node:assert/strict";
import { actionEffects } from "./action-effects.js";
import { privateLobby } from "./agent-games.js";
import { anyKit, readySeat } from "./any-kit.js";
import { makeArena } from "./arenas.js";
import { offset, same } from "./board.js";
import { bots, utilities, weapons } from "./catalog.js";
import { cast, noDice, rollDie, sameDice } from "./dice.js";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { courier } from "./match-movement.js";
import { expireTurn, seatRequest, seatView } from "./match-room.js";
import { matchFrames, matchTape, normalizeMatchTape } from "./match-tape.js";
import { damage, open, settleSlips, worldEffects } from "./match-world.js";
import { footprintFor, rosterFor } from "./roster.js";
import { cardinal } from "./units.js";

const headings = ["north", "east", "south", "west"];
const json = (value) => JSON.parse(JSON.stringify(value));
// The same numbers on every run.
function random(seed) {
  let x = seed;
  return (n) => (x = (x * 48271) % 2147483647) % n;
}
function match(mode, teamSize, seed, kit = {}) {
  return createMatch(
    makeArena({ mode, seed, size: footprintFor(mode, teamSize) }),
    rosterFor(mode, teamSize).map((id, i) => ({
      id,
      team: id[0],
      name: id,
      control: "Agent",
      bot: bots[(i * 3 + seed) % bots.length],
      weapon: weapons[(i * 4 + seed) % weapons.length],
      utility: utilities[(i * 3 + seed) % utilities.length],
      ...kit,
    })),
  );
}
// What the events of a play say was rolled, once for each event.
const thrownIn = (events) =>
  events.reduce(
    (n, { slips = [], rolls = [] }) => n + slips.length + rolls.length,
    0,
  );

test("a die is fair, whole and within its sides", () => {
  const seen = [0, 0, 0];
  for (let i = 0; i < 3000; i++) seen[rollDie(3) - 1]++;
  assert.equal(
    seen.reduce((a, b) => a + b),
    3000,
  );
  for (const n of seen) assert.ok(n > 800 && n < 1200, String(seen));
  assert.equal(rollDie(1), 1);
});

test("the top of the range is thrown again, so no side comes up more often", (t) => {
  const draws = [2 ** 32 - 1, 7];
  t.mock.method(crypto, "getRandomValues", (row) => {
    row[0] = draws.shift();
    return row;
  });
  assert.equal(rollDie(3), 2);
  assert.deepEqual(draws, []);
});

test("a rule gets a roll, nothing in a preview, or an error", () => {
  assert.equal(
    cast(() => 4, 6),
    4,
  );
  assert.equal(cast(undefined, 6), null);
  assert.throws(() => cast(noDice, 6), /needs a roll/);
  for (const bad of [0, 7, 1.5, undefined, "3"])
    assert.throws(() => cast(() => bad, 6), /A roller returned/);
});

test("a play worked out twice sees the same rolls until it asks for other dice", () => {
  let n = 0;
  const dice = sameDice((sides) => (n++ % sides) + 1);
  const first = dice(),
    second = dice();
  assert.deepEqual([first(6), first(6), first(6)], [1, 2, 3]);
  assert.deepEqual([second(6), second(6), second(2)], [1, 2, 2]);
  assert.equal(n, 4);
});

test("every roll of a real play is on its event, and no preview rolls or tells", (t) => {
  // The gates of Connecting Flight are drawn as a match starts.
  const gates = random(7);
  t.mock.method(Math, "random", () => gates(1000) / 1000);
  const next = random(11),
    pick = (list) => list[next(list.length)],
    did = new Set(),
    slipped = new Set();
  let unknown = 0,
    ranges = 0,
    hits = 0;
  const cases = [
    ["hill", 3],
    ["dom", 3],
    ["ctf", 2],
    ["escort", 2],
    ["drill", 4],
    ["overtime", 4],
    ["flights", 2],
    ["rumble", 8],
  ];
  for (const [mode, size] of cases)
    for (const seed of [1, 2, 3, 4]) {
      let s = match(mode, size, seed);
      // Weak robots on moving floors, so that more of them drop and ride.
      for (const a of s.seats) a.hp = Math.min(a.hp, 3);
      if (seed === 3)
        s.board = {
          ...s.board,
          belts: Array.from({ length: 200 }, () => ({
            at: [next(s.board.width), next(s.board.height)],
            dir: pick(headings),
          })),
        };
      for (let n = 0; n < 40 && s.phase === "playing"; n++) {
        // Somebody has just greased the floor near a robot.
        const near = pick(s.seats.filter((a) => a.pos));
        if (near && n % 2)
          s.grease = [
            ...(s.grease ?? []).slice(-3),
            { at: near.pos, remaining: 2 },
          ];
        // Somebody else steps up to a Glizzy.
        const me = courier(s);
        const spot = [0, 1, 2, 3]
          .map((i) => offset(me.pos, cardinal[i]))
          .find((p) => open(s, p));
        if (me.gear === "Glizzy" && near !== me && near && !near.flag && spot)
          near.pos = spot;
        const before = JSON.stringify(s);
        const options = matchOptions(s);
        const told = actionEffects(s, courier(s), options.targets);
        assert.equal(JSON.stringify(s), before);
        for (const route of options.routes)
          if (route.slip) {
            unknown++;
            assert.equal(route.slip, "unknown");
            assert.equal(route.foes, undefined);
          }
        for (const { results = [] } of Object.values(told))
          for (const { rolls, slips } of results) {
            for (const range of Object.values(rolls ?? {})) {
              ranges++;
              assert.deepEqual(range, [1, 3]);
            }
            // The ids alone, without a way or an end.
            for (const id of slips ?? []) assert.equal(typeof id, "string");
          }

        const actions = Object.keys(options.targets).filter(
          (key) => !["wait", "swap", "accept"].includes(key),
        );
        let cmd = { action: "wait" };
        const sprayed = told.use?.results?.find((r) => r.rolls);
        if (sprayed) cmd = { action: "use", target: sprayed.at };
        else if (actions.length && next(3)) {
          // Rare ones first, so that a short match shows them.
          const action = actions.find((key) => !did.has(key)) ?? pick(actions);
          cmd = { action, target: pick(options.targets[action]) };
        } else if (options.routes.length) {
          const { steps, allowSprint } = pick(options.routes);
          cmd = { action: "move_path", steps, allowSprint };
        }
        let thrown = 0;
        const frames = playMatch(s, cmd, undefined, true, (sides) => {
          thrown++;
          return 1 + next(sides);
        });
        const events = new Set(frames.map((f) => f.lastEvent));
        assert.equal(thrown, thrownIn([...events]), `${mode} ${cmd.action}`);
        for (const { slips = [], rolls = [], message, action } of events) {
          did.add(action);
          for (const { id, at, dir, path } of slips) {
            slipped.add(/^D/.test(id) && mode !== "rumble" ? "D" : id[0]);
            assert.ok(at && headings.includes(dir) && path.length <= 2);
            assert.match(message, /Slipped: /);
          }
          for (const { damage } of rolls) {
            hits++;
            assert.ok([1, 2, 3].includes(damage));
          }
        }
        // Nobody ends up on anybody else.
        const last = frames.at(-1);
        const tiles = [
          ...[...last.seats, ...last.workers, ...last.patrol, ...last.doubles],
        ]
          .filter((u) => u.pos)
          .map((u) => String(u.pos));
        assert.equal(new Set(tiles).size, tiles.length, mode + cmd.action);
        s = last;
      }
    }
  t.diagnostic(JSON.stringify({ unknown, ranges, hits, by: [...slipped] }));
  assert.ok(unknown > 100 && ranges > 10 && hits > 5);
  for (const key of ["use", "use_utility", "shove", "jump", "grapple", "ride"])
    assert.ok(did.has(key), key + " was never played");
  // Robots of both sides and picketers.
  for (const letter of "ABP") assert.ok(slipped.has(letter), letter);
});

test("a passenger dropped by a knockout into grease slips on", () => {
  const ways = {
    "a hit": (s, roll) => damage(s, s.seats[0], 99, roll),
    "a shell": (s, roll) => {
      s.seats[0].hp = 1;
      s.marks = [{ at: s.seats[0].pos, remaining: 1 }];
      worldEffects(s, roll);
    },
    fire: (s, roll) => {
      s.seats[0].hp = 1;
      s.fires = [{ at: s.seats[0].pos, remaining: 2, burned: 0 }];
      worldEffects(s, roll);
    },
  };
  for (const [name, way] of Object.entries(ways)) {
    const s = match("escort", 2, 1);
    const [a] = s.seats,
      [w] = s.workers;
    w.hp = w.maxHP = 5;
    a.carry = { id: w.id, name: w.name, kind: w.kind, hp: w.hp };
    a.slipped = s.round;
    w.pos = null;
    s.grease = [{ at: a.pos, remaining: 2 }];
    s.lastEvent = { message: "" };
    way(s, () => 2);
    settleSlips(s, () => 2);
    assert.equal(a.hp, 0, name);
    const mine = s.lastEvent.slips.filter(({ id }) => id === w.id);
    assert.deepEqual(
      mine.map(({ dir }) => dir),
      ["east"],
      name,
    );
    assert.ok(same(w.pos, mine[0].path.at(-1) ?? mine[0].at), name);
    assert.equal(w.slipped, s.round, name);
  }
});

test("a play that needs a roll fails loudly when nobody passed a roller", () => {
  const s = match("hill", 1, 2);
  const { steps } = matchOptions(s).routes[0];
  const cmd = { action: "move_path", steps };
  assert.ok(playMatch(s, cmd).length, "no chance, no roller");
  s.grease = [{ at: courier(s).pos, remaining: 2 }];
  assert.throws(() => playMatch(s, cmd), /needs a roll/);
  assert.ok(playMatch(s, cmd, undefined, false, () => 1).length);
});

// Everything a player or a viewer can ask of a room, with the real dice counted.
test("only an accepted play in the room throws the real dice", async (t) => {
  const real = crypto.getRandomValues.bind(crypto);
  const thrown = t.mock.method(crypto, "getRandomValues", real).mock;
  const kit = { ...anyKit, bot: "Tread" };
  const room = privateLobby({
    ...kit,
    weapon: "Grease Gun",
    mode: "escort",
    seed: 1,
    name: "Ada",
  });
  const mate = room.state.seats[1].id;
  seatRequest(room, mate, true, "loadout", {
    revision: room.revision,
    ...{ bot: "Faxwell", weapon: "Glizzy", utility: "Bubble" },
  });
  const { initial } = readySeat(room, mate, true);
  const deltas = [{ delta: initial }];
  const play = async (args, choose) => {
    const from = deltas.length;
    const result = await seatRequest(
      room,
      room.state.activeSeat,
      true,
      "play",
      { revision: room.revision, ...args },
      choose,
    );
    deltas.push(...result.deltas);
    return deltas.slice(from).map((d) => d.event);
  };
  const quiet = (run) => {
    const before = thrown.callCount();
    const result = run();
    assert.equal(thrown.callCount(), before, String(run));
    return result;
  };
  const views = () => {
    for (const who of [...room.state.seats.map((a) => a.id), "watch"])
      quiet(() => seatView(room, who, { full: true }));
    const { activeSeat, phase } = room.state;
    if (phase === "playing")
      assert.ok(seatView(room, activeSeat).field.effects);
  };
  views();
  const refused = { action: "help", target: [0, 0] };
  await assert.rejects(play(refused));
  await assert.rejects(play({ action: "wait", revision: -1 }));
  const shot = quiet(() => {
    const { targets } = matchOptions(room.state);
    const told = actionEffects(room.state, courier(room.state), targets);
    return told.use.results.find((r) => r.slips?.length === 2);
  });
  assert.equal(thrown.callCount(), 0);

  // Both robots start side by side, so one shot sends both off.
  const [use] = await play({ action: "use", target: shot.at });
  assert.equal(use.slips.length, 2);
  assert.equal(thrown.callCount(), 2);
  views();
  while (room.state.activeSeat !== mate) await play({ action: "wait" });
  const before = thrown.callCount();

  // The picketers' order is chosen after the first run of the play. The run
  // that is kept has the rolls the choice was based on.
  const a = courier(room.state);
  let asked = 0;
  a.slipped = 0;
  room.state.grease = [{ at: a.pos, remaining: 2 }];
  const events = await play({ action: "wait", teamCall: "Go" }, async () => {
    asked = thrown.callCount();
    return { answers: { order: { choice: "parcel" }, line: { choice: "b" } } };
  });
  assert.ok(asked > before, "somebody had slipped when they were asked");
  assert.equal(thrown.callCount() - before, thrownIn(events));

  while (room.deadline) deltas.push(...expireTurn(room, room.deadline));
  views();
  // Checking the tape proves its map again, which is a bare playMatch.
  const tape = json(matchTape(room, deltas));
  const clean = quiet(() => normalizeMatchTape(json(tape)));
  assert.deepEqual(clean.events, tape.events, "no field of an event is lost");
  assert.deepEqual(clean.deltas, tape.deltas, "and none of the state");
  const frames = quiet(() => [...matchFrames(clean)]);
  assert.equal(frames.length, deltas.length);
  assert.ok(frames[1].seats[0].cooldowns["Grease Gun"]);
  assert.equal(frames[1].grease.length, 1);
  assert.deepEqual(frames[1].lastEvent.slips, use.slips);

  const spoilt = (change) => {
    const bad = json(tape);
    change(bad.events.find((e) => e?.slips));
    assert.throws(() => normalizeMatchTape(bad), /Invalid multiplayer/);
  };
  spoilt((e) => (e.slips = []));
  spoilt((e) => delete e.slips[0].dir);
  spoilt((e) => (e.slips[0].dir = "up"));
  spoilt(
    (e) =>
      (e.slips[0].path = [
        [1, 1],
        [1, 2],
        [1, 3],
      ]),
  );
  spoilt((e) => (e.slips[0].at = [999, 1]));
  for (const damage of [0, 10, "2", undefined])
    spoilt((e) => (e.rolls = [{ id: "A1", at: [1, 1], damage }]));
  const kept = json(tape);
  const rolls = [{ id: "A1", at: [1, 1], damage: 3 }];
  kept.events.find((e) => e?.slips).rolls = rolls;
  assert.deepEqual(
    normalizeMatchTape(kept).events.find((e) => e?.slips).rolls,
    rolls,
  );
});
