import test from "node:test";
import assert from "node:assert/strict";
import { makeArena, normalizeArena } from "./arenas.js";
import { LAYERS, has, offset } from "./board.js";
import {
  bots,
  chassisTier,
  soloTools,
  soloUtilities,
  stats,
  tools,
  utilities,
} from "./catalog.js";
import { convertMode } from "./foundry/convert.js";
import { lengthOf, slideMs } from "./effect-timing.js";
import { launch } from "./game.js";
import { courierStats } from "./match-kit.js";
import { matchGear } from "./match-effects.js";
import { legsOf, matchStep, onFoot } from "./match-pace.js";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { lobbyState, seatRequest } from "./match-room.js";
import { matchFrames, matchTape, normalizeMatchTape } from "./match-tape.js";
import { open } from "./match-world.js";
import { priceArena } from "./route-budget.js";
import { cardinal } from "./units.js";

const base = makeArena({ mode: "hill", seed: 1, size: "large" });
const ids = ["A1", "B1", "A2", "B2"];
// Open floor on both decks. B1 hovers with A1 behind it and nobody else near.
// Its name is not its id, so a message can't mix the two.
function match(layers = {}, pos = {}, bots = {}, seats = {}) {
  const board = {
    ...base,
    ...Object.fromEntries(LAYERS.map((k) => [k, []])),
    props: [],
    landmarks: [],
    ...layers,
  };
  const s = createMatch(
    board,
    ids.map((id) => ({
      id,
      team: id[0],
      name: id === "B1" ? "Pallet Jack" : id,
      bot: bots[id] ?? (id === "B1" ? "Overhead" : "Otto"),
      control: "Agent",
      weapon: "Glock",
      utility: "Forklift",
    })),
  );
  const at = { A1: [9, 9], B1: [10, 9], A2: [1, 20], B2: [2, 20], ...pos };
  for (const a of s.seats)
    Object.assign(a, { pos: at[a.id], trail: [] }, seats[a.id]);
  return s;
}
const shove = (s) =>
  playMatch(s, { action: "shove", target: s.seats[1].pos }).at(-1);

test("a lone hover courier slides two tiles and stops for whatever is there", () => {
  const free = shove(match());
  assert.deepEqual(free.seats[1].pos, [12, 9]);
  assert.deepEqual(free.lastEvent.slides, [
    {
      id: "B1",
      path: [
        [11, 9],
        [12, 9],
      ],
    },
  ]);
  assert.match(
    free.lastEvent.message,
    /B1 was pushed to .*\. B1 slid 2 tiles\./,
  );
  for (const s of [
    match({ walls: [[12, 9]] }),
    match({ crates: [[12, 9]] }),
    match({}, { A2: [12, 9] }),
  ]) {
    const { seats, lastEvent } = shove(s);
    assert.deepEqual(seats[1].pos, [11, 9]);
    assert.equal(lastEvent.slides, undefined);
    assert.equal(seats[2].pos[1], s.seats[2].pos[1]);
  }
  // Everyone else still moves one.
  const walker = shove(match({}, {}, { B1: "Biscuit" }));
  assert.deepEqual(walker.seats[1].pos, [11, 9]);
  assert.equal(walker.lastEvent.slides, undefined);
});

test("a pushed line keeps its one tile, whichever end is hovering", () => {
  for (const bots of [{}, { B1: "Otto", B2: "Overhead" }]) {
    const s = shove(match({}, { B2: [11, 9] }, bots));
    assert.deepEqual(
      [s.seats[1].pos, s.seats[3].pos],
      [
        [11, 9],
        [12, 9],
      ],
    );
    assert.equal(s.lastEvent.slides, undefined);
  }
});

test("a slide goes over the first or second ledge without damage and ends there", () => {
  for (const [hole, path] of [
    [[11, 9, 1], undefined],
    [
      [12, 9, 1],
      [
        [11, 9, 1],
        [12, 9],
      ],
    ],
  ]) {
    const s = shove(
      match({ voids: [hole] }, { A1: [9, 9, 1], B1: [10, 9, 1] }),
    );
    assert.deepEqual(s.seats[1].pos, hole.slice(0, 2));
    assert.equal(s.seats[1].hp, 3);
    assert.deepEqual(s.lastEvent.slides?.[0].path, path);
  }
  // Somebody under the second ledge is in the way.
  const under = shove(
    match(
      { voids: [[12, 9, 1]] },
      { A1: [9, 9, 1], B1: [10, 9, 1], B2: [12, 9] },
    ),
  );
  assert.deepEqual(under.seats[1].pos, [11, 9, 1]);
});

test("every tile of a slide counts for sauce, flags and shields", () => {
  const sauce = (hp) => {
    const s = match({}, {}, {}, { B1: { hp } });
    s.fires = [{ at: [11, 9], remaining: 3, burned: 0 }];
    return shove(s);
  };
  const burned = sauce(3);
  assert.equal(burned.seats[1].hp, 2);
  assert.deepEqual(burned.seats[1].pos, [12, 9]);
  const gone = sauce(1);
  assert.equal(gone.seats[1].hp, 0);
  assert.equal(gone.lastEvent.slides, undefined);

  const carrier = match({}, {}, {}, { B1: { shield: 2, shieldHP: 2 } });
  assert.ok(!has(matchOptions(carrier).targets.shove ?? [], [10, 9]));
  Object.assign(carrier.seats[1], { shield: 0, shieldHP: 0 });
  carrier.mode = "ctf";
  carrier.flags = {
    A: { at: null, carrier: "B1", dropRound: null },
    B: { at: [20, 20], carrier: null, dropRound: null },
  };
  carrier.seats[1].flag = "A";
  const dropped = shove(carrier);
  assert.deepEqual(dropped.flags.A.at, [10, 9]);
  assert.equal(dropped.seats[1].flag, null);
  assert.deepEqual(dropped.seats[1].pos, [12, 9]);
});

test("belts never carry a hover courier, resting or sliding", () => {
  const belts = [10, 11, 12, 13].map((x) => ({ at: [x, 9], dir: "south" }));
  const slid = playMatch(match({ belts }), {
    action: "shove",
    target: [10, 9],
  });
  assert.deepEqual(slid.at(-1).seats[1].pos, [12, 9]);
  const frames = playMatch(match({ belts }), { action: "wait" });
  assert.equal(frames.at(-1).activeSeat, "B1");
  assert.deepEqual(frames.at(-1).seats[1].pos, [10, 9]);
  const otto = playMatch(match({ belts }, {}, { B1: "Otto" }), {
    action: "wait",
  });
  assert.deepEqual(otto.at(-1).seats[1].pos, [10, 10]);
});

test("a thrown load slides the hover courier it lands on", () => {
  const s = match({}, { B1: [11, 9] });
  Object.assign(s.seats[0], {
    gear: "Forklift",
    carry: { kind: "picketer", id: "P0", tier: 1 },
  });
  s.patrol = [
    { id: "P0", kind: "picketer", name: "Intern", tier: 1, pos: null, hp: 1 },
  ];
  assert.ok(has(matchOptions(s).targets.throw, [11, 9]));
  const { seats, patrol, lastEvent } = playMatch(s, {
    action: "throw",
    target: [11, 9],
  }).at(-1);
  assert.deepEqual(seats[1].pos, [13, 9]);
  assert.equal(seats[1].hp, 2);
  assert.equal(patrol[0].pos, null);
  assert.equal(patrol[0].hp, 0);
  assert.deepEqual(lastEvent.disabled, ["P0"]);
  assert.match(lastEvent.message, /Air freight.*B1 slid 2 tiles./);
});

test("every picketer bump in one patrol phase can slide a hover courier", () => {
  const escort = makeArena({ mode: "escort", seed: 1 });
  const room = lobbyState({ hostSeat: null, board: escort, opener: "A" });
  seatRequest(room, "A2", false, "loadout", {
    revision: room.revision,
    bot: "Overhead",
    weapon: "Slime",
    utility: "Forklift",
  });
  for (const { id } of room.state.seats)
    seatRequest(room, id, false, "ready", { revision: room.revision });
  const { initial } = seatRequest(room, "host", false, "launch", {
    revision: room.revision,
  });
  // Clear a lane on the authored board, then put a picketer behind each slide.
  const board = { ...room.state.board };
  for (const k of LAYERS) if (k !== "workers" && k !== "spawns") board[k] = [];
  const { width } = board;
  const lane = Array.from({ length: width }, (_, x) => [x, 8]);
  assert.ok(width > 12);
  for (const s of [room.state, initial]) {
    s.board = board;
    s.crates = [];
    s.crateHP = [];
    s.seats[0].pos = [0, 0];
    s.seats[1].pos = lane[3];
    for (const w of s.workers) w.pos = null;
    for (const [i, u] of s.patrol.entries())
      Object.assign(u, {
        pos:
          [
            [2, 8],
            [5, 7],
          ][i] ?? null,
        chaser: false,
        stun: 0,
      });
  }
  const deltas = [];
  while (!deltas.at(-1)?.lastEvent?.slides && deltas.length < 2)
    deltas.push(
      playMatch(deltas.at(-1) ?? room.state, { action: "wait" }).at(-1),
    );
  const [before, after] = deltas;
  const { slides } = after.lastEvent;
  assert.ok(slides.length > 1, JSON.stringify(slides));
  const legs = legsOf(matchStep(before, after), "A2");
  assert.deepEqual(
    legs.map((l) => l.b),
    slides.flatMap((s) => s.path),
  );
  assert.deepEqual(legs.at(-1).b, after.seats[1].pos);
});

test("a hover courier pays 1 for rubble, rides its own ramp and needs no stairs", () => {
  const routes = (layers) => {
    const s = match(layers, { A1: [9, 9] }, { A1: "Overhead" });
    return matchOptions(s).routes;
  };
  const to = (list, p) => list.find((r) => String(r.to) === String(p));
  assert.equal(to(routes({ rubble: [[9, 8]] }), [9, 8]).cost, 1);
  const up = [9, 9, 1];
  assert.ok(to(routes({ teamRamps: { A: [[9, 9]], B: [] } }), up));
  assert.ok(!to(routes({ teamRamps: { A: [], B: [[9, 9]] } }), up));
  assert.ok(to(routes({ elevators: [[9, 9]] }), up));
  assert.ok(!to(routes({ stairs: [[9, 9]] }), up));
  assert.ok(!to(routes({ ladders: [[9, 9]] }), up));
  assert.equal(chassisTier("Overhead"), 1);
});

test("live play and a replay both show the slide tile by tile", () => {
  const board = normalizeArena({
    ...base,
    ...Object.fromEntries(LAYERS.map((k) => [k, []])),
    elevators: [
      [12, 4],
      [17, 4],
    ],
    props: [],
    landmarks: [],
  });
  const room = lobbyState({ hostSeat: null, board, opener: "A" });
  seatRequest(room, "B1", false, "loadout", {
    revision: room.revision,
    bot: "Overhead",
    weapon: "Glock",
    utility: "Hotfix",
  });
  for (const { id } of room.state.seats)
    seatRequest(room, id, false, "ready", { revision: room.revision });
  const { initial } = seatRequest(room, "host", false, "launch", {
    revision: room.revision,
  });
  const entries = [{ delta: initial }];
  const at = { A1: [5, 5], B1: [6, 5], A2: [1, 1], B2: [1, 10] };
  for (const a of room.state.seats) a.pos = at[a.id];
  for (const [i, a] of room.state.seats.entries()) initial.seats[i].pos = a.pos;
  const act = (action, target) =>
    entries.push(
      ...seatRequest(room, room.state.activeSeat, false, "play", {
        action,
        target,
        revision: room.revision,
      }).deltas,
    );
  act("shove", [6, 5]);
  while (room.state.phase === "playing") act("wait");
  const tape = normalizeMatchTape(
    JSON.parse(JSON.stringify(matchTape(room, entries))),
  );
  assert.deepEqual(normalizeMatchTape(tape), tape);
  const [before, after] = matchFrames(tape);
  assert.deepEqual(after.lastEvent.slides[0].path, [
    [7, 5],
    [8, 5],
  ]);
  const step = matchStep(before, after);
  assert.equal(step.walk, 2 * slideMs);
  const legs = legsOf(step, "B1");
  assert.deepEqual(
    legs.map((l) => [l.b, l.slide, onFoot(l)]),
    [
      [[7, 5], true, true],
      [[8, 5], true, true],
    ],
  );
  // A patrol phase can bump the same courier more than once.
  const twice = structuredClone(tape);
  twice.events[0].slides.push(...twice.events[0].slides);
  assert.equal(normalizeMatchTape(twice).events[0].slides.length, 2);
  for (const path of [
    null,
    [[7, 5]],
    [
      [7, 5],
      [99, 5],
    ],
  ]) {
    const bad = structuredClone(tape);
    bad.events[0].slides[0].path = path;
    assert.throws(() => normalizeMatchTape(bad), /Invalid/);
  }
});

test("the heal glow waits for the Hotfix patch to land", () => {
  const before = match({}, { A2: [11, 9], B1: [1, 1] }, {}, { A2: { hp: 1 } });
  before.seats[0].utility = "Hotfix";
  const after = playMatch(before, {
    action: "use_utility",
    target: [11, 9],
  }).at(-1);
  const [patch, heal] = matchGear(before, after);
  assert.deepEqual([patch.kind, patch.other], ["Hotfix", "A2"]);
  assert.deepEqual([heal.kind, heal.id], ["heal", "A2"]);
  assert.ok(heal.wait > 0 && heal.wait < lengthOf("Hotfix"));
});

test("solo keeps its own tools and speeds", () => {
  const extra = (all, solo) => all.filter((x) => !solo.includes(x));
  const arenaUtilities = ["Hotfix", "Health Pack", "Point Defense"];
  assert.deepEqual(extra(utilities, soloUtilities), arenaUtilities);
  assert.deepEqual(extra(tools, soloTools), arenaUtilities);
  assert.equal(stats("Dusty").maxMoves, 4);
  for (const bot of bots) {
    const { maxHP, maxMoves } = courierStats(bot);
    assert.equal(maxHP, stats(bot).maxHP);
    const quicker = { Dusty: 6, Overhead: 4 };
    assert.equal(maxMoves, quicker[bot] ?? stats(bot).maxMoves);
  }
  const run = launch({ bot: "Overhead", utility: "Hotfix" });
  assert.equal(run.bot, "Overhead");
  assert.ok(soloUtilities.includes(run.utility));
});

test("the stored clock of a generated board holds for every courier at its live speed", () => {
  const boards = [
    ["hill", "dom", "ctf"].flatMap((mode) =>
      ["large", "grand"].flatMap((size) =>
        [3, 4, 5].map((seed) => makeArena({ mode, size, seed })),
      ),
    ),
    ["dom", "ctf"].map((mode) => convertMode(base, mode)),
  ].flat();
  for (const board of boards) {
    const { byBot, price, roundCap } = priceArena(board);
    assert.equal(roundCap, board.roundCap);
    assert.deepEqual(price, board.price);
    assert.deepEqual(Object.keys(byBot), bots);
    assert.ok(!("Overhead" in price.byBot));
    for (const [bot, times] of Object.entries(byBot)) {
      const spent =
        board.mode === "ctf"
          ? [Math.max(...times.map(([o, r]) => o + r))]
          : times;
      spent.forEach((t, i) =>
        assert.ok(t <= price.legs[i], `${board.mode} ${bot} ${i}`),
      );
    }
    assert.deepEqual(normalizeArena(board).hash, board.hash);
  }
});

test("a shove says where each unit went", () => {
  const told = (s) => shove(s).lastEvent.message;
  const walker = { B1: "Biscuit" };
  assert.equal(told(match({}, {}, walker)), "A1 · B1 was pushed to 11,9.");
  assert.equal(told(match()), "A1 · B1 was pushed to 12,9. B1 slid 2 tiles.");
  // The far one moves first.
  assert.equal(
    told(match({}, { B2: [11, 9] }, walker)),
    "A1 · B2 was pushed to 12,9. B1 was pushed to 11,9.",
  );
  const ledge = [
    { voids: [[11, 9, 1]] },
    { A1: [9, 9, 1], B1: [10, 9, 1] },
    walker,
  ];
  assert.equal(told(match(...ledge)), "A1 · B1 fell to 11,9.");
  assert.equal(
    told(match(...ledge, { B1: { hp: 1 } })),
    "A1 · B1 was knocked out by the fall.",
  );
  // Fire below gets its own blame, whoever takes no damage from a fall or
  // has a point left after it.
  for (const [bot, hp] of [
    ["Overhead", 1],
    ["Faxwell", 1],
    ["Reboot", 1],
    ["Biscuit", 2],
  ]) {
    const s = match(ledge[0], ledge[1], { B1: bot }, { B1: { hp } });
    s.fires = [{ at: [11, 9], remaining: 2, burned: 0 }];
    assert.equal(told(s), "A1 · B1 was knocked out.", bot);
  }
});

test("a worker pushed onto the bus stripe has boarded, by a shove or a punch", () => {
  const board = makeArena({ mode: "escort", seed: 1 });
  const s = createMatch(
    board,
    ["A1", "A2"].map((id, i) => ({
      id,
      team: "A",
      name: id,
      bot: ["Otto", "Biscuit"][i],
      control: "Agent",
      weapon: "Boinger",
      utility: "Forklift",
    })),
  );
  const [me] = s.seats,
    [worker] = s.workers;
  // A bus tile with two open tiles in line before it.
  const [from, at] = board.bus
    .flatMap((stop) =>
      cardinal.map(([x, y]) => [
        offset(stop, [-2 * x, -2 * y]),
        offset(stop, [-x, -y]),
      ]),
    )
    .find((line) => line.every((p) => open(s, p) && !has(board.bus, p)));
  me.pos = from;
  Object.assign(worker, { pos: at, hp: 3 });
  for (const [action, text] of [
    ["shove", /· W1 boarded the bus\.$/],
    ["use", /W1 lost 2 HP and boarded the bus\.$/],
  ]) {
    const next = playMatch(s, { action, target: at }).at(-1);
    assert.equal(next.aboard, 1);
    assert.match(next.lastEvent.message, text);
  }
});
