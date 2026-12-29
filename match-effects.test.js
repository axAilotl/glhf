import test from "node:test";
import assert from "node:assert/strict";
import { lobbyState, seatRequest, expireTurn } from "./match-room.js";
import {
  applyFrame,
  frameDelta,
  matchFrames,
  matchTape,
  normalizeMatchTape,
} from "./match-tape.js";
import { matchOptions, playMatch } from "./match.js";
import { knockOuts } from "./knock-outs.js";
import { matchGear } from "./match-effects.js";
import { coatFrames, coatMatch, slimed } from "./slime-coat.js";
import { effectKinds, landsAt } from "./effect-timing.js";
import { effectSounds, recipes } from "./gear-sounds.js";
import { utilities, weapons } from "./catalog.js";
import { same } from "./board.js";
import { readySeat } from "./any-kit.js";

// A real room on an empty floor, so every shot has a clear line.
function match(mode, kits, stage) {
  const room = lobbyState({ hostSeat: null, generate: { mode }, opener: "A" });
  for (const { id } of room.state.seats) {
    if (kits[id])
      seatRequest(room, id, false, "loadout", {
        revision: room.revision,
        bot: "Otto",
        weapon: "Glock",
        utility: "Bubble",
        ...kits[id],
      });
    readySeat(room, id, false);
  }
  seatRequest(room, "host", false, "launch", { revision: room.revision });
  const s = room.state;
  s.board = { ...s.board, walls: [], voids: [], crates: [], props: [] };
  Object.assign(s, {
    crates: [],
    crateHP: [],
    pickups: [],
    repairs: [],
    boosts: [],
    ammoPacks: [],
  });
  for (const u of s.patrol) u.pos = null;
  const seats = Object.fromEntries(s.seats.map((a) => [a.id, a]));
  stage?.(s, seats);
  return {
    room,
    entries: [{ delta: frameDelta(null, s) }],
    live: [view(room)],
  };
}
const view = (room) => ({
  ...room.state,
  runId: room.runId,
  seq: room.state.lastEvent?.seq ?? 0,
});
function play(m, action, target) {
  const { room } = m;
  const { deltas } = seatRequest(room, room.state.activeSeat, false, "play", {
    action,
    target,
    revision: room.revision,
  });
  m.entries.push(...deltas);
  m.live.push(view(room));
  return last(m);
}
const last = (m) => {
  const frames = coatFrames(m.live, coatMatch);
  return matchGear(frames.at(-2), frames.at(-1));
};
const kinds = (list) => list.map((e) => e.kind);
const only = (list, kind) => list.filter((e) => e.kind === kind);
const put = (s, where) => {
  for (const [id, pos] of Object.entries(where))
    [...s.seats, ...s.patrol, ...s.workers].find((u) => u.id === id).pos = pos;
};

test("every weapon and utility gives its own effect and sound from a real turn", () => {
  const near = { A1: [5, 5], B1: [6, 5], A2: [1, 1], B2: [1, 10] };
  const voices = new Set();
  for (const name of [...weapons, ...utilities]) {
    const weapon = weapons.includes(name);
    const escort = name === "Forklift";
    const m = match(
      escort ? "escort" : name === "Magnet" ? "ctf" : "hill",
      {
        A1: weapon ? { weapon: name } : { utility: name },
        A2: { bot: "Biscuit", weapon: name === "Slime" ? "Glock" : "Slime" },
      },
      (s) => {
        if (escort) put(s, { A1: [5, 5], A2: [1, 1], P0: [6, 5] });
        else put(s, near);
        for (const a of s.seats) a.cooldowns = {};
        // The only seat it works on is a hurt teammate.
        if (["Hotfix", "Health Pack"].includes(name)) {
          put(s, { A2: [6, 5], B1: [1, 1] });
          s.seats.find((a) => a.id === "A2").hp = 1;
        }
        if (name === "Magnet") s.flags.B.at = [5, 7];
        if (name === "Double") s.seats[0].trail = [[0, 1]];
        // Grapple needs an upper ledge beside an opening.
        if (name === "Grapple") {
          s.board.voids = [[5, 4, 1]];
          s.board.floors = 2;
        }
      },
    );
    const action = weapon ? "use" : "use_utility";
    const { targets } = matchOptions(m.room.state);
    assert.ok(targets[action]?.length, name);
    const target =
      targets[action].find((p) => same(p, [6, 5])) ?? targets[action][0];
    const list = play(m, action, target);
    const [effect] = only(list, name);
    assert.ok(effect, name);
    assert.deepEqual(effect.to, target);
    assert.deepEqual(effect.from, [5, 5]);
    if (weapon && !["Mortar"].includes(name))
      assert.deepEqual(
        effect.hits.map((h) => [h.id, h.at]),
        // The arc caster finds its owner on the way back, and an area reaches
        // whoever fired into the next tile.
        [
          ["B1", [6, 5]],
          ...(["Arc", "Treadfefer", "Grease Gun"].includes(name)
            ? [["A1", [5, 5]]]
            : []),
        ],
        name,
      );
    const notes = [];
    effectSounds([effect], (...args) => {
      assert.ok(args.slice(1).every((n) => Number.isFinite(n) && n >= 0));
      notes.push(args);
    });
    assert.ok(notes.length > 1, name);
    voices.add(JSON.stringify(notes));
  }
  assert.equal(voices.size, weapons.length + utilities.length);
});

test("a shot and a shell that Point Defense stops burst short of the robot", () => {
  const m = match(
    "hill",
    { A1: { utility: "Point Defense" }, B1: { weapon: "Glock" } },
    (s) => put(s, { A1: [5, 5], A2: [5, 6], B1: [8, 5], B2: [1, 10] }),
  );
  const up = play(m, "use_utility", [5, 5]);
  assert.equal(only(up, "Point Defense").length, 1);
  play(m, "wait");
  const shot = play(m, "use", [5, 5]);
  const [burst] = only(shot, "intercept");
  assert.deepEqual([burst.id, burst.at, burst.from], ["A1", [5, 5], [5, 5]]);
  const [bullet] = only(shot, "Glock");
  assert.ok(burst.wait > (bullet.wait ?? 0), "once the bullet is there");
  // A shell lands at the end of somebody else's wait.
  m.room.state.marks = [{ at: [5, 6], remaining: 1, damage: 4, splash: 2 }];
  const { round } = m.room.state;
  let landed;
  while (m.room.state.round === round) landed = play(m, "wait");
  assert.deepEqual(
    only(landed, "intercept")
      .map(({ id, from }) => [id, from])
      .sort(),
    [
      ["A1", [5, 5]],
      ["A2", [5, 5]],
    ],
  );
  assert.equal(only(landed, "hit").length, 0);
});

test("Overhead's own jump looks and sounds like a flight and hurts nobody", () => {
  const m = match("hill", { A1: { bot: "Overhead" } }, (s) => {
    put(s, { A1: [5, 5], B1: [1, 1], A2: [1, 3], B2: [1, 10] });
    s.board.voids = [[5, 5, 1]];
    s.board.floors = 2;
  });
  for (const target of [
    [6, 5, 1],
    [5, 5],
  ]) {
    const list = play(m, "jump", target);
    assert.deepEqual(kinds(list), ["Jetpack"]);
    assert.deepEqual(list[0].to, target);
    assert.equal(list[0].path.length, 2);
    assert.equal(list[0].special, true);
    const me = m.room.state.seats[0];
    assert.equal(me.hp, me.maxHP);
    me.cooldowns = {};
    me.actionsLeft = 1;
  }
});

test("every effect kind except the four with their own sounds has a recipe", () => {
  assert.deepEqual(
    effectKinds.filter((kind) => !recipes[kind]),
    ["bump", "pickup", "rescue", "won"],
  );
});

test("slime lasts through the target's turn and melts when that turn ends", () => {
  const m = match("hill", { A1: { weapon: "Slime" } }, (s) =>
    put(s, { A1: [5, 5], B1: [8, 5], A2: [1, 1], B2: [1, 10] }),
  );
  const shot = play(m, "use", [8, 5]);
  assert.deepEqual(kinds(shot), ["Slime"]);
  assert.deepEqual(shot[0].hits, [{ id: "B1", at: [8, 5], out: false }]);
  const b1 = () => m.room.state.seats.find((a) => a.id === "B1");
  assert.ok(slimed(view(m.room), b1()));
  assert.deepEqual(play(m, "wait"), []);
  assert.equal(m.room.state.activeSeat, "B1");
  assert.ok(slimed(view(m.room), b1()));
  // It may still act while it is stuck.
  assert.deepEqual(kinds(play(m, "swap")), []);
  const end = play(m, "wait");
  assert.deepEqual(kinds(end), ["dissolve"]);
  assert.deepEqual(end[0].at, [8, 5]);
  assert.ok(!slimed(view(m.room), b1()));
});

test("a knocked out target is marked out, even when it respawns in the same frame", () => {
  const m = match("hill", { A1: { weapon: "Slime" } }, (s, { B1 }) => {
    put(s, { A1: [5, 5], B1: [8, 5], A2: [1, 1], B2: [1, 10] });
    B1.hp = 1;
    s.seats.find((a) => a.id === "A1").movesLeft = 0;
  });
  const list = play(m, "use", [8, 5]);
  const b1 = m.room.state.seats.find((a) => a.id === "B1");
  assert.equal(b1.hp, b1.maxHP);
  assert.deepEqual(only(list, "Slime")[0].hits, [
    { id: "B1", at: [8, 5], out: true },
  ]);
  assert.deepEqual(kinds(list), ["Slime", "back", "ko"]);
  // The mark for its return waits for the hit and stands where it came back.
  const [slime, back, ko] = list;
  assert.deepEqual([ko.id, ko.team, ko.at], ["B1", "B", [8, 5]]);
  assert.equal(ko.wait, slime.wait + landsAt("Slime"));
  assert.deepEqual([back.id, back.team, back.at], ["B1", "B", b1.pos]);
  assert.ok(back.wait > slime.wait + landsAt("Slime"));
});

test("Ask never looks like slime, whichever comes first", () => {
  const start = (first = "Slime", second = "Glock") =>
    match(
      "escort",
      { A1: { weapon: first }, A2: { bot: "Biscuit", weapon: second } },
      (s) => {
        put(s, { A1: [5, 5], A2: [5, 7], P0: [5, 6] });
        Object.assign(s.patrol[0], { hp: 5, maxHP: 5 });
      },
    );
  const coated = (m) => {
    const s = coatFrames(m.live, coatMatch).at(-1);
    return [s.patrol[0].stun, slimed(s, s.patrol[0])];
  };
  // Asked: stun 2, then 1 in the next round. Same number as fresh slime.
  let m = start();
  assert.deepEqual(kinds(play(m, "ask", [5, 6])), ["ask"]);
  assert.deepEqual(coated(m), [2, false]);
  play(m, "wait");
  play(m, "wait");
  assert.equal(m.room.state.round, 2);
  assert.deepEqual(coated(m), [1, false]);
  // Slimed only.
  m = start();
  play(m, "use", [5, 6]);
  assert.deepEqual(coated(m), [1, true]);
  play(m, "wait");
  assert.deepEqual(coated(m), [1, true]);
  assert.deepEqual(kinds(play(m, "wait")), ["dissolve"]);
  assert.deepEqual(coated(m), [0, false]);
  // Slime on top of Ask does not change the recorded stun at all.
  m = start("Glock", "Slime");
  play(m, "ask", [5, 6]);
  play(m, "wait");
  play(m, "use", [5, 6]);
  assert.deepEqual(coated(m), [2, true]);
  // The slime wears off with that patrol. The question lasts one more.
  assert.deepEqual(kinds(play(m, "wait")), ["dissolve"]);
  assert.deepEqual(coated(m), [1, false]);
});

test("a viewer joining late sees certain slime only", () => {
  const m = match("escort", { A1: { weapon: "Slime" } }, (s) => {
    put(s, { A1: [5, 5], A2: [1, 1], P0: [5, 6] });
    Object.assign(s.patrol[0], { hp: 5, maxHP: 5 });
  });
  play(m, "use", [5, 6]);
  let s = coatMatch(null, m.live.at(-1));
  assert.ok(slimed(s, s.patrol[0]));
  play(m, "wait");
  s = coatMatch(null, m.live.at(-1));
  assert.equal(s.patrol[0].stun, 1);
  assert.ok(!slimed(s, s.patrol[0]));
});

test("a mortar lands at round close after the mark expires, also on the last round", () => {
  for (const final of [false, true]) {
    const m = match("hill", { A1: { weapon: "Mortar" } }, (s) => {
      put(s, { A1: [5, 5], B1: [8, 5], A2: [1, 1], B2: [1, 10] });
      if (final) s.roundCap = 2;
    });
    const lob = play(m, "use", [8, 5]);
    assert.deepEqual(kinds(lob), ["Mortar"]);
    let list;
    do {
      list = play(m, "wait");
      if (m.room.state.round === 1) assert.deepEqual(list, []);
    } while (m.room.state.marks.length && !only(list, "impact").length);
    assert.deepEqual(
      only(list, "impact").map((e) => e.at),
      [[8, 5]],
    );
    assert.equal(only(list, "impact")[0].hits[0].id, "B1");
    assert.equal(m.room.state.phase === "ended", final);
  }
});

test("crates, arcs, fire and shoves are attributed to their own tiles", () => {
  let m = match("hill", { A1: { weapon: "Boinger" } }, (s) => {
    put(s, { A1: [5, 5], B1: [9, 9], A2: [1, 1], B2: [1, 10] });
    s.crates = [
      [5, 4],
      [6, 5],
    ];
    s.crateHP = [3, 2];
  });
  let list = play(m, "break", [5, 4]);
  assert.deepEqual(kinds(list), ["Boinger", "crate"]);
  assert.deepEqual([list[1].at, list[1].broke], [[5, 4], true]);

  m = match("hill", { A1: { weapon: "Arc" } }, (s) =>
    put(s, { A1: [5, 5], B1: [6, 5], A2: [5, 6], B2: [9, 9] }),
  );
  list = play(m, "use", [6, 5]);
  // The circuit comes back through the shooter to a teammate.
  assert.deepEqual(list[0].arcs, [
    [
      [5, 5],
      [6, 5],
    ],
    [
      [6, 5],
      [5, 5],
    ],
    [
      [5, 5],
      [5, 6],
    ],
  ]);
  assert.deepEqual(list[0].hits.map((h) => h.id).sort(), ["A1", "A2", "B1"]);

  m = match("hill", { A1: { weapon: "Flamer" } }, (s) => {
    put(s, { A1: [5, 5], B1: [7, 5], A2: [1, 1], B2: [9, 9] });
    s.fires = [{ at: [6, 5], remaining: 2, burned: 0 }];
  });
  list = play(m, "use", [8, 5]);
  // Re-lit tiles are part of the stream although they were burning before.
  assert.deepEqual(list[0].tiles, [
    [6, 5],
    [7, 5],
    [8, 5],
  ]);
  assert.deepEqual(kinds(list), ["Flamer"]);
  play(m, "wait");
  assert.deepEqual(kinds(play(m, "east")), []);

  m = match("hill", {}, (s) =>
    put(s, { A1: [5, 5], B1: [6, 5], A2: [1, 1], B2: [9, 9] }),
  );
  list = play(m, "shove", [6, 5]);
  assert.deepEqual(kinds(list), ["shove"]);
  assert.equal(list[0].other, "B1");
});

test("a shared recording derives exactly the effects shown live", () => {
  const m = match(
    "hill",
    {
      A1: { weapon: "Slime", utility: "Bubble" },
      B1: { weapon: "Mortar", utility: "Portal" },
      A2: { bot: "Biscuit", weapon: "Flamer", utility: "Jetpack" },
      B2: { bot: "Biscuit", weapon: "Arc", utility: "Transpose" },
    },
    (s) => {
      put(s, { A1: [5, 5], B1: [7, 5], A2: [5, 8], B2: [8, 7] });
      s.crates = [[5, 9]];
      s.crateHP = [1];
    },
  );
  const first = (action, test = () => true) => {
    const target = matchOptions(m.room.state).targets[action]?.find(test);
    assert.ok(target, m.room.state.activeSeat + " " + action);
    play(m, action, target);
  };
  first("use", (p) => same(p, [7, 5]));
  play(m, "wait");
  // Stuck in slime, firing is all this turn had left.
  first("use", (p) => same(p, [5, 5]));
  assert.equal(m.room.state.activeSeat, "A2");
  first("break");
  play(m, "wait");
  first("use_utility");
  play(m, "wait");
  for (let i = 0; i < 4; i++) {
    const { use_utility, use } = matchOptions(m.room.state).targets;
    if (use_utility) first("use_utility");
    else if (use) first("use");
    play(m, "wait");
  }
  while (m.room.deadline) {
    m.entries.push(...expireTurn(m.room, m.room.deadline));
    m.live.push(view(m.room));
  }
  // What a browser receives move by move...
  const online = [m.live[0]];
  for (const { delta, event } of m.entries.slice(1))
    online.push(applyFrame(online.at(-1), delta, event));
  const effects = (frames) => {
    const list = coatFrames(frames, coatMatch);
    return list.slice(1).map((s, i) => matchGear(list[i], s));
  };
  const live = effects(m.live);
  const tape = normalizeMatchTape(
    JSON.parse(JSON.stringify(matchTape(m.room, m.entries))),
  );
  assert.deepEqual(effects(online), live);
  assert.deepEqual(effects(matchFrames(tape)), live);
  const seen = new Set(live.flat().map((e) => e.kind));
  for (const kind of [
    "Slime",
    "Mortar",
    "Flamer",
    "Transpose",
    "Bubble",
    "Portal",
    "Jetpack",
    "crate",
    "impact",
    "dissolve",
    "pop",
  ])
    assert.ok(seen.has(kind), kind);
  assert.ok(!JSON.stringify(tape).includes('"coat"'));
});

test("plain steps, waits and repeated frames have no gear effects", () => {
  const m = match("hill", {}, (s) =>
    put(s, { A1: [5, 5], B1: [9, 9], A2: [1, 1], B2: [1, 10] }),
  );
  assert.deepEqual(play(m, "east"), []);
  assert.deepEqual(play(m, "swap"), []);
  assert.deepEqual(play(m, "wait"), []);
  assert.deepEqual(matchGear(null, m.live.at(-1)), []);
  assert.deepEqual(matchGear(m.live[0], m.live[0]), []);
  assert.equal(playMatch(m.room.state, { action: "wait" }).length, 1);
});

test("a knock-out is the other team's credit, never that of its own", () => {
  const hits = ["A2", "B1"].map((id) => ({ id, at: [3, 3], out: true }));
  const effects = [{ kind: "impact", wait: 0, at: [3, 3], hits }];
  const outs = knockOuts(effects, (id) => id[0], "A");
  assert.deepEqual(
    outs.map(({ id, team, by }) => [id, team, by]),
    [
      ["A2", "A", null],
      ["B1", "B", "A"],
    ],
  );
});
