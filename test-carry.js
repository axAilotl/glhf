// Captures in which robots carry the rival parcel a known way from their chute,
// for the tests of the tie rule and of what shows it. Everything runs through
// the engine.
import assert from "node:assert/strict";
import { readySeat } from "./any-kit.js";
import { makeArena, newMap, normalizeArena } from "./arenas.js";
import { LAYERS } from "./board.js";
import { lobbyState, seatRequest } from "./match-room.js";
import { matchTape } from "./match-tape.js";
import { remainingWalk } from "./modes/ctf.js";

// Open floor, so a walk is as long as it looks.
export const board = normalizeArena({
  ...makeArena(newMap({ mode: "ctf", seed: 5, size: "large" })),
  ...Object.fromEntries(LAYERS.map((k) => [k, []])),
  elevators: [
    [12, 4],
    [17, 4],
  ],
  props: [],
  landmarks: [],
  pads: {
    A: [9, 10, 8].map((y) => [6, y]),
    B: [9, 10, 8].map((y) => [23, y]),
  },
  flags: { A: [19, 9], B: [10, 9] },
  chutes: { A: [10, 14], B: [19, 14] },
});
export const other = { A: "B", B: "A" };
export const ids = ["A1", "B1", "A2", "B2"];
export const seat = (s, id) => s.seats.find((a) => a.id === id);

// Puts the rival parcel in a robot's hands, `steps` from its own chute.
export function give(s, id, steps) {
  const next = structuredClone(s);
  const a = seat(next, id);
  const [x, y] = board.chutes[a.team];
  Object.assign(a, { pos: [x, y - steps], flag: other[a.team] });
  Object.assign(next.flags[a.flag], { at: null, carrier: id });
  assert.equal(remainingWalk(next, a), steps);
  return next;
}

// A whole match in a room, recorded and read back. Team A gets to 4 steps and
// Team B to `far`, both early on.
export function recorded({ far = 11, record = true } = {}) {
  const controls = Object.fromEntries(ids.map((id) => [id, "Agent"]));
  const room = lobbyState({ hostSeat: null, board, opener: "A", controls });
  for (const { id } of room.state.seats) readySeat(room, id, true);
  const { initial } = seatRequest(room, "host", false, "launch", {
    revision: room.revision,
  });
  const entries = [{ delta: initial }];
  if (!record) delete room.state.bestCarry;
  const at = { A1: 4, B1: far };
  for (const [id, steps] of Object.entries(at)) {
    const { seats, flags } = give(room.state, id, steps);
    Object.assign(room.state, { seats, flags });
  }
  // The recording starts from the same positions.
  const { seats, flags } = JSON.parse(JSON.stringify(room.state));
  entries[0].delta = {
    ...initial,
    flags,
    seats: { ...initial.seats, 0: seats[0], 1: seats[1] },
  };
  if (!record) delete entries[0].delta.bestCarry;
  const wait = () => {
    const args = { revision: room.revision, action: "wait" };
    const id = room.state.activeSeat;
    entries.push(...seatRequest(room, id, true, "play", args).deltas);
  };
  wait();
  wait();
  return {
    room,
    end() {
      // Neither gets any closer.
      while (room.state.phase === "playing") wait();
      return JSON.parse(JSON.stringify(matchTape(room, entries)));
    },
  };
}
