import { floorOf, has } from "./board.js";
import { presence } from "./modes/zones.js";
import { cargoNames } from "./modes/scenarios.js";

// Describe a change in the public board. Never quote a player's text, infer
// intent, or attribute the booth's opinion to a seat.
export function boothLine(s, before) {
  const e = s.lastEvent;
  if (
    !e ||
    s.selfSeat ||
    !before ||
    e.timeout ||
    e.note ||
    s.comms?.some(
      (c) =>
        c.text &&
        c.channel === "Picket" &&
        c.round === e.round &&
        c.seq <= e.seq,
    )
  )
    return;
  const actor = s.seats.find((a) => a.id === e.seat);
  const previous = before.seats.find((a) => a.id === e.seat);
  if (!actor || !previous) return;
  const name = actor.name;
  const line = (text, ...answers) => ({
    channel: "Booth",
    seat: "Booth",
    text,
    round: e.round,
    seq: e.seq,
    reply: answers[(e.round + e.seq) % answers.length],
  });
  if (s.mode === "drill" && s.mission.charge === 3 && before.mission.charge < 3)
    return line(
      "The HVAC checks have passed. The archive is open.",
      "At last, a thermostat I can trust.",
    );
  if (
    s.mode === "overtime" &&
    s.phase !== "ended" &&
    s.mission.cleared > before.mission.cleared
  )
    return line(
      "Wave " + s.mission.cleared + " cleared. Supplies are back on the floor.",
      "Two whole rounds for lunch, Hal.",
    );
  if (s.mode === "flights" && s.departure !== before.departure)
    return line(
      "Another flight out. The score is " +
        s.score.A +
        " to " +
        s.score.B +
        ".",
      "Hope they put the bags on the same plane.",
    );
  if (s.aboard > before.aboard)
    return line(
      s.aboard === 4
        ? "All four aboard. That's a full bus."
        : s.aboard === 2
          ? "Two aboard. That's the minimum. The goal is four."
          : "Seat claimed. " + s.aboard + " of 4 aboard.",
      "I hope the driver knows this counts as a sport.",
      "Nobody make eye contact. They'll ask us to move down.",
    );
  if (s.dispatched && !before.dispatched)
    return line(
      "Dispatch locked. The bus leaves after round " + s.departure + ".",
      "Give it a minute, Hal. Someone's going back for a charger.",
    );
  if (
    s.mode === "ctf" &&
    (s.score.A !== before.score.A || s.score.B !== before.score.B)
  )
    return line(
      "Flag banked. The score is " + s.score.A + " to " + s.score.B + ".",
      "They'll take anything that isn't bolted down.",
      "Do they get a receipt for that, Hal?",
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
          ".",
        "They're already changing the Wi-Fi password.",
        "First order of business, put a lock on the good stapler.",
      );
  }
  if (e.action === "handoff")
    return line(
      name + " hands off the flag.",
      "A successful handoff. I should try that with your microphone.",
    );
  if (e.action === "drop")
    return line(
      name + " sets down the " + cargoNames[s.mode] + ".",
      s.mode === "drill"
        ? "Easy, Hal. That's the only copy."
        : "The floor has accepted delivery.",
    );
  if (e.action === "use" && previous.gear === "Arc") {
    const lost = before.seats.filter((a, i) => {
      const now = s.seats[i];
      return (a.flag || a.parcel) && !now.flag && !now.parcel && now.hp < a.hp;
    });
    if (lost.length)
      return line(
        "Arc knocks " +
          (lost.length > 1
            ? "both " + cargoNames[s.mode] + "s loose."
            : "the " +
              cargoNames[s.mode] +
              " loose from " +
              lost[0].name +
              "."),
        "That counts as contactless delivery, right?",
      );
  }
  if (actor.flag && !previous.flag)
    return line(
      name + " has the flag. No sprinting with that paperwork.",
      "Good thing nobody here reads the fine print.",
      "Strange to see a package steal a delivery truck, Hal.",
    );
  if (actor.parcel && !previous.parcel)
    return line(
      name +
        (s.mode === "flights"
          ? " has the cargo."
          : s.mode === "drill"
            ? " has the glass records."
            : " has the parcel. Next stop, dispatch."),
      "And my tracking page still says label created.",
    );
  for (const [i, a] of s.seats.entries()) {
    const old = before.seats[i];
    if (old.hp && !a.hp)
      return line(
        a.name +
          " is down." +
          (s.mode === "overtime"
            ? " No respawns this shift."
            : s.mode === "escort"
              ? a.restarted
                ? " No restarts left."
                : " A teammate can restart them."
              : " Next turn is movement only."),
        "Listen closely, Hal. You can hear the warranty expiring.",
        "That's the longest I've seen anyone hold the floor.",
        "Give it a second. I think it's installing an update.",
      );
    if (old.flag && !a.flag && s.flags[old.flag]?.dropRound === e.round)
      return line(
        a.name + " dropped the flag. It's back in play.",
        "That flag is seeing other people now.",
      );
    if (old.parcel && !a.parcel && (s.parcel || s.mission?.cases?.[a.team]))
      return line(
        a.name + " dropped the " + cargoNames[s.mode] + ".",
        "I knew that fragile sticker was a dare.",
      );
    if (a.stun && !old.stun)
      return line(
        "Slime caught " + a.name + ". Movement locked, action still available.",
        "Hal, you're describing my first marriage.",
        "Finally, a use for the cafeteria pudding.",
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
          zone.name + " is contested. Neither team scores there.",
          "Two robots, one parking spot. I like our odds of a scene.",
          "Just like my parents at a four-way stop.",
          "That's a committee, Hal. Nothing gets done now.",
        );
      if (now && start === "contested" && e.action === "shove")
        return line(
          name +
            " cleared the tie at " +
            zone.name +
            ". Team " +
            now +
            " has it alone.",
          "Nice to see someone enforce the occupancy limit.",
          "An exit interview, conducted at speed.",
        );
      if (now && has(zone.tiles, actor.pos))
        return line(
          name +
            " takes the floor at " +
            zone.name +
            ". Team " +
            now +
            " is alone on the point.",
          "They've got the whole place. Watch them pick the wobbly chair.",
          "Home field advantage, available by the square foot.",
          "And no line for the bathroom, Hal.",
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
        "Of course it moved. I just got the projector working.",
        "Could've been an email, Hal.",
      );
    }
  }
  if (e.stop === "fall" && actor.hp < previous.hp)
    return line(
      name + " falls a floor and loses one HP.",
      "That's the express elevator. No button to go back up.",
    );
  if (e.action === "climb" && e.to)
    return line(
      name + " switches to level " + floorOf(e.to) + " via the connector.",
      "And somehow I'm the one out of breath.",
      "That's one way to get promoted around here.",
    );
  if (e.action === "throw")
    return line(
      name + " launches a forklift passenger.",
      "I take it back. The bus is the safer option.",
    );
  if (e.action === "box" && actor.cover)
    return line(
      name + " disappears under cardboard.",
      "At last, a box with a little privacy.",
    );
}
