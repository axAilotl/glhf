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
import { matchTape, matchFrames, normalizeMatchTape } from "./match-tape.js";
import { playMatch, matchOptions, createMatch } from "./match.js";
import { courier } from "./match-movement.js";
import { damage, open, contact, hitAt } from "./match-world.js";
import { waveInfo, warning } from "./modes/operations.js";
import { scenarioGoals, isSquad } from "./modes/scenarios.js";
import { drawLeads, leadPolicy } from "./shift-lead.js";
import { localBooth } from "./broadcast.js";
import { matchOutcome } from "./match-outcome.js";
import { matchResult } from "./publication.js";
import { studyMatch } from "./match-study.js";
import { pools, privateLobby, registration } from "./agent-games.js";

const setup = (mode, teamSize = isSquad(mode) ? 4 : 2, extras = {}) => {
  const b = makeArena({ mode, seed: 1, size: "large" });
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
  while (room.state.round < 5) act();
  const current = room.state;
  assert.match(current.lastEvent.announcement, /Incoming R7/);
  const next = seatView(room, "A4", { compact: true }).field.incoming;
  assert.equal(next.round, 7);
  assert.equal(next.sites.length, 2);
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

for (const mode of Object.keys(scenarioGoals))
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
      weapon: "Boinger",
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
    [[["use", [20, 12, 1]]]],
    [],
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
    ["Stampede", "Reboot", "Faxwell", "Overhead"].map((bot) => ({
      bot,
      weapon: "Chainsword",
      utility: "Bubble",
    })),
  );
  // Seed 1, no patrol or position overrides. Lower case walks or climbs.
  // B raises Bubble, F swings the Chainsword and H uses Reboot's special.
  const rounds = {
    1: ["neee", "nwwB", "eeecs", "wwcws"],
    2: ["eeB", "wwF", "ess", "wss"],
    3: ["F", "F", "", ""],
    4: ["F", "F", "", ""],
    7: ["", "", "B", ""],
    8: ["F", "", "F", "B"],
    9: ["", "", "", "F"],
    10: ["", "", "", "F"],
    11: ["", "", "e", "n"],
    13: ["", "", "F", ""],
    14: ["F", "", "", ""],
    15: ["", "", "B", "B"],
    16: ["", "", "F", "F"],
    19: ["B", "B", "B", "B"],
    20: ["F", "F", "F", "F"],
    21: ["F", "F", "F", "F"],
    22: ["B", "B", "B", "B"],
    23: ["", "ssee", "nwwc"],
    24: ["", "cwwss", "nee"],
    25: ["B", "B", "B", "B"],
    26: ["F", "F", "F", "F"],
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
      else act(actions[cmd], { target: courier(room.state).pos });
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
    ["Dusty", "Dusty", "Faxwell", "Faxwell"].map((bot) => ({ ...anyKit, bot })),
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
