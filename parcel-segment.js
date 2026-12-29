import { isSquad, isCoop, isRumble, squadResult } from "./modes/scenarios.js";
// Build a self-contained Parcel Center broadcast segment blueprint from a
// completed public Arena recording. Deterministic and pure: runs in both the
// Worker (when a match finishes or during archive backfill) and the browser.
import { modelLabel } from "./arena-public.js";
import { matchModes as modes } from "./arenas.js";
import { floorOf, has } from "./board.js";
import { reactionTo } from "./booth-reactions.js";
import { openClearance } from "./decks.js";
import { chassisLabel } from "./drives.js";
import { featureClips } from "./feature-clips.js";
import { holder as holderOf, scored } from "./frame-facts.js";
import { clipLabel, isFeature } from "./highlight-picks.js";
import { matchFrames } from "./match-tape.js";
import { decidingCarry } from "./modes/ctf.js";
import { segmentLines } from "./parcel-lines.js";
import { isMate } from "./side-facts.js";
import { sideName } from "./story-lines.js";

export const SEGMENT_VERSION = 5;

const isoDay = (time) => new Date(time).toISOString().slice(0, 10);

const sparkByCategory = {
  Upset: ["LOWER TIER WINS", "#e2ff4d"],
  "Last stand": ["LAST STAND", "#ff5326"],
  Capture: ["CAPTURE", "#e2ff4d"],
  "Photo finish": ["CLUTCH FINISH", "#e2ff4d"],
  Assist: ["ASSIST", "#52dfff"],
  "Carrier down": ["CARRIER DOWN", "#ff5326"],
  Rescue: ["RESCUE", "#52dfff"],
  Relay: ["PARCEL RELAY", "#52dfff"],
  "Point clear": ["POINT CLEAR", "#e2ff4d"],
  Takeover: ["TAKEOVER", "#e2ff4d"],
  "Lead change": ["LEAD CHANGE", "#e2ff4d"],
  "Tag out": ["KNOCKOUT", "#ff5326"],
  Boarding: ["BOARDING", "#e2ff4d"],
  "Hot mic": ["HOT MIC", "#52dfff"],
  "Booth pick": ["BOOTH PICK", "#e2ff4d"],
  Decider: ["DECIDER", "#e2ff4d"],
  "Final play": ["FULL TIME", "#52dfff"],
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
  if (!models.length) return "TEAM " + side;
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

// The step that matters most in a clip. A step of the other team on the way is
// not the play, even if the round was paid out on it.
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
    if (seq < to && clip.side && e.seat[0] !== clip.side) continue;
    let w = seq === to ? 3 : 0;
    if (Array.isArray(e.disabled) && e.disabled.length)
      w += 10 * e.disabled.length;
    if (scored(before, after) || after.aboard > before.aboard) w += 12;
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
  const scoreSwung = scored(beforeKey, afterKey);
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

// The floors a cut has to show: where its steps happen, and where the courier
// stands whom the points are paid to.
function pickFloor(frames, start, end, holder) {
  let has0 = holder ? floorOf(holder.pos) === 0 : false;
  let has1 = holder ? floorOf(holder.pos) === 1 : false;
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

function telestrateTargets(before, after, keyPoint, holder) {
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
  // The point belongs to its holder, whatever the last to move aimed at.
  if (holder) push(holder.pos, holder.name);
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
  // A match can finish level and still have a winner.
  if (clip.category === "Photo finish" && afterKey.score.A === afterKey.score.B)
    return { text: "TIEBREAK", color: "#e2ff4d" };
  if (disabled.length >= 3) return { text: "TRIPLE KO", color: "#e2ff4d" };
  if (disabled.length === 2) return { text: "DOUBLE KO", color: "#e2ff4d" };
  if (clip.category === "Boarding" && afterKey.aboard === 4)
    return { text: "ALL ABOARD", color: "#e2ff4d" };
  const [text, color] = sparkByCategory[clip.category] ?? [
    clipLabel(clip).toUpperCase(),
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
      "TEAM A · " + clipText(teams.A.label, 13),
      String(finalFrame.score.A),
    ]);
    rows.push([
      "TEAM B · " + clipText(teams.B.label, 13),
      String(finalFrame.score.B),
    ]);
  }
  if (star) {
    rows.push([
      "STAR",
      clipText(`${star.name} (${chassisLabel(star.bot)})`, 20),
    ]);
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
    stampText = `TEAM ${finalFrame.winner} WINS ${finalFrame.score.A}–${finalFrame.score.B}`;
    stampColor = finalFrame.winner === "A" ? "#095cec" : "#e7401c";
  }
  return {
    title:
      disabled.length >= 2
        ? "KNOCKOUT REPORT"
        : clip.category === "Upset"
          ? "LOWER TIER WINS"
          : mode === "escort"
            ? "DISPATCH LOG"
            : "PLAY BREAKDOWN",
    subtitle: `${modeLabel.toUpperCase()} · ${finalFrame.board.title.toUpperCase()}`,
    rows,
    stamp: { text: stampText, color: stampColor },
  };
}

export function draftSegment(tape, picksOrMic = null, created = Date.now()) {
  if (!tape?.events?.length || !tape?.initial?.board?.mode) return null;
  // Its cards, scores and calls are for two sides.
  if (isRumble(tape.initial.board.mode)) return null;
  const mic = Array.isArray(picksOrMic)
    ? picksOrMic.find((p) => p?.mic)?.mic
    : picksOrMic?.channel
      ? picksOrMic
      : undefined;
  const lead = featureClips(tape, mic)[0];
  return lead && isFeature(lead) ? draftCut(tape, lead, created) : null;
}

// The play that settled a match is often not its flashiest one. A story shows
// this cut: the steps up to the deciding point or carry, or to the end without
// one.
export function draftDecider(tape, facts, created) {
  const point = facts.carry ?? facts.decider;
  const end = point?.seq ?? facts.steps;
  const clip = {
    start: Math.max(1, end - 3),
    end,
    round: point?.round ?? facts.round,
    score: 0,
    category: point ? "Decider" : "Final play",
    title: facts.carry
      ? "The closest carry"
      : point
        ? "The deciding point"
        : "The final play",
  };
  return draftCut(tape, clip, created, end);
}

// Points are paid when a round closes, often on a step by somebody else. Show
// the courier of the winning side on the paying site rather than whoever moved
// last. Both sides can be paid at one bell.
function paidHolder(before, after, winner) {
  const team = [winner, "A", "B"].find((t) => after.score[t] > before.score[t]);
  return team && ["hill", "dom"].includes(after.mode)
    ? holderOf(before, after, team)
    : null;
}

// Turn one play into a broadcast segment. `at` fixes the step that matters.
function draftCut(tape, lead, created, at) {
  const frames = [...matchFrames(tape)];
  const finalFrame = frames.at(-1);
  if (!finalFrame) return null;

  const keySeq = at ?? chooseKeySeq(frames, lead);
  const beforeKey = frames[Math.max(0, keySeq - 1)];
  const afterKey = frames[keySeq];
  const board = finalFrame.board;
  const seed = hashSeed(tape.id + ":" + lead.start + ":" + lead.end);

  const holder = at
    ? (decidingCarry(frames)?.carrier ??
      paidHolder(beforeKey, afterKey, finalFrame.winner))
    : null;
  const actorId =
    holder?.id ?? afterKey.lastEvent?.seat ?? beforeKey.activeSeat;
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
  const floor = pickFloor(frames, window.start, window.end, holder);
  const startPoint = eventPoint(startFrame, frames[window.start] ?? afterKey) ??
    actorSeat?.pos ?? [board.width / 2, board.height / 2, 0];
  const keyPoint = holder?.pos ??
    eventPoint(beforeKey, afterKey) ??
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

  // The graphics are labelled by model. The desk says the names out loud.
  const roster = {
    series: tape.initial.fixture,
    seats: finalFrame.seats.map((a) => ({
      ...a,
      model: a.model && { label: modelLabel(a.model) },
    })),
  };
  if (holder) {
    // The point lands early in its step, so be there when the step begins.
    const [x, y, , , , z] = camera.live.to;
    for (const p of camera.waypoints.filter((p) => p.seq <= keySeq).slice(-2))
      Object.assign(p, { x, y, z });
  }
  const teams = {
    A: {
      name: sideName(roster, "A"),
      label: teamLabel(finalFrame.seats, "A", tape.initial.fixture),
      scoreBefore: beforeKey.score.A,
      scoreAfter: afterKey.score.A,
      final: finalFrame.score.A,
    },
    B: {
      name: sideName(roster, "B"),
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
  const telestrate = telestrateTargets(beforeKey, afterKey, keyPoint, holder);
  const lines = segmentLines(
    {
      clip: lead,
      before: beforeKey,
      after: afterKey,
      star,
      teams,
      comms,
      treatment,
      seed,
    },
    { tape, keySeq },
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
    knockouts: (afterKey.lastEvent?.disabled ?? []).filter(
      (id) => !isMate(afterKey.seats, id, afterKey.lastEvent.seat[0]),
    ).length,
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
