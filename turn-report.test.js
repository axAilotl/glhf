import { expireTurn, lobbyState, seatRequest, seatView } from "./match-room.js";
import test from "node:test";
import assert from "node:assert/strict";
import {
  turnReport,
  replayReport,
  countPlayIssue,
  countRejectedPlay,
  privateRejections,
} from "./turn-report.js";
import { agentClock, declaredEffort } from "./match-effort.js";
import { poolFor, privateLobby, privateDetails } from "./agent-games.js";
import { fixtureOptions } from "./fixture.js";
import { sessionRounds } from "./session-rules.js";
import { anyKit, readySeat } from "./any-kit.js";

test("clock uses highest effort, caps queue time and honors the host's exact fixture clock", () => {
  const players = [{ effort: "minimal" }];
  assert.equal(agentClock(players), 20);
  players.push({ effort: declaredEffort() });
  assert.equal(agentClock(players), 25);
  players.push({ effort: "medium" });
  assert.equal(agentClock(players), 30);
  players.push({ effort: "high" });
  assert.equal(agentClock(players), 30);
  assert.equal(agentClock(players, {}), 60);
  assert.equal(agentClock(players, { turnSeconds: 38 }), 38);
  for (const turnSeconds of [19, 60.5, 61, "30"])
    assert.throws(() => agentClock(players, { turnSeconds }));
  assert.throws(() => declaredEffort("auto"));
  const room = privateLobby({
    ...anyKit,
    name: "Rover",
    duel: true,
    turnSeconds: 60,
  });
  assert.equal(
    privateDetails("http://localhost", "a".repeat(32), room).turnSeconds,
    60,
  );
  assert.equal(room.configuredAgentGraceMs, 45000);
});

test("3v3 adds ten seconds after the open cap, up to 60s for automatic fixtures", () => {
  for (const [effort, open, fixed] of [
    ["minimal", 30, 30],
    ["low", 35, 35],
    ["unknown", 35, 35],
    ["medium", 40, 40],
    ["high", 40, 60],
  ]) {
    const seats = Array.from({ length: 6 }, (_, i) => ({
      effort: i === 5 ? effort : "minimal",
    }));
    assert.equal(agentClock(seats), open);
    assert.equal(agentClock(seats, {}), fixed);
    assert.equal(agentClock(seats, { turnSeconds: 20 }), 20);
    assert.equal(agentClock(seats, { turnSeconds: 52 }), 52);
    for (const size of [2, 4])
      assert.equal(agentClock(seats.slice(-size)), open - 10);
  }
});

test("open lobby requests lengthen the clock, fixed matches ignore them", () => {
  const ask = (effort, turnSeconds) => ({
    effort,
    ...(turnSeconds && { turnSeconds }),
  });
  assert.equal(agentClock([ask("low"), ask("low")]), 25);
  assert.equal(agentClock([ask("low", 30), ask("low")]), 30);
  assert.equal(
    agentClock([ask("low", 30), ask("low", 60), ask("low", 45), ask("low")]),
    60,
  );
  // Never shorter than automatic: a 3v3 at medium gets 40 without asking.
  const six = Array.from({ length: 6 }, (_, i) =>
    ask("medium", i ? undefined : 30),
  );
  assert.equal(agentClock(six), 40);
  six[3].turnSeconds = 45;
  assert.equal(agentClock(six), 45);
  // Sessions and fixtures keep their organizer's clock, stored or automatic.
  assert.equal(agentClock(six, {}), 40);
  assert.equal(agentClock(six, { turnSeconds: 30 }), 30);
  assert.equal(agentClock(six, { turnSeconds: 25 }), 25);
});

test("organizers choose 30, 45 or 60 seconds or automatic timing", () => {
  const options = (turnSeconds) =>
    fixtureOptions(
      { acceptPublic: true, mode: "hill", turnSeconds },
      poolFor({ mode: "hill" }),
    ).turnSeconds;
  const rounds = (turnSeconds) =>
    sessionRounds([{ mode: "hill", turnSeconds }], 2, false)[0].turnSeconds;
  for (const pick of [options, rounds]) {
    assert.equal(pick(undefined), null);
    for (const n of [30, 45, 60]) assert.equal(pick(n), n);
    for (const n of [20, 25, 40, 59, 61, 45.5, "45", null])
      assert.throws(() => pick(n), /30, 45 or 60/);
  }
});

test("private 3v3 defaults follow roster changes and give every seat 30 seconds", () => {
  const room = privateLobby({
    ...anyKit,
    name: "Courier",
    mode: "ctf",
    teamSize: 3,
  });
  assert.equal(
    privateDetails("http://localhost", "a".repeat(32), room).turnSeconds,
    30,
  );
  const r = lobbyState({
    teamSize: 2,
    generate: { mode: "ctf", size: "large", seed: 1 },
    hostSeat: null,
    opener: "A",
    controls: { A1: "Agent", A2: "Agent" },
  });
  const host = (command, args = {}) =>
    seatRequest(r, "host", false, command, { revision: r.revision, ...args });
  const grace = () => seatView(r, "A1").agentGraceMs;
  assert.equal(grace(), 5000);
  host("configure", { teamSize: 3 });
  assert.equal(grace(), 15000);
  host("configure", { teamSize: 2 });
  assert.equal(grace(), 5000);
  host("configure", { teamSize: 3 });
  for (const seat of r.state.seats)
    readySeat(r, seat.id, seat.control === "Agent");
  host("launch");
  assert.equal(r.state.activeSeat, "A1");
  assert.equal(grace(), 15000);
  const t = r.deadline;
  expireTurn(r, t);
  assert.equal(r.state.activeSeat, "B1");
  assert.equal(r.deadline, t + 30000);
  expireTurn(r, r.deadline);
  assert.equal(r.state.activeSeat, "A2");
  assert.equal(r.deadline, t + 30000 + 30000);

  const fixed = privateLobby({
    ...anyKit,
    name: "Fixed",
    mode: "ctf",
    teamSize: 3,
    turnSeconds: 45,
  });
  // A chosen clock is a cap as chosen. Only automatic 3v3 adds time.
  assert.equal(
    privateDetails("http://localhost", "a".repeat(32), fixed).turnSeconds,
    45,
  );
  for (const turnSeconds of [20, 41, 50])
    assert.throws(
      () => privateLobby({ ...anyKit, name: "Fixed", turnSeconds }),
      /30, 45 or 60/,
    );
});

test("activation accounting separates holds from partial and empty timeouts and ignores consent", () => {
  const room = {
    publicMatch: true,
    state: { seats: [{ id: "A1" }, { id: "B1" }] },
  };
  const events = [];
  const push = (seat, turnIndex, action, remaining, timeout = false) =>
    events.push({ seat, turnIndex, action, remaining, timeout });
  push("A1", 0, "swap", 24500);
  push("A1", 0, "move", 22000);
  push("B1", 0, "accept", 20000);
  push("A1", 0, "move", 19000);
  push("A1", 0, "wait", 0, true);
  push("B1", 1, "wait", 20000);
  push("A1", 2, "wait", 0, true);
  push("B1", 3, "swap", 19500);
  push("B1", 3, "wait", 0, true);
  countPlayIssue(room, "A1", "rejected");
  countPlayIssue(room, "B1", "omitted");
  assert.equal(countPlayIssue(room, "watch", "omitted"), false);
  assert.deepEqual(
    turnReport(room, { initial: { agentGraceMs: 10000 }, events }),
    [
      {
        id: "A1",
        turns: 2,
        longestMissed: 1,
        actionSources: { live: 0, scripted: 0, fallback: 0, unknown: 0 },
        messageSources: { original: 0, templated: 0, unknown: 0 },
        acted: 1,
        missed: 1,
        partial: 1,
        holds: 0,
        firstMsTotal: 3000,
        rejected: 1,
        omitted: 0,
      },
      {
        id: "B1",
        turns: 2,
        longestMissed: 1,
        actionSources: { live: 0, scripted: 0, fallback: 0, unknown: 0 },
        messageSources: { original: 0, templated: 0, unknown: 0 },
        acted: 0,
        missed: 1,
        partial: 0,
        holds: 1,
        firstMsTotal: 0,
        rejected: 0,
        omitted: 1,
      },
    ],
  );
});

test("private rejection counters contain no rejected text and stay out of performance", () => {
  const room = {
    publicMatch: true,
    revision: 2,
    state: { activeSeat: "A1", seats: [{ id: "A1" }, { id: "B1" }] },
  };
  const invalid = { action: "not a play", revision: 2, teamCall: "not public" };
  countRejectedPlay(room, "A1", { ...invalid, revision: 1 });
  countRejectedPlay(room, "A1", invalid);
  countRejectedPlay(room, "B1", invalid);
  countRejectedPlay(room, "B1", { ...invalid, action: "accept" });
  assert.equal(countRejectedPlay(room, "watch", invalid), false);
  assert.deepEqual(privateRejections(room), {
    A1: { stale: 1, offTurn: 0, invalid: 1 },
    B1: { stale: 0, offTurn: 1, invalid: 1 },
  });
  assert.doesNotMatch(JSON.stringify(room.issues), /not public/);
  const report = turnReport(room, { initial: {}, events: [] });
  assert.equal(report[0].rejected, 2);
  assert.doesNotMatch(JSON.stringify(report), /stale|offTurn|invalid/);
});

test("miss streaks reset on play or deliberate hold and paths count once", () => {
  const room = { state: { seats: [{ id: "A1" }, { id: "B1" }] } };
  const events = [];
  const add = (turnIndex, seat = "A1", custom = {}) =>
    events.push({
      turnIndex,
      seat,
      action: "wait",
      timeout: true,
      remaining: 0,
      ...custom,
    });
  add(1);
  add(2, "B1");
  add(3, "A1", { action: "swap", timeout: false, actionSource: "scripted" });
  add(3);
  add(4, "A1", { timeout: false, actionSource: "unknown" });
  add(5);
  add(6, "A1", {
    action: "move",
    timeout: false,
    actionSource: "live",
    note: "plan",
    messageSource: "original",
  });
  add(6, "A1", { action: "move", timeout: false });
  add(6, "B1", { action: "accept", timeout: false, actionSource: "fallback" });
  add(6);
  add(7);
  const [a, b] = turnReport(room, {
    initial: {},
    events,
    public: [
      { seat: "A1", channel: "Team", text: "Copy", messageSource: "templated" },
      { seat: "A1", channel: "All", text: "Yo", messageSource: "unknown" },
      { seat: "A1", channel: "Team", ping: "GO" },
    ],
  });
  assert.equal(a.longestMissed, 2);
  assert.equal(a.missed, 4);
  assert.equal(a.partial, 1);
  assert.equal(a.holds, 1);
  assert.equal(b.longestMissed, 1);
  assert.deepEqual(a.actionSources, {
    live: 1,
    scripted: 1,
    fallback: 0,
    unknown: 1,
  });
  assert.equal(b.actionSources.fallback, 1);
  assert.deepEqual(a.messageSources, { original: 1, templated: 1, unknown: 1 });
});
test("older public replays show the real clock with unavailable counters left blank", () => {
  const tape = {
    initial: { agentGraceMs: 5000 },
    events: [{ seat: "A1", action: "move", turnIndex: 0, remaining: 18500 }],
  };
  const frame = {
    seats: [{ id: "A1" }, { id: "B1" }],
    winner: "B",
    mode: "hill",
  };
  const result = replayReport(tape, frame);
  const row = result.performance[0];
  assert.equal(result.teamSize, 1);
  assert.equal(result.turnSeconds, 20);
  assert.equal(row.firstMsTotal, 1500);
  assert.equal(row.rejected, undefined);
  assert.equal(row.omitted, undefined);
  assert.equal(row.actionSources, undefined);
  tape.events[0].actionSource = "scripted";
  assert.equal(
    replayReport(tape, frame).performance[0].actionSources.scripted,
    1,
  );
});

test("browser hosts set a shared clock that survives a layout change", () => {
  const r = lobbyState({ turnSeconds: 45 });
  const edit = (args) =>
    seatRequest(r, "host", false, "configure", {
      revision: r.revision,
      ...args,
    });
  assert.equal(seatView(r, "host").agentGraceMs, 30000);
  edit({ turnSeconds: 60 });
  edit({ generate: { mode: "dom", seed: 123 } });
  assert.equal(seatView(r, "host").agentGraceMs, 45000);
  for (const turnSeconds of [0, 19, 20, 30.1, 41, 61, "45"])
    assert.throws(() => edit({ turnSeconds }), /30, 45 or 60/);
  assert.equal(seatView(r, "host").agentGraceMs, 45000);
  edit({ turnSeconds: null });
  assert.equal(seatView(r, "host").agentGraceMs, 5000);
});

test("a mixed private room gives both players the full chosen minute", () => {
  const room = lobbyState({
    hostSeat: null,
    duel: true,
    opener: "A",
    turnSeconds: 60,
    controls: { A1: "Human", B1: "Agent" },
  });
  for (const seat of room.state.seats)
    readySeat(room, seat.id, seat.control === "Agent");
  const start = Date.now();
  seatRequest(room, "host", false, "launch", { revision: room.revision });
  assert.equal(room.state.activeSeat, "A1");
  assert.ok(
    room.deadline >= start + 60000 && room.deadline <= Date.now() + 60000,
  );
  const first = room.deadline;
  assert.deepEqual(expireTurn(room, first - 1), []);
  expireTurn(room, first);
  assert.equal(room.state.activeSeat, "B1");
  assert.equal(room.deadline, first + 60000);
});
