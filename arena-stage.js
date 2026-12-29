// Shared by the tests of the arena's own gear: a small stage for the real
// engine, with every roll named by the test that needs it.
import assert from "node:assert/strict";
import { actionEffects } from "./action-effects.js";
import { CONNECTORS, atFloor } from "./board.js";
import { fieldGuide } from "./field-guide.js";
import { createMatch, matchOptions, playMatch } from "./match.js";

export const me = [10, 8];
export const at = (x, y, z) => atFloor([me[0] + x, me[1] + y], z);
const none = (keys) => Object.fromEntries(keys.map((k) => [k, []]));
const board = (mode, map) => ({
  mode,
  width: 24,
  height: 17,
  floors: 2,
  size: "compact",
  hash: "x",
  ...none(["walls", "voids", "crates", "repairs", "boosts", "ammoAt"]),
  ...none(["boxesAt", "spawns", "workers", "bus", ...CONNECTORS]),
  dock: null,
  packageAt: null,
  pads: {
    A: [0, 1, 2].map((y) => [0, y]),
    B: [16, 15, 14].map((y) => [23, y]),
  },
  flags: { A: [1, 1], B: [22, 15] },
  chutes: { A: [2, 1], B: [21, 15] },
  zones: [{ name: "Far", tiles: [[23, 0]] }],
  schedule: [{ start: 1, end: 15, notice: 1 }],
  roundCap: 15,
  ...(mode === "escort" && {
    workers: [0, 1, 2, 3].map((x) => [x, 16]),
    bus: [[23, 1]],
    dock: [20, 1],
    packageAt: [20, 3],
  }),
  ...map,
});
// A1 is in the middle and has the first turn. The rest start far away.
export function stage(
  kits = {},
  place = {},
  { mode = "hill", map, grease, fires } = {},
) {
  const ids = mode === "escort" ? ["A1", "A2"] : ["A1", "B1", "A2", "B2"];
  const s = structuredClone(
    createMatch(
      board(mode, map),
      ids.map((id) => ({
        id,
        team: id[0],
        name: id,
        control: "Agent",
        bot: "Tread",
        weapon: "Glock",
        utility: "Bubble",
        ...kits[id],
      })),
    ),
  );
  if (mode === "escort") for (const u of s.patrol) u.pos = null;
  Object.assign(s.seats[0], { pos: me, cooldowns: {} });
  for (const [id, patch] of Object.entries(place))
    Object.assign(unit(s, id), Array.isArray(patch) ? { pos: patch } : patch);
  if (grease) s.grease = grease;
  if (fires) s.fires = fires;
  return s;
}
export const unit = (s, id) =>
  [...s.seats, ...s.workers, ...s.patrol, ...s.doubles].find(
    (u) => u.id === id,
  );
export const patch = (p, remaining = 2) => ({ at: p, remaining });
export const headings = ["north", "east", "south", "west"];
// A roller that throws these numbers in turn, and says so when they run out.
export function dice(...values) {
  const left = values.map((v) =>
    typeof v === "string" ? headings.indexOf(v) + 1 : v,
  );
  const roll = () => {
    assert.ok(left.length, "one roll too many");
    return left.shift();
  };
  roll.left = left;
  return roll;
}
// Plays with exactly these rolls, no more and no fewer.
export function play(s, action, target, ...values) {
  const roll = dice(...values);
  const cmd = Array.isArray(action)
    ? { action: "move_path", steps: action }
    : { action, target };
  const frames = playMatch(s, cmd, undefined, false, roll);
  assert.deepEqual(roll.left, [], "unused rolls");
  return frames.at(-1);
}
export const preview = (s, action, target) =>
  actionEffects(s, s.seats[0], { [action]: [target] })[action].results?.[0];
export const hp = (s, ...ids) => ids.map((id) => unit(s, id).hp);
export const pos = (s, ...ids) => ids.map((id) => unit(s, id).pos);
export const slipsOf = (s) => s.lastEvent.slips;
export const guide = (s, id = s.activeSeat) =>
  fieldGuide(s, unit(s, id), matchOptions(s, id), { deadline: 0, revision: 1 });
export const sorted = (tiles) => tiles.map(String).sort();
