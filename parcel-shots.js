// Turn a running order into the shots the player performs: who is on camera,
// for how long, what they say when and which graphic is up. Knows nothing
// about canvases or audio.
import { clipLabel } from "./highlight-picks.js";
import { scored } from "./frame-facts.js";
import { landing } from "./landing.js";
import { matchStep } from "./match-pace.js";
import { COLORS } from "./parcel-graphics.js";
import { formatBroadcastDay } from "./parcel-segment.js";
import { storyCard } from "./parcel-story-graphics.js";
import { lineMs } from "./speech-time.js";

const seconds = (line) => lineMs(line, line.bot) / 1000;

// One desk shot per line. Hal and Pip are cut between, never stacked.
function deskShot(line, { hold = 0.4, min = 1.8, ...shot } = {}) {
  const anchor = line.host === "anchor";
  return {
    kind: "desk",
    shot: anchor ? "anchor" : "color",
    reactions: anchor
      ? { anchor: "lean", color: "perk" }
      : { anchor: "nod", color: "laugh" },
    duration: Math.max(min, seconds(line) + hold),
    cues: [{ at: 0.12, host: line.host, text: line.text }],
    ...shot,
  };
}

function playShots(segment, lines, { rank, reason, replay, label, comms }) {
  const out = [
    {
      kind: "live-play",
      segment,
      lines,
      rank,
      reason,
      label,
      comms: comms ?? segment.comms ?? [],
      duration: 4.8,
      wipeAfter: replay ? "replay" : "normal",
      cues: [],
    },
  ];
  if (replay)
    out.push({
      kind: "instant-replay",
      segment,
      minDuration: Math.max(3.4, seconds(segment.lines.replay) + 0.65),
      duration: Math.max(3.8, seconds(segment.lines.replay) + 0.65),
      wipeAfter: "normal",
      cues: [{ at: 0.25, ...segment.lines.replay }],
    });
  return out;
}

const names = {
  anchor: { top: "PLAY-BY-PLAY", main: "HAL HERTZ", accent: COLORS.sky },
  color: { top: "COLOR COMMENTARY", main: "PIP SPARKS", accent: COLORS.yellow },
};

function storyShots(beat, { segment, facts, lead, opens }) {
  const { setup, reply, call, close } = beat.lines;
  const card = storyCard(beat, facts);
  const label = beat.label.toUpperCase();
  const title = {
    top: (lead ? "TOP STORY  ·  " : "") + label,
    main: beat.headline.toUpperCase(),
    accent: COLORS.red,
  };
  // The first story starts on its play, with Hal over the picture instead of
  // the radio, so it lands early. The desk has the numbers afterwards.
  if (opens)
    return [
      ...playShots(segment, { setup, call }, { label, comms: [] }),
      deskShot(reply, { ...title, graphic: card }),
      deskShot(close, {
        graphic: card && { ...card, settled: true },
        min: 2.8,
        wipeAfter: "normal",
      }),
    ];
  return [
    deskShot(setup, { ...title, graphic: card, hold: 0.7 }),
    deskShot(reply, { wipeAfter: segment && "normal" }),
    ...(segment
      ? playShots(segment, { call }, { label })
      : [deskShot(call, { graphic: card })]),
    deskShot(close, {
      graphic: card && { ...card, settled: true },
      min: 2.8,
      wipeAfter: "normal",
    }),
  ];
}

function beatShots(beat, { segment, facts, lead, opens, dayLabel, count }) {
  const { kind, lines } = beat;
  if (kind === "open")
    return lines.map((line, i) =>
      deskShot(line, {
        ...names[line.host],
        ...(i === 0 && { shot: "both" }),
        reactions: { anchor: "tie", color: "perk" },
        ...(i === lines.length - 1 && { wipeAfter: "normal" }),
      }),
    );
  if (kind === "story")
    return storyShots(beat, { segment, facts, lead, opens });
  if (kind === "countdown")
    return lines.map((line, i) =>
      deskShot(line, {
        ...(i === 0 && {
          shot: "both",
          top: beat.label.toUpperCase(),
          main: beat.headline.toUpperCase(),
          accent: COLORS.yellow,
        }),
        ...(i === lines.length - 1 && { wipeAfter: "normal" }),
      }),
    );
  if (kind === "play")
    return [
      ...playShots(segment, lines, {
        rank: beat.rank,
        reason: beat.reason,
        label: beat.label.toUpperCase(),
        replay: !opens && beat.rank === 1 && segment.replayWorthy,
        ...(opens && { comms: [] }),
      }),
      ...(lines.close
        ? [
            deskShot(lines.close, {
              reactions: segment.reactions.post,
              card: segment.graphics.card,
              min: 3,
              wipeAfter: "normal",
            }),
          ]
        : []),
    ];
  if (kind === "courier")
    return lines.map((line, i) =>
      deskShot(line, {
        graphic: storyCard(beat, facts),
        ...(i === lines.length - 1 && { wipeAfter: "normal" }),
      }),
    );
  if (kind === "next")
    return lines.map((line, i) =>
      deskShot(line, {
        ...(line.host === "anchor" && {
          graphic: { kind: "next", ...beat.board },
        }),
        ...(i === lines.length - 1 && { wipeAfter: "normal" }),
      }),
    );
  return [
    {
      kind: "desk",
      shot: "both",
      duration: 2.6,
      reactions: { anchor: "nod", color: "cheer" },
      wipeAfter: "normal",
      cues: lines.map((line, i) => ({ at: 0.15 + i * 1.1, ...line })),
    },
    { kind: "slate", duration: 2.8, dayLabel, count, cues: [] },
  ];
}

export function showShots(day, beats, { segmentOf, factsOf }) {
  const dayLabel = formatBroadcastDay(day);
  const count = beats.filter((b) => b.cut).length;
  const lead = beats.find((b) => b.kind === "story");
  // It fills the picture this long and is gone 0.4 s into the next shot.
  const title = { kind: "opener", duration: 0.75, dayLabel, cues: [] };
  return beats.flatMap((beat, i) =>
    [
      ...(i ? [] : [title]),
      ...beatShots(beat, {
        dayLabel,
        count,
        lead: beat === lead,
        opens: !i && !!beat.cut,
        facts: factsOf(beat.matchId),
        segment: beat.cut ? segmentOf(beat) : null,
      }),
    ].map((shot) => ({ ...shot, beat })),
  );
}

// A single saved segment, opened from its own link: an introduction, the play
// and the talk after it.
export function segmentShots(seg) {
  const isMicUp = seg.treatment === "mic-up";
  const { intro, introReply, call, replayCue, banter } = seg.lines;
  const replay = seg.treatment === "instant-replay";
  const [first, answer, last] = banter;
  return [
    deskShot(intro, {
      shot: "both",
      top: `${seg.format}  ·  ${isMicUp ? "MIC'D UP" : clipLabel(seg).toUpperCase()}`,
      main: seg.headline.toUpperCase(),
      accent: isMicUp ? COLORS.yellow : COLORS.sky,
      reactions: seg.reactions.intro,
      min: 2.6,
      ...(!introReply && { wipeAfter: "normal" }),
    }),
    ...(introReply ? [deskShot(introReply, { wipeAfter: "normal" })] : []),
    ...playShots(seg, { call, ...(replay && { cue: replayCue }) }, { replay }),
    deskShot(first, {
      reactions: seg.reactions.post,
      card: seg.graphics.card,
      min: 3,
    }),
    ...(!replay && answer
      ? [deskShot(answer, { reactions: { anchor: "appalled", color: "perk" } })]
      : []),
    ...(!replay && last ? [deskShot(last, { shot: "both" })] : []),
  ].map((shot) => ({ ...shot, segment: seg }));
}

// The steps of a clip and how long each one stays up, in seconds. `hit` is how
// far into its time on screen a step lands.
export function stepSchedule(
  frames,
  fromSeq,
  toSeq,
  { speed = 1, comms = [] } = {},
) {
  const start = Math.max(1, fromSeq);
  const end = Math.min(frames.length - 1, toSeq);
  // Keep longer multi-turn sequences brisk and exciting while giving climax
  // beats and Mic'd Up agent radio lines room to land.
  const boost = end - start >= 8 && speed >= 1 ? 1.25 : 1;
  const said = new Map(comms.map((c) => [c.seq, c]));
  const steps = [];
  let cursor = 0;
  for (let seq = start; seq <= end; seq++) {
    const before = frames[seq - 1];
    const after = frames[seq];
    const isClimax =
      seq === end ||
      (after.lastEvent?.disabled?.length ?? 0) > 0 ||
      scored(before, after) ||
      after.aboard > before.aboard;
    // The clip ends on its play, so let the last sparks go out.
    const step = matchStep(before, after);
    const stepMs = Math.max(240, isClimax ? step.end : step.length);
    const { at } = landing(before, after, step);
    const comm = said.get(seq);
    let duration = (stepMs + (isClimax ? 380 : 45)) / (speed * boost) / 1000;
    // Give a radio line a comfortable beat without stalling the play.
    if (comm)
      duration = Math.max(duration, Math.min(2.3, seconds(comm) * 0.72));
    const hit = duration * Math.min(1, at / stepMs);
    steps.push({
      ...{ seq, before, after, comm },
      ...{ start: cursor, duration, hit, stepMs },
    });
    cursor += duration;
  }
  return { steps, total: Math.max(1.4, cursor) };
}

const breath = 0.18;
// The call starts this much before the play it is about.
const early = 0.35;

// Filled in once the recording is loaded and every step has its time. Nobody
// talks over anybody: a radio line lands on its own step and the call on the
// play, and a step whose line has to wait for a voice waits with it.
export function liveCues(shot) {
  const { lines, segment } = shot;
  const cues = [];
  const steps = [];
  let free = 0.15;
  let wait = 0;
  // The earliest time from `at` on that this line can start.
  const say = (line, at) => {
    const start = Math.max(at, free);
    cues.push({ at: start, ...line });
    free = start + seconds(line) + breath;
    return start;
  };
  if (lines.setup) say(lines.setup, 0);
  for (const step of shot.schedule.steps) {
    const { comm, seq } = step;
    let start = step.start + wait;
    if (comm)
      start = say(
        { kind: "courier", comm, bot: comm.bot, text: comm.text },
        start,
      );
    if (seq === segment.clip.keySeq)
      start = Math.max(start, say(lines.call, start - early) + early);
    wait = start - step.start;
    steps.push({ ...step, start });
  }
  if (lines.cue) say(lines.cue, free);
  const total = shot.schedule.total + wait;
  return {
    cues,
    schedule: { steps, total },
    duration: Math.max(4, total + 0.55, free + 0.25),
  };
}
