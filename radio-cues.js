import { lineAvailable, readComms } from "./match-view.js";

// All prompts describe public board facts. Never interpolate chat, notes,
// names or map text into an instruction. Players write every actual line.
function incident(s, me) {
  const e = s.lastEvent;
  if (e?.respawn === me.id) return "your respawn";
  if (me.stun) return "being stuck in slime";
  if (e?.stop === "fall") return "that fall";
  if (e?.disabled?.length) return "that knockout";
  if (e?.action === "shove") return "that shove";
  if (e?.action === "handoff") return "the handoff";
  if (e?.action === "dispatch") return "the bus countdown";
  if (e?.stop === "pickup") return "that pickup";
  if (e?.stop === "boarding") return "the bus pickup";
  if (e?.announcement) return "the latest announcement";
  if (s.round === s.roundCap) return "the final round";
  if (s.mode === "hill" && s.round > 1) {
    const meeting = s.board.schedule[s.zoneIndex];
    if (meeting.start === s.round || meeting.end === s.round)
      return "the Hill rotation";
  }
}

function call(s, me, options) {
  if (s.mode === "escort") {
    if (s.dispatched)
      return "Coordinate the last pickups before R" + s.departure + " ends.";
    if (options.targets.dispatch)
      return "Confirm boarding and departure timing before dispatch.";
    if (me.parcel) return "Give your dock ETA and ask for a worker count.";
    if (!s.parcel)
      return "Update the parcel carrier on boarding and when to dispatch.";
    if (options.tail.length)
      return "Report your worker line and what you need at the bus.";
    return "Agree who gets the parcel and who leads workers to the bus.";
  }
  if (s.mode === "ctf") {
    if (me.flag) return "Call your return lane and ask for cover or a handoff.";
    if (s.seats.some((a) => a.team === me.team && a.flag))
      return "Tell the flag carrier where you can meet or cover them.";
    if (s.flags[me.team].carrier)
      return "Coordinate a response to the stolen flag.";
    return "Call your flag route or defense and ask for coverage.";
  }
  if (s.mode === "dom")
    return "Call your branch and floor. Ask who covers the other branch.";
  return s.nextZoneIndex == null
    ? "Call your approach and floor. Ask who holds the Hill."
    : "Agree who holds and who rotates to the next Hill.";
}

// Keep the latest call, ping, rival quip and picket line in order, even
// when an incremental cursor has already consumed the original messages.
function heardLines(recent, id) {
  const lines = new Map();
  for (const { seat, channel, round, text, ping, at } of recent) {
    if (seat === id) continue;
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

// A recent reply or board incident takes priority. Otherwise let channels
// breathe for a round. A ping is a request but never uses up a spoken line.
export function radioCues(s, me, options, log) {
  if (s.activeSeat !== me.id) return {};
  const { comms } = readComms(log, s, me.team);
  const allies = s.seats
    .filter((a) => a.team === me.team && a !== me)
    .map((a) => a.id);
  const recent = comms.filter(
    (c) =>
      c.round >= s.round - 1 &&
      (c.channel !== "All" || s.mode === "escort" || !allies.includes(c.seat)),
  );
  const heard = heardLines(recent, me.id);
  const event = s.lastEvent;
  const first =
    event?.turnIndex !== s.turnIndex ||
    event.seat !== me.id ||
    (["accept", "swap", "ride"].includes(event.action) && !event.note);
  const topic = incident(s, me);
  const radio = {};
  if (allies.length && lineAvailable(recent, s, me.id, "Team")) {
    const last = recent.findLast(
      (c) => c.channel === "Team" && !(c.seat === me.id && c.ping),
    );
    if (allies.includes(last?.seat))
      radio.teamCall =
        `Answer ${last.seat}’s ${last.ping ? last.ping + " ping" : "call"}. ` +
        call(s, me, options);
    else if (topic || (first && !last)) radio.teamCall = call(s, me, options);
  }
  if (lineAvailable(recent, s, me.id, "All")) {
    const last = recent.findLast(
      (c) => c.channel === "All" || c.channel === "Picket",
    );
    if (last?.channel === "Picket")
      radio.quip = `Give picketer ${last.seat} a comeback about their heckle. See heard.`;
    else if (last && last.seat !== me.id)
      radio.quip = `Fire back at ${last.seat}’s R${last.round} quip in character. Use the board for material.`;
    else if (topic) radio.quip = "Improvise a one-liner about " + topic + ".";
    else if (first && !last)
      radio.quip =
        s.mode === "escort"
          ? "Roast the picket line or make your partner laugh."
          : s.round === 1
            ? "Pick a rival by callsign. Open with an original boast about your bot."
            : "Trash-talk a rival about the score or their latest move.";
  }
  if (first)
    radio.note =
      "Caption your goal and one visible reason for this move or hold.";
  return {
    ...(Object.keys(radio).length && { radio }),
    ...(heard.length && { heard }),
  };
}
