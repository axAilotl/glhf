import test from "node:test";
import assert from "node:assert/strict";
import { generator, makeArena, normalizeArena } from "./arenas.js";
import { LAYERS, atFloor, has } from "./board.js";
import {
  arenaGraph,
  arenaPath,
  flood,
  tileIndex,
  tilePoint,
} from "./board-size.js";
import { chassis, driveOf, drives, sizeOf } from "./catalog.js";
import { groundTiles, stepCost } from "./ground.js";
import { captureTurns, priceArena, roundsFor } from "./route-budget.js";
import { convertMode } from "./foundry/convert.js";
import { cellsFor, paint, palette } from "./foundry/paint.js";
import { roomId } from "./foundry/recipes.js";
import { createMatch, matchOptions, playMatch } from "./match.js";
import { copyMatch, courier, directions, walkMatch } from "./match-movement.js";
import { open as free } from "./match-world.js";
import { matchPathSteps, movementAllowance } from "./movement-budget.js";
import { expireTurn, lobbyState, seatRequest, seatView } from "./match-room.js";
import { matchFrames, matchTape, normalizeMatchTape } from "./match-tape.js";
import { matchGear } from "./match-effects.js";
import { legsOf, matchStep } from "./match-pace.js";
import { highlights } from "./highlight-picks.js";
import { turnReport } from "./turn-report.js";
import { random } from "./seed.js";
import { readySeat } from "./any-kit.js";
import { buildRoomPayload, compactRoute } from "./compact-view.js";

// An open floor on both decks with a few lifts, so each test paints only what
// it is about.
const lifts = {
  hill: [
    [12, 4],
    [17, 4],
  ],
  ctf: [
    [11, 8],
    [18, 8],
    [8, 13],
    [21, 13],
  ],
};
function open(extra = {}, mode = "hill") {
  const base = makeArena({ mode, seed: 1, size: "large" });
  const bare = Object.fromEntries(LAYERS.map((k) => [k, []]));
  return normalizeArena({
    ...base,
    ...bare,
    elevators: lifts[mode],
    props: [],
    landmarks: [],
    ...extra,
  });
}
const ids = ["A1", "B1", "A2", "B2"];
function match(board, bots = {}, pos = {}) {
  const s = createMatch(
    board,
    ids.map((id) => ({
      id,
      team: id[0],
      name: id,
      bot: bots[id] ?? "Dusty",
      control: "Agent",
      weapon: "Glock",
      utility: "Bubble",
    })),
    "A",
  );
  for (const [id, at] of Object.entries(pos)) courier(s, id).pos = at;
  return s;
}
const path = (s, steps, allowSprint = false) =>
  playMatch(s, { action: "move_path", steps, allowSprint });
const wait = (s) => playMatch(s, { action: "wait" });
const east = (x, y, n, z) =>
  Array.from({ length: n }, (_, i) => ({
    at: atFloor([x + i, y], z),
    dir: "east",
  }));
const rides = (frames) => frames.filter((f) => f.lastEvent.action === "ride");

test("boards without ground features keep their fields, layout and hash", () => {
  const board = makeArena({ mode: "dom", seed: 4 });
  for (const key of ["rubble", "belts", "teamRamps"])
    assert.ok(!Object.hasOwn(board, key));
  const blank = { rubble: [], belts: [], teamRamps: { A: [], B: [] } };
  assert.deepEqual(normalizeArena({ ...board, ...blank }), board);
});

test("every chassis has a drive, and rubble costs wheels and two legs double", () => {
  assert.deepEqual(Object.keys(driveOf), Object.keys(chassis));
  const board = { rubble: [[3, 3]] };
  const price = (bot) => stepCost(board, [3, 3], bot);
  assert.deepEqual(
    Object.keys(chassis).filter((bot) => price(bot) === 2),
    ["Dusty", "Otto", "Reboot"],
  );
  assert.equal(price("Biscuit"), 1);
  assert.equal(stepCost(board, [3, 4], "Dusty"), 1);
  assert.equal(price("Overhead"), 1);
  assert.deepEqual(Object.keys(sizeOf), Object.keys(chassis));
  assert.deepEqual(drives.hover, {
    rubble: 1,
    belts: false,
    climbs: [],
    floats: true,
    slide: 2,
  });
});

test("rubble takes a regular move and a Sprint step together, or refuses", () => {
  const board = open({ rubble: [[10, 12]] });
  const s = match(board, {}, { A1: [9, 12] });
  courier(s).movesLeft = 1;
  assert.throws(() => path(s, ["east"]), /costs 2 moves with rubble. 1 avail/);
  const [next] = path(s, ["east"], true);
  const a = next.seats[0];
  assert.deepEqual(a.pos, [10, 12]);
  assert.deepEqual([a.movesLeft, a.sprintLeft, a.actionsLeft], [0, 1, 0]);
  assert.equal(next.lastEvent.sprint, true);
  // With no Sprint available, the last move alone cannot pay.
  courier(s).actionsLeft = 0;
  assert.throws(() => path(s, ["east"], true), /costs 2 moves/);
  assert.ok(!matchOptions(s).routes.some((r) => String(r.to) === "10,12"));
});

test("pushed couriers and drops pay nothing for rubble", () => {
  const board = open({ rubble: [[12, 12]], voids: [[12, 12, 1]] });
  const s = match(board, {}, { A1: [10, 12], B1: [11, 12] });
  const [shoved] = playMatch(s, { action: "shove", target: [11, 12] });
  const b = shoved.seats[1];
  assert.deepEqual(b.pos, [12, 12]);
  assert.equal(b.hp, b.maxHP);
  const above = match(board, {}, { A1: [11, 12, 1] });
  const [fell] = path(above, ["east"]);
  assert.deepEqual(fell.seats[0].pos, [12, 12]);
  assert.equal(fell.seats[0].movesLeft, 5);
  const drop = matchOptions(above).routes.find((r) => r.fallDamage === 1);
  assert.equal(drop.cost, 1);
});

// The preview is a promise. Every route it lists must be accepted for exactly
// its stated price, and every tile it leaves out must be out of reach.
test("previews and play agree over random rubble and team ramps", () => {
  const rng = random(77);
  for (let round = 0; round < 24; round++) {
    const spot = () => [6 + Math.floor(rng() * 9), 8 + Math.floor(rng() * 8)];
    const rubble = new Map(
      Array.from({ length: 30 }, spot).map((p) => [String(p), p]),
    );
    const ramp = spot();
    rubble.delete(String(ramp));
    const start = spot();
    if (String(start) === String(ramp)) continue;
    const bot = Object.keys(chassis)[round % Object.keys(chassis).length];
    const s = match(
      {
        ...open(),
        rubble: [...rubble.values()],
        teamRamps: { A: [ramp], B: [] },
      },
      { A1: bot },
      { A1: start },
    );
    if (round % 3 === 0) courier(s).movesLeft += 2;
    const a = courier(s);
    const all = a.movesLeft + 2;
    const { routes } = matchOptions(s);
    for (const r of routes) {
      const frames = path(s, r.steps, r.allowSprint);
      const end = frames.at(-1).seats[0];
      assert.equal(frames.length, r.steps.length);
      assert.deepEqual(end.pos, r.to);
      const left =
        end.movesLeft + (end.actionsLeft ? 2 : end.sprintLeft) || all - r.cost;
      assert.equal(all - left, r.cost, bot + " " + r.steps);
      assert.ok(r.steps.length <= 8);
    }
    const listed = new Set(routes.map((r) => String(r.to)));
    const graph = arenaGraph(
      s.board,
      bot,
      s.seats.filter((x) => x !== a).map((x) => x.pos),
      "A",
    );
    const { dist } = flood(graph, [tileIndex(s.board, a.pos)]);
    for (const [i, d] of dist.entries()) {
      const at = tilePoint(s.board, i);
      if (d <= 0) continue;
      if (d > all) assert.ok(!listed.has(String(at)), bot + " " + at);
      else if (all <= 8) assert.ok(listed.has(String(at)), bot + " " + at);
    }
  }
});

test("a weighted walk goes around rubble and prices both directions on entry", () => {
  const rubble = [9, 10, 11].map((y) => [10, y]);
  const board = open({ rubble });
  const around = arenaPath(board, [9, 10], [11, 10], "Dusty");
  assert.equal(around.length, 2);
  const graph = arenaGraph(board, "Dusty");
  const [a, b] = [
    [9, 10],
    [10, 10],
  ].map((p) => tileIndex(board, p));
  assert.equal(flood(graph, [a]).dist[b], 2);
  assert.equal(flood(graph, [b]).dist[a], 1);
  assert.equal(flood(graph, [b], undefined, true).dist[a], 2);
  assert.equal(flood(graph, [a], undefined, true).dist[b], 1);
  assert.equal(arenaGraph(board, "Tread").cost, undefined);
  const detour = open({ rubble: [...rubble, [11, 9], [11, 11], [12, 10]] });
  const { dist } = flood(arenaGraph(detour, "Dusty"), [a]);
  assert.equal(dist[tileIndex(detour, [11, 10])], 3);
});

test("pricing charges rubble by drive and cannot split a step across turns", () => {
  assert.equal(roundsFor(4, 12), 2);
  assert.equal(roundsFor(4, Array(6).fill(2)), 2);
  // Otto has five a turn, so the third rubble tile waits for the next one.
  assert.equal(roundsFor(3, [2, 2, 2, 2, 2]), 3);
  assert.deepEqual(captureTurns(3, [2, 2, 2], [1]), [2, 0]);
  const plain = open({}, "ctf");
  const [x, y, z] = plain.flags.B;
  const ring = [];
  for (let dx = -2; dx <= 2; dx++)
    for (let dy = -2; dy <= 2; dy++)
      if (dx || dy) ring.push(atFloor([x + dx, y + dy], z));
  const mirror = ring.map((p) => atFloor([plain.width - 1 - p[0], p[1]], p[2]));
  const taken = new Set(
    [
      ...Object.values(plain.chutes),
      ...Object.values(plain.flags),
      ...Object.values(plain.pads).flat(),
    ].map(String),
  );
  const rubble = [...ring, ...mirror].filter((p) => !taken.has(String(p)));
  const rough = open({ rubble }, "ctf");
  const total = (board, bot) =>
    Math.max(...board.price.byBot[bot].map(([o, r]) => o + r));
  assert.ok(total(rough, "Otto") > total(plain, "Otto"));
  assert.equal(total(rough, "Biscuit"), total(plain, "Biscuit"));
});

test("one-sided rubble fails the same fairness check", () => {
  const board = open();
  const [x] = board.pads.A[0];
  const wall = Array.from({ length: board.height }, (_, y) => [x + 2, y]);
  const two = [...wall, ...wall.map(([i, y]) => [i + 1, y])].filter(
    (p) => !has(board.elevators, p),
  );
  assert.throws(
    () => normalizeArena({ ...board, rubble: two }),
    /Opening differs/,
  );
});

test("a team ramp climbs for its own team only and anyone may stand on it", () => {
  const ramps = { A: [[10, 12]], B: [[19, 12]] };
  const board = open({ teamRamps: ramps });
  const s = match(board, {}, { A1: [10, 12], B1: [19, 12] });
  assert.deepEqual(path(s, ["climb"])[0].seats[0].pos, [10, 12, 1]);
  courier(s).pos = [10, 12, 1];
  assert.deepEqual(path(s, ["climb"])[0].seats[0].pos, [10, 12]);
  courier(s).pos = [18, 12];
  courier(s, "B1").pos = [1, 1];
  assert.deepEqual(path(s, ["east"])[0].seats[0].pos, [19, 12]);
  courier(s).pos = [19, 12];
  assert.throws(() => path(s, ["climb"]), /Blocked tile or connector/);
  assert.ok(!matchOptions(s).routes.some((r) => r.steps.includes("climb")));
});

test("access proofs and prices run once per team", () => {
  const teamRamps = {
    A: [
      [12, 4],
      [12, 18],
    ],
    B: [
      [17, 4],
      [17, 18],
    ],
  };
  const board = open({ elevators: [], teamRamps });
  const { routes, away } = priceArena(board);
  assert.equal(away.Dusty.length, routes.Dusty.length - 2);
  assert.throws(
    () => open({ elevators: [], teamRamps: { A: teamRamps.A, B: [[17, 4]] } }),
    /No route|one step|two independent|One courier/,
  );
});

test("validation refuses overlaps, bad belts and Last Bus", () => {
  assert.throws(
    () => open({ rubble: [[6, 12]], belts: east(6, 12, 1) }),
    /belts overlaps rubble/,
  );
  assert.throws(() => open({ rubble: [[12, 4]] }), /overlaps elevators/);
  assert.throws(
    () => open({ belts: [{ at: [6, 12], dir: "up" }] }),
    /Point each belt/,
  );
  assert.throws(
    () => open({ teamRamps: { A: [[6, 12]], B: [] }, voids: [[6, 12, 1]] }),
    /Team A ramp overlaps voids/,
  );
  const pads = makeArena({ mode: "hill", seed: 1, size: "large" }).pads;
  assert.throws(
    () => open({ belts: [{ at: pads.A[0], dir: "east" }] }),
    /overlaps/,
  );
  const bus = makeArena({ mode: "escort", seed: 1 });
  const free = Array.from({ length: bus.width }, (_, x) => [x, 1]).find((p) => {
    try {
      normalizeArena({ ...bus, rubble: [p] });
    } catch (e) {
      return /Last Bus has no/.test(e.message);
    }
  });
  assert.ok(free);
});

test("a belt carries the next courier two tiles before its turn", () => {
  const board = open({ belts: east(8, 12, 4) });
  const s = match(board, {}, { B1: [8, 12] });
  const frames = wait(s);
  assert.deepEqual(
    frames.map((f) => [f.lastEvent.seat, f.lastEvent.action]),
    [
      ["A1", "wait"],
      ["B1", "ride"],
      ["B1", "ride"],
    ],
  );
  const end = frames.at(-1);
  const b = courier(end);
  assert.deepEqual(b.pos, [10, 12]);
  assert.deepEqual([b.movesLeft, b.actionsLeft, b.trail.length], [6, 1, 0]);
  // Walking along it costs the usual one and never starts a ride.
  const [walked] = path(end, ["west"]);
  assert.equal(walked.seats[1].movesLeft, 5);
});

test("a route that ends on a belt names the way it carries you next turn", () => {
  const board = open({ belts: east(8, 12, 3) });
  const listed = (bot) => {
    const s = match(board, { A1: bot }, { A1: [8, 13] });
    return [s, matchOptions(s).routes];
  };
  const [s, routes] = listed("Dusty");
  const on = routes.filter((r) => r.belt);
  assert.deepEqual(on.map((r) => String(r.to)).sort(), [
    "10,12",
    "8,12",
    "9,12",
  ]);
  for (const { to, steps, allowSprint, belt } of on) {
    assert.equal(belt, "east");
    // Ending the turn there is what starts the ride.
    let frames = path(s, steps, allowSprint);
    do frames = wait(frames.at(-1));
    while (frames.at(-1).activeSeat !== "A1");
    assert.ok(rides(frames).length);
    assert.ok(courier(frames.at(-1)).pos[0] > to[0]);
  }
  assert.equal(compactRoute(on[0]).belt, "east");
  assert.ok(listed("Tread")[1].every((r) => !r.belt));
});

test("a belt delivers off its end, turns corners and stops at what is in the way", () => {
  const corner = [
    { at: [8, 12], dir: "east" },
    { at: [9, 12], dir: "south" },
  ];
  const ride = (extra, pos) =>
    wait(match(open(extra), {}, { B1: [8, 12], ...pos }));
  assert.deepEqual(
    rides(ride({ belts: corner })).map((f) => f.seats[1].pos),
    [
      [9, 12],
      [9, 13],
    ],
  );
  const one = ride({ belts: east(8, 12, 1) });
  assert.deepEqual(one.at(-1).seats[1].pos, [9, 12]);
  assert.equal(rides(one).length, 1);
  for (const extra of [{ walls: [[9, 12]] }, { crates: [[9, 12]] }])
    assert.equal(rides(ride({ belts: east(8, 12, 1), ...extra })).length, 0);
  const blocked = ride({ belts: east(8, 12, 3) }, { A2: [10, 12] });
  assert.deepEqual(blocked.at(-1).seats[1].pos, [9, 12]);
});

test("a belt off a ledge is a normal fall, and a disabled rider passes", () => {
  const extra = { belts: east(8, 12, 1, 1), voids: [[9, 12, 1]] };
  const s = match(open(extra), {}, { B1: [8, 12, 1] });
  const fell = wait(s).at(-1);
  assert.deepEqual(fell.seats[1].pos, [9, 12]);
  assert.equal(fell.seats[1].hp, 1);
  assert.equal(fell.lastEvent.stop, "fall");
  assert.equal(fell.activeSeat, "B1");
  courier(s, "B1").hp = 1;
  const out = wait(s).at(-1);
  assert.equal(out.seats[1].hp, 0);
  assert.deepEqual(out.lastEvent.disabled, ["B1"]);
  assert.equal(out.activeSeat, "A2");
  assert.equal(out.turnIndex, 3);
  const taken = match(
    open(extra),
    { B1: "Stampede" },
    { B1: [8, 12, 1], A2: [9, 12] },
  );
  assert.equal(rides(wait(taken)).length, 0);
  // A rival's own drop just before must not cancel the next ride.
  const both = match(open(extra), {}, { A1: [10, 12, 1], B1: [8, 12, 1] });
  both.seats[0].movesLeft = 1;
  both.seats[0].actionsLeft = 0;
  const frames = path(both, ["west"]);
  assert.equal(frames[0].lastEvent.stop, "fall");
  assert.equal(frames.length, 1);
  const clear = match(
    open({ belts: east(8, 12, 2), voids: [[12, 12, 1]] }),
    {},
    { A1: [11, 12, 1], B1: [8, 12] },
  );
  clear.seats[0].movesLeft = 1;
  clear.seats[0].actionsLeft = 0;
  assert.equal(rides(path(clear, ["east"])).length, 2);
});

test("rides touch sauce, supplies and flags, and carry rooted couriers", () => {
  const s = match(
    open({ belts: east(8, 12, 2), boosts: [[10, 12]] }),
    {},
    { B1: [8, 12] },
  );
  s.fires.push({ at: [9, 12], remaining: 3 });
  courier(s, "B1").stun = 1;
  const frames = wait(s);
  assert.deepEqual(
    frames.map((f) => f.lastEvent.stop),
    [undefined, "damage", "pickup"],
  );
  const b = courier(frames.at(-1));
  assert.deepEqual([b.hp, b.movesLeft, b.actionsLeft], [1, 0, 1]);
  assert.equal(frames.at(-1).boosts.length, 0);
  const ctf = open({}, "ctf");
  const [x, y, z] = ctf.chutes.B;
  const home = match(
    open({ belts: [{ at: atFloor([x + 1, y], z), dir: "west" }] }, "ctf"),
    {},
    { B1: atFloor([x + 1, y], z) },
  );
  courier(home, "B1").flag = "A";
  Object.assign(home.flags.A, { at: null, carrier: "B1" });
  assert.equal(wait(home).at(-1).score.B, 1);
});

function room(board, pos) {
  const r = lobbyState({
    board,
    teamSize: 2,
    hostSeat: null,
    controls: Object.fromEntries(ids.map((id) => [id, "Agent"])),
    opener: "A",
  });
  for (const id of ids) readySeat(r, id, true);
  const { initial } = seatRequest(r, "host", false, "launch", {
    revision: r.revision,
  });
  for (const [id, at] of Object.entries(pos)) courier(r.state, id).pos = at;
  const entries = [{ delta: initial }];
  for (const [id, at] of Object.entries(pos))
    initial.seats[ids.indexOf(id)].pos = at;
  return { r, entries };
}

test("a ride after a timeout is recorded apart from any player's play", () => {
  const { r, entries } = room(open({ belts: east(8, 12, 4) }), { B1: [8, 12] });
  r.openingIdle = { A1: 0, B1: 0 };
  entries.push(...expireTurn(r, r.deadline + 1));
  const events = entries.slice(1).map((f) => f.event);
  assert.deepEqual(
    events.map((e) => [e.seat, e.action, e.timeout, e.turnIndex]),
    [
      ["A1", "wait", true, 1],
      ["B1", "ride", undefined, 2],
      ["B1", "ride", undefined, 2],
    ],
  );
  assert.equal(events[0].remaining, 0);
  assert.equal(events[1].remaining, events[2].remaining);
  assert.equal(r.openingIdle.B1, 0);
  assert.ok(events.slice(1).every((e) => !("actionSource" in e)));
  const view = seatView(r, "B1", { full: true });
  assert.equal(view.field.ground.beltRide, 2);
  assert.match(view.field.L0, /@>/);
  assert.match(view.field.key, /\^ > v < belt/);
  // B1 then plays, and only that play reports steps and timing.
  const played = seatRequest(r, "B1", true, "play", {
    revision: r.revision,
    action: "move_path",
    steps: ["north"],
    actionSource: "live",
  });
  entries.push(...played.deltas);
  assert.equal(played.moveResult.executed, 1);
  while (r.state.phase === "playing")
    entries.push(...expireTurn(r, r.deadline + 1));
  r.created = new Date().toISOString();
  const tape = normalizeMatchTape(
    JSON.parse(JSON.stringify(matchTape(r, entries))),
  );
  const frames = [...matchFrames(tape)];
  assert.deepEqual(frames.at(-1).seats[1].pos, r.state.seats[1].pos);
  const row = turnReport(r, tape).find((s) => s.id === "B1");
  assert.equal(row.acted, 1);
  assert.equal(row.actionSources.live, 1);
  assert.equal(row.partial, 1);
  assert.equal(row.holds, 0);
  const firstMiss = turnReport(r, { ...tape, events: tape.events.slice(0, 3) });
  assert.equal(firstMiss.find((s) => s.id === "B1").turns, 0);
  assert.ok(
    highlights(tape).every((h) => tape.events[h.end - 1].action !== "ride"),
  );
  // Each tile is its own step, carried without a stride.
  const step = matchStep(frames[1], frames[2]);
  assert.deepEqual(
    matchGear(frames[1], frames[2]).map((e) => e.kind),
    ["ride"],
  );
  assert.equal(legsOf(step, "B1")[0].slide, true);
});

test("a ride never joins the previous player's move result", () => {
  const { r } = room(open({ belts: east(8, 12, 4) }), { B1: [8, 12] });
  const { moveResult, deltas } = seatRequest(r, "A1", true, "play", {
    revision: r.revision,
    action: "wait",
    note: "Holding here.",
  });
  assert.equal(deltas.length, 3);
  assert.equal(moveResult.executed, 1);
  assert.equal(moveResult.stop, "complete");
  assert.equal(deltas[1].event.note, undefined);
});

test("the field guide marks ramps by team and walks by true cost", () => {
  const board = open({
    teamRamps: { A: [[10, 12]], B: [[19, 12]] },
    rubble: [[11, 12]],
  });
  const { r } = room(board, { A1: [10, 11] });
  const field = seatView(r, "A1", { full: true }).field;
  const row = field.L0.split("\n")[12];
  assert.equal(row[10] + row[11] + row[19], "T:t");
  assert.deepEqual(field.usable.teamRamps, [[10, 12]]);
  assert.equal(field.ground.rubbleCost, 2);
  const rival = seatView(r, "B1", { full: true }).field;
  assert.equal(rival.L0.split("\n")[12][19], "T");
});

test("brushes paint, replace and clear each feature", () => {
  const b = structuredClone(open());
  const names = palette(b);
  assert.equal(names.teamRampA, "Team A ramp");
  assert.ok(!("rubble" in palette(makeArena({ mode: "escort", seed: 1 }))));
  paint(b, [10, 12], "rubble");
  paint(b, [10, 12], "belt-south");
  assert.ok(!b.rubble);
  assert.deepEqual(b.belts, [{ at: [10, 12], dir: "south" }]);
  assert.equal(cellsFor(b, 0).get("10,12").mark, "↓");
  paint(b, [10, 12, 1], "teamRampB");
  assert.ok(!b.belts);
  assert.deepEqual(b.teamRamps, { A: [], B: [[10, 12]] });
  assert.equal(cellsFor(b, 1).get("10,12,1").label, "Team B ramp");
  paint(b, [10, 12], "floor");
  assert.ok(!b.teamRamps);
  assert.deepEqual(normalizeArena(b), open());
});

test("order of painting never changes the saved board", () => {
  const features = {
    rubble: [
      [12, 12],
      [10, 12],
    ],
    belts: [...east(14, 18, 2)].reverse(),
  };
  const sorted = {
    rubble: [...features.rubble].reverse(),
    belts: east(14, 18, 2),
  };
  assert.equal(open(features).hash, open(sorted).hash);
});

test("converting keeps the ground except in Last Bus, and locks keep rooms", () => {
  const made = makeArena({ mode: "dom", seed: 9 });
  const clear = [];
  for (let x = 1; x < made.width / 2 - 1 && clear.length < 6; x++)
    for (let y = 1; y < made.height - 1; y++) {
      const pair = [
        [x, y],
        [made.width - 1 - x, y],
      ];
      try {
        normalizeArena({ ...made, rubble: pair });
        clear.push(pair);
        break;
      } catch {
        /* Something already stands there. */
      }
    }
  const board = normalizeArena({
    ...made,
    rubble: clear[0],
    belts: clear[1].map((at) => ({ at, dir: "north" })),
  });
  const hill = convertMode(board, "hill");
  assert.deepEqual(hill.rubble, board.rubble);
  assert.deepEqual(hill.belts, board.belts);
  assert.equal(groundTiles(convertMode(board, "escort")).length, 0);
  const lock = roomId(board, clear[0][0]);
  const next = makeArena({ ...board, seed: 10, locks: [lock], base: board });
  assert.deepEqual(next.rubble, board.rubble);
  const kept = board.belts.filter((b) => roomId(board, b.at) === lock);
  assert.ok((next.belts?.length ?? 0) >= kept.length);
});

test("a play before a belt ride is told in its own reply", async () => {
  const { r } = room(open({ belts: east(8, 12, 4) }), {
    B2: [20, 16],
  });
  while (r.state.activeSeat !== "B2")
    seatRequest(r, r.state.activeSeat, true, "play", {
      revision: r.revision,
      action: "wait",
    });
  // B opens the second round, so this wait puts B1 on the belt.
  courier(r.state, "B1").pos = [8, 12];
  Object.assign(courier(r.state, "B2"), { shield: 2, shieldHP: 2 });
  r.state.fires = [{ at: [20, 16], remaining: 2, burned: 0 }];
  const args = { revision: r.revision, action: "wait", compact: true };
  const result = seatRequest(r, "B2", true, "play", args);
  const { payload } = await buildRoomPayload({
    r,
    who: "B2",
    mcp: true,
    name: "play",
    args,
    result,
    seatView,
  });
  assert.equal(payload.lastEvent.action, "ride");
  const [play, ...ride] = payload.events;
  assert.deepEqual(
    [play.seat, play.action, play.shieldHits],
    ["B2", "wait", [{ id: "B2", remaining: 1 }]],
  );
  assert.ok(ride.length && ride.every((e) => e.action === "ride"));
});

// Every tile a walk without a drop reaches, tried step by step, with the
// number of steps. Going on from a tile again only matters with more moves left
// or with the workers in other places.
function walks(s) {
  const { id, pos } = courier(s);
  const reached = new Map([[String(pos), 0]]);
  const most = new Map();
  const longest = matchPathSteps(s.board);
  let row = [s];
  for (let n = 1; n <= longest; n++) {
    const further = [];
    for (const at of row)
      for (const step of directions) {
        const next = copyMatch(at);
        try {
          if (walkMatch(next, step, true)) continue;
        } catch {
          continue; // No moves left for it.
        }
        const { stop, to } = next.lastEvent;
        const left = movementAllowance(courier(next, id), true);
        if (stop === "fall") continue;
        if (!reached.has(String(to))) reached.set(String(to), n);
        const place = [to, ...next.workers.map((w) => w.pos)].join(" ");
        if (stop || most.get(place) >= left) continue;
        most.set(place, left);
        further.push(next);
      }
    row = further;
  }
  reached.delete(String(pos));
  return reached;
}

test("a drop never hides a walk, and stands beside it only when shorter or cheaper", () => {
  const rng = random(5);
  const names = Object.keys(chassis);
  let both = 0;
  for (let round = 0; round < 40; round++) {
    const mode = ["hill", "ctf", "dom"][round % 3];
    const size = round % 8 === 7 ? "grand" : "compact";
    const board = makeArena({
      mode,
      seed: 100 + round,
      size,
      generatorVersion: generator,
    });
    const s = match(board, { A1: names[round % names.length], B1: "Otto" });
    const ledges = [];
    for (let x = 0; x < board.width; x++)
      for (let y = 0; y < board.height; y++)
        if (free(s, [x, y, 1])) ledges.push([x, y, 1]);
    const a = courier(s);
    a.pos = ledges[Math.floor(rng() * ledges.length)];
    const where = [round, a.bot, a.pos].join(" ");
    const { routes } = matchOptions(s);
    const walk = new Map(),
      drop = new Map();
    for (const r of routes)
      (r.stop === "fall" ? drop : walk).set(String(r.to), r);
    assert.equal(walk.size + drop.size, routes.length, where);
    const reached = walks(s);
    assert.deepEqual(
      [...walk.keys()].sort(),
      [...reached.keys()].sort(),
      where,
    );
    for (const [to, r] of drop) {
      if (!walk.has(to)) continue;
      both++;
      const { steps, cost } = walk.get(to);
      assert.ok(r.steps.length < steps.length || r.cost < cost, where);
    }
  }
  assert.ok(both > 20, both + " tiles with a walk and a drop");
});

test("a drop that costs as much as a walk and is no shorter is not listed", () => {
  // The drop is found before the walk here.
  const board = open({
    rubble: [
      [11, 1, 1],
      [11, 2],
      [11, 3],
      [12, 0, 1],
      [12, 2],
      [12, 3],
    ],
    voids: [[11, 0, 1]],
  });
  const { routes } = matchOptions(match(board, {}, { A1: [12, 4] }));
  const there = routes.filter((r) => String(r.to) === "11,0");
  assert.deepEqual(
    there.map((r) => [r.stop === "fall", r.steps.length, r.cost]),
    [[false, 5, 7]],
  );
});

test("a line of workers hides no walk and no shorter one", () => {
  const rng = random(9);
  let led = 0,
    seen = 0;
  for (let round = 0; round < 24; round++) {
    const mode = round % 3 ? "escort" : "overtime";
    const board = makeArena({ mode, seed: 1 + round });
    const crew = mode === "escort" ? ["A1", "A2"] : ["A1", "A2", "A3", "A4"];
    const s = createMatch(
      board,
      crew.map((id, i) => ({
        id,
        team: "A",
        name: id,
        bot: ["Otto", "Biscuit", "Reboot", "Tread"][i],
        control: "Agent",
        weapon: "Glock",
        utility: "Bubble",
      })),
      "A",
    );
    const a = courier(s);
    const tiles = [];
    for (let x = 1; x < board.width - 1; x++)
      for (let y = 1; y < board.height - 1; y++)
        if (free(s, [x, y])) tiles.push([x, y]);
    const pick = (list) => list[Math.floor(rng() * list.length)];
    const beside = ([x, y]) =>
      [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ].filter((p) => free(s, p));
    a.pos = pick(tiles);
    let end = a.pos;
    for (const w of s.workers.slice(0, round % 5)) {
      const next = beside(end);
      if (!next.length) break;
      Object.assign(w, { pos: pick(next), leader: "A1", order: ++led });
      end = w.pos;
    }
    const near = tiles.filter(
      ([x, y]) =>
        free(s, [x, y]) && Math.abs(x - a.pos[0]) + Math.abs(y - a.pos[1]) < 5,
    );
    if (s.patrol[0]) s.patrol[0].pos = pick(near);
    const { routes } = matchOptions(s);
    seen += routes.some((r) => r.stop === "threat");
    // No rubble here, so every step costs one move.
    assert.deepEqual(
      routes
        .filter((r) => r.stop !== "fall")
        .map((r) => [String(r.to), r.cost])
        .sort(),
      [...walks(s)].sort(),
      [mode, round, a.pos].join(" "),
    );
  }
  assert.ok(led > 20 && seen > 5, [led, seen].join());
});

test("a walk that a picketer stops does not hide the way past it", () => {
  const board = {
    ...makeArena({ mode: "overtime", seed: 1 }),
    ...Object.fromEntries(LAYERS.map((k) => [k, []])),
  };
  const s = createMatch(
    board,
    ["A1", "A2", "A3", "A4"].map((id, i) => ({
      id,
      team: "A",
      name: id,
      bot: ["Otto", "Biscuit", "Reboot", "Tread"][i],
      control: "Agent",
      weapon: "Glock",
      utility: "Bubble",
    })),
    "A",
  );
  const [a, ...others] = s.seats;
  Object.assign(a, { pos: [8, 8], movesLeft: 3, actionsLeft: 0 });
  others.forEach((u, i) => (u.pos = [1, 1 + i]));
  const at = [
    [8, 9],
    [9, 9],
    [10, 7],
  ];
  s.patrol = at.map((pos, i) => ({
    ...{ id: "P" + i, kind: "picketer", name: "Intern", tier: 1 },
    ...{ hp: 1, stun: 0, pos },
  }));
  s.crates = [[8, 6]];
  s.crateHP = [3];
  // North, then east comes into reach of P2 and stops. East, then north was in
  // reach of one of them all along, and only it goes on.
  const { routes } = matchOptions(s);
  const to = (p) => routes.find((r) => String(r.to) === String(p));
  assert.equal(to([9, 7]).stop, "threat");
  assert.deepEqual(to([9, 6]).steps, ["east", "north", "north"]);
  assert.deepEqual(
    routes.map((r) => String(r.to)).sort(),
    [...walks(s).keys()].sort(),
  );
});

test("a blocked step names what is in the way", () => {
  const board = open({
    walls: [[9, 11]],
    voids: [
      [8, 12],
      [20, 9, 1],
    ],
    teamRamps: { A: [], B: [[4, 4]] },
  });
  const { r } = room(board, { A1: [9, 12], A2: [11, 12] });
  const play = (steps) =>
    seatRequest(r, "A1", true, "play", {
      revision: r.revision,
      action: "move_path",
      steps,
    });
  const refused = (step, text) =>
    assert.throws(() => play([step]), {
      message: `Blocked tile or connector. ${text}.`,
    });
  refused("north", "north to 9,11: wall");
  refused("west", "west to 8,12: gap");
  refused("climb", "climb at 9,12: no connector you can use");
  r.state.crates = [[9, 13]];
  r.state.crateHP = [3];
  refused("south", "south to 9,13: crate");
  const { moveResult } = play(["east", "east"]);
  assert.equal(moveResult.executed, 1);
  assert.equal(moveResult.stop, "blocked");
  assert.equal(moveResult.blocker, "east to 11,12: A2");
  refused("east", "east to 11,12: A2");
  assert.equal(play(["north"]).moveResult.blocker, undefined);
  const me = courier(r.state, "A1");
  me.pos = [0, 9];
  refused("west", "west: map edge");
  // The ramp of the other side, and a drop onto a robot under the ledge.
  me.pos = [4, 4];
  refused("climb", "climb at 4,4: no connector you can use");
  me.pos = [19, 9, 1];
  courier(r.state, "B1").pos = [20, 9];
  refused("east", "east to 20,9: B1");
  // A connector that can be used, with somebody at the other end.
  me.pos = [12, 4];
  courier(r.state, "B1").pos = [12, 4, 1];
  refused("climb", "climb to 12,4,1: B1");
  const vault = makeArena({ mode: "drill", seed: 1 });
  const s = createMatch(
    vault,
    ["A1", "A2", "A3", "A4"].map((id, i) => ({
      id,
      team: "A",
      name: id,
      bot: Object.keys(chassis)[i],
      control: "Agent",
      weapon: "Glock",
      utility: "Bubble",
    })),
  );
  const steps = [
    ["east", -1, 0],
    ["west", 1, 0],
    ["south", 0, -1],
    ["north", 0, 1],
  ];
  // Stands beside a tile and walks into it.
  const into = ([x, y]) => {
    for (const [step, dx, dy] of steps) {
      const from = [x + dx, y + dy];
      if (!free(s, from)) continue;
      courier(s).pos = from;
      return () => path(s, [step]);
    }
  };
  assert.throws(into(vault.gate), /: locked gate\.$/);
  const fence = vault.fence.find((p) => into(p));
  assert.throws(into(fence), /: fence\.$/);
});
