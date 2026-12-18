// Build a self-contained Parcel Center broadcast segment blueprint from a
// completed public Arena recording. Deterministic and pure: runs in both the
// Worker (when a match finishes or during archive backfill) and the browser.
import { modelLabel } from "./arena-public.js";
import { modes } from "./arenas.js";
import { floorOf } from "./board.js";
import { reactionTo } from "./booth-reactions.js";
import { replayTrack } from "./broadcast.js";
import { openClearance } from "./decks.js";
import { featureClips } from "./feature-clips.js";
import { isFeature } from "./highlight-picks.js";
import { matchFrames } from "./match-tape.js";

export const SEGMENT_VERSION = 1;
export const MAX_SHOW_SEGMENTS = 5;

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
    "Somebody check the tier list, Hal.",
    "The underdogs just filed an expense report.",
  ],
  "Last stand": [
    "Give them a medal and a fresh bumper.",
    "That is peak workplace sacrifice, Hal.",
  ],
  Capture: [
    "Express shipping, no signature required.",
    "Do they get a receipt for that, Hal?",
  ],
  "Photo finish": [
    "My cooling fan just hit redline watching that.",
    "One tile closer and HR gets involved.",
  ],
  Assist: [
    "Now that is what I call cross-functional synergy.",
    "Teamwork makes the conveyor work, Hal.",
  ],
  "Carrier down": [
    "Return to sender, the hard way.",
    "That parcel just voided its warranty.",
  ],
  Rescue: [
    "Nothing says teamwork like a mid-match reboot.",
    "Turned them off and back on again, Hal.",
  ],
  Relay: [
    "Smoother handoff than anything in middle management.",
    "Hot potato, courier edition.",
  ],
  "Point clear": [
    "Meeting adjourned, everybody out of the room.",
    "That is one way to clear a calendar invite.",
  ],
  Takeover: [
    "New management just changed the locks.",
    "Hostile takeover, polite robot.",
  ],
  "Lead change": [
    "Momentum just took the express elevator.",
    "That scoreboard is getting whiplash, Hal.",
  ],
  "Tag out": [
    "Send the repair invoice straight to accounting.",
    "That is going to need a lot of packing tape.",
  ],
  Boarding: [
    "Next stop, overtime pay.",
    "I love a sport where the bus can win.",
  ],
  "Hot mic": [
    "Put that quote on the breakroom wall.",
    "Legal is definitely going to review that audio.",
  ],
  "Booth pick": [
    "We are earning our union scale today, Hal.",
    "Frame that clip and hang it in the lobby.",
  ],
};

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

function buildCard(clip, finalFrame, beforeKey, afterKey, star, teams) {
  const mode = finalFrame.mode;
  const modeLabel = modes[mode] || mode;
  const disabled = afterKey.lastEvent?.disabled ?? [];
  const rows = [];
  if (mode === "escort") {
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
    rows.push(["MOMENT", `R${clip.round} · ${clip.category.toUpperCase()}`]);
  }
  let stampText;
  let stampColor = "#ff5326";
  if (mode === "escort") {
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
  seed,
) {
  const modeLabel = modes[afterKey.mode] || afterKey.mode;
  const venue = afterKey.board.title;
  const booth = replayTrack(tape, frames, clip).booth;
  const boothAnchor = booth.find((l) => l.host === "anchor")?.text;
  const boothColor = booth.find((l) => l.host === "color")?.text;
  const disabled = afterKey.lastEvent?.disabled ?? [];

  const matchup =
    afterKey.mode === "escort"
      ? `${teams.A.label} on ${venue}`
      : `${teams.A.label} against ${teams.B.label} in ${modeLabel}`;

  const introText = star
    ? `Next up from ${venue}, watch ${star.name} in ${matchup}.`
    : `Over to ${venue} for ${clip.category.toLowerCase()} action in ${modeLabel}.`;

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
  const reactionText = boothColor || quipPool[seed % quipPool.length];

  return {
    intro: { host: "anchor", text: clipText(introText, 140), source: "Local" },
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
    reaction: {
      host: "color",
      text: clipText(reactionText, 140),
      source: boothColor
        ? booth.find((l) => l.host === "color")?.source || "Local"
        : "Local",
    },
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
  const startFrame = frames[Math.max(0, lead.start - 1)];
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

  const floor = pickFloor(frames, lead.start, lead.end);
  const startPoint = eventPoint(startFrame, frames[lead.start] ?? afterKey) ??
    actorSeat?.pos ?? [board.width / 2, board.height / 2, 0];
  const keyPoint = eventPoint(beforeKey, afterKey) ??
    startPoint ?? [board.width / 2, board.height / 2, 0];

  const replayStart = Math.max(lead.start, keySeq - 1);
  const replayEnd = Math.min(tape.events.length, keySeq);

  const keyFloor = floorOf(keyPoint);
  const yFocus =
    floor === "both" ? (keyFloor === 1 ? openClearance + 0.5 : 0.5) : 0.5;
  const yawDir = seed % 2 ? 1 : -1;
  const baseYaw = yawDir * (0.42 + ((seed >> 3) % 25) * 0.014);
  const liveSpan = clamp(Math.max(board.width, board.height) * 0.34, 7.6, 10.2);

  const sx = clamp(startPoint[0], 1.5, board.width - 2.5);
  const sy = clamp(startPoint[1], 1.5, board.height - 2.5);
  const kx = clamp(keyPoint[0], 1.5, board.width - 2.5);
  const ky = clamp(keyPoint[1], 1.5, board.height - 2.5);

  const camera = {
    live: {
      from: [
        +(sx * 0.55 + kx * 0.45).toFixed(2),
        +(sy * 0.55 + ky * 0.45).toFixed(2),
        +baseYaw.toFixed(3),
        0.72,
        +liveSpan.toFixed(2),
        +yFocus.toFixed(2),
      ],
      to: [
        +kx.toFixed(2),
        +ky.toFixed(2),
        +(baseYaw - yawDir * 0.68).toFixed(3),
        0.54,
        +Math.max(4.6, liveSpan * 0.56).toFixed(2),
        +yFocus.toFixed(2),
      ],
    },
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
  const format =
    finalFrame.mode === "escort" ? "CO-OP" : `${teamSize}v${teamSize}`;

  const spark = buildSpark(lead, beforeKey, afterKey);
  const card = buildCard(lead, finalFrame, beforeKey, afterKey, star, teams);
  const telestrate = telestrateTargets(beforeKey, afterKey, keyPoint);
  const lines = buildLocalLines(
    lead,
    tape,
    frames,
    beforeKey,
    afterKey,
    star,
    teams,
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
    teams,
    star,
    quote: lead.quote ? { speaker: lead.speaker, text: lead.quote } : null,
    clip: {
      start: lead.start,
      end: lead.end,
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
            seqStart: lead.start,
            seqEnd: Math.max(lead.start + 1, keySeq - 1),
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
