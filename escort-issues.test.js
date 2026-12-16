import test from "node:test";
import assert from "node:assert/strict";
import { privateLobby } from "./agent-games.js";
import { rememberRejection } from "./escort-issues.js";
import { expireTurn, seatRequest, seatView } from "./match-room.js";
import { matchTape } from "./match-tape.js";
import { anyKit, readySeat } from "./test-kits.js";

function start(mode = "escort") {
  const room = privateLobby({
    ...anyKit,
    name: "Bell",
    mode,
    duel: mode === "hill",
  });
  const { initial } = readySeat(room, room.state.seats[1].id, true);
  const frames = [{ delta: initial }];
  function play(action = "wait", target) {
    const { deltas } = seatRequest(room, room.state.activeSeat, true, "play", {
      action,
      target,
      revision: room.revision,
    });
    frames.push(...deltas);
  }
  return { room, frames, play };
}

// The Worker restores the last accepted snapshot before persisting a marker.
// Use the actual room validator to distinguish errors from authorized plays.
function reject(room, args = {}, who = "A1", mcp = true) {
  const before = structuredClone(room);
  let persisted;
  assert.throws(
    () =>
      seatRequest(room, who, mcp, "play", {
        revision: room.revision,
        action: "help",
        target: [0, 0],
        ...args,
      }),
    (err) => {
      assert.deepEqual(room, before);
      persisted = rememberRejection(room, err);
      return true;
    },
  );
  return persisted;
}

test("only a partner sees two consecutive failed interactions followed by waits", () => {
  const { room, frames, play } = start();
  const initial = structuredClone(room);
  assert.ok(reject(room, { note: "rejected private note" }));
  assert.equal(reject(room), false);
  assert.deepEqual(room, {
    ...initial,
    escortIssues: { A1: { pending: "help" } },
  });
  play();
  assert.equal(seatView(room, "A2").partnerIssue, undefined);
  play();
  assert.ok(reject(room));
  assert.equal(seatView(room, "A2").partnerIssue, undefined);
  play();
  const expected = { seat: "A1", action: "help", turns: 2 };
  const partner = seatView(room, "A2");
  assert.deepEqual(partner.partnerIssue, expected);
  assert.deepEqual(partner.field.partnerIssue, expected);
  for (const who of ["watch", "host", "A1", "B1"]) {
    const v = seatView(room, who);
    assert.equal(v.partnerIssue, undefined);
    assert.equal(v.field?.partnerIssue, undefined);
  }
  assert.doesNotMatch(
    JSON.stringify(matchTape(room, frames)),
    /escortIssues|partnerIssue|rejected private note/,
  );
  play();
  play("north");
  assert.equal(seatView(room, "A2").partnerIssue, undefined);
});

test("stale, wrong-client, off-turn, malformed and non-Escort requests leave no marker", () => {
  const { room } = start();
  assert.equal(reject(room, { revision: room.revision - 1 }), false);
  assert.equal(reject(room, {}, "A1", false), false);
  assert.equal(reject(room, {}, "A2"), false);
  assert.equal(reject(room, { target: [-1, -1] }), false);
  assert.equal(reject(room, { action: "unknown" }), false);
  assert.equal(room.escortIssues, undefined);
  assert.equal(reject(start("hill").room), false);
});

test("a timeout, recovery or different failure breaks the streak", () => {
  for (const reset of ["timeout", "retry", "different"]) {
    const { room, play } = start();
    assert.ok(reject(room));
    play();
    play();
    assert.ok(
      reject(room, { action: reset === "different" ? "follow" : "help" }),
    );
    if (reset === "timeout") expireTurn(room, room.deadline);
    else {
      if (reset === "retry") play("use_utility", room.state.seats[0].pos);
      play();
    }
    assert.equal(seatView(room, "A2").partnerIssue, undefined);
  }
});
