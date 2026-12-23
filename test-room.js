import { expireTurn, lobbyState, seatRequest } from "./match-room.js";

// A real room on an empty floor, with every frame a viewer would see.
export function match(mode, kit, stage) {
  const room = lobbyState({ hostSeat: null, generate: { mode }, opener: "A" });
  for (const { id } of room.state.seats) {
    if (id === "A1" && kit)
      seatRequest(room, id, false, "loadout", {
        revision: room.revision,
        bot: "Otto",
        weapon: "Glock",
        utility: "Bubble",
        ...kit,
      });
    seatRequest(room, id, false, "ready", { revision: room.revision });
  }
  seatRequest(room, "host", false, "launch", { revision: room.revision });
  const s = room.state;
  s.board = { ...s.board, walls: [], voids: [], crates: [], props: [] };
  Object.assign(s, {
    crates: [],
    crateHP: [],
    pickups: [],
    repairs: [],
    boosts: [],
    ammoPacks: [],
  });
  for (const u of s.patrol) u.pos = null;
  stage(s, Object.fromEntries(s.seats.map((a) => [a.id, a])));
  const frame = () => ({
    ...room.state,
    runId: room.runId,
    seq: room.state.lastEvent?.seq ?? 0,
  });
  const m = { room, last: frame() };
  const after = (change) => {
    const before = m.last;
    change();
    m.last = frame();
    return [before, m.last];
  };
  m.play = (action, target, note) =>
    after(() =>
      seatRequest(room, room.state.activeSeat, false, "play", {
        action,
        target,
        ...(note && { note }),
        revision: room.revision,
      }),
    );
  m.expire = () => after(() => expireTurn(room, room.deadline));
  return m;
}
export const put = (seats, where) => {
  for (const [id, pos] of Object.entries(where)) seats[id].pos = pos;
};
export const apart = { A1: [5, 5], B1: [8, 5], A2: [1, 1], B2: [1, 10] };
