import { readComms } from "./match-view.js";

// What others said since last round, for whoever is about to act: the latest
// call, ping, rival quip and picket line in order, even when an incremental
// cursor has already consumed the original messages. It only reports. Whether
// and how to reply is up to the player.
export function heardLines(s, me, log) {
  if (s.activeSeat !== me.id) return [];
  const ally = (id) => s.seats.find((a) => a.id === id)?.team === me.team;
  const lines = new Map();
  for (const c of readComms(log, s, me.team).comms) {
    const { seat, channel, round, text, ping, at } = c;
    if (seat === me.id || round < s.round - 1) continue;
    if (channel === "All" && s.mode !== "escort" && ally(seat)) continue;
    const key = ping ? "ping" : channel;
    lines.delete(key);
    lines.set(key, {
      seat,
      channel,
      round,
      ...(ping ? { ping, at } : { text }),
    });
  }
  return [...lines.values()];
}
