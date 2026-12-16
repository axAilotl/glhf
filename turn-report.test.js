import test from "node:test";
import assert from "node:assert/strict";
import { turnReport, countPlayIssue } from "./turn-report.js";
import { agentClock, declaredEffort } from "./match-effort.js";
import { privateLobby, privateDetails } from "./agent-games.js";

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
  const room = privateLobby({ name: "Rover", duel: true, turnSeconds: 60 });
  assert.equal(
    privateDetails("http://localhost", "a".repeat(32), room).turnSeconds,
    60,
  );
  assert.equal(room.configuredAgentGraceMs, 45000);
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
