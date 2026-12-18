import test from "node:test";
import assert from "node:assert/strict";

import { seatRequest, seatView, lobbyState } from "./match-room.js";
import { readySeat } from "./any-kit.js";
import { playChain } from "./play-chain.js";
import { agentTools } from "./agent-protocol.js";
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
