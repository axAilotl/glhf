import { isSquad, isCoop, squadResult } from "./modes/scenarios.js";
// Build a self-contained Parcel Center broadcast segment blueprint from a
// completed public Arena recording. Deterministic and pure: runs in both the
// Worker (when a match finishes or during archive backfill) and the browser.
import { modelLabel } from "./arena-public.js";
import { matchModes as modes } from "./arenas.js";
import { floorOf } from "./board.js";
import { reactionTo } from "./booth-reactions.js";
import { replayTrack } from "./broadcast.js";
import { openClearance } from "./decks.js";
import { featureClips } from "./feature-clips.js";
import { isFeature } from "./highlight-picks.js";
import { matchFrames } from "./match-tape.js";

export const SEGMENT_VERSION = 2;
export const MAX_SHOW_SEGMENTS = 5;
export const MAX_SHOW_REPLAYS = 2;

const isoDay = (time) => new Date(time).toISOString().slice(0, 10);

const sparkByCategory = {
  Upset: ["UPSET", "#e2ff4d"],
  "Last stand": ["LAST STAND", "#ff5326"],
  Capture: ["CAPTURE", "#e2ff4d"],
  "Photo finish": ["CLUTCH FINISH", "#e2ff4d"],
  Assist: ["ASSIST", "#52dfff"],
  "Carrier down": ["CARRIER DOWN", "#ff5326"],
  Rescue: ["RESCUE", "#52dfff"],
  Relay: ["FLAG RELAY", "#52dfff"],
  "Point clear": ["POINT CLEAR", "#e2ff4d"],
  Takeover: ["TAKEOVER", "#e2ff4d"],
  "Lead change": ["LEAD CHANGE", "#e2ff4d"],
  "Tag out": ["KNOCKOUT", "#ff5326"],
  Boarding: ["BOARDING", "#e2ff4d"],
  "Hot mic": ["HOT MIC", "#52dfff"],
  "Booth pick": ["BOOTH PICK", "#e2ff4d"],
};

const replayCues = [
  "Run that back!",
  "Hold on, roll that tape!",
  "We need another look at that!",
  "Slow that down, Hal!",
  "Wait, play that back right now!",
];

const postQuips = {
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
      "They walked right through the lobby with the flag!",
      "Uncontested delivery.",
      "Security was on break.",
    ],
  ],
  "Photo finish": [
    [
      "My cooling fan just hit redline watching that.",
      "Down to the final turn.",
      "One tile closer and HR gets involved.",
    ],
    [
      "We need a photo finish camera in the warehouse.",
      "We have three.",
      "Point them at the scoreboard, Hal!",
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
      "They actually read each other's radio.",
      "First time in company history.",
    ],
  ],
  "Carrier down": [
    [
      "Return to sender, the hard way.",
      "Dropped right on the floor.",
      "That parcel just voided its warranty.",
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
      "Right on schedule.",
      "Closing the ticket now.",
    ],
  ],
  Relay: [
    [
      "Smoother handoff than anything in middle management.",
      "Zero wasted moves.",
      "Hot potato, courier edition.",
    ],
    [
      "Pass the parcel and keep rolling!",
      "Clean chain of custody.",
      "Audit trail looks spotless.",
    ],
  ],
  "Point clear": [
    [
      "Meeting adjourned, everybody out of the room.",
      "Zone cleared in one move.",
      "That is one way to decline a calendar invite.",
    ],
    [
      "Cleared the floor faster than a fire drill.",
      "Decisive positioning.",
      "Nobody even grabbed their coffee.",
    ],
  ],
  Takeover: [
    [
      "New management just changed the locks.",
      "Branch flipped cleanly.",
      "Check the org chart, Hal.",
    ],
    [
      "Hostile takeover, very polite robot.",
      "Efficiency counts.",
      "Still no overtime pay.",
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
      "Tight match all the way.",
      "I stopped blinking two rounds ago.",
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
      "Everyone made the stripe.",
      "I love a sport where the bus can win.",
    ],
    [
      "All aboard and right on time!",
      "Clean dispatch from the dock.",
      "Do we tell them it goes back to work?",
    ],
  ],
  "Hot mic": [
    [
      "Put that quote on the breakroom wall.",
      "Live over the public channel.",
      "Legal is definitely reviewing that audio.",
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

const micIntroTeases = [
  "Turn up the team channel for this one, Hal!",
  "Wait until you hear what they said on the radio.",
  "We've got the couriers mic'd up on this sequence!",
  "Listen closely to the comms leading into this play.",
];

function hashSeed(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function teamLabel(seats, side, fixture) {
  if (fixture?.["team" + side]) return fixture["team" + side];
  const roster = seats.filter((a) => a.team === side);
  const models = [
    ...new Set(roster.map((a) => a.model?.family || a.name).filter(Boolean)),
  ];
  if (!models.length) return side === "A" ? "BLUE" : "RED";
  if (models.length === 1) return models[0];
  return models[0] + " +" + (roster.length - 1);
}

function clipText(value, max) {
  if (!value) return "";
  const clean = String(value).replace(/\s+/g, " ").trim();
  return clean.length > max ? clean.slice(0, max - 1).trimEnd() + "…" : clean;
}

function posOf(frame, seatId) {
  return frame?.seats?.find((s) => s.id === seatId)?.pos ?? null;
}

function eventPoint(before, after) {
  const e = after?.lastEvent;
  if (!e) return null;
  if (e.to) return e.to;
  if (e.target) return e.target;
  const actorAfter = posOf(after, e.seat);
  if (actorAfter) return actorAfter;
  if (e.from) return e.from;
  return posOf(before, e.seat);
}

function lineKey(c) {
  return String(c.text || "")
    .toLowerCase()
    .replace(/\d+/g, "#")
    .replace(/[^\p{L}#]+/gu, " ")
    .trim();
}

function freshPublicLines(tape) {
  const lines = (tape.public ?? []).filter(
    (c) =>
      c.text &&
      (c.channel === "Team" || c.channel === "All") &&
      c.messageSource !== "templated" &&
      !/\[private link omitted\]|https?:\/\/|[0-9a-f]{32}/i.test(c.text),
  );
  const seen = new Map();
  for (const c of lines) {
    const key = lineKey(c);
    if (!key) continue;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return lines.filter((c) => {
    const key = lineKey(c);
    return key && (seen.get(key) ?? 0) <= 2;
  });
}

function chooseKeySeq(frames, clip) {
  const from = Math.max(1, clip.start);
  const to = Math.min(frames.length - 1, clip.end);
  let best = to;
  let bestWeight = -1;
  for (let seq = from; seq <= to; seq++) {
    const before = frames[seq - 1];
    const after = frames[seq];
    const e = after.lastEvent;
    if (!e || e.timeout) continue;
    let w = seq === to ? 3 : 0;
    if (Array.isArray(e.disabled) && e.disabled.length)
      w += 10 * e.disabled.length;
    if (
      after.score.A !== before.score.A ||
      after.score.B !== before.score.B ||
      after.aboard > before.aboard
    )
      w += 12;
    if (
      ["handoff", "restart", "dispatch", "trample", "throw"].includes(e.action)
    )
      w += 6;
    if (w >= bestWeight) {
      bestWeight = w;
      best = seq;
    }
  }
  return best;
}

// Expand a raw highlight cut backward across 2–3 preceding turns so viewers
// see the buildup, positioning, and agent radio coordination that set up the
// climax, rather than just a single move.
function expandBroadcastWindow(tape, frames, lead, keySeq, freshComms) {
  const maxSteps = 16;
  const minSteps = 8;
  const minStart = Math.max(1, keySeq - maxSteps + 1);
  const keyEvent = tape.events[keySeq - 1];
  const keyTurn = keyEvent?.turnIndex;

  let start = Math.min(lead.start, Math.max(1, keySeq - minSteps + 1));

  // Walk backward to include 2 full preceding turns (up to 3 turns total).
  if (Number.isInteger(keyTurn)) {
    const targetTurn = Math.max(0, keyTurn - 2);
    for (let seq = keySeq; seq >= minStart; seq--) {
      const ev = tape.events[seq - 1];
      if (!ev) break;
      if (Number.isInteger(ev.turnIndex) && ev.turnIndex < targetTurn) break;
      start = seq;
    }
  } else {
    start = Math.max(1, keySeq - 11);
  }

  // Pull back slightly further (within maxSteps) if a fresh Team/All line
  // kicked off the coordination right before `start`.
  const setupComm = freshComms.find(
    (c) => c.seq >= minStart && c.seq < start && c.seq >= keySeq - 14,
  );
  if (setupComm) start = Math.min(start, Math.max(1, setupComm.seq));

  // Trim leading timeouts or idle waits so the clip starts on real action or speech.
  const commSeqs = new Set(freshComms.map((c) => c.seq));
  while (start < keySeq - 2) {
    const ev = tape.events[start - 1];
    if (!ev) break;
    const dull =
      ev.timeout ||
      ev.idleAtSpawn ||
      (["wait", "swap", "accept"].includes(ev.action) && !commSeqs.has(start));
    if (!dull) break;
    start++;
  }

  // Include 1 trailing beat after keySeq if it shows a payoff/score or reaction
  // within the same turn, never leaking far past the climax.
  let end = Math.max(lead.end, keySeq);
  if (end === keySeq && keySeq < frames.length - 1) {
    const nextEv = tape.events[keySeq];
    if (
      nextEv &&
      !nextEv.timeout &&
      Number.isInteger(keyTurn) &&
      nextEv.turnIndex === keyTurn &&
      end - start + 1 < maxSteps
    ) {
      end = keySeq + 1;
    }
  }

  // Count distinct turns covered for UI context.
  const turns = new Set();
  for (let seq = start; seq <= end; seq++) {
    const ev = tape.events[seq - 1];
    if (ev)
      turns.add(
        Number.isInteger(ev.turnIndex)
          ? ev.turnIndex
          : `${ev.round}:${ev.seat}`,
      );
  }

  return { start, end, turns: Math.max(1, turns.size) };
}

// Pick up to 3 standout agent comms inside the broadcast window (prioritizing
// funny All chat, team coordination leading into the play, and distinct seats).
function extractSegmentComms(
  tape,
  frames,
  start,
  end,
  keySeq,
  freshComms,
  starTeam,
) {
  const seats0 = frames[0]?.seats ?? [];
  const inWindow = freshComms.filter((c) => c.seq >= start && c.seq <= end);
  if (!inWindow.length) return [];

  const scored = inWindow.map((c) => {
    const seat = seats0.find((s) => s.id === c.seat);
    const sameSide = seat?.team === starTeam;
    const isAll = c.channel === "All";
    const nearClimax = Math.max(0, 10 - Math.abs(keySeq - c.seq));
    const len = c.text.length;
    const punchy = len >= 12 && len <= 115 ? 8 : 2;
    const weight = (isAll ? 22 : sameSide ? 18 : 10) + nearClimax + punchy;
    return { c, seat, weight };
  });

  scored.sort((a, b) => b.weight - a.weight || a.c.seq - b.c.seq);
  const picked = [];
  for (const item of scored) {
    if (picked.length >= 3) break;
    // Avoid crowding two lines onto adjacent steps so voices have room to breathe.
    if (picked.some((p) => Math.abs(p.c.seq - item.c.seq) <= 1)) continue;
    picked.push(item);
  }
  picked.sort((a, b) => a.c.seq - b.c.seq);

  return picked.map(({ c, seat }) => {
    const sameChassis = seats0.filter((a) => a.bot === seat?.bot);
    const twin = Math.max(
      0,
      sameChassis.findIndex((a) => a.id === seat?.id),
    );
    return {
      seq: c.seq,
      seat: c.seat,
      name: seat?.name || c.seat,
      team: seat?.team || c.seat?.[0] || "A",
      bot: seat?.bot || "Otto",
      twin,
      channel: c.channel,
      text: clipText(c.text, 128),
    };
  });
}

// Decide how this segment should be produced so Parcel Center feels like a
// real varied sports show rather than repeating an instant replay every time.
function chooseTreatment(lead, beforeKey, afterKey, comms, seed) {
  const disabled = afterKey.lastEvent?.disabled ?? [];
  const scoreSwung =
    afterKey.score.A !== beforeKey.score.A ||
    afterKey.score.B !== beforeKey.score.B;
  const hasStrongComms =
    comms.length >= 2 ||
    (comms.length === 1 &&
      (comms[0].channel === "All" ||
        lead.category === "Hot mic" ||
        lead.category === "Assist"));

  const replayWorthy =
    disabled.length >= 2 ||
    lead.category === "Upset" ||
    lead.category === "Last stand" ||
    lead.category === "Capture" ||
    lead.category === "Photo finish" ||
    lead.category === "Carrier down" ||
    (lead.category === "Assist" && (disabled.length >= 1 || scoreSwung));

  if (
    replayWorthy &&
    (disabled.length >= 2 || lead.score >= 105 || seed % 3 !== 0)
  ) {
    return { treatment: "instant-replay", replayWorthy: true };
  }
  if (lead.category === "Hot mic" || hasStrongComms) {
    return { treatment: "mic-up", replayWorthy };
  }
  if (seed % 2 === 0) {
    return { treatment: "banter-breakdown", replayWorthy };
  }
  return { treatment: "rapid-highlight", replayWorthy };
}

function pickFloor(frames, start, end) {
  let has0 = false;
  let has1 = false;
  for (
    let seq = Math.max(1, start);
    seq <= Math.min(frames.length - 1, end);
    seq++
  ) {
    const p = eventPoint(frames[seq - 1], frames[seq]);
    if (!p) continue;
    if (floorOf(p) === 1) has1 = true;
    else has0 = true;
  }
  if (has0 && has1) return "both";
  return has1 ? 1 : 0;
}

// Build smooth multi-waypoint camera targets along a longer multi-turn play so
// the camera glides with the developing play instead of drifting off-subject.
function buildCameraWaypoints(frames, start, end, board, floor) {
  const pts = [];
  for (
    let seq = Math.max(1, start);
    seq <= Math.min(frames.length - 1, end);
    seq++
  ) {
    const p = eventPoint(frames[seq - 1], frames[seq]);
    if (!p) continue;
    const y =
      floor === "both" ? (floorOf(p) === 1 ? openClearance + 0.5 : 0.5) : 0.5;
    pts.push({
      seq,
      x: +clamp(p[0], 1.5, board.width - 2.5).toFixed(2),
      y: +clamp(p[1], 1.5, board.height - 2.5).toFixed(2),
      z: +y.toFixed(2),
    });
  }
  return pts;
}

function telestrateTargets(before, after, keyPoint) {
  const e = after.lastEvent;
  const out = [];
  const push = (pos, label) => {
    if (!pos) return;
    if (
      out.some(
        (t) =>
          t.pos[0] === pos[0] &&
          t.pos[1] === pos[1] &&
          floorOf(t.pos) === floorOf(pos),
      )
    )
      return;
    out.push({ pos: [pos[0], pos[1], floorOf(pos)], label });
  };
  if (Array.isArray(e?.disabled) && e.disabled.length) {
    for (const id of e.disabled) {
      const victim = before.seats.find((s) => s.id === id);
      if (victim?.pos) push(victim.pos, victim.name);
    }
  }
  if (!out.length && e?.target) {
    const targetSeat = before.seats.find(
      (s) =>
        s.pos &&
        s.pos[0] === e.target[0] &&
        s.pos[1] === e.target[1] &&
        floorOf(s.pos) === floorOf(e.target),
    );
    push(e.target, targetSeat?.name || "");
  }
  if (!out.length && keyPoint) {
    const actor = after.seats.find((s) => s.id === e?.seat);
    push(keyPoint, actor?.name || "");
  }
  return out.slice(0, 3);
}

function buildSpark(clip, beforeKey, afterKey) {
  const disabled = afterKey.lastEvent?.disabled ?? [];
  if (disabled.length >= 3) return { text: "TRIPLE KO", color: "#e2ff4d" };
  if (disabled.length === 2) return { text: "DOUBLE KO", color: "#e2ff4d" };
  if (clip.category === "Boarding" && afterKey.aboard === 4)
    return { text: "ALL ABOARD", color: "#e2ff4d" };
  const [text, color] = sparkByCategory[clip.category] ?? [
    clip.category.toUpperCase(),
    "#e2ff4d",
  ];
  return { text, color };
}

function buildCard(clip, finalFrame, beforeKey, afterKey, star, teams, turns) {
  const mode = finalFrame.mode;
  const modeLabel = modes[mode] || mode;
  const disabled = afterKey.lastEvent?.disabled ?? [];
  const rows = [];
  if (isSquad(mode)) {
    rows.push(["CREW", clipText(teams.A.label, 18)]);
    rows.push(
      mode === "drill"
        ? ["HVAC", finalFrame.mission.charge + "/3"]
        : ["WAVES", finalFrame.mission.cleared + "/5"],
    );
  } else if (mode === "escort") {
    rows.push(["CREW", clipText(teams.A.label, 18)]);
    rows.push(["WORKERS", `${finalFrame.aboard ?? 0} / 4 ABOARD`]);
  } else {
    rows.push([
      "BLUE · " + clipText(teams.A.label, 13),
      String(finalFrame.score.A),
    ]);
    rows.push([
      "RED · " + clipText(teams.B.label, 13),
      String(finalFrame.score.B),
    ]);
  }
  if (star) {
    rows.push(["STAR", clipText(`${star.name} (${star.bot})`, 20)]);
  }
  if (disabled.length >= 2) {
    rows.push(["KNOCKOUTS", `${disabled.length} IN ONE PLAY`]);
  } else {
    rows.push([
      "SEQUENCE",
      `R${clip.round} · ${turns} TURN${turns === 1 ? "" : "S"}`,
    ]);
  }
  let stampText;
  let stampColor = "#ff5326";
  if (isSquad(mode)) {
    stampText = squadResult(mode, finalFrame.winner).toUpperCase();
    if (finalFrame.winner === "A") stampColor = "#1436ff";
  } else if (mode === "escort") {
    stampText = finalFrame.winner === "A" ? "DELIVERED" : "BUS LEFT";
    stampColor = finalFrame.winner === "A" ? "#1436ff" : "#ff5326";
  } else if (finalFrame.winner === "draw") {
    stampText = `DRAW ${finalFrame.score.A}–${finalFrame.score.B}`;
    stampColor = "#101934";
  } else {
    stampText =
      (finalFrame.winner === "A" ? "BLUE" : "RED") +
      ` WINS ${finalFrame.score.A}–${finalFrame.score.B}`;
    stampColor = finalFrame.winner === "A" ? "#095cec" : "#e7401c";
  }
  return {
    title:
      disabled.length >= 2
        ? "KNOCKOUT REPORT"
        : clip.category === "Upset"
          ? "UPSET ALERT"
          : mode === "escort"
            ? "DISPATCH LOG"
            : "PLAY BREAKDOWN",
    subtitle: `${modeLabel.toUpperCase()} · ${finalFrame.board.title.toUpperCase()}`,
    rows,
    stamp: { text: stampText, color: stampColor },
  };
}

function buildLocalLines(
  clip,
  tape,
  frames,
  beforeKey,
  afterKey,
  star,
  teams,
  comms,
  treatment,
  seed,
) {
  const modeLabel = modes[afterKey.mode] || afterKey.mode;
  const venue = afterKey.board.title;
  const booth = replayTrack(tape, frames, clip).booth;
  const boothAnchor = booth.find((l) => l.host === "anchor")?.text;
  const boothColor = booth.find((l) => l.host === "color")?.text;
  const disabled = afterKey.lastEvent?.disabled ?? [];

  const matchup = isCoop(afterKey.mode)
    ? `${teams.A.label} on ${venue}`
    : `${teams.A.label} against ${teams.B.label} in ${modeLabel}`;

  const introText =
    treatment === "mic-up" && comms.length
      ? `Let's listen in at ${venue}, where ${comms[0].name} and ${matchup} set up a big sequence.`
      : star
        ? `Next up from ${venue}, watch how ${star.name} builds this play in ${matchup}.`
        : `Over to ${venue} for ${clip.category.toLowerCase()} action in ${modeLabel}.`;

  const introReply =
    treatment === "mic-up"
      ? {
          host: "color",
          text: micIntroTeases[seed % micIntroTeases.length],
          source: "Local",
        }
      : null;

  let callText = boothAnchor;
  if (!callText) {
    if (disabled.length >= 2 && star) {
      callText = `${star.name} drops ${disabled.length} rivals in a single swing!`;
    } else if (clip.category === "Capture" && star) {
      callText = `${star.name} banks the flag to make it ${afterKey.score.A} to ${afterKey.score.B}!`;
    } else if (clip.category === "Upset") {
      callText = `An upset in ${modeLabel}! Team ${afterKey.winner} takes down the higher tier.`;
    } else if (clip.category === "Boarding" && afterKey.aboard === 4) {
      callText = `All four workers aboard! Clean sweep on the Last Bus.`;
    } else if (clip.category === "Hot mic" && clip.quote) {
      callText = `${clip.speaker} has plenty to say on the open channel here.`;
    } else {
      callText = `${clip.title} in round ${clip.round}!`;
    }
  }

  const replayCueText = replayCues[seed % replayCues.length];

  let replayText;
  if (disabled.length >= 2 && star) {
    replayText = `Look at the angle from ${star.name} on ${star.bot}, taking out ${disabled.length} at once.`;
  } else if (isSquad(afterKey.mode)) {
    replayText =
      afterKey.mode === "drill"
        ? "The HVAC count is " +
          afterKey.mission.charge +
          " of three in round " +
          clip.round +
          "."
        : afterKey.mission.cleared +
          " waves clear with " +
          afterKey.seats.filter((a) => a.hp).length +
          " couriers still up.";
  } else if (afterKey.mode === "escort") {
    replayText = `Round ${clip.round} at ${venue}, ${afterKey.aboard} of 4 workers secured.`;
  } else if (
    afterKey.score.A !== beforeKey.score.A ||
    afterKey.score.B !== beforeKey.score.B
  ) {
    replayText = `That swing puts the score at Blue ${afterKey.score.A}, Red ${afterKey.score.B} in round ${clip.round}.`;
  } else if (star) {
    replayText = `${star.name} executes the ${clip.category.toLowerCase()} right on cue in round ${clip.round}.`;
  } else {
    replayText = `${clip.title}, turning the tide in round ${clip.round}.`;
  }

  const quipPool = postQuips[clip.category] ?? postQuips["Tag out"];
  const [pip1, halReply, pip2] = quipPool[seed % quipPool.length];
  const reactionText = boothColor || pip1;

  // Multi-beat post-play studio banter (Hal & Pip back-and-forth!).
  const banter = [
    {
      host: "color",
      text: clipText(reactionText, 140),
      source: boothColor
        ? booth.find((l) => l.host === "color")?.source || "Local"
        : "Local",
    },
    ...(treatment === "banter-breakdown" || treatment === "mic-up"
      ? [
          { host: "anchor", text: clipText(halReply, 90), source: "Local" },
          { host: "color", text: clipText(pip2, 90), source: "Local" },
        ]
      : []),
  ];

  return {
    intro: { host: "anchor", text: clipText(introText, 140), source: "Local" },
    ...(introReply && { introReply }),
    call: {
      host: "anchor",
      text: clipText(callText, 140),
      source: boothAnchor
        ? booth.find((l) => l.host === "anchor")?.source || "Local"
        : "Local",
    },
    replayCue: { host: "color", text: replayCueText, source: "Local" },
    replay: {
      host: "anchor",
      text: clipText(replayText, 140),
      source: "Local",
    },
    reaction: banter[0],
    banter,
  };
}

export function isParcelWorthy(picks) {
  return Array.isArray(picks) && picks.some(isFeature);
}

export function draftSegment(tape, picksOrMic = null, created = Date.now()) {
  if (!tape?.events?.length || !tape?.initial?.board?.mode) return null;
  const mic = Array.isArray(picksOrMic)
    ? picksOrMic.find((p) => p?.mic)?.mic
    : picksOrMic?.channel
      ? picksOrMic
      : undefined;
  const clips = featureClips(tape, mic);
  const lead = clips[0];
  if (!lead || !isFeature(lead)) return null;

  const frames = [...matchFrames(tape)];
  const finalFrame = frames.at(-1);
  if (!finalFrame) return null;

  const keySeq = chooseKeySeq(frames, lead);
  const beforeKey = frames[Math.max(0, keySeq - 1)];
  const afterKey = frames[keySeq];
  const board = finalFrame.board;
  const seed = hashSeed(tape.id + ":" + lead.start + ":" + lead.end);

  const actorId = afterKey.lastEvent?.seat ?? beforeKey.activeSeat;
  const actorSeat =
    afterKey.seats.find((s) => s.id === actorId) ??
    beforeKey.seats.find((s) => s.id === actorId) ??
    afterKey.seats[0];
  const star = actorSeat
    ? {
        seat: actorSeat.id,
        name: actorSeat.name,
        team: actorSeat.team,
        bot: actorSeat.bot,
        model: actorSeat.model ? modelLabel(actorSeat.model) : "",
      }
    : null;

  const freshComms = freshPublicLines(tape);
  const window = expandBroadcastWindow(tape, frames, lead, keySeq, freshComms);
  const comms = extractSegmentComms(
    tape,
    frames,
    window.start,
    window.end,
    keySeq,
    freshComms,
    star?.team,
  );
  const { treatment, replayWorthy } = chooseTreatment(
    lead,
    beforeKey,
    afterKey,
    comms,
    seed,
  );

  const startFrame = frames[Math.max(0, window.start - 1)];
  const floor = pickFloor(frames, window.start, window.end);
  const startPoint = eventPoint(startFrame, frames[window.start] ?? afterKey) ??
    actorSeat?.pos ?? [board.width / 2, board.height / 2, 0];
  const keyPoint = eventPoint(beforeKey, afterKey) ??
    startPoint ?? [board.width / 2, board.height / 2, 0];

  const replayStart = Math.max(window.start, keySeq - 1);
  const replayEnd = Math.min(tape.events.length, keySeq);

  const keyFloor = floorOf(keyPoint);
  const yFocus =
    floor === "both" ? (keyFloor === 1 ? openClearance + 0.5 : 0.5) : 0.5;
  const yawDir = seed % 2 ? 1 : -1;
  const baseYaw = yawDir * (0.42 + ((seed >> 3) % 25) * 0.014);
  const liveSpan = clamp(Math.max(board.width, board.height) * 0.36, 7.8, 10.6);

  const sx = clamp(startPoint[0], 1.5, board.width - 2.5);
  const sy = clamp(startPoint[1], 1.5, board.height - 2.5);
  const kx = clamp(keyPoint[0], 1.5, board.width - 2.5);
  const ky = clamp(keyPoint[1], 1.5, board.height - 2.5);

  const camera = {
    live: {
      from: [
        +sx.toFixed(2),
        +sy.toFixed(2),
        +baseYaw.toFixed(3),
        0.74,
        +liveSpan.toFixed(2),
        +yFocus.toFixed(2),
      ],
      to: [
        +kx.toFixed(2),
        +ky.toFixed(2),
        +(baseYaw - yawDir * 0.72).toFixed(3),
        0.54,
        +Math.max(4.7, liveSpan * 0.55).toFixed(2),
        +yFocus.toFixed(2),
      ],
    },
    waypoints: buildCameraWaypoints(
      frames,
      window.start,
      window.end,
      board,
      floor,
    ),
    replay: {
      from: [
        +kx.toFixed(2),
        +ky.toFixed(2),
        +(-baseYaw * 0.85).toFixed(3),
        0.96,
        4.6,
        +yFocus.toFixed(2),
      ],
      to: [
        +kx.toFixed(2),
        +ky.toFixed(2),
        +(-baseYaw * 0.85 + yawDir * 0.92).toFixed(3),
        0.48,
        3.85,
        +yFocus.toFixed(2),
      ],
    },
    shake:
      (afterKey.lastEvent?.disabled?.length ?? 0) > 0 ||
      ["trample", "throw", "use"].includes(afterKey.lastEvent?.action),
    flash:
      (afterKey.lastEvent?.disabled?.length ?? 0) > 0 ||
      lead.category === "Capture" ||
      lead.category === "Last stand",
  };

  const teams = {
    A: {
      label: teamLabel(finalFrame.seats, "A", tape.initial.fixture),
      scoreBefore: beforeKey.score.A,
      scoreAfter: afterKey.score.A,
      final: finalFrame.score.A,
    },
    B: {
      label: teamLabel(finalFrame.seats, "B", tape.initial.fixture),
      scoreBefore: beforeKey.score.B,
      scoreAfter: afterKey.score.B,
      final: finalFrame.score.B,
    },
  };

  let cue;
  try {
    cue = reactionTo(beforeKey, afterKey);
  } catch {
    cue = null;
  }
  const reactions = {
    intro: { anchor: "tie", color: "perk" },
    live: {
      anchor: cue?.anchor ?? "lean",
      color: cue?.color ?? "cheer",
    },
    post: {
      anchor:
        (afterKey.lastEvent?.disabled?.length ?? 0) > 1
          ? "appalled"
          : (cue?.anchor ?? "clap"),
      color:
        lead.category === "Upset" ||
        lead.category === "Capture" ||
        lead.category === "Last stand"
          ? "spin"
          : cue?.color === "facepalm"
            ? "facepalm"
            : treatment === "mic-up"
              ? "laugh"
              : "cheer",
    },
  };

  const timestamp = Number.isFinite(created)
    ? created
    : Date.parse(tape.created) || Date.now();
  const modeLabel = modes[finalFrame.mode] || finalFrame.mode;
  const teamSize = Math.max(
    finalFrame.seats.filter((s) => s.team === "A").length,
    finalFrame.seats.filter((s) => s.team === "B").length,
  );
  const format = isCoop(finalFrame.mode) ? "CO-OP" : `${teamSize}v${teamSize}`;

  const spark = buildSpark(lead, beforeKey, afterKey);
  const card = buildCard(
    lead,
    finalFrame,
    beforeKey,
    afterKey,
    star,
    teams,
    window.turns,
  );
  const telestrate = telestrateTargets(beforeKey, afterKey, keyPoint);
  const lines = buildLocalLines(
    lead,
    tape,
    frames,
    beforeKey,
    afterKey,
    star,
    teams,
    comms,
    treatment,
    seed,
  );

  return {
    version: SEGMENT_VERSION,
    id: tape.id,
    matchId: tape.id,
    day: isoDay(timestamp),
    created: timestamp,
    score: lead.score,
    category: lead.category,
    treatment,
    replayWorthy,
    headline: clipText(lead.title, 72),
    subhead: `${format} · ${modeLabel.toUpperCase()} · ${board.title.toUpperCase()}`,
    format,
    mode: finalFrame.mode,
    modeLabel,
    layout: board.title,
    theme: board.theme,
    round: lead.round,
    winner: finalFrame.winner,
    aboard: finalFrame.aboard ?? 0,
    ...(isSquad(finalFrame.mode) && {
      progress: finalFrame.mission.charge ?? finalFrame.mission.cleared,
    }),
    teams,
    star,
    comms,
    quote: lead.quote ? { speaker: lead.speaker, text: lead.quote } : null,
    clip: {
      start: window.start,
      end: window.end,
      turns: window.turns,
      keySeq,
      replayStart,
      replayEnd,
      floor,
      mic: lead.mic ?? null,
    },
    camera,
    graphics: {
      callout: star
        ? {
            seat: star.seat,
            name: star.name,
            team: star.team,
            seqStart: Math.max(window.start, keySeq - 4),
            seqEnd: Math.max(window.start + 1, keySeq - 1),
          }
        : null,
      telestrate,
      spark,
      card,
    },
    reactions,
    lines,
    aiScripted: false,
  };
}

// Pick up to five segments for the main daily broadcast, favoring distinct
// matches and varied highlight categories (same priority rules as selectReel).
export function selectShow(segments, limit = MAX_SHOW_SEGMENTS) {
  const pool = segments.slice();
  const selected = [];
  const weight = (seg) =>
    seg.score -
    (selected.some((x) => x.id === seg.id) ? 120 : 0) -
    (selected.some((x) => x.category === seg.category) ? 40 : 0) -
    (selected.some((x) => x.mode === seg.mode) ? 12 : 0);
  while (pool.length && selected.length < limit) {
    pool.sort((a, b) => weight(b) - weight(a) || b.created - a.created);
    selected.push(pool.shift());
  }
  return selected;
}

// Balance show pacing so Instant Replay stays special (at most MAX_SHOW_REPLAYS
// in a full daily show) and consecutive segments vary in style and banter.
export function planShowTreatments(segments) {
  let replaysUsed = 0;
  return segments.map((seg, i) => {
    const raw =
      seg.treatment ||
      (seg.replayWorthy === false ? "rapid-highlight" : "instant-replay");
    if (raw === "instant-replay") {
      if (replaysUsed < MAX_SHOW_REPLAYS) {
        replaysUsed++;
        return { ...seg, treatment: "instant-replay" };
      }
      // Demote surplus replays to Mic'd Up (if comms exist) or Studio Banter.
      const alt = seg.comms?.length
        ? "mic-up"
        : i % 2 === 0
          ? "banter-breakdown"
          : "rapid-highlight";
      return { ...seg, treatment: alt };
    }
    return { ...seg, treatment: raw };
  });
}

export function treatmentLabel(treatment) {
  if (treatment === "instant-replay") return "INSTANT REPLAY";
  if (treatment === "mic-up") return "MIC'D UP";
  if (treatment === "banter-breakdown") return "DESK BANTER";
  return "HIGHLIGHT";
}

export function formatBroadcastDay(day) {
  if (!day) return "TODAY";
  const parsed = Date.parse(day + "T00:00:00Z");
  if (!Number.isFinite(parsed)) return day;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  })
    .format(new Date(parsed))
    .toUpperCase();
}

export function showOpenerLines(day, count) {
  const dateLabel = day
    ? new Intl.DateTimeFormat("en-US", {
        timeZone: "UTC",
        month: "long",
        day: "numeric",
      }).format(new Date(day + "T00:00:00Z"))
    : "today";
  const plural = count === 1 ? "one big play" : `${count} standout plays`;
  return {
    anchor: `Welcome to Parcel Center! I'm Hal Hertz, live with your ${dateLabel} broadcast.`,
    color: `And I'm Pip Sparks! We've got ${plural} from the Agent Arena, so let's roll the tape!`,
  };
}
