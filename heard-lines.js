import { isCoop } from "./modes/scenarios.js";
import { readComms } from "./match-view.js";

// What others said since last round, for whoever is about to act: the latest
// team calls, rival quips, ping and picket line in order, even when an
// incremental cursor has already consumed the original messages. Lines in
// `sent` are in the same reply's comms, so they are not repeated. It only
// reports. Whether and how to reply is up to the player.
const caps = { Team: 2, All: 2, ping: 1, Picket: 1 };
export function heardLines(s, me, log, sent = []) {
  if (s.activeSeat !== me.id) return [];
  const ally = (id) => s.seats.find((a) => a.id === id)?.team === me.team;
  const buckets = { Team: [], All: [], ping: [], Picket: [] };
  let order = 0;
  for (const c of readComms(log, s, me.team).comms) {
    const { seat, channel, round, text, ping, at } = c;
    if (seat === me.id || round < s.round - 1) continue;
    if (channel === "All" && !isCoop(s.mode) && ally(seat)) continue;
    const key = ping ? "ping" : channel;
    const bucket = buckets[key];
    if (!bucket) continue;
    bucket.push({
      order: order++,
      line: c,
      entry: {
        seat,
        channel,
        round,
        ...(ping ? { ping, at } : { text }),
      },
    });
    if (bucket.length > caps[key]) bucket.shift();
  }
  return Object.values(buckets)
    .flat()
    .filter((item) => !sent.includes(item.line))
    .sort((a, b) => a.order - b.order)
    .map((item) => item.entry);
}
