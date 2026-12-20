import test from "node:test";
import assert from "node:assert/strict";
import { lobbyState, seatRequest, seatView } from "./match-room.js";
import { turnMs } from "./turn-clock.js";
import { readySeat } from "./any-kit.js";

function game(mode = "dom", grace) {
  const r = lobbyState({
    hostSeat: null,
    opener: "A",
    generate: { mode, seed: 1 },
    controls: { A1: "Agent", A2: "Agent", B1: "Agent", B2: "Agent" },
  });
  if (grace !== undefined) r.configuredAgentGraceMs = grace;
  const lobby = seatView(r, "A1");
  for (const { id } of r.state.seats) readySeat(r, id, true);
  seatRequest(r, "host", false, "launch", { revision: r.revision });
  const play = (args, id = "A1") =>
    seatRequest(r, id, true, "play", { revision: r.revision, ...args });
  return { r, play, lobby };
}

test("overlong or malformed attachments never cancel a legal play or consume unused lines", () => {
  const { r, play } = game("escort");
  const before = seatView(r, "A1");
  const route = before.options.routes.find(
    (x) => x.steps.length === 1 && !x.stop,
  );
  const result = play({
    action: "move_path",
    steps: route.steps,
    teamCall: "x".repeat(501),
    quip: "OK",
    note: "bad\ncaption",
  });
  const { moveResult: m } = result;
  assert.equal(m.executed, 1);
  assert.deepEqual(m.pos, route.to);
  assert.equal(m.stop, "complete");
  assert.equal(m.turnEnded, false);
  assert.equal(m.next, "play");
  assert.ok(m.msLeft > 0 && m.msLeft <= r.deadline - before.now);
  assert.equal(r.deadline, before.deadline);
  assert.match(m.omitted.teamCall, /500/);
  assert.match(m.omitted.note, /180/);
  assert.equal(m.omitted.quip, undefined);
  assert.deepEqual(
    r.comms.map((c) => c.text),
    ["OK"],
  );
  assert.equal(r.state.lastEvent.note, undefined);
  assert.equal(seatView(r, "A1").canSend.teamCall, true);
  assert.equal(seatView(r, "A1").canSend.quip, true);
  assert.throws(
    () =>
      seatRequest(r, "A1", true, "say", {
        channel: "All",
        text: "x".repeat(161),
      }),
    /160/,
  );
  assert.throws(
    () => seatRequest(r, "A1", true, "say", { text: "x".repeat(501) }),
    /500/,
  );
  const end = play({
    action: "wait",
    teamCall: "a".repeat(500),
    note: "b".repeat(180),
  });
  assert.equal(end.moveResult.turnEnded, true);
  assert.equal(end.moveResult.next, "observe");
  assert.equal(end.moveResult.msLeft, 0);
  assert.equal(end.moveResult.omitted, undefined);
  assert.equal(r.comms[1].text.length, 500);
  assert.equal(r.state.lastEvent.note.length, 180);
});

test("unauthorized invitation text and invalid types stay out of every accepted play", () => {
  const { r, play } = game();
  const token = "f." + "a".repeat(64),
    invite = "/multiplayer#" + "b".repeat(32) + "/" + "c".repeat(32);
  assert.throws(
    () => seatRequest(r, "A1", true, "say", { text: token }),
    /private/i,
  );
  const out = play({
    action: "swap",
    note: token,
    teamCall: invite,
    quip: { text: token },
  });
  assert.match(out.moveResult.omitted.note, /private/i);
  assert.match(out.moveResult.omitted.teamCall, /private/i);
  assert.match(out.moveResult.omitted.quip, /160/);
  assert.equal(r.comms.length, 0);
  for (const text of [token, invite])
    assert.ok(!JSON.stringify([out, r]).includes(text));
});

test("compact observations retain usable sprint routes, both floors, seat metadata and team privacy", () => {
  const { r, play } = game();
  r.state.seats[0].effort = "low";
  r.state.fixture = { teamA: "Spring", teamB: "Fall" };
  seatRequest(r, "B1", true, "say", { text: "Opposing plan" });
  seatRequest(r, "A2", true, "say", { text: "Take Passport" });
  const full = seatView(r, "A1", { routeGoal: 0 });
  const compact = seatView(r, "A1", { compact: true, routeGoal: 0 });
  assert.ok(compact.compact);
  assert.equal(compact.board, undefined);
  assert.equal(compact.boardHash, full.boardHash);
  assert.equal(compact.activeSeat, "A1");
  assert.equal(compact.field.yourTurn, true);
  assert.equal(compact.field.L0, full.field.L0);
  assert.equal(compact.field.L1, full.field.L1);
  assert.deepEqual(
    compact.comms.map((c) => c.text),
    ["Take Passport"],
  );
  assert.ok(!JSON.stringify(compact).includes("Opposing plan"));
  // Objective routes drop the defaults (no stop, no Sprint) and stay sendable.
  const shown = (stop) => stop && stop !== "exhausted" && { stop };
  assert.deepEqual(
    compact.field.objectives,
    full.field.objectives.map(({ route, sprintRoute, ...goal }) => ({
      ...goal,
      ...(route && {
        route: { to: route.to, steps: route.steps, ...shown(route.stop) },
      }),
      ...(sprintRoute && {
        sprintRoute: {
          to: sprintRoute.to,
          steps: sprintRoute.steps,
          ...shown(sprintRoute.stop),
          allowSprint: true,
          spends: "action",
        },
      }),
    })),
  );
  assert.deepEqual(compact.options.targets, full.options.targets);
  assert.deepEqual(
    compact.seats,
    full.seats.map(
      ({ id, team, name, control, model, effort, rating, agentId }) => ({
        id,
        team,
        name,
        control,
        ...(model && { model }),
        ...(effort && { effort }),
        ...(rating != null && { rating }),
        ...(agentId && { agentId }),
      }),
    ),
  );
  assert.deepEqual(compact.fixture, full.fixture);
  assert.deepEqual(
    compact.options.routes.map((x) => x.steps),
    full.options.routes.map((x) => x.steps),
  );
  assert.ok(JSON.stringify(compact).length < JSON.stringify(full).length * 0.5);
  assert.ok(seatView(r, "A1", { compact: true, full: true }).board);
  assert.ok(seatView(r, "watch", { compact: true }).board);
  for (const route of full.options.routes)
    assert.equal(route.allowSprint, route.sprint);
  const { steps, allowSprint, to } = compact.options.routes.find(
    (r) => r.allowSprint,
  );
  const { moveResult } = play({ action: "move_path", steps, allowSprint });
  assert.deepEqual(moveResult.pos, to);
});

test("off-turn CTF handoff consent does not spend or borrow a clock", () => {
  const { r, play } = game("ctf");
  const deadline = r.deadline;
  const { moveResult } = play({ action: "accept", accept: true }, "B1");
  assert.equal(moveResult.turnEnded, false);
  assert.equal(moveResult.msLeft, 0);
  assert.equal(moveResult.next, "observe");
  assert.equal(r.deadline, deadline);
  assert.equal(r.state.activeSeat, "A1");
});

test("configured clocks apply in lobby and play including zero extra time", () => {
  for (const grace of [0, 45000]) {
    const now = Date.now();
    const { r, lobby, play } = game("dom", grace);
    assert.equal(lobby.agentGraceMs, grace);
    assert.equal(r.agentGraceMs, grace);
    assert.ok(
      r.deadline >= now + turnMs + grace &&
        r.deadline <= Date.now() + turnMs + grace,
    );
    const out = play({ action: "wait" });
    assert.equal(out.moveResult.turnEnded, true);
    assert.equal(out.moveResult.msLeft, 0);
    assert.equal(out.moveResult.next, "observe");
    assert.ok(
      r.deadline >= now + turnMs + grace &&
        r.deadline <= Date.now() + turnMs + grace,
    );
  }
});

test("a turn closes once moves, Sprint and action are spent, and the next clock starts at once", () => {
  const { r, play } = game("dom", 30000);
  const within45s = (before) =>
    r.deadline >= before + 45000 && r.deadline <= Date.now() + 45000;
  // Moves, Sprint and the action all spent: no wait needed.
  const spent = seatView(r, "A1").options.routes.find(
    (x) => !x.movesLeft && !x.sprintLeft && !x.actionsLeft,
  );
  const before = Date.now();
  const { moveResult } = play({
    action: "move_path",
    steps: spent.steps,
    allowSprint: spent.allowSprint,
  });
  assert.equal(moveResult.stop, "exhausted");
  assert.equal(moveResult.turnEnded, true);
  assert.equal(r.state.activeSeat, "B1");
  assert.ok(within45s(before));
});

test("a stuck courier with only wait and swap left keeps its turn until wait", () => {
  const { r, play } = game("dom");
  const a = r.state.seats.find((x) => x.id === "A1");
  Object.assign(a, { stun: 1, movesLeft: 0, sprintLeft: 0 });
  const { options } = seatView(r, "A1");
  assert.deepEqual(Object.keys(options.targets), ["wait", "swap"]);
  assert.equal(options.routes.length, 0);
  // Swapping gear is still a legal choice, so the turn stays open.
  assert.equal(play({ action: "swap" }).moveResult.next, "play");
  assert.equal(play({ action: "wait" }).moveResult.next, "observe");
});

test("a game-ending action directs the runner to finish even when turn index is unchanged", () => {
  const { r, play } = game("hill");
  let result;
  while (r.state.phase === "playing")
    result = play({ action: "wait" }, r.state.activeSeat);
  assert.equal(result.moveResult.next, "ended");
  assert.equal(result.moveResult.turnEnded, true);
  assert.equal(result.moveResult.msLeft, 0);
});

test("compact Escort keeps useful polling headers and active seats still receive options", () => {
  const { r } = game("escort");
  const view = seatView(r, "A2", { compact: true });
  assert.ok(view.field.workers.length && view.field.patrol.length);
  assert.equal(view.workers, undefined);
  assert.equal(view.patrol, undefined);
  const { revision, inbox, boardHash } = view;
  const poll = { compact: true, revision, inbox, boardHash };
  const waiting = seatView(r, "A2", poll);
  assert.equal(waiting.unchanged, true);
  assert.equal(waiting.activeSeat, "A1");
  assert.equal(waiting.selfSeat, "A2");
  assert.equal(waiting.compact, true);
  assert.equal(waiting.field, undefined);
  const mine = seatView(r, "A1", poll);
  assert.equal(mine.field.yourTurn, true);
  assert.ok(mine.options.routes.length);
});

test("an action crossing the deadline reports the post-timeout budget", (t) => {
  const { r, play } = game();
  let now = r.deadline - 1;
  t.mock.method(Date, "now", () => now++);
  const { moveResult, deltas } = play({ action: "swap" });
  assert.equal(deltas.at(-1).event.timeout, true);
  assert.equal(moveResult.turnEnded, true);
  assert.equal(moveResult.next, "observe");
  assert.equal(moveResult.stop, "timeout");
  assert.equal(moveResult.msLeft, 0);
  assert.equal(moveResult.movesLeft, 0);
  assert.equal(moveResult.actionsLeft, 0);
});

test("a disabled co-op partner can give the same agent a fresh turn", () => {
  const { r, play } = game("escort");
  Object.assign(r.state.seats[1], { hp: 0, pos: null });
  const { moveResult } = play({ action: "wait" });
  assert.equal(r.state.activeSeat, "A1");
  assert.equal(r.state.turnIndex, 3);
  assert.equal(moveResult.turnEnded, true);
  assert.equal(moveResult.next, "play");
  assert.ok(moveResult.msLeft > 0);
});
