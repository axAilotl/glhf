import { floorOf, has } from "./board.js";
import { presence } from "./modes/zones.js";
import { cargoNames, isRumble } from "./modes/scenarios.js";
import { banker, loosened, parcelCalled, scored } from "./frame-facts.js";
import { gearLine } from "./gear-lines.js";
import { openZones } from "./modes/rumble.js";
import { stillToAct } from "./objective-status.js";
import {
  areaNews,
  areaReplies,
  pressing,
  rumbleKnockOut,
} from "./rumble-booth.js";
import { idleTurn, sideCalled } from "./side-facts.js";

// Who brought the parcel in, and what the other team can still do about it in
// this round.
function delivery(s, before) {
  const { A, B } = s.score;
  const side = ["A", "B"].find((t) => s.score[t] > before.score[t]);
  const by = banker(before, s);
  const rivals = s.seats.filter((a) => a.team !== side);
  const turns = rivals.filter((a) => stillToAct(s, a.id)).length;
  return (
    (by ? by.name + " banks the parcel" : "Parcel banked") +
    `. The score is ${A} to ${B}.` +
    (s.phase === "playing" && A !== B && turns
      ? ` Team ${rivals[0].team} still has ${turns} turn${turns > 1 ? "s" : ""} this round.`
      : "")
  );
}

// Everyone who went down on this step, and what it means for them. The
// board doesn't say who was aimed at, so this names no shooter.
function knockOut(s, before) {
  const { disabled } = s.lastEvent;
  const down = s.seats.filter(
    (a, i) => before.seats[i].hp && (!a.hp || disabled?.includes(a.id)),
  );
  if (!down.length) return;
  const names = down.map((a) => a.name);
  const [loose] = s.mode === "ctf" ? loosened(before, s) : [];
  const cargo = loose && ` The ${parcelCalled(before, s, loose)} is loose.`;
  if (down.length > 1) {
    const both = new Set(down.map((a) => a.team)).size > 1;
    return [
      names.slice(0, -1).join(", ") +
        " and " +
        names.at(-1) +
        " are down" +
        (both ? ", with a robot out on each side." : " at once.") +
        (cargo ?? ""),
    ];
  }
  const after = cargo
    ? [cargo]
    : s.mode === "overtime"
      ? [" No respawns this shift."]
      : s.mode === "escort"
        ? [
            down[0].restarted
              ? " No restarts left."
              : " A teammate can restart them.",
          ]
        : [
            " Next turn is movement only.",
            " Back next turn, to walk and nothing else.",
            " That robot has no action next turn.",
          ];
  return after.map((text) => names[0] + " is down." + text);
}

// Describe a change in the public board. Never quote a player's text, infer
// intent, or attribute the booth's opinion to a seat.
export function boothLine(s, before) {
  const e = s.lastEvent;
  if (
    !e ||
    s.selfSeat ||
    !before ||
    idleTurn(s) ||
    (e.note && !(isRumble(s.mode) && pressing(s))) ||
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
  // Every answer that fits, starting with another one from step to step. A call
  // that comes back often has several versions as well.
  const line = (text, ...answers) => {
    const from = (e.round + e.seq) % answers.length;
    const calls = [text].flat();
    return {
      channel: "Booth",
      seat: "Booth",
      text: calls.at((e.round + e.seq) % calls.length),
      round: e.round,
      seq: e.seq,
      replies: [...answers.slice(from), ...answers.slice(0, from)],
    };
  };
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
  if (s.mode === "ctf" && scored(before, s))
    return line(
      delivery(s, before),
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
      name + " hands off the parcel.",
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
      [
        "No sprinting with that paperwork.",
        "No Sprint from here on.",
        "Next stop, the chute.",
      ].map(
        (rest) =>
          `${name} has the ${parcelCalled(before, s, actor.flag)}. ${rest}`,
      ),
      "Good thing nobody here reads the fine print.",
      "Strange to see a package steal a delivery truck, Hal.",
      "Sign here, here and here. Too late, it's gone.",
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
  const rumble = isRumble(s.mode);
  const area = rumble && areaNews(s, before);
  // At the bell the next courier up is back on its feet in the same step.
  const down = rumble ? rumbleKnockOut(s, before, area) : knockOut(s, before);
  if (down)
    return line(
      down,
      "Listen closely, Hal. You can hear the warranty expiring.",
      "That's the longest I've seen anyone hold the floor.",
      "Give it a second. I think it's installing an update.",
      "Put that one down as a long lunch.",
      "There goes the no claims bonus.",
    );
  if (area) return line(area, ...areaReplies);
  for (const [i, a] of s.seats.entries()) {
    const old = before.seats[i];
    if (old.flag && !a.flag && s.flags[old.flag]?.dropRound === e.round)
      return line(
        `${a.name} dropped the ${parcelCalled(before, s, old.flag)}. It's back in play.`,
        "That parcel is seeing other people now.",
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
        "And that's why we don't eat at our desks.",
      );
  }
  if (s.mode === "hill" || s.mode === "dom" || rumble) {
    for (const i of openZones(before)) {
      const zone = before.board.zones[i];
      const start = presence(before, zone),
        now = presence(s, zone);
      if (start === now) continue;
      if (now === "contested")
        return line(
          (rumble
            ? [
                "is contested. Nobody scores there.",
                "is blocked. No points for a shared spot.",
                "has company. It pays nobody.",
              ]
            : [
                "is contested. Neither team scores there.",
                "is blocked. No points while both teams stand on it.",
                "has a robot from each side. It pays nobody.",
              ]
          ).map((rest) => zone.name + " " + rest),
          rumble
            ? "One parking spot, and nobody brought a permit."
            : "Two robots, one parking spot. I like our odds of a scene.",
          "Just like my parents at a four-way stop.",
          "That's a committee, Hal. Nothing gets done now.",
          "Nobody's leaving. I've seen office parties end like this.",
        );
      if (now && start === "contested" && e.action === "shove")
        return line(
          name +
            " cleared the tie at " +
            zone.name +
            (now === actor.team && rumble
              ? " and has it alone."
              : `. ${sideCalled(s, now)} has it alone.`),
          "Nice to see someone enforce the occupancy limit.",
          "An exit interview, conducted at speed.",
        );
      if (now && has(zone.tiles, actor.pos))
        return line(
          name +
            " takes the floor at " +
            zone.name +
            (rumble
              ? ", all alone."
              : ". Team " + now + " is alone on the point."),
          "They've got the whole place. Watch them pick the wobbly chair.",
          "Home field advantage, available by the square foot.",
          "And no line for the bathroom, Hal.",
          "Somebody tell them the room is only booked till half past.",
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
  const gear = gearLine(s, before);
  if (gear) return line(...gear);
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
      "New floor, same meeting.",
      "Every floor has a better coffee machine than ours.",
      "I hope they packed a visitor badge.",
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
