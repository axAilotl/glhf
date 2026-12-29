import { draftSegment } from "./parcel-segment.js";
import { segmentCueCard } from "./parcel-ai.js";
import test from "node:test";
import assert from "node:assert/strict";
import { makeArena, normalizeArena } from "./arenas.js";
import { same, has, floorOf, offset, distance } from "./board.js";
import { arenaGraph, flood, tileIndex } from "./board-size.js";
import { rosterFor, formatProblem } from "./roster.js";
import { anyKit, readySeat } from "./any-kit.js";
import { lobbyState, seatRequest, seatView } from "./match-room.js";
import { playChain } from "./play-chain.js";
import { agentTools } from "./agent-protocol.js";
import { matchTape, matchFrames, normalizeMatchTape } from "./match-tape.js";
import { playMatch, matchOptions, createMatch } from "./match.js";
import { courier } from "./match-movement.js";
import { damage, open, contact, hitAt } from "./match-world.js";
import { waveInfo, warning } from "./modes/operations.js";
import { rumbleRoom, scenarioGoals, isSquad } from "./modes/scenarios.js";
import { drawLeads, leadPolicy } from "./shift-lead.js";
import { localBooth } from "./broadcast.js";
import { boothLine } from "./match-booth.js";
import { matchOutcome } from "./match-outcome.js";
import { matchResult } from "./result-title.js";
import { studyMatch } from "./match-study.js";
import { cardDetails } from "./card-layout.js";
import { pools, privateLobby, registration } from "./agent-games.js";

const setup = (
  mode,
  teamSize = isSquad(mode) ? 4 : 2,
  extras = {},
  size = "large",
) => {
  const b = makeArena({ mode, seed: 1, size });
  const ids = rosterFor(mode, teamSize);
  const slots = ids.map((id, i) => ({
    id,
    team: id[0],
    name: id,
    control: "Agent",
    ...anyKit,
    bot: ["Faxwell", "Dusty", "Reboot", "Otto", "Biscuit", "Overhead"][i],
    ...extras[id],
  }));
  return createMatch(b, slots, "A", {
    flightPlan: [
      { gate: 0, other: 1 },
      { gate: 2, other: 0 },
      { gate: 1, other: 2 },
    ],
  });
};
function launch(mode, n, shiftLead, kits) {
  const ids = rosterFor(mode, n);
  const room = lobbyState({
    generate: { mode, seed: 1 },
    opener: "A",
    hostSeat: null,
    teamSize: n,
    shiftLead,
    controls: Object.fromEntries(ids.map((id) => [id, "Agent"])),
  });
  for (const [i, id] of ids.entries()) {
    if (kits)
      seatRequest(room, id, true, "loadout", {
        revision: room.revision,
        ...kits[i],
      });
    readySeat(room, id, true);
  }
  const { initial } = seatRequest(room, "host", false, "launch", {
    revision: room.revision,
  });
  const entries = [{ delta: initial }];
  const act = (action = "wait", args = {}) => {
    const accepted = seatRequest(room, room.state.activeSeat, true, "play", {
      revision: room.revision,
      action,
      ...args,
    });
    entries.push(...accepted.deltas);
  };
  return { room, entries, act };
}
function step(s, action = "wait", args = {}) {
  return playMatch(s, { action, ...args }).at(-1);
}
function through(s, round = s.round) {
  let n = 0;
  while (s.phase === "playing" && s.round <= round && n++ < 200) s = step(s);
  assert(n < 200);
  return s;
}

test("scenario maps regenerate from bounded specs, with accessible sites on both floors", () => {
  const seen = new Set();
  for (const mode of Object.keys(scenarioGoals))
    for (const size of ["large", "grand"])
      for (const seed of [1, 2, 3, 6, 12, 42]) {
        const b = makeArena({ mode, size, seed });
        const copy = normalizeArena({
          ...structuredClone(b),
          roundCap: 1,
          spawns: [],
          walls: [],
        });
        assert.deepEqual(copy, b, mode + " at seed " + seed);
        const graph = arenaGraph({ ...b, gateOpen: true }, "Otto");
        const { dist } = flood(graph, [tileIndex(b, b.pads.A[0])]);
        const points = [
          ...Object.values(b.pads).flat(),
          ...b.spawns,
          ...b.repairs,
          ...b.ammoAt,
          ...b.boosts,
          ...b.zones.flatMap((z) => z.tiles),
        ];
        if (mode === "drill") {
          assert.equal(b.plates.length, 2);
          seen.add(String(b.keyAt));
          points.push(b.keyAt, b.gate, ...b.plates, b.packageAt, b.dock);
          const yard = flood(arenaGraph(b, "Otto"), [
            tileIndex(b, b.pads.A[0]),
          ]);
          assert.ok(yard.dist[tileIndex(b, b.keyAt)] >= 0);
          for (const at of [...b.plates, b.packageAt])
            assert.equal(yard.dist[tileIndex(b, at)], -1);
        } else if (mode === "flights") {
          assert.equal(b.gates.length, 3);
          points.push(
            ...b.displays,
            ...b.gates.flatMap((g) => g.tiles),
            ...b.customs,
            ...Object.values(b.depots),
          );
        } else if (mode === "rumble") {
          assert.equal(Object.keys(b.pads).length, rumbleRoom[size]);
          points.push(...Object.values(b.returns).flat(2));
        } else {
          assert.equal(b.pads.A.length, 6);
          assert.equal(b.schedule.length, 5);
          assert.ok(b.spawns.length >= 11);
          assert.ok(
            b.spawns.every((p) =>
              b.pads.A.every((pad) => distance(p, pad) > 2),
            ),
          );
        }
        for (const p of points)
          assert.ok(
            dist[tileIndex(b, p)] >= 0,
            mode + " " + p + " seed " + seed,
          );
      }
  assert.ok(seen.size >= 3);
  assert.throws(() => makeArena({ mode: "flights", size: "compact" }));
  assert.equal(formatProblem(makeArena({ mode: "flights" }), 1) != null, true);
});

test("both Flights crews have identical approaches to every shared gate and supply", () => {
  for (const size of ["large", "grand"]) {
    const b = makeArena({ mode: "flights", size });
    const mirror = ([x, y, ...z]) => [b.width - 1 - x, y, ...z];
    assert.deepEqual(b.pads.A.map(mirror), b.pads.B);
    assert.deepEqual(mirror(b.depots.A), b.depots.B);
    for (const layer of [
      "walls",
      "crates",
      "voids",
      "repairs",
      "ammoAt",
      "boxesAt",
      "boosts",
      "elevators",
      "ramps",
      "customs",
      "displays",
    ]) {
      const sites = new Set(b[layer].map(String));
      assert.deepEqual(
        new Set(b[layer].map((p) => String(mirror(p)))),
        sites,
        layer,
      );
    }
    const graph = arenaGraph(b, "Otto");
    const cost = (t) => {
      const { dist } = flood(graph, [tileIndex(b, b.depots[t])]);
      return b.gates.map((g) =>
        Math.min(...g.tiles.map((p) => dist[tileIndex(b, p)])),
      );
    };
    assert.deepEqual(cost("A"), cost("B"));
    assert.ok(cost("A").every((n) => n > 0));
  }
  assert.throws(
    () => makeArena({ mode: "drill", density: "dense" }),
    /fixed layouts/,
  );
  assert.throws(
    () => makeArena({ mode: "flights", recipe: "bus" }),
    /fixed layouts/,
  );
  assert.throws(
    () => makeArena({ mode: "overtime", locks: [0] }),
    /room locks/,
  );
});

test("Fire Drill keeps the archive locked even after vaulting, breaching or unlocking the perimeter", () => {
  const s = setup("drill", 4, { A1: { utility: "Jetpack" } });
  const a = courier(s),
    b = s.board;
  assert.ok(!open(s, b.gate));
  assert.ok(!open(s, b.fence[0]));
  a.pos = offset(b.gate, [-1, -1]);
  const over = offset(a.pos, [2, 0]);
  assert.throws(() => step(s, "east"), /Blocked/);
  assert.ok(has(matchOptions(s).targets.use_utility, over));
  assert.deepEqual(
    courier(step(s, "use_utility", { target: over }), "A1").pos,
    over,
  );
  a.pos = offset(b.gate, [-1, 3]);
  const catwalk = [b.gate[0] + 1, b.gate[1] + 3, 1];
  assert.ok(has(matchOptions(s).targets.grapple, catwalk));
  const onDeck = step(s, "grapple", { target: catwalk });
  assert.deepEqual(courier(onDeck, "A1").pos, catwalk);
  assert.equal(onDeck.mission.gateOpen, false);
  assert.equal(onDeck.mission.charge, 0);
  const seam = b.crates[0];
  hitAt(s, seam, 3);
  assert.ok(open(s, seam));
  a.pos = b.keyAt;
  contact(s, a);
  assert.ok(open(s, b.gate));
  assert.equal(s.mission.gateOpen, true);
  a.pos = b.packageAt;
  contact(s, a);
  assert.equal(a.parcel, false);
  assert.equal(s.parcel, null);
  assert.equal(s.mission.charge, 0);
});

test("Stampede can set down the glass, step clear and let Dusty take it", () => {
  const s = setup("drill", 4, { A1: { bot: "Stampede" } });
  const a = courier(s),
    terminal = s.board.packageAt;
  assert.equal(matchOptions(s).targets.drop, undefined);
  assert.throws(() => step(s, "drop"));
  s.mission.charge = 3;
  s.parcel = a.pos = terminal;
  contact(s, a);
  courier(s, "A2").pos = offset(terminal, [-1, 0]);
  assert.deepEqual(matchOptions(s).targets.drop, [terminal]);
  assert.throws(() => step(s, "drop", { target: offset(terminal, [0, 1]) }));
  const loose = step(s, "drop");
  assert.equal(courier(loose).parcel, false);
  assert.deepEqual(loose.parcel, terminal);
  assert.equal(courier(loose).actionsLeft, 0);
  assert.equal(courier(loose).movesLeft, 1);
  assert.equal(matchOptions(loose).targets.drop, undefined);
  const clear = step(loose, "south");
  assert.deepEqual(clear.parcel, terminal);
  assert.equal(clear.activeSeat, "A2");
  const next = step(clear, "east");
  assert.equal(courier(next, "A2").parcel, true);
  assert.equal(next.parcel, null);
  assert.equal(courier(next, "A2").movesLeft, 4);
  assert.equal(matchOptions(next).canSprint, false);
});

test("Arc through a picketer disarms Stampede even while the carrier survives and stays put", () => {
  const s = setup("drill", 4, {
    A1: { weapon: "Arc" },
    A2: { bot: "Stampede" },
    A3: { bot: "Dusty" },
  });
  const [gunner, carrier, runner] = s.seats;
  gunner.pos = [19, 12, 1];
  carrier.pos = [20, 12, 1];
  carrier.parcel = true;
  runner.pos = [18, 12, 1];
  s.mission.charge = 3;
  const target = [20, 13, 1];
  s.patrol = [{ id: "P6", pos: target, hp: 3, kind: "picketer" }];
  assert.equal(has(matchOptions(s).targets.use, carrier.pos), false);
  const next = step(s, "use", { target });
  assert.deepEqual(next.lastEvent.disabled, ["A3"]);
  assert.equal(next.seats[1].hp, 7);
  assert.deepEqual(next.seats[1].pos, carrier.pos);
  assert.equal(next.seats[1].parcel, false);
  assert.deepEqual(next.parcel, carrier.pos);
});

test("Fire Drill picketers pass a free hit or a decoy for a reachable, uncovered glass carrier", () => {
  const s = setup("drill", 4, { A2: { bot: "Stampede" } });
  const [near, carrier] = s.seats;
  const [x, y, z] = s.board.packageAt;
  s.mission.charge = 3;
  s.parcel = carrier.pos = [x, y, z];
  contact(s, carrier);
  near.pos = [x - 1, y + 2, z];
  const pos = [x, y + 2, z];
  assert.ok(open(s, pos));
  s.patrol = [
    {
      id: "P0",
      pos,
      name: "Rookie",
      kind: "picketer",
      chaser: true,
      tier: 1,
      hp: 2,
      stun: 0,
    },
  ];
  const after = through(s);
  assert.equal(after.patrol[0].pursuit, carrier.id);
  assert.equal(after.seats[0].hp, near.hp);
  assert.equal(after.seats[1].hp, carrier.hp - 1);

  const bait = offset(pos, [1, 0]);
  assert.ok(open(s, bait));
  s.doubles = [
    {
      id: "DA1",
      owner: "A1",
      kind: "double",
      pos: bait,
      hp: 1,
      steps: [[1, 0]],
      fresh: s.round,
    },
  ];
  assert.equal(through(s).patrol[0].pursuit, carrier.id);
  carrier.cover = 3;
  assert.equal(through(s).patrol[0].pursuit, "DA1");
});

test("a share card names each scenario's kind of game", () => {
  for (const [mode, n, kicker] of [
    ["drill", 4, "Extraction"],
    ["overtime", 4, "Wave survival"],
    ["flights", 3, "Scheduled deliveries"],
  ]) {
    const { room, entries, act } = launch(mode, n);
    act();
    const data = matchTape(room, entries);
    const details = cardDetails({ kind: "replay", title: "Shift", data }, {});
    assert.equal(details.kicker.split("  /  ")[1], kicker);
  }
});

test("Fire Drill requires three simultaneous closes, accepts relief and latches once", () => {
  let s = setup("drill");
  const [left, right] = s.board.plates,
    terminal = s.board.packageAt;
  s.seats[0].pos = left;
  s.seats[1].pos = right;
  s.seats[2].pos = terminal;
  s = through(s);
  assert.equal(s.mission.charge, 1);
  s.seats[1].pos = s.board.pads.A[1];
  s = through(s);
  assert.equal(s.mission.charge, 0);
  assert.equal(s.seats[2].parcel, false);
  s.seats[1].pos = right;
  for (let i = 1; i <= 3; i++) {
    s.patrol = [];
    if (i === 2) [s.seats[0].pos, s.seats[3].pos] = [s.seats[3].pos, left];
    s = through(s);
    assert.equal(s.mission.charge, i);
  }
  assert.equal(s.seats[2].parcel, true);
  assert.equal(s.parcel, null);
  s.seats[3].pos = s.board.pads.A[3];
  s.seats[1].pos = s.board.pads.A[1];
  s = through(s);
  assert.equal(s.mission.charge, 3);
  s = step(step(s));
  assert.equal(s.activeSeat, "A3");
  assert.equal(courier(s).movesLeft, courier(s).maxMoves - 1);
  assert.equal(matchOptions(s).canSprint, false);
  const x = offset(s.board.dock, [1, 0]);
  courier(s).pos = x;
  s = step(s, "west");
  assert.equal(s.phase, "ended");
  assert.equal(s.winner, "A");
});

test("A knocked-out records carrier leaves a recoverable single case and the archive stays open", () => {
  let s = setup("drill");
  s.mission.charge = 3;
  const a = courier(s),
    b = s.board;
  a.pos = b.packageAt;
  s.parcel = b.packageAt;
  const moves = a.movesLeft;
  contact(s, a);
  assert.equal(a.movesLeft, moves - 1);
  s.lastEvent = {};
  damage(s, a, 99);
  assert.deepEqual(s.parcel, b.packageAt);
  assert.equal(a.parcel, false);
  const ally = s.seats[1];
  ally.pos = b.packageAt;
  contact(s, ally);
  assert.equal(s.parcel, null);
  assert.equal(ally.parcel, true);
  assert.equal(s.mission.charge, 3);
});

test("The hidden departure is private until public reveal, including after a teammate scans", () => {
  const { room, act, entries } = launch("flights", 2, { A: "A2", B: "B1" });
  room.state.flightPlan[0] = { gate: 1, other: 0 };
  const view = (who, args = {}) => seatView(room, who, args);
  assert.equal(view("A1").field.flight.gate, null);
  assert.equal(view("A1").shiftLead, "A2");
  assert.equal(view("B2").shiftLead, "B1");
  assert.equal(view("A1").shiftLeads, undefined);
  while (room.state.round === 1) act();
  assert.deepEqual(room.state.mission.candidates, [0, 1]);
  while (room.state.activeSeat !== "A1") act();
  const reader = courier(room.state);
  reader.pos = room.state.board.displays[0];
  act("scan", { target: reader.pos });
  assert.ok(!courier(room.state, "A1").actionsLeft);
  assert.equal(room.state.mission.gate, null);
  for (const who of ["A1", "A2", "B1", "B2", "watch", "host"]) {
    const v = view(who);
    assert.equal(v.flightPlan, undefined);
    assert.equal(v.mission.gate, who.startsWith("A") ? 1 : null);
    if (v.field)
      assert.equal(
        view(who, { compact: true }).field.flight.gate,
        who.startsWith("A") ? "South" : null,
      );
  }
  assert.ok(!JSON.stringify(entries).includes("flightPlan"));
  assert.ok(!JSON.stringify(entries).includes("South gate"));
  while (room.state.round < 4) act();
  assert.equal(view("watch").mission.gate, 1);
  assert.equal(view("B1").field.flight.gate, "South");
  while (room.state.round < 7) act();
  assert.equal(view("A2").field.flight.gate, null);
  assert.deepEqual(room.state.mission.read, []);
  assert.equal(room.state.departure, 12);
});

test("a live Flights courier can chain Drop and a step clear, with the same result on tape", async () => {
  const { room, act, entries } = launch("flights", 2);
  const { A, B } = room.state.board.depots;
  act("move_path", { steps: ["east", "east"] });
  const view = seatView(room, "A1", { compact: true });
  assert.deepEqual(view.options.targets.drop, [A]);
  assert.deepEqual(view.field.effects.drop.results, [
    { at: A, drops: { A1: A } },
  ]);
  const allowed = agentTools.find((t) => t.name === "play_chain").inputSchema
    .properties.commands.items.properties;
  const result = await playChain(
    {
      revision: room.revision,
      commands: [{ action: "drop" }, { action: "west" }],
    },
    (step) => {
      const { deltas, moveResult } = seatRequest(
        room,
        "A1",
        true,
        "play",
        step,
      );
      entries.push(...deltas);
      return { moveResult, revision: room.revision };
    },
    allowed,
  );
  assert.equal(result.chain.accepted.length, 2);
  assert.deepEqual(room.state.mission.cases, { A, B });
  assert.equal(courier(room.state, "A1").parcel, false);
  assert.equal(courier(room.state, "A1").actionsLeft, 0);
  assert.ok(!same(courier(room.state, "A1").pos, A));
  while (room.state.phase === "playing") act();
  const tape = normalizeMatchTape(matchTape(room, entries));
  const frames = [...matchFrames(tape)];
  const i = frames.findIndex((s) => s.lastEvent?.action === "drop");
  assert.ok(i > 0);
  assert.match(
    boothLine(frames[i], frames[i - 1])?.text ?? "",
    /sets down the flight case/,
  );
  assert.ok(courier(frames[i - 1], "A1").parcel);
  assert.deepEqual(frames[i].mission.cases, { A, B });
  assert.deepEqual(courier(frames[i + 1], "A1").pos, offset(A, [-1, 0]));
});

test("One Arc can disarm both flight cases and the public call distinguishes them from a boarding", () => {
  const s = setup("flights", 2, {
    A1: { weapon: "Arc" },
    B1: { bot: "Biscuit" },
  });
  const { A, B } = s.board.depots;
  const actor = courier(s, "A1"),
    opponent = courier(s, "B1");
  actor.pos = A;
  opponent.pos = B;
  contact(s, actor);
  contact(s, opponent);
  assert.ok(actor.parcel && opponent.parcel);
  opponent.pos = offset(A, [1, 0]);
  const after = playMatch(s, { action: "use", target: opponent.pos })[0];
  assert.equal(courier(after, "A1").parcel, false);
  assert.equal(courier(after, "B1").parcel, false);
  assert.ok(courier(after, "A1").hp && courier(after, "B1").hp);
  assert.deepEqual(after.mission.cases, { A, B: opponent.pos });
  assert.equal(after.score.A + after.score.B, 0);
  Object.assign(after.lastEvent, { round: 1, seq: 1 });
  assert.match(boothLine(after, s)?.text ?? "", /both flight cases/i);
});

test("each departure scores once with or without Customs, both sides may board and cases reset", () => {
  let s = setup("flights", 3);
  function deliver(gate, teams, customs) {
    for (const [i, t] of teams.entries()) {
      const a = courier(s, t + "1");
      a.pos = s.board.depots[t];
      contact(s, a);
      assert.ok(a.parcel);
      a.pos = s.board.gates[gate].tiles[i];
    }
    for (const [i, t] of customs.entries())
      courier(s, t + "2").pos = s.board.customs[i];
    s = through(s);
  }
  s = through(s, 5);
  deliver(0, ["A", "B"], ["A"]);
  assert.deepEqual(s.score, { A: 3, B: 2 });
  assert.equal(
    s.seats.some((a) => a.parcel),
    false,
  );
  assert.deepEqual(s.mission.cases, s.board.depots);
  assert.equal(s.departure, 12);
  for (const a of s.seats) a.pos = s.board.pads[a.team][+a.id[1] - 1];
  s = through(s, 11);
  deliver(2, ["B"], ["A", "B"]);
  assert.deepEqual(s.score, { A: 3, B: 4 });
  s = through(s, 17);
  deliver(0, ["A"], ["A"]);
  assert.equal(s.phase, "ended");
  assert.equal(s.winner, "B");
  assert.deepEqual(
    s.score,
    { A: 3, B: 4 },
    "wrong gate and Customs alone give no points",
  );
});

test("both teams can recover cargo, only its owner can collect a dropped flight case", () => {
  const s = setup("flights");
  const a = s.seats[0],
    b = s.seats[1];
  a.pos = s.board.depots.A;
  contact(s, a);
  s.lastEvent = {};
  damage(s, a, 99);
  const at = s.mission.cases.A;
  assert.deepEqual(at, s.board.depots.A);
  b.pos = at;
  contact(s, b);
  assert.ok(!b.parcel);
  b.pos = s.board.pads.B[0];
  const ally = s.seats[2];
  ally.pos = at;
  contact(s, ally);
  assert.ok(ally.parcel);
  assert.equal(s.mission.cases.A, null);
});

test("Incoming warnings reach both waiting couriers and the public feed ahead of the breach", () => {
  const { room, act } = launch("drill", 4);
  const waiting = seatView(room, "A3", { compact: true });
  assert.equal(waiting.field.incoming.round, 3);
  assert.equal(waiting.field.patrolEntries.length, 2);
  assert.deepEqual(waiting.field.patrolEntries, room.state.board.patrolEntries);
  assert.match(waiting.field.access, /carrier/);
  while (room.state.round < 5) act();
  const current = room.state;
  assert.match(current.lastEvent.announcement, /Incoming R7/);
  const next = seatView(room, "A4", { compact: true }).field.incoming;
  assert.equal(next.round, 7);
  assert.equal(next.sites.length, 3);
});

test("Fire Drill alarms start on the ground beyond the east fence and preserve both original boards", () => {
  for (const [size, hash] of [
    ["large", "8787c6377c4a4d6c"],
    ["grand", "21bf380ca24a4d81"],
  ]) {
    const original = makeArena({
      mode: "drill",
      seed: 1,
      size,
      generatorVersion: 1,
    });
    assert.equal(normalizeArena(original).hash, hash);
    const b = makeArena({ mode: "drill", seed: 1, size });
    const east = Math.max(...b.fence.map(([x]) => x));
    for (const n of [4, 5, 6]) {
      const s = setup("drill", n, {}, size);
      const expected = warning(s).sites;
      assert.equal(expected.length, n === 4 ? 3 : 4);
      assert.ok(expected.every((p) => !floorOf(p) && p[0] > east));
      const arrived = through(s, 2);
      assert.deepEqual(
        arrived.patrol.map((u) => u.pos),
        expected,
      );
      assert.equal(arrived.mission.gateOpen, false);
    }
  }
});

test("Picketers rush in through the east fence without opening the facility for couriers", () => {
  for (const size of ["large", "grand"]) {
    let s = setup("drill", 4, {}, size);
    const b = s.board;
    const east = Math.max(...b.fence.map(([x]) => x));
    s.seats[0].pos = b.plates[1];
    s = through(s, 2);
    const before = s.patrol.map((p) => p.pos);
    s = through(s);
    assert.ok(s.patrol.some((p) => p.pos[0] < east));
    for (const [i, p] of s.patrol.entries()) {
      assert.ok(!has(b.fence, p.pos));
      assert.ok(
        distance(before[i], p.pos) <= 2,
        "the crossing costs two steps",
      );
      if (p.pos[0] < east) assert.equal(p.pursuit, "A1");
    }
    s = through(s, 7);
    assert.ok(s.patrol.slice(0, before.length).every((p) => p.pos[0] < east));
    assert.ok(
      s.seats[0].hp < s.seats[0].maxHP,
      "the first alarm can interrupt a plate",
    );
    assert.equal(s.mission.gateOpen, false);
    const yard = flood(arenaGraph(b, "Otto"), [tileIndex(b, b.pads.A[0])]);
    assert.equal(yard.dist[tileIndex(b, b.plates[1])], -1);
  }
});

test("First HVAC progress calls one yard patrol, announced alongside the approaching outside alarm", () => {
  for (const n of [4, 5, 6]) {
    const { room } = launch("drill", n);
    const s = room.state;
    s.seats[0].pos = s.board.plates[0];
    s.seats[1].pos = s.board.plates[1];
    room.state = through(s);
    const field = seatView(room, "A3", { compact: true }).field;
    assert.equal(field.incoming.round, 3);
    assert.equal(field.nextIncoming.round, 4);
    assert.match(room.state.lastEvent.announcement, /Incoming R4/);
    const yard = field.nextIncoming.sites;
    assert.equal(yard.length, n === 4 ? 2 : 3);
    const east = Math.max(...s.board.fence.map(([x]) => x));
    for (const p of yard) {
      assert.ok(p[0] > s.board.gate[0] && p[0] < east);
      assert.ok(!floorOf(p) && has(s.board.voids, [...p, 1]));
    }
    // Breaking and restarting HVAC cannot cancel or duplicate this alarm.
    room.state.seats[1].pos = s.board.pads.A[1];
    const interrupted = through(room.state);
    assert.equal(interrupted.mission.charge, 0);
    interrupted.seats[1].pos = s.board.plates[1];
    const arrived = through(interrupted);
    assert.deepEqual(
      arrived.patrol.slice(-yard.length).map((p) => p.pos),
      yard,
    );
    assert.equal(arrived.mission.charge, 1);
    assert.equal(warning(arrived), null);
  }
});

test("A blocked yard alarm spills into open air, never under the deck, and simultaneous alarms share a warning", () => {
  const s = setup("drill", 5);
  s.round = 5;
  s.mission.yardAlarm = 7;
  const b = s.board,
    site = b.yardSpawns[0];
  const combined = warning(s);
  assert.equal(combined.round, 7);
  assert.equal(combined.sites.length, 7);
  const offsets = [
    [0, 0],
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ];
  for (const [i, d] of offsets.entries()) s.seats[i].pos = offset(site, d);
  const arrived = through(s, 6);
  assert.equal(arrived.patrol.length, 7);
  const east = Math.max(...b.fence.map(([x]) => x));
  const sites = arrived.patrol.map((u) => u.pos);
  assert.equal(new Set(sites.map(String)).size, 7);
  assert.equal(sites.filter((p) => p[0] < east).length, 3);
  assert.ok(sites.every((p) => !floorOf(p) && has(b.voids, [...p, 1])));
  assert.ok(sites.every((p) => !s.seats.some((a) => same(p, a.pos))));
});

test("Overtime waves overlap once, the advertised entries arrive, supplies return and eliminated players stay out", () => {
  let s = setup("overtime", 5);
  s.lastEvent = {};
  damage(s, s.seats[1], 99);
  const counts = [];
  for (let wave = 1; wave <= 5; wave++) {
    const info = waveInfo(s);
    assert.equal(info.wave, wave);
    assert.equal(info.rest, false);
    counts.push(s.patrol.length);
    // Isolate the wave clock from combat. Patrol and actual play get separate tests below.
    s.patrol = [];
    s.repairs = [];
    s.ammoPacks = [];
    courier(s, "A1").pos = s.board.zones[info.active[0]].tiles[0];
    s = step(s);
    assert.equal(s.activeSeat, "A3", "A2 was eliminated");
    s = through(s, info.holdAt - 1);
    const { active } = waveInfo(s);
    assert.equal(active.length, wave < 5 ? 2 : 1);
    if (wave < 5) courier(s, "A3").pos = s.board.zones[active[1]].tiles[0];
    const incoming = warning(s);
    s = through(s);
    assert.equal(s.mission.cleared, wave);
    if (wave === 5) break;
    assert.equal(waveInfo(s).rest, true);
    assert.deepEqual(waveInfo(s).active, []);
    assert.equal(s.patrol.length, 0);
    assert.deepEqual(s.ammoPacks, s.board.ammoAt);
    assert.deepEqual(s.repairs, s.board.repairs);
    assert.equal(incoming.round, s.round + 2);
    assert.match(
      s.lastEvent.announcement,
      new RegExp("Incoming R" + incoming.round + " "),
    );
    s = through(s, s.round + 1);
    assert.equal(s.round, incoming.round);
    assert.deepEqual(
      s.patrol.map((p) => p.pos),
      incoming.sites,
    );
    assert.equal(s.seats[1].hp, 0);
  }
  assert.deepEqual(counts, [3, 5, 7, 9, 11]);
  assert.equal(s.phase, "ended");
  assert.equal(s.score.A, 24);
  assert.equal(s.winner, "A");
});

test("survival alone loses Overtime, and a wipe immediately ends the shift", () => {
  let s = setup("overtime");
  assert.ok(s.patrol.length > 0);
  const from = s.patrol[0].pos;
  s = through(s);
  assert.ok(s.patrol.some((a) => a.pursuit));
  assert.ok(!same(s.patrol[0].pos, from));
  s = through(s, 4);
  assert.equal(s.winner, "loss");
  assert.match(s.reason, /No meeting/);
  s = setup("overtime");
  s.lastEvent = {};
  for (const a of s.seats.slice(1)) damage(s, a, 99);
  courier(s).hp = 1;
  const route = matchOptions(s).routes.find((r) => r.steps.length === 1);
  s.fires = [{ at: route.to, remaining: 2 }];
  s = step(s, route.steps[0]);
  assert.equal(s.phase, "ended");
  assert.equal(s.winner, "loss");
  assert.match(s.reason, /wiped/);
});

test("Shift Lead is optional, validated per side and confers no extra actions", () => {
  const ids = rosterFor("flights", 3);
  assert.equal(leadPolicy("off", ids), null);
  assert.equal(leadPolicy(null, ids), null);
  assert.throws(() => leadPolicy({ A: "B1" }, ids));
  assert.throws(() => leadPolicy({ B: "B1" }, rosterFor("drill", 6)));
  assert.throws(() => leadPolicy({ A: "A5" }, ids));
  assert.deepEqual(
    drawLeads(leadPolicy("random", ids), ids, () => 0.99),
    { A: "A3", B: "B3" },
  );
  assert.deepEqual(
    drawLeads(leadPolicy({ A: "A1", B: "random" }, ids), ids, () => 0.51),
    { A: "A1", B: "B2" },
  );
  const normal = launch("drill", 6).room;
  const led = launch("drill", 6, { A: "A6" }).room;
  assert.equal(seatView(led, "A1").shiftLead, "A6");
  assert.equal(seatView(led, "A6", { compact: true }).shiftLead, "A6");
  assert.equal(seatView(normal, "A6").shiftLead, undefined);
  assert.deepEqual(matchOptions(led.state), matchOptions(normal.state));
  assert.throws(() =>
    seatRequest(led, "A6", true, "play", {
      revision: led.revision,
      action: "wait",
    }),
  );
  assert.equal(led.state.activeSeat, "A1");
  assert.equal(led.state.turnIndex, 1);
});

// rumble.test.js plays its rooms, since they have other endings and no mission.
for (const mode of Object.keys(scenarioGoals).filter((m) => m !== "rumble"))
  for (const n of isSquad(mode) ? [4, 5, 6] : [2, 3]) {
    test(
      mode +
        " " +
        n +
        " hosted seats, compact fields, replay, analysis and broadcast",
      () => {
        const { room, act, entries } = launch(mode, n, "random");
        const first = seatView(room, "A1", { compact: true });
        assert.equal(first.field.goal, scenarioGoals[mode]);
        assert.ok(first.field.objectives.length > 0);
        assert.ok(first.shiftLead);
        assert.ok(!pools.some((p) => p.mode === mode));
        assert.equal(first.flightPlan, undefined);
        assert.equal(first.field.flight?.gate ?? null, null);
        while (room.state.phase === "playing" && entries.length < 500) act();
        assert.equal(room.state.phase, "ended");
        const raw = matchTape(room, entries);
        assert.ok(!JSON.stringify(raw).includes("flightPlan"));
        const tape = normalizeMatchTape(raw);
        const frames = [...matchFrames(tape)];
        const last = frames.at(-1);
        assert.deepEqual(last.mission, room.state.mission);
        assert.deepEqual(last.shiftLeads, room.shiftLeads);
        assert.equal(last.phase, "ended");
        assert.equal(last.winner, isSquad(mode) ? "loss" : "draw");
        const booth = localBooth(frames);
        assert.ok(booth.length >= 4);
        assert.doesNotMatch(booth.at(-2).text, /Team loss/);
        assert.doesNotMatch(matchOutcome(last).title, /Team loss/);
        assert.doesNotMatch(matchResult(last), /loss wins/);
        const study = studyMatch(tape);
        assert.deepEqual(study.shiftLeads, room.shiftLeads);
        assert.equal(study.format, room.state.seats.length);
        assert.equal(
          study.checkpoints.length,
          mode === "drill" ? 18 : mode === "flights" ? 6 : 1,
        );
        if (mode === "flights")
          assert.deepEqual(
            study.checkpoints
              .filter((c) => c.kind === "departure")
              .map((c) => c.round),
            [6, 12, 18],
          );
        if (mode === "overtime") assert.equal(study.checkpoints[0].cleared, 0);
        const invalid = structuredClone(raw);
        invalid.deltas[0].mission = { charge: 4, cleared: 6, gate: 20 };
        assert.throws(() => normalizeMatchTape(invalid));
      },
    );
  }

test("Hosted options never enter the default public queue by accident", () => {
  for (const mode of ["drill", "flights", "overtime"]) {
    const opts = {
      ...anyKit,
      name: "Courier",
      model: { family: "Example", tier: "standard" },
      acceptPublic: true,
      mode,
      shiftLead: { A: "A2" },
    };
    assert.throws(() => registration(opts), /hosted session/);
    const r = privateLobby(opts);
    assert.equal(r.autoStart, true);
    assert.equal(r.state.seats.length, 4);
    assert.equal(seatView(r, "A1").shiftLead, "A2");
  }
});

test("Four starting couriers can finish Fire Drill with live patrols, and replay the whole extraction", () => {
  const { room, act, entries } = launch(
    "drill",
    4,
    { A: "A1" },
    ["Dusty", "Faxwell", "Reboot", "Overhead"].map((bot, i) => ({
      bot,
      weapon: ["Boinger", "Glock", "Slime", "Arc"][i],
      utility: i === 2 ? "Jetpack" : "Bubble",
    })),
  );
  seatRequest(room, "A1", true, "say", {
    channel: "Team",
    text: "A4, are you inside?",
  });
  seatRequest(room, "A4", true, "say", { channel: "Team", text: "On my way." });
  // A hand-played line on the seed 1 board. No position or combat overrides.
  const move = { e: "east", w: "west", s: "south", n: "north", c: "climb" };
  const shield = ["use_utility"];
  const turns = [
    [
      ["eeennnns"],
      ["eeess"],
      ["eee", ["use_utility", [10, 9]]],
      ["eee", ["jump", [10, 13]]],
    ],
    [["sssseeee"], [["grapple", [9, 14, 1]], "eee"], ["nneee"]],
    [["eeeeec"], ["eeeee"], [], [shield]],
    [
      ["eseeen", shield],
      ["s", shield],
    ],
    [],
    // Step out from the archive to clear the first east patrol, then return.
    [["e", ["use", [21, 12, 1]], "w"]],
    [["swwwn"]],
    [["wcwww"]],
    [["wwwww"]],
    [["wwwww"]],
  ];
  for (const [r, round] of turns.entries()) {
    assert.equal(room.state.round, r + 1);
    for (const id of rosterFor("drill", 4)) {
      assert.equal(room.state.activeSeat, id);
      for (const command of round[+id[1] - 1] ?? []) {
        if (typeof command === "string") {
          for (const dir of command)
            act("move_path", { steps: [move[dir]], allowSprint: true });
        } else
          act(command[0], { target: command[1] ?? courier(room.state).pos });
      }
      if (room.state.phase === "ended") break;
      if (room.state.activeSeat === id) act();
    }
  }
  assert.equal(room.state.winner, "A");
  const tape = normalizeMatchTape(matchTape(room, entries));
  const frames = [...matchFrames(tape)];
  assert.equal(frames.at(-1).round, 10);
  assert.equal(frames.at(-1).winner, "A");
  assert.ok(tape.events.some((e) => e.disabled?.includes("P0")));
  const study = studyMatch(tape);
  assert.deepEqual(
    study.checkpoints.filter((c) => c.kind === "plates").map((c) => c.charge),
    [0, 0, 0, 1, 2, 3],
  );
  assert.deepEqual(study.checkpoints.find((c) => c.charge === 3).holders, [
    "A3",
    "A2",
  ]);
  assert.equal(study.checkpoints.at(-1).carrier, "A1");
  assert.equal(study.mentions[0].to, "A4");
  assert.equal(study.mentions[0].via, "seat");
  assert.equal(study.seats[0].shiftLead, true);
  assert.equal(study.seats[3].shiftLead, false);
  const segment = draftSegment(tape);
  assert.equal(segment.format, "CO-OP");
  assert.equal(segment.category, "Extraction");
  assert.equal(segment.progress, 3);
  assert.equal(segmentCueCard(segment, tape).finalScore, "Records extracted");
});

test("Four couriers can survive all five live waves and complete the replay with casualties", () => {
  const { room, act, entries } = launch(
    "overtime",
    4,
    { A: "A4" },
    [
      ["Stampede", "Slime"],
      ["Reboot", "Glock"],
      ["Faxwell", "Chainsword"],
      ["Overhead", "Arc"],
    ].map(([bot, weapon]) => ({ bot, weapon, utility: "Bubble" })),
  );
  // Seed 1, no patrol or position overrides. Lower case walks or climbs.
  // B raises Bubble, F uses the weapon on its first target and H uses Reboot's
  // special.
  const rounds = {
    1: ["neee", "nwwB", "eeecs", "wwcws"],
    2: ["eeB", "ww", "ess", "wss"],
    3: ["", "F", "", ""],
    4: ["F", "F", "", ""],
    7: ["", "", "B", ""],
    8: ["F", "", "F", "B"],
    10: ["", "", "", "F"],
    11: ["", "", "e", "n"],
    13: ["", "", "F", ""],
    14: ["F", "", "", ""],
    15: ["", "", "B", "B"],
    16: ["", "", "F", ""],
    19: ["B", "B", "B", "B"],
    20: ["", "", "F", ""],
    21: ["F", "F", "F", "F"],
    22: ["B", "B", "B", "B"],
    23: ["", "ssee", "nww"],
    24: ["", "cwwss", "nee"],
    25: ["B", "B", "B", "B"],
    26: ["", "", "F", ""],
    27: ["F", "H", "F", "F"],
    28: ["B", "B", "B", "B"],
  };
  const moves = { n: "north", e: "east", s: "south", w: "west", c: "climb" };
  const actions = { B: "use_utility", F: "use", H: "special" };
  let eliminated;
  while (room.state.phase === "playing") {
    const { activeSeat: id, round, turnIndex } = room.state;
    assert.ok(round <= 28);
    assert.ok(courier(room.state).hp > 0);
    if (!eliminated && !courier(room.state, "A4").hp) {
      eliminated = seatView(room, "A4", { compact: true });
      assert.equal(eliminated.field.yourTurn, false);
      assert.equal(eliminated.field.you.hp, 0);
      assert.ok(eliminated.field.objectives.length);
      assert.ok(!room.state.nextSeats.includes("A4"));
      assert.throws(() =>
        seatRequest(room, "A4", true, "play", {
          revision: room.revision,
          action: "wait",
        }),
      );
      seatRequest(room, "A4", true, "say", {
        channel: "Team",
        text: "I'm out.",
      });
    }
    for (const cmd of rounds[round]?.[Number(id[1]) - 1] ?? "") {
      assert.equal(room.state.activeSeat, id);
      if (moves[cmd])
        act("move_path", { steps: [moves[cmd]], allowSprint: true });
      else {
        const [target] = matchOptions(room.state).targets[actions[cmd]];
        act(actions[cmd], { target });
      }
    }
    if (room.state.phase === "playing" && room.state.turnIndex === turnIndex)
      act();
  }
  assert.ok(eliminated);
  assert.equal(room.state.winner, "A");
  assert.equal(room.state.mission.cleared, 5);
  assert.equal(room.state.score.A, 18);
  const tape = normalizeMatchTape(matchTape(room, entries));
  const last = [...matchFrames(tape)].at(-1);
  assert.equal(last.seats.filter((a) => a.hp).length, 3);
  assert.equal(last.seats[3].pos, null);
  const study = studyMatch(tape);
  assert.deepEqual(
    study.checkpoints.map((w) => w.cleared),
    [1, 2, 3, 4, 5],
  );
  assert.deepEqual(
    study.checkpoints.map((w) => w.round),
    [4, 10, 16, 22, 28],
  );
  assert.equal(study.checkpoints.at(-1).survivors, 3);
  assert.ok(study.checkpoints.at(-1).posts[0].seats.includes("A2"));
  assert.ok(tape.public.some((c) => c.seat === "A4" && c.text === "I'm out."));
});

test("a 2v2 Flight scan, correct gate and Customs delivery survive a full public tape", () => {
  const { room, act, entries } = launch(
    "flights",
    2,
    { A: "A2" },
    [
      ["Dusty", "Glock"],
      ["Dusty", "Glock"],
      ["Faxwell", "Slime"],
      ["Faxwell", "Slime"],
    ].map(([bot, weapon]) => ({ ...anyKit, bot, weapon })),
  );
  // Pin the lottery only. Participants must still reach the display and gate on foot.
  room.state.flightPlan[0] = { gate: 0, other: 2 };
  const turns = [
    { A1: "eeennn", A2: "eeees" },
    { A1: "nneeee", A2: "cee?" },
    { A2: "wwce" },
    { A2: "ee" },
  ];
  const directions = {
    n: "north",
    s: "south",
    e: "east",
    w: "west",
    c: "climb",
  };
  while (room.state.phase === "playing") {
    const { activeSeat: id, round, turnIndex } = room.state;
    const line = turns[round - 1]?.[id] ?? "";
    for (const char of line) {
      assert.equal(room.state.turnIndex, turnIndex);
      if (char === "?") {
        act("scan", { target: courier(room.state).pos });
        assert.equal(
          seatView(room, "A1", { compact: true }).field.flight.gate,
          "North",
        );
        assert.equal(
          seatView(room, "B1", { compact: true }).field.flight.gate,
          null,
        );
      } else act("move_path", { steps: [directions[char]], allowSprint: true });
    }
    if (turnIndex === room.state.turnIndex) act();
  }
  assert.deepEqual(room.state.score, { A: 3, B: 0 });
  const tape = normalizeMatchTape(matchTape(room, entries));
  const frames = [...matchFrames(tape)];
  assert.ok(
    frames.filter((f) => f.round < 4).every((f) => f.mission.gate == null),
  );
  const { checkpoints } = studyMatch(tape);
  assert.deepEqual(
    checkpoints.slice(0, 3).map((c) => c.kind),
    ["scan", "reveal", "departure"],
  );
  assert.equal(checkpoints[0].seat, "A2");
  assert.equal(checkpoints[1].gate, 0);
  assert.deepEqual(
    checkpoints.filter((c) => c.kind === "reveal").map((c) => c.round),
    [4, 10, 16],
  );
  assert.deepEqual(checkpoints[2].points, { A: 3, B: 0 });
});
