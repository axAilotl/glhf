import { floorOf, has } from "./board.js";
import { presence } from "./modes/zones.js";

// Spectator-only play-by-play. Compare the actual frames. Never infer a
// player's intent, attach lines to their seat, or change the captured tape.
export function boothLine(s, before) {
  const e = s.lastEvent;
  if (
    !e ||
    s.selfSeat ||
    !before ||
    e.timeout ||
    e.note ||
    s.comms?.some((c) => c.text && c.round === e.round && c.seq <= e.seq)
  )
    return;
  const actor = s.seats.find((a) => a.id === e.seat);
  if (!actor) return;
  const name = actor.name;
  const line = (text) => ({
    channel: "Booth",
    seat: "Booth",
    text,
    round: e.round,
    seq: e.seq,
  });
  const previous = before.seats.find((a) => a.id === e.seat);
  if (!previous) return;
  if (s.phase === "ended") return s.reason ? line(s.reason) : undefined;
  if (s.aboard > before.aboard)
    return line(
      s.aboard === 2
        ? "Two aboard. That's the worker quota."
        : "Seat claimed. " + s.aboard + " aboard.",
    );
  if (s.dispatched && !before.dispatched)
    return line(
      "Dispatch locked. The bus leaves after round " + s.departure + ".",
    );
  if (s.score.A !== before.score.A || s.score.B !== before.score.B) {
    if (s.mode === "ctf")
      return line(
        "Flag banked. The score is " + s.score.A + " to " + s.score.B + ".",
      );
    if (s.mode === "dom") {
      const change = s.owners.findIndex(
        (owner, i) => owner && owner !== before.owners[i],
      );
      if (change >= 0)
        return line(
          "Team " +
            s.owners[change] +
            " takes " +
            s.board.zones[change].name +
            ". That branch keeps paying until contested.",
        );
    }
  }
  if (actor.flag && !previous.flag)
    return line(name + " has the flag. No sprinting with that paperwork.");
  if (actor.parcel && !previous.parcel)
    return line(name + " has the parcel. Next stop, dispatch.");
  for (const [i, a] of s.seats.entries()) {
    const old = before.seats[i];
    if (old.hp && !a.hp)
      return line(
        a.name +
          " is down." +
          (s.mode === "escort"
            ? a.restarted
              ? " No restarts left."
              : " A teammate can restart them."
            : " Next turn is movement only."),
      );
    if (old.flag && !a.flag && s.flags[old.flag]?.dropRound === e.round)
      return line(a.name + " dropped the flag. It's back in play.");
    if (old.parcel && !a.parcel && s.parcel)
      return line(a.name + " dropped the parcel. Someone's signing for that.");
    if (a.stun && !old.stun)
      return line(
        "Slime caught " + a.name + ". Wheels locked, action still available.",
      );
  }
  if (s.mode === "hill" || s.mode === "dom") {
    for (const [i, zone] of before.board.zones.entries()) {
      if (s.mode === "hill" && i !== before.zoneIndex) continue;
      const start = presence(before, zone),
        now = presence(s, zone);
      if (start === now) continue;
      if (now === "contested")
        return line(
          zone.name + " is contested. Nobody gets paid while both teams stay.",
        );
      if (now && start === "contested" && e.action === "shove")
        return line(
          name +
            " cleared the tie at " +
            zone.name +
            ". Team " +
            now +
            " has it alone.",
        );
      if (now && has(zone.tiles, actor.pos))
        return line(
          name +
            " takes the floor at " +
            zone.name +
            ". Team " +
            now +
            " is alone on the point.",
        );
    }
    if (s.mode === "hill" && s.zoneIndex !== before.zoneIndex) {
      const zone = s.board.zones[s.zoneIndex];
      return line(
        "Meeting moved to " +
          zone.name +
          " on level " +
          floorOf(zone.tiles[0]) +
          ".",
      );
    }
  }
  if (e.stop === "fall" && actor.hp < previous.hp)
    return line(
      name + " took the express elevator. One HP off for the landing.",
    );
  if (e.action === "climb" && e.to)
    return line(
      name + " switches to level " + floorOf(e.to) + " via the connector.",
    );
  if (e.turnIndex === 1 && before.turnIndex !== s.turnIndex) {
    if (s.mode === "hill")
      return line(
        "First meeting at " +
          s.board.zones[s.zoneIndex].name +
          ". Only uncontested rounds score.",
      );
    if (s.mode === "dom")
      return line(
        "Three branches on the clock. A contested branch pays nobody.",
      );
    if (s.mode === "ctf")
      return line(
        "Bring their flag to your chute. They get a chance to answer.",
      );
    return line("Two workers and one parcel. Just another commute.");
  }
}
