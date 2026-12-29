import test from "node:test";
import assert from "node:assert/strict";

import { seatRequest, seatView, lobbyState } from "./match-room.js";
import { readySeat } from "./any-kit.js";
import { playChain } from "./play-chain.js";
import { agentTools } from "./agent-protocol.js";
import { match, put } from "./test-room.js";
import { openRoom } from "./test-worker.js";
const allowed = agentTools.find((t) => t.name === "play_chain").inputSchema
  .properties.commands.items.properties;
const wait = { action: "wait" };
const args = { revision: 5, commands: [wait, wait] };
test("a chain stops at the first interruption, including another turn for the same seat", async () => {
  for (const update of [
    { stop: "fall" },
    { turnEnded: true },
    { next: "observe" },
    { stop: "threat" },
  ]) {
    let n = 0;
    const result = await playChain(
      args,
      async () => ({
        revision: ++n + 5,
        moveResult: { next: "play", stop: "complete", ...update },
      }),
      allowed,
    );
    assert.equal(n, 1);
    assert.equal(result.chain.remaining, 1);
  }
});
test("a chain stops when its own action slips the robot away", async () => {
  const { room } = match(
    "hill",
    { weapon: "Grease Gun", bot: "Biscuit" },
    (_, seats) =>
      put(seats, { A1: [5, 5], B1: [20, 5], A2: [1, 1], B2: [20, 10] }),
  );
  room.state.seats[0].control = "Agent";
  const result = await playChain(
    {
      revision: room.revision,
      commands: [
        { action: "use", target: [6, 5] },
        { action: "move_path", steps: ["north"] },
      ],
    },
    async ({ action, target, steps, revision }) => {
      const { moveResult } = seatRequest(room, "A1", true, "play", {
        ...{ action, target, steps, revision },
      });
      const { revision: now, state } = room;
      return { moveResult, revision: now, lastEvent: state.lastEvent };
    },
    allowed,
  );
  const [slip] = room.state.lastEvent.slips;
  assert.equal(slip.id, "A1");
  assert.equal(result.chain.accepted.length, 1);
  assert.equal(result.chain.stopped, "damage");
  assert.deepEqual(room.state.seats[0].pos, slip.path.at(-1) ?? slip.at);
});
test("chains reject nested revisions and oversized batches before play", async () => {
  for (const commands of [
    [],
    Array(7).fill(wait),
    [wait, { ...wait, revision: 9 }],
  ]) {
    await assert.rejects(
      playChain({ ...args, commands }, assert.fail, allowed),
      /commands|revision/,
    );
  }
});
test("accepted prefixes survive a rejection and no action is retried", async () => {
  let calls = 0;
  const result = await playChain(
    { ...args, commands: [wait, wait, wait] },
    async (step) => {
      assert.equal(step.revision, 5 + calls++);
      return calls === 1
        ? { revision: 6, moveResult: { next: "play", stop: "complete" } }
        : { error: "State changed" };
    },
    allowed,
  );
  assert.equal(result.error, "State changed");
  assert.equal(result.chain.accepted.length, 1);
  assert.equal(calls, 2);
});
for (const batch of [false, true])
  test(
    "seat runs the same live commands " + (batch ? "chained" : "separately"),
    async () => {
      const r = lobbyState({
        hostSeat: null,
        opener: "A",
        generate: { mode: "dom", seed: 1 },
        controls: { A1: "Agent", A2: "Agent", B1: "Agent", B2: "Agent" },
      });
      for (const { id } of r.state.seats) readySeat(r, id, true);
      seatRequest(r, "host", false, "launch", { revision: r.revision });
      const before = seatView(r, "A1");
      const route = before.options.routes.find(
        (x) => x.steps.length === 1 && !x.stop,
      );
      const steps = [{ action: "move_path", steps: route.steps }, wait];
      const submit = async (step) => {
        assert.equal(step.revision, r.revision);
        const { moveResult } = await seatRequest(r, "A1", true, "play", step);
        return { moveResult, revision: r.revision };
      };
      if (batch) {
        const result = await playChain(
          { revision: r.revision, commands: [...steps, wait] },
          submit,
          allowed,
        );
        assert.equal(result.chain.accepted.length, 2);
        assert.equal(result.chain.remaining, 1);
      } else
        for (const step of steps)
          await submit({ revision: r.revision, ...step });
      assert.deepEqual(r.state.seats.find((a) => a.id === "A1").pos, route.to);
      assert.equal(r.state.activeSeat, "B1");
    },
  );

test("a chain respects attention and per-command source labels", async () => {
  const labels = [];
  const result = await playChain(
    {
      ...args,
      actionSource: "live",
      commands: [wait, { ...wait, actionSource: "fallback" }, wait],
    },
    async (step) => {
      labels.push(step.actionSource);
      return {
        revision: 5 + labels.length,
        field: labels.length === 2 ? { attention: { kind: "holds" } } : {},
        moveResult: { next: "play", stop: "complete" },
      };
    },
    allowed,
  );
  assert.deepEqual(labels, ["live", "fallback"]);
  assert.equal(result.chain.remaining, 1);
});
test("uncertain delivery returns a receipt for only the confirmed prefix", async () => {
  let calls = 0;
  const result = await playChain(
    args,
    async () => {
      if (++calls === 2) throw Error("transport failure");
      return { revision: 6, moveResult: { next: "play", stop: "complete" } };
    },
    allowed,
  );
  assert.equal(result.chain.accepted.length, 1);
  assert.equal(result.chain.uncertainIndex, 1);
  assert.match(result.error, /Observe/);
  assert.equal(calls, 2);
});

test("a chain labels every attached line; a command's own label wins and unlabeled text stays unknown", async () => {
  const r = lobbyState({
    hostSeat: null,
    opener: "A",
    generate: { mode: "dom", seed: 1 },
    controls: { A1: "Agent", A2: "Agent", B1: "Agent", B2: "Agent" },
  });
  for (const { id } of r.state.seats) readySeat(r, id, true);
  seatRequest(r, "host", false, "launch", { revision: r.revision });
  const chain = async (seat, args) => {
    const result = await playChain(
      { revision: r.revision, ...args },
      async (step) => {
        const { moveResult } = await seatRequest(r, seat, true, "play", step);
        return { moveResult, revision: r.revision };
      },
      allowed,
    );
    assert.equal(result.error, undefined);
    return result;
  };
  const first = r.state.activeSeat;
  const route = seatView(r, first).options.routes.find(
    (x) => x.steps.length === 1 && !x.stop,
  );
  const labelled = await chain(first, {
    actionSource: "live",
    messageSource: "original",
    commands: [
      {
        action: "move_path",
        steps: route.steps,
        teamCall: "Taking the near tile",
      },
      { action: "wait", teamCall: "Holding here", messageSource: "templated" },
    ],
  });
  assert.equal(labelled.chain.accepted.length, 2);
  assert.equal(seatView(r, "watch").lastEvent.actionSource, "live");
  const second = r.state.activeSeat;
  assert.notEqual(second, first);
  await chain(second, {
    commands: [
      { action: "wait", teamCall: "Unlabelled call", note: "Unlabelled note" },
    ],
  });
  assert.equal(seatView(r, "watch").lastEvent.messageSource, "unknown");
  assert.deepEqual(
    r.comms.map((c) => [c.seat, c.text, c.messageSource]),
    [
      [first, "Taking the near tile", "original"],
      [first, "Holding here", "templated"],
      [second, "Unlabelled call", "unknown"],
    ],
  );
});
test("play_chain advertises chain-level action and message labels", () => {
  const chainSchema = agentTools.find(
    (t) => t.name === "play_chain",
  ).inputSchema;
  const step = chainSchema.properties.commands.items.properties;
  for (const key of ["actionSource", "messageSource"]) {
    assert.deepEqual(chainSchema.properties[key].enum, step[key].enum);
    assert.match(chainSchema.properties[key].description, /replaces it/);
  }
  assert.ok(!chainSchema.required.includes("messageSource"));
});

test("a chain says why it stopped and which lines were not delivered", async () => {
  const { send, edit } = await openRoom({ mode: "hill" });
  const start = await send("A1", "observe");
  const { to, steps } = start.options.routes.find(
    (r) => r.steps.length === 2 && !r.stop,
  );
  await edit((s) => {
    s.ammoPacks = [to];
    s.seats[0].ammo = 1;
  });
  const chain = (revision, commands) =>
    send("A1", "play_chain", { revision, commands });
  const picked = await chain(start.revision, [
    { action: "move_path", steps, teamCall: "On my way." },
    { action: "use_utility" },
    { action: "wait", teamCall: "Here.", quip: "Hi." },
  ]);
  const { accepted, ...rest } = picked.chain;
  assert.equal(accepted.length, 1);
  assert.deepEqual(rest, {
    remaining: 2,
    stopped: "pickup",
    unsent: ["teamCall", "quip"],
  });
  const refused = await chain(picked.revision, [
    { action: "use", target: [0, 0], note: "Shooting." },
  ]);
  assert.ok(refused.error);
  assert.deepEqual(refused.chain, {
    accepted: [],
    remaining: 1,
    stopped: "refused",
    unsent: ["note"],
  });
  // A second refusal raises an alert, and that stops a chain with commands left.
  await send("A1", "play", { revision: 0, action: "wait" });
  const swapped = await chain(picked.revision, [
    { action: "swap" },
    { action: "swap" },
  ]);
  assert.equal(swapped.chain.stopped, "attention");
  const ended = await chain(swapped.revision, [
    { action: "wait" },
    { action: "wait" },
  ]);
  assert.equal(ended.chain.stopped, "turnEnded");
  assert.equal(ended.chain.unsent, undefined);
  // A chain that runs to its end has nothing to explain.
  const last = await send("B1", "observe");
  const whole = await send("B1", "play_chain", {
    revision: last.revision,
    commands: [{ action: "wait" }],
  });
  assert.deepEqual(Object.keys(whole.chain), ["accepted", "remaining"]);
  assert.equal(whole.chain.remaining, 0);
});

test("a chain tells a shot that a later command followed, once", async () => {
  const { send, edit } = await openRoom({
    mode: "hill",
    kits: { A1: { bot: "Dusty", weapon: "Boomer", utility: "Bubble" } },
  });
  let at;
  await edit((s) => {
    const [a, b] = s.seats;
    at = b.pos = [a.pos[0] + 1, a.pos[1]];
    b.hp = 1;
  });
  const { revision, options } = await send("A1", "observe");
  const { steps } = options.routes.find((r) => r.steps.length === 1 && !r.stop);
  const { chain, events, lastEvent } = await send("A1", "play_chain", {
    revision,
    commands: [
      { action: "use", target: at },
      { action: "move_path", steps },
      { action: "wait" },
    ],
  });
  assert.equal(chain.accepted.length, 3);
  assert.equal(lastEvent.action, "wait");
  assert.deepEqual(
    events.map((e) => [e.seat, e.action, e.disabled]),
    [["A1", "use", ["B1"]]],
  );
  // The last play is lastEvent, also when a refused command follows it.
  const next = await send("B1", "observe");
  const refused = await send("B1", "play_chain", {
    revision: next.revision,
    commands: [
      { action: "move_path", steps: next.options.routes[0].steps },
      { action: "use", target: [0, 0] },
    ],
  });
  assert.equal(refused.error, "No action on a respawn turn.");
  assert.equal(refused.chain.stopped, "refused");
  assert.equal(refused.events, undefined);
});

test("a chain's last play is told once, alone, before a refusal and before a belt ride", async () => {
  const last = async (compact, belt, commands) => {
    const { send, edit } = await openRoom({
      mode: "hill",
      kits: { A1: { bot: "Dusty", weapon: "Boomer", utility: "Bubble" } },
    });
    await edit((s) => {
      const next = s.seats.find((a) => a.id === s.nextSeats[0]);
      if (!belt) return;
      // The next robot starts its turn on a belt with open floor behind it.
      s.board.voids = s.board.walls = s.crates = [];
      Object.assign(next, { bot: "Dusty", pos: [10, 10] });
      s.board.belts = [{ at: [10, 10], dir: "east" }];
    });
    const { revision } = await send("A1", "observe");
    const view = await send("A1", "play_chain", {
      ...{ revision, commands, compact },
    });
    const name = (e) => e.seat + " " + e.action;
    return [name(view.lastEvent), view.events?.map(name)];
  };
  const shield = { action: "use_utility" };
  const bad = { action: "use", target: [0, 0] };
  for (const compact of [true, false]) {
    for (const commands of [[shield], [shield, bad]])
      assert.deepEqual(await last(compact, false, commands), [
        "A1 use_utility",
        undefined,
      ]);
    // The ride opens the next turn. The play before it is still told.
    assert.deepEqual(await last(compact, true, [shield, wait]), [
      "B1 ride",
      ["A1 use_utility", "A1 wait", "B1 ride"],
    ]);
  }
});

test("Sprint sent as an action gets the same answer alone and in a chain", async () => {
  const { send } = await openRoom({ mode: "hill" });
  const { revision, options } = await send("A1", "observe");
  const sprint = { action: "sprint", allowSprint: true };
  const alone = await send("A1", "play", { revision, ...sprint });
  const chained = await send("A1", "play_chain", {
    ...{ revision, commands: [sprint] },
  });
  for (const { error } of [alone, chained])
    assert.match(
      error,
      /Sprint is not an action\. Send move_path with steps and allowSprint:true\./,
    );
  // And what it says to send is accepted.
  const { steps } = options.routes.find((r) => r.allowSprint);
  const walk = { action: "move_path", steps, allowSprint: true };
  assert.equal(
    (await send("A1", "play", { revision, ...walk })).error,
    undefined,
  );
});

test("a chain of the wrong shape is answered with the seat's view and sends nothing", async () => {
  const { send, read } = await openRoom({ mode: "hill" });
  const { revision } = await send("A1", "observe");
  const chain = (args, seat = "A1") =>
    send(seat, "play_chain", { revision, ...args });
  const walk = { action: "walk", quip: "Off I go." };
  const wrong = await chain({ commands: [walk, wait] });
  assert.match(
    wrong.error,
    /^commands\[0\] needs an action\. One of: .*move_path/,
  );
  const stray = await chain({
    commands: [wait, { ...wait, compact: true, waitMs: 5 }],
  });
  assert.match(stray.error, /^commands\[1\] can't have compact, waitMs\./);
  assert.deepEqual(wrong.chain, {
    accepted: [],
    remaining: 2,
    stopped: "refused",
    unsent: ["quip"],
  });
  // Players guess at the shape, so each refusal shows the right one.
  const told = async (args) => (await chain(args)).error;
  for (const args of [{ plays: [wait] }, { actions: [wait] }, wait])
    assert.equal(
      await told(args),
      'Send commands, a list of 1 to 6 plays like {"action":"wait"}.',
    );
  assert.equal(
    await told({ commands: [wait], revision: undefined }),
    "Send the current revision beside commands.",
  );
  const sprint =
    "Sprint is not an action. Send move_path with steps and allowSprint:true.";
  assert.ok(
    (await told({ commands: [{ action: "sprint" }] })).endsWith(sprint),
  );
  assert.doesNotMatch(wrong.error, /Sprint/);
  for (const args of [
    { commands: [] },
    { commands: Array(7).fill(wait) },
    { commands: [{ ...wait, revision }] },
    { commands: [wait], revision: undefined },
    { commands: "wait" },
  ]) {
    const view = await chain(args);
    assert.ok(view.error);
    assert.deepEqual(view.chain.accepted, []);
    assert.equal(view.yourTurn, true);
    assert.equal(view.revision, revision);
    assert.ok(view.options.routes.length);
  }
  assert.equal((await chain({ commands: [walk] }, "B1")).yourTurn, false);
  // Nothing reached the game, so nothing counts as a refused play.
  const room = await read();
  assert.equal(room.revision, revision);
  assert.equal(room.rejection, undefined);
  assert.equal(room.issues, undefined);
});
