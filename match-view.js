import { inside } from "./board-size.js";

export function lineText(value, limit) {
  if (
    typeof value !== "string" ||
    value.length > limit ||
    /[\p{Cc}\p{Cf}]/u.test(value)
  )
    throw Error("Use plain text up to " + limit + " characters.");
  return value.trim();
}
export function lineAvailable(log, s, id, channel) {
  return !log.some(
    (c) =>
      c.round === s.round &&
      c.seat === id &&
      (channel === "ping" ? !!c.ping : !c.ping && c.channel === channel),
  );
}
export function addComms(log, s, id, args, seq) {
  const seat = s.seats.find((x) => x.id === id);
  const { channel = "Team", ping } = args;
  if (s.phase !== "playing" || !seat || !["All", "Team"].includes(channel))
    throw Error("Choose Team or All during play.");
  const entry = { seat: id, channel, round: s.round, at: seat.pos, seq };
  if (ping != null) {
    if (
      channel !== "Team" ||
      args.text != null ||
      !["GO", "HOLD", "PASS", "HELP"].includes(ping) ||
      !inside(s.board, args.at)
    )
      throw Error("Ping a team tile with GO, HOLD, PASS or HELP.");
    entry.ping = ping;
    entry.at = args.at;
  } else {
    entry.text = lineText(args.text, 160);
    if (!entry.text) throw Error("Write something first.");
  }
  if (!lineAvailable(log, s, id, ping ? "ping" : channel))
    throw Error("One line per channel and one ping per seat each round.");
  log.push(entry);
  return entry;
}
export function visibleEvent(event, team) {
  if (!team || !event?.note || event.seat[0] === team) return event;
  const { note, ...visible } = event;
  return visible;
}
// Count only visible messages so even the cursor reveals no opposing calls.
export function readComms(log, s, team, since = 0, broadcast = false) {
  const spectator = broadcast && !team;
  const visible = log.filter(
    (c) =>
      spectator ||
      c.channel === "All" ||
      c.channel === "Picket" ||
      (team && c.seat[0] === team),
  );
  const inbox = visible.length;
  const comms = visible
    .slice(
      Number.isSafeInteger(since) && since >= 0 && since <= inbox ? since : 0,
    )
    .filter((c) => spectator || !c.ping || s.round - c.round < 2);
  return { inbox, comms };
}
