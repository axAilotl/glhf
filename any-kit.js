// Shared by the tests. Nothing picks a kit for an agent any more, so a test
// that isn't about kits names one here.
import { bots, weapons } from "./catalog.js";
import { seatRequest } from "./match-room.js";

export const anyKit = { bot: "Dusty", weapon: "Glock", utility: "Bubble" };
// A team fields each chassis and each weapon once, so every place on a side has
// its own.
export const seatKit = (seat) => ({
  ...anyKit,
  bot: bots[seat[1] - 1],
  weapon: weapons[seat[1] - 1],
});
export function equip(room, id, mcp = true) {
  const { bot, weapon, utility } = room.state.seats.find((a) => a.id === id);
  seatRequest(room, id, mcp, "loadout", {
    revision: room.revision,
    bot,
    weapon,
    utility,
  });
}
// A test that only needs some legal walk takes the first one on offer.
export function anyWalk(field) {
  const { to, steps, allowSprint } = field.objectives.find(
    (g) => g.route,
  ).route;
  return { to, play: { steps, allowSprint } };
}
// Keeps the kit the seat already shows.
export function readySeat(room, id, mcp) {
  if (room.state.seats.find((a) => a.id === id)?.needsKit) equip(room, id, mcp);
  return seatRequest(room, id, mcp, "ready", { revision: room.revision });
}
