// What the picture and the sound of a rumble say about its closing area, its
// spots and a custom chassis, from real turns.
import test from "node:test";
import assert from "node:assert/strict";
import { Color, Group } from "three";
import { makeArena } from "./arenas.js";
import { bots } from "./catalog.js";
import { chassisOf, customBots, isCustom, motions } from "./drives.js";
import { drivingSound } from "./drive-sounds.js";
import { createStage, stageActor } from "./effect-stage.js";
import { hitsAt, landsAt } from "./effect-timing.js";
import { areaSounds } from "./gear-sounds.js";
import { landing } from "./landing.js";
import { teams } from "./livery.js";
import { matchGear } from "./match-effects.js";
import { matchStep } from "./match-pace.js";
import { absence, stateAt, vitals } from "./match-vitals.js";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { rosterFor } from "./roster.js";
import { playMarks } from "./shot-framing.js";
import { lineMs } from "./speech-time.js";
import { createVenue } from "./venue.js";
import { courierVoice } from "./voices.js";

const kit = { bot: "Otto", weapon: "Glock", utility: "Bubble" };
function rumble(n, kits = {}) {
  const board = makeArena({ mode: "rumble", size: "compact", seed: 4 });
  const seats = rosterFor("rumble", n).map((id) => ({
    ...kit,
    id,
    team: id[0],
    name: id,
    control: "Agent",
    ...kits[id],
  }));
  return createMatch(board, seats);
}
// The last turn of a round, with everybody where the test puts them.
function late(s, round, where) {
  const last = structuredClone(s);
  const n = s.seats.length;
  const order = s.seats.map((a) => a.id);
  Object.assign(last, { round, turnIndex: round * n, nextSeats: [] });
  last.activeSeat = order[(round + n - 2) % n];
  for (const a of last.seats) a.pos = where[a.id];
  return last;
}
const wait = (s) => playMatch(s, { action: "wait" }).at(-1);
const only = (list, kind) => list.filter((e) => e.kind === kind);

test("the closing floor takes robots on nobody's account, where they stood", () => {
  const s = rumble(4);
  const [spot] = s.board.returns.C.at(-1);
  const before = late(s, 6, {
    A1: [0, 0],
    B1: [1, 0],
    C1: spot,
    D1: s.board.returns.D.at(-1)[0],
  });
  const after = wait(before);
  assert.deepEqual(after.lastEvent.closed, ["A1", "B1"]);
  const effects = matchGear(before, after);
  const taken = only(effects, "closed");
  assert.deepEqual(
    taken.map(({ id, at, team }) => [id, at, team]),
    [
      ["A1", [0, 0], "A"],
      ["B1", [1, 0], "B"],
    ],
  );
  for (const kind of ["ko", "bump"])
    assert.equal(only(effects, kind).length, 0);
  // Whoever has the next turn is only back once the floor has closed.
  for (const back of only(effects, "back")) {
    const gone = taken.find((e) => e.id === back.id);
    assert.equal(back.wait, gone.wait + landsAt("closed"));
  }
  assert.ok(matchStep(before, after).length > landsAt("closed"));
});

test("every robot alone on a spot sees its own point there", () => {
  const s = rumble(4);
  const [first, , third] = s.board.zones;
  const before = late(s, 2, {
    A1: [0, 0],
    B1: first.tiles[0],
    C1: third.tiles[1],
    D1: [1, 0],
  });
  const after = wait(before);
  assert.deepEqual(after.score, { A: 0, B: 1, C: 1, D: 0 });
  assert.deepEqual(
    only(matchGear(before, after), "score").map((e) => [e.team, e.tiles]),
    [
      ["B", first.tiles],
      ["C", third.tiles],
    ],
  );
});

test("six legs leap without a jet and Overhead keeps its own", () => {
  for (const [bot, leaps] of [
    ["Custom:spider:medium:light", true],
    ["Overhead", undefined],
  ]) {
    const s = rumble(2, { A1: { bot } });
    const [target] = matchOptions(s, "A1").targets.jump;
    const after = playMatch(s, { action: "jump", target }).at(-1);
    const [jump] = matchGear(s, after);
    assert.deepEqual(
      [jump.kind, jump.special, jump.leap],
      ["Jetpack", true, leaps],
    );
  }
});

const heard = (play) => {
  const list = [];
  play((...note) => list.push(note));
  return JSON.stringify(list);
};
test("each motion has its own step, and a bigger frame a lower one", () => {
  const step = (bot) => heard((sound) => drivingSound(bot, 0, sound));
  const medium = Object.keys(motions).map((m) => `Custom:${m}:medium:light`);
  assert.equal(new Set(medium.map(step)).size, medium.length);
  const pitch = (bot) => JSON.parse(step(bot))[0][1];
  for (const bot of customBots) {
    const { motion, size } = chassisOf(bot);
    const middle = pitch(`Custom:${motion}:medium:light`);
    if (size === "small") assert.ok(pitch(bot) > middle, bot);
    if (size === "large") assert.ok(pitch(bot) < middle, bot);
  }
  // A frame of medium size steps like the robot whose legs it borrows.
  assert.equal(step("Custom:biped:medium:light"), step("Otto"));
});

test("the voice of a custom chassis follows its size and meets no other", () => {
  const pitch = (bot, twin) => {
    const { pitch, rate } = courierVoice(bot, twin);
    return pitch * rate;
  };
  const speaker = (bot) => courierVoice(bot).voice.replace("16", "");
  const twins = [0, 1, 2, 3, 4, 5];
  const range = (list) => {
    const all = list.flatMap((bot) => twins.map((twin) => pitch(bot, twin)));
    return [Math.min(...all), Math.max(...all)];
  };
  const bySize = (size) => customBots.filter((b) => chassisOf(b).size === size);
  const groups = [
    ...["small", "medium", "large"].map(bySize),
    ...bots.map((bot) => [bot]),
  ];
  for (const a of groups)
    for (const b of groups) {
      if (a === b || !isCustom(a[0]) || speaker(a[0]) !== speaker(b[0]))
        continue;
      const [[low, high], [least, most]] = [range(a), range(b)];
      assert.ok(
        low > most * 1.04 || least > high * 1.04,
        a[0] + " and " + b[0],
      );
    }
  // The picketers speak low, with the voice of a small frame or of Otto.
  assert.notEqual(speaker(bySize("large")[0]), "kal");
  const [small, medium, large] = ["small", "medium", "large"].map((size) => ({
    top: range(bySize(size))[1],
    low: range(bySize(size))[0],
    ms: lineMs({ text: "Holding the north booth." }, bySize(size)[0]),
  }));
  assert.ok(small.low > medium.top && medium.low > large.top);
  assert.ok(small.ms < medium.ms && medium.ms < large.ms);
});

test("an alarm when the next area is announced and doors when it counts", () => {
  const s = rumble(2);
  const pads = {
    A1: s.board.returns.A.at(-1)[0],
    B1: s.board.returns.B.at(-1)[0],
  };
  const turn = (round) => {
    const before = late(s, round, pads);
    const after = wait(before);
    assert.equal(after.round, round + 1);
    return JSON.parse(heard((play) => areaSounds(before, after, play)));
  };
  assert.deepEqual(turn(2), []);
  assert.ok(turn(3).every(([type]) => type === "sawtooth"));
  assert.deepEqual(turn(4), []);
  assert.ok(turn(5).some(([type]) => type === "noise"));
  assert.deepEqual(turn(6), []);
  // Nothing sounds in between two frames of one round.
  assert.equal(
    heard((play) => areaSounds(s, s, play)),
    "[]",
  );
});

test("a leap borrows its robot, waits its turn and spans both floors", () => {
  const run = (from, to, options, each) => {
    const world = new Group(),
      node = new Group(),
      stage = createStage();
    node.position.set(to[0], options.both && to[2] ? options.gap : 0, to[1]);
    world.add(node);
    const home = node.position.clone();
    const actor = stageActor(to, node, {}, home.y);
    const leap = {
      kind: "Jetpack",
      leap: true,
      special: true,
      wait: 40,
      id: "A1",
      from,
      to,
      path: [to],
      recoil: [],
      hits: [],
    };
    stage.play([leap], world, {
      deck: 0,
      find: () => actor,
      ghost: () => false,
      ...options,
    });
    const seen = [];
    world.children.at(-1).traverseVisible((o) => o.isMesh && seen.push(o));
    assert.equal(seen.length, 0, "shown before its turn");
    for (let ms = 40; stage.tick(ms); ms += 16) each(node, ms);
    assert.ok(node.position.distanceTo(home) < 1e-9);
    assert.deepEqual([...node.scale], [1, 1, 1]);
    assert.ok(node.visible);
    stage.dispose();
  };
  const track = (heights) => (node) => heights.push(node.position.y);
  const flat = [],
    up = [];
  run([4, 4], [6, 4], {}, track(flat));
  assert.ok(Math.max(...flat) > 1 && Math.min(...flat) > -1e-9);
  run([4, 4], [4, 4, 1], { both: true, gap: 2.7 }, track(up));
  assert.ok(up[0] < 0.2 && up.at(-1) > 2.5 && Math.max(...up) < 3.4);
});

test("the page beside the board takes a robot away as the floor closes", () => {
  const s = rumble(4);
  const before = late(s, 6, {
    A1: [0, 0],
    B1: [1, 0],
    C1: s.board.returns.C.at(-1)[0],
    D1: s.board.returns.D.at(-1)[0],
  });
  const after = wait(before);
  const step = { ...matchStep(before, after), from: 0 };
  const gone = after.lastEvent.closed;
  assert.deepEqual(gone, ["A1", "B1"]);
  const closes = hitsAt(step.effects.find((e) => e.kind === "closed"));
  assert.ok(closes > 0);
  for (const id of gone) {
    const states = vitals([step], id);
    const { hp } = before.seats.find((a) => a.id === id);
    assert.equal(stateAt(states, closes - 1).hp, hp);
    if (!step.effects.some((e) => e.kind === "back" && e.id === id))
      assert.equal(stateAt(states, closes).hp, 0);
    assert.equal(absence([step], id).from, 0);
  }
  const { landed, at } = landing(before, after, step);
  assert.ok(landed);
  assert.equal(at, closes);
  // Whoever acted last and was taken is framed where the floor closed, also if
  // it is back somewhere else on the same step.
  const back = structuredClone(after);
  back.lastEvent = { ...back.lastEvent, seat: "A1", closed: ["A1"] };
  Object.assign(back.seats[0], { hp: 3, pos: [9, 9] });
  assert.deepEqual(playMarks(before, back, () => 0)[0].tile, [0, 0]);
});

test("the crowd wears the colours of the robots that play", () => {
  const { board } = rumble(3);
  assert.equal(Object.keys(board.pads).length, 4);
  const worn = (playing) => {
    const venue = createVenue(board, playing);
    const seen = new Set();
    const paint = new Color();
    venue.root.traverse((o) => {
      for (let i = 0; o.instanceColor && i < o.count; i++) {
        o.getColorAt(i, paint);
        seen.add(paint.getHex());
      }
    });
    venue.dispose();
    return Object.keys(teams).filter((side) => seen.has(teams[side]));
  };
  assert.deepEqual(worn(["A", "B", "C"]), ["A", "B", "C"]);
  assert.deepEqual(worn(["A", "B", "C", "D"]), ["A", "B", "C", "D"]);
});
