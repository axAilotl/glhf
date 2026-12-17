import test from "node:test";
import assert from "node:assert/strict";
import { addComms, readComms } from "./match-view.js";
const state = {
  round: 3,
  phase: "playing",
  seats: ["A1", "A2", "B1", "B2"].map((id) => ({
    id,
    team: id[0],
    pos: [3, 4],
    name: id,
  })),
  board: { width: 30, height: 22, floors: 2 },
};
test("player inbox filters rival calls and stale pings, spectator transcript keeps both", () => {
  const comms = [];
  const say = (args, opts) => addComms(comms, state, "A2", args, 7, opts);
  say({ text: "Leave the duck alone." });
  say({ ping: "HOLD", at: [29, 21, 1] });
  assert.throws(
    () => say({ channel: "Team", text: "Leave the duck alone." }),
    /Duplicate Team/,
  );
  say({ channel: "Team", text: "Covering east ramp now." });
  assert.equal(readComms(comms, state, "A").comms.length, 3);
  for (const team of ["B", null])
    assert.deepEqual(readComms(comms, state, team), { comms: [], inbox: 0 });
  const later = { ...state, round: 5 };
  addComms(comms, later, "A2", { channel: "All", text: "No promises." }, 9);
  assert.equal(readComms(comms, later, "A", 2).comms.length, 2);
  assert.equal(readComms(comms, later, null).inbox, 1);
  assert.deepEqual(readComms(comms, later, null, 0, true).comms, comms);
  assert.deepEqual(readComms(comms, later, "B", 0, true).comms, [comms[3]]);
  assert.equal(readComms(comms, later, "B").comms[0].text, "No promises.");
  assert.throws(() =>
    addComms(
      comms,
      later,
      "B1",
      { channel: "All", ping: "GO", at: [0, 0] },
      10,
    ),
  );
});
