import { test } from "node:test";
import assert from "node:assert/strict";
import { startRun } from "./run.js";
import {
  spendStep,
  movementAllowance,
  sprintReason,
} from "./movement-budget.js";
test("walk, reassess, sprint once, spend no more", () => {
  for (const [bot, n] of Object.entries({
    Dusty: 4,
    Biscuit: 4,
    Otto: 3,
    Tread: 2,
    Faxwell: 3,
    Reboot: 3,
    Stampede: 2,
  })) {
    const s = startRun({ bot, sprintEnabled: true });
    assert.equal(movementAllowance(s, true), n + 2);
    for (let i = 0; i < n; i++) assert.equal(spendStep(s, true), false);
    assert.throws(() => spendStep(s, false));
    assert.equal(spendStep(s, true), true);
    assert.equal(s.actionsLeft, 0);
    assert.equal(movementAllowance(s, true), 1);
    assert.equal(spendStep(s, false), false);
    assert.throws(() => spendStep(s, true));
  }
});
test("no Sprint with cargo, no action, Rush or default solo", () => {
  const s = startRun({ sprintEnabled: true });
  for (const p of [
    { actionsLeft: 0 },
    { carry: { kind: "bot" } },
    { parcel: null },
    { parcel: true },
    { flag: "A" },
  ])
    assert.ok(sprintReason({ ...s, ...p }));
  assert.ok(sprintReason(startRun({})));
  assert.ok(sprintReason(startRun({ goal: "Rush", sprintEnabled: true })));
});

test("an active solo room from before Sprint stays on its original budgets", () => {
  const s = startRun({ bot: "Stampede" });
  delete s.sprintEnabled;
  assert.equal(movementAllowance(s, true), s.movesLeft);
});
