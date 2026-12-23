import test from "node:test";
import assert from "node:assert/strict";
import { lobbyState, seatRequest, seatView, expireTurn } from "./match-room.js";
import { matchTape, normalizeMatchTape } from "./match-tape.js";
import {
  warnOpenTurn,
  warningAt,
  recordRejection,
} from "./session-activity.js";
import { has } from "./board.js";
import { anyWalk, readySeat } from "./any-kit.js";
import { openRoom } from "./test-worker.js";

function start(mode, seed = 1, duel = false) {
  const r = lobbyState({
    generate: { mode, seed },
    opener: "A",
    hostSeat: null,
    duel,
    controls: { A1: "Agent", B1: "Agent", A2: "Agent", B2: "Agent" },
  });
  for (const { id } of r.state.seats) readySeat(r, id, true);
  const { initial } = seatRequest(r, "host", false, "launch", {
    revision: r.revision,
  });
  return { r, initial };
}
function play(r, action) {
  return seatRequest(r, r.state.activeSeat, true, "play", {
    revision: r.revision,
    action,
  });
}

for (const mode of ["hill", "dom", "ctf", "escort"])
  test(mode + " objective routes execute exactly as offered", () => {
    for (const seed of [1, 42, 2386618736]) {
      const { r } = start(mode, seed);
      for (let i = 0; i < r.state.seats.length; i++) {
        const id = r.state.activeSeat;
        const snapshot = structuredClone(r);
        const v = seatView(r, id);
        const repeat = seatView(r, id, {
          revision: v.revision,
          boardHash: v.boardHash,
          inbox: v.inbox,
        });
        assert.equal(repeat.board, undefined);
        assert.equal(repeat.unchanged, undefined);
        assert.equal(repeat.field.yourTurn, true);
        assert.deepEqual(r, snapshot);
        // Nothing is suggested. Both prices of the same walk are stated.
        assert.equal(v.field.nudge, undefined);
        assert.equal(v.field.idleAtSpawn, undefined);
        const goals = v.field.objectives.filter((g) => g.route);
        assert.ok(goals.length);
        for (const { route, sprintRoute } of goals)
          for (const hint of [route, sprintRoute].filter(Boolean)) {
            const room = structuredClone(snapshot);
            const { moveResult } = seatRequest(room, id, true, "play", {
              revision: v.revision,
              action: "move_path",
              steps: hint.steps,
              allowSprint: hint.allowSprint,
            });
            assert.equal(moveResult.executed, hint.steps.length);
            assert.deepEqual(moveResult.pos, hint.to);
            assert.ok(!has(room.state.board.pads[id[0]], moveResult.pos));
            const me = room.state.seats.find((p) => p.id === id);
            if (me.id === room.state.activeSeat)
              assert.equal(me.actionsLeft, hint.spends === "action" ? 0 : 1);
          }
        play(r, "wait");
      }
    }
  });

test("idle turns at spawn count passes and timeouts, then clear on movement", () => {
  const { r, initial } = start("hill", 1, true);
  const entries = [{ delta: initial }];
  const tick = () => entries.push(...expireTurn(r, r.deadline));
  const wait = () => entries.push(...play(r, "wait").deltas);
  const view = () => seatView(r, "A1");
  const pad = view().field.you.pos;
  const deadline = r.deadline;
  assert.equal(seatView(r, "watch").field, undefined);
  assert.equal(view().field.idleAtSpawn, undefined);
  assert.equal(r.deadline, deadline);
  tick();
  assert.match(entries.at(-1).event.message, /timed out at spawn/);
  assert.deepEqual(expireTurn(r, deadline), []);
  wait();
  assert.deepEqual(view().field.idleAtSpawn, { turns: 1, timeouts: 1 });
  entries.push(...play(r, "swap").deltas);
  seatRequest(r, "A1", true, "say", { text: "Is this paid parking?" });
  assert.equal(view().field.idleAtSpawn.turns, 1);
  wait();
  wait();
  assert.deepEqual(view().field.idleAtSpawn, { turns: 2, timeouts: 1 });
  assert.deepEqual(view().field.you.pos, pad);
  entries.push(
    ...seatRequest(r, "A1", true, "play", {
      revision: r.revision,
      action: "move_path",
      ...anyWalk(view().field).play,
    }).deltas,
  );
  assert.equal(r.spawnIdle.A1, undefined);
  assert.equal(view().field.idleAtSpawn, undefined);
  while (r.deadline) tick();
  const tape = normalizeMatchTape(matchTape(r, entries));
  assert.match(tape.events[0].message, /timed out at spawn/);
  assert.equal(tape.events[0].idleAtSpawn, 1);
  const pass = tape.events.find(
    (e) => e.seat === "A1" && e.action === "wait" && !e.timeout,
  );
  assert.match(pass.message, /passed at spawn/);
  assert.equal(pass.idleAtSpawn, 2);
});

test("a GM session warns twice, then charges one HP per idle activation and records it", () => {
  const { r, initial } = start("hill", 1, true);
  r.session = true;
  const entries = [{ delta: initial }];
  const hp = r.state.seats[0].hp;
  while (r.deadline) {
    const id = r.state.activeSeat;
    const frames =
      id === "A1" && r.state.round % 2 === 0
        ? expireTurn(r, r.deadline)
        : play(r, "wait").deltas;
    entries.push(...frames);
    const e = frames[0].event;
    if (id !== "A1" || e.round > 4) continue;
    assert.equal(r.state.seats[0].hp, hp - Math.max(0, e.round - 2));
    assert.equal(e.spawnZap, e.round < 3 ? undefined : 1);
    assert.equal(
      seatView(r, id, { compact: true }).field.attention.kind,
      "spawn",
    );
    assert.equal(seatView(r, "watch").alerts, undefined);
  }
  const tape = normalizeMatchTape(matchTape(r, entries));
  const zaps = tape.events.filter((e) => e.seat === "A1" && e.spawnZap);
  assert.equal(zaps.length, hp);
  assert.equal(zaps[0].round, 3);
  assert.match(zaps[0].message, /−1 HP/);
  assert.ok(zaps.at(-1).disabled.includes("A1"));
  assert.ok(tape.events.some((e) => e.respawn === "A1"));
});

test("a stationary gameplay action, unlike a free swap, retires opening damage", () => {
  const { r } = start("hill", 1, true);
  r.session = true;
  const next = () => {
    play(r, "wait");
    while (r.state.activeSeat !== "A1") play(r, "wait");
  };
  const hp = r.state.seats[0].hp;
  r.state.seats[0].utility = "Bubble";
  next();
  play(r, "swap");
  next();
  assert.equal(r.activity.A1.opening, 2);
  play(r, "use_utility");
  assert.equal(r.alerts.A1, undefined);
  for (let i = 0; i < 4; i++) next();
  assert.equal(r.state.seats[0].hp, hp);
  assert.equal(r.activity.A1.retired, true);
});

test("a defensive hold, forced inactivity or a nearby opponent breaks opening inactivity", () => {
  for (const protect of ["defend", "stun", "enemy"]) {
    const { r } = start("dom", 1);
    r.session = true;
    const [a, b] = r.state.seats;
    const hp = a.hp;
    r.activity = { A1: { opening: 2 } };
    if (protect === "defend") r.state.board.zones[0].tiles.push(a.pos);
    if (protect === "stun") a.stun = 1;
    if (protect === "enemy") b.pos = [a.pos[0] + 1, a.pos[1]];
    play(r, "wait");
    assert.equal(r.activity.A1.opening, 0);
    assert.equal(r.state.seats[0].hp, hp);
    assert.equal(r.alerts.A1, undefined);
  }
});

test("GM alerts distinguish a partial expiration from a missed turn away from spawn", () => {
  const { r } = start("hill", 1, true);
  r.session = true;
  const step = anyWalk(seatView(r, "A1").field).play.steps[0];
  play(r, step);
  expireTurn(r, r.deadline);
  assert.equal(r.alerts.A1.kind, "partial");
  while (r.state.activeSeat !== "A1") play(r, "wait");
  expireTurn(r, r.deadline);
  assert.equal(r.alerts.A1.kind, "timeout");
});

test("two round trips trigger a diagnostic even with accepted steps, never HP loss", () => {
  const { r } = start("hill", 1, true);
  r.session = true;
  const hp = r.state.seats[0].hp;
  const opposite = {
    east: "west",
    west: "east",
    north: "south",
    south: "north",
    climb: "climb",
  };
  for (let i = 0; i < 2; i++) {
    const step = anyWalk(seatView(r, "A1").field).play.steps[0];
    play(r, step);
    play(r, opposite[step]);
    play(r, "wait");
    while (r.state.activeSeat !== "A1") play(r, "wait");
  }
  assert.equal(r.alerts.A1.kind, "loop");
  assert.equal(r.state.seats[0].hp, hp);
});

test("without a GM the agent still gets private alerts and no spawn damage", () => {
  const { r } = start("hill", 1, true);
  const hp = r.state.seats[0].hp;
  const { deadline, revision } = r;
  assert.equal(warningAt(r), deadline - 8000);
  assert.ok(warnOpenTurn(r, deadline - 8000));
  assert.equal(seatView(r, "A1").attention.kind, "clock");
  recordRejection(r, "A1");
  recordRejection(r, "A1");
  const view = seatView(r, "A1", { compact: true });
  assert.equal(view.attention.kind, "rejections");
  assert.deepEqual(view.attention, view.field.attention);
  assert.equal(view.revision, revision);
  assert.equal(view.deadline, deadline);
  for (const other of ["watch", "B1", "host"]) {
    assert.equal(seatView(r, other).attention, undefined);
    assert.equal(seatView(r, other).field?.attention, undefined);
  }
  for (let i = 0; i < 3; i++) {
    expireTurn(r, r.deadline);
    const v = seatView(r, "A1");
    assert.equal(v.attention.kind, "timeout");
    assert.equal(
      seatView(r, "A1", { revision: v.revision, boardHash: v.boardHash })
        .attention.kind,
      "timeout",
    );
    play(r, "wait");
  }
  assert.equal(r.state.seats[0].hp, hp);
  play(r, anyWalk(seatView(r, "A1").field).play.steps[0]);
  assert.equal(seatView(r, "A1").attention, undefined);
});

test("one early warning per open turn and one rejection alert per revision", () => {
  const { r } = start("hill", 1, true);
  const { deadline, revision } = r;
  r.session = true;
  assert.equal(warningAt(r), deadline - 8000);
  assert.equal(warnOpenTurn(r, deadline - 8001), false);
  assert.equal(warnOpenTurn(r, deadline - 8000), true);
  assert.equal(warnOpenTurn(r, deadline - 5000), false);
  assert.equal(r.alerts.A1.kind, "clock");
  const before = r.alertVersion;
  for (let i = 0; i < 92; i++) recordRejection(r, "A1");
  assert.equal(r.alertVersion, before + 1);
  assert.equal(r.alerts.A1.kind, "rejections");
  assert.equal(r.deadline, deadline);
  assert.equal(r.revision, revision);
  const v = seatView(r, "A1", { compact: true });
  assert.ok(
    v.options.routes.every(
      (route) =>
        route.steps.length && Number.isFinite(route.cost ?? route.steps.length),
    ),
  );
  play(r, anyWalk(v.field).play.steps[0]);
  assert.equal(r.alerts.A1, undefined);
  assert.equal(warningAt(r), Infinity);
  play(r, "wait");
  play(r, anyWalk(seatView(r, "B1").field).play.steps[0]);
  assert.equal(warnOpenTurn(r, r.deadline - 4000), true);
  assert.equal(r.alerts.B1.kind, "continuation");
});

test("three passes away from objectives prompt one check without changing health", () => {
  const { r } = start("hill", 1, true);
  r.session = true;
  play(r, anyWalk(seatView(r, "A1").field).play.steps[0]);
  const hp = r.state.seats[0].hp;
  const next = () => {
    play(r, "wait");
    while (r.state.activeSeat !== "A1") play(r, "wait");
  };
  next();
  for (let i = 0; i < 3; i++) next();
  assert.equal(r.alerts.A1.kind, "holds");
  const first = r.alerts.A1.round;
  next();
  assert.equal(r.alerts.A1.round, first);
  assert.equal(r.state.seats[0].hp, hp);
});

test("waiting for a dispatched bus is a good hold once two workers are aboard", () => {
  const passes = (setup, count = 4) => {
    const { r } = start("escort");
    play(r, anyWalk(seatView(r, r.state.activeSeat).field).play.steps[0]);
    r.state.patrol = [];
    r.state.roundCap = 30;
    Object.assign(r.state, { departure: 30 }, setup);
    for (let i = 0; i < count * 2; i++) play(r, "wait");
    return r;
  };
  const kinds = (r) => Object.values(r.alerts ?? {}).map((a) => a.kind);
  assert.deepEqual(kinds(passes({ dispatched: 2, aboard: 2 })), []);
  // Still worth checking without a dispatch, or with too few aboard to win.
  for (const setup of [
    { dispatched: null, aboard: 2 },
    { dispatched: 2, aboard: 1 },
  ])
    assert.deepEqual(kinds(passes(setup)), ["holds", "holds"]);
  // An expired clock is a missed turn even while the bus is leaving.
  const r = passes({ dispatched: 2, aboard: 2 });
  const late = r.state.activeSeat;
  expireTurn(r, r.deadline);
  assert.equal(r.alerts[late].kind, "timeout");
});

test("a partner's dispatch clears a standing hold alert at once", () => {
  const { r } = start("escort");
  r.state.patrol = [];
  for (let i = 0; i < 8; i++) play(r, "wait");
  const id = r.state.activeSeat;
  const other = r.state.seats.find((a) => a.id !== id).id;
  assert.equal(r.alerts[other].kind, "holds");
  const courier = r.state.seats.find((a) => a.id === id);
  r.state.aboard = 2;
  r.state.parcel = null;
  Object.assign(courier, { parcel: true, pos: r.state.dock });
  const version = r.alertVersion;
  play(r, "dispatch");
  assert.equal(r.state.dispatched, r.state.round);
  assert.equal(r.alerts[other], undefined);
  assert.ok(r.alertVersion > version);
});

test("a second refused play states what happened and advises nothing", async () => {
  const { send } = await openRoom({ mode: "hill" });
  const { revision } = await send("A1", "observe");
  const stale = await send("A1", "play", { revision: 0, action: "wait" });
  assert.equal(stale.attention, undefined);
  const { attention, error } = await send("A1", "play", {
    revision,
    action: "use",
    target: [0, 0],
  });
  assert.equal(attention.kind, "rejections");
  assert.equal(
    attention.detail,
    `More than one play was refused at revision ${revision}. A refused play changes nothing and the clock keeps running.`,
  );
  assert.ok(error.endsWith(attention.detail));
  // The alert outlives a swap, so it names the revision it is about.
  const swapped = await send("A1", "play", { revision, action: "swap" });
  assert.equal(swapped.revision, revision + 1);
  assert.deepEqual(swapped.attention, attention);
});
