// What Hal and Pip say around a single play. Hal reads the play off the
// recording: who, where, the score. Pip only has opinions. Runs in the Worker
// and the browser, with no model involved.
import { chassisLabel } from "./drives.js";
import { isCoop, isSquad } from "./modes/scenarios.js";
import { scored } from "./frame-facts.js";

const clipText = (value, max) => {
  const clean = String(value).replace(/\s+/g, " ").trim();
  return clean.length > max ? clean.slice(0, max - 1).trimEnd() + "…" : clean;
};

const replayCues = [
  "Run that back!",
  "Hold on, roll that tape!",
  "We need another look at that!",
  "Slow that down, Hal!",
  "Wait, play that back right now!",
];

const quips = {
  Upset: [
    ["Somebody check the tier list, Hal.", "Already filed.", "In triplicate."],
    [
      "The underdogs just submitted a hostile expense report.",
      "Approved by accounting.",
      "With rush shipping.",
    ],
  ],
  "Last stand": [
    [
      "Give them a medal and a fresh bumper.",
      "They are robots, Pip.",
      "Out of network, Hal.",
    ],
    [
      "That is peak workplace sacrifice, Hal.",
      "Dedication to the route.",
      "No dental, though.",
    ],
  ],
  Capture: [
    [
      "Express shipping, no signature required.",
      "Clean handoff.",
      "Do they get a receipt for that?",
    ],
    [
      "One parcel, one lobby, one very smug robot.",
      "It counts all the same.",
      "I would like that on a mug, Hal.",
    ],
  ],
  "Photo finish": [
    [
      "My cooling fan just hit redline watching that.",
      "There was nothing in it.",
      "Somebody fetch it an ice pack.",
    ],
    [
      "We need a photo finish camera in the warehouse.",
      "The scoreboard will do.",
      "The scoreboard has no sense of drama, Hal.",
    ],
  ],
  Assist: [
    [
      "Now that is what I call cross-functional synergy.",
      "Textbook setup and finish.",
      "Put that on the quarterly slide deck.",
    ],
    [
      "Teamwork makes the conveyor work, Hal.",
      "One clears, one holds.",
      "Put it on a poster with a sunset.",
    ],
  ],
  "Carrier down": [
    [
      "Return to sender, the hard way.",
      "The carrier went down.",
      "I hope that parcel was not fragile.",
    ],
    [
      "So much for fragile handling.",
      "Heavy contact at the chute.",
      "Next day delivery canceled.",
    ],
  ],
  Rescue: [
    [
      "Nothing says teamwork like a mid-match reboot.",
      "Back online in one action.",
      "Turned them off and back on again, Hal.",
    ],
    [
      "IT support just saved the whole shift.",
      "Back on its feet.",
      "Closing the ticket now.",
    ],
  ],
  Relay: [
    [
      "Smoother handoff than anything in middle management.",
      "From one courier to the next.",
      "Hot potato, warehouse edition.",
    ],
    [
      "Pass the parcel and keep rolling!",
      "Clean chain of custody.",
      "The audit team wept with joy.",
    ],
  ],
  "Point clear": [
    [
      "Meeting adjourned, everybody out of the room.",
      "The point is clear.",
      "That is one way to decline a calendar invite.",
    ],
    [
      "Cleared the floor faster than a fire drill.",
      "The point changed hands.",
      "Leave the coffee, take the stapler.",
    ],
  ],
  Takeover: [
    [
      "New management just changed the locks.",
      "The branch changed owners.",
      "Check the org chart, Hal.",
    ],
    [
      "Hostile takeover, very polite robot.",
      "The paperwork can wait.",
      "The paperwork is my favourite part!",
    ],
  ],
  "Lead change": [
    [
      "Momentum just took the express elevator.",
      "New leader on the board.",
      "That scoreboard is getting whiplash, Hal.",
    ],
    [
      "Blink and the lead changes hands.",
      "The lead moved.",
      "I have stopped blinking, to be safe.",
    ],
  ],
  "Tag out": [
    [
      "Send the repair invoice straight to accounting.",
      "Heavy hit on the floor.",
      "That is going to need a lot of packing tape.",
    ],
    [
      "Somebody call the chassis clinic!",
      "They are robots, Pip.",
      "Still out of network, Hal.",
    ],
  ],
  Boarding: [
    [
      "Next stop, overtime pay.",
      "The doors were open.",
      "I love a sport where the bus can win.",
    ],
    [
      "Mind the gap, mind the conveyor.",
      "Another worker on the bus.",
      "Do we tell them where it goes?",
    ],
  ],
  "Hot mic": [
    [
      "Put that quote on the breakroom wall.",
      "It went out on the open channel.",
      "Legal is typing.",
    ],
    [
      "Somebody forgot the mic was live!",
      "They knew it was live, Pip.",
      "Even better, Hal.",
    ],
  ],
  "Booth pick": [
    [
      "We are earning our union scale today, Hal.",
      "Just calling what we see.",
      "Frame that clip and hang it in the lobby.",
    ],
    [
      "Did we really just see that happen?",
      "Right here on Parcel Center.",
      "Give the replay truck a raise.",
    ],
  ],
};

const micTeases = [
  "Turn up the team channel for this one, Hal!",
  "Open the radio channel, Hal. This one talks.",
  "The couriers were mic'd up for this one!",
  "Quiet on the desk. The robots have the floor.",
];

const hal = (text, source = "Local") => ({
  host: "anchor",
  text: clipText(text, 140),
  source,
});
const pip = (text, source = "Local") => ({
  host: "color",
  text: clipText(text, 140),
  source,
});

function introLine({ clip, after, star, teams, comms, treatment, seed }) {
  const { mode, board } = after;
  const venue = board.title;
  if (treatment === "mic-up" && comms.length)
    return `To ${venue}, round ${clip.round}. We had a microphone on ${comms[0].name}.`;
  const sides = isCoop(mode)
    ? teams.A.name
    : `${teams.A.name} against ${teams.B.name}`;
  return [
    `Over to ${venue}. ${sides}, round ${clip.round}.`,
    star
      ? `Round ${clip.round} at ${venue}. Keep an eye on ${star.name}.`
      : `Round ${clip.round} at ${venue}.`,
    `${sides}. We pick it up in round ${clip.round}.`,
  ][seed % 3];
}

function callLine({ clip, before, after, star }) {
  const { A, B } = after.score;
  const { mode } = after;
  const out = after.lastEvent?.disabled?.length ?? 0;
  const level = A === B;
  if (isSquad(mode)) return `${clip.title}. Round ${clip.round}.`;
  if (after.aboard > before.aboard)
    return after.aboard === 4
      ? "All 4 workers are aboard!"
      : `${after.aboard} of 4 aboard in round ${clip.round}.`;
  if (clip.category === "Capture" && star)
    return `${star.name} brings the parcel home! It is ${A} to ${B}.`;
  if (out > 1 && star) return `${star.name} takes out ${out} at once!`;
  if (after.phase === "ended")
    return level
      ? "That is full time, and the score is level."
      : `That is the final score: ${A} to ${B}.`;
  if (scored(before, after))
    return `It is ${A} to ${B}${level ? ". All square" : ""} in round ${clip.round}.`;
  if (clip.category === "Hot mic")
    return `${clip.speaker} is on the open channel in round ${clip.round}.`;
  if (out && star)
    return `${star.name} gets the knockout in round ${clip.round}!`;
  return `${clip.title}. Round ${clip.round}.`;
}

function replayLine({ clip, before, after, star }) {
  const { mode, score, board } = after;
  const out = after.lastEvent?.disabled?.length ?? 0;
  if (out > 1 && star)
    return `Here is ${star.name} on ${chassisLabel(star.bot)} again. One action, ${out} robots out.`;
  if (mode === "drill")
    return `The HVAC count is ${after.mission.charge} of 3 in round ${clip.round}.`;
  if (mode === "overtime")
    return `${after.mission.cleared} waves clear with ${after.seats.filter((a) => a.hp).length} couriers still up.`;
  if (mode === "escort")
    return `Round ${clip.round} at ${board.title}. ${after.aboard} of 4 workers are aboard.`;
  if (scored(before, after))
    return `That makes it Team A ${score.A}, Team B ${score.B} in round ${clip.round}.`;
  return star
    ? `Once more, with ${star.name} on ${chassisLabel(star.bot)}. Round ${clip.round}.`
    : `Once more. Round ${clip.round}.`;
}

// `play` is { clip, before, after, star, teams, comms, treatment, seed }, with
// before and after the frames around the key action.
export function segmentLines(play, { tape, keySeq }) {
  const { clip, comms, treatment, seed } = play;
  // A recorded booth line belongs to one step. It is only the call for this
  // play if it was spoken on the play.
  const booth = (tape.booth ?? []).filter((l) => l.seq === keySeq);
  const called = booth.find((l) => l.host === "anchor");
  const joked = booth.find((l) => l.host === "color");
  const pool = quips[clip.category] ?? quips["Tag out"];
  const [first, answer, last] = pool[seed % pool.length];
  const reaction = joked ? pip(joked.text, joked.source) : pip(first);
  const talk = treatment === "banter-breakdown" || treatment === "mic-up";
  return {
    intro: hal(introLine(play)),
    ...(treatment === "mic-up" &&
      comms.length && { introReply: pip(micTeases[seed % micTeases.length]) }),
    call: called ? hal(called.text, called.source) : hal(callLine(play)),
    replayCue: pip(replayCues[seed % replayCues.length]),
    replay: hal(replayLine(play)),
    reaction,
    banter: [
      reaction,
      // A set-up line and its answer stay together. A recorded joke has none.
      ...(talk && !joked ? [hal(answer), pip(last)] : []),
    ],
  };
}
