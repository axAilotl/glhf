// The director of a replay. Reads a whole recording ahead of time and says,
// for every frame, how long it stays up, how fast it moves, what the camera
// should be on and which lines are worth a voice. The replay player performs
// the plan. No DOM and no three.js, so a plan can be measured and tested.
//
// Time is squeezed and stretched. A frame is never dropped, merged or
// renumbered: links, clips, moments and voice cues all point at frames.
import { freshLines, isFeature } from "./highlight-picks.js";
import { landing } from "./landing.js";
import { matchStep, onScreen } from "./match-pace.js";
import { lineId, spokenLine } from "./match-view.js";
import { lineMs, voiceRate } from "./speech-time.js";

// All times are at 1×. The player divides by the speed the viewer picked.
export const pace = {
  opening: 3500,
  // The first stretch may take this long before something has to happen.
  first: 4500,
  // From one play to the start of the next, however far apart they were.
  still: 7200,
  // A stretch without a play runs at its own speed up to `brisk`, and is then
  // pressed towards `quiet`, or towards what the last play left of `still`.
  brisk: 2400,
  quiet: 5800,
  // From here on the viewer is told that time is passing faster, by a tag that
  // stays up for `tag` after it.
  hurry: 1.75,
  tag: 1100,
  // Never faster than this, or a robot blinks across the board.
  walkRate: 8,
  actionRate: 3.2,
  // Steps back at normal speed just before a play worth a camera move.
  runUp: 3,
  // A breath after a play, by its size in booth-reactions.js.
  rest: [0, 400, 1000, 1700],
  // The shortest time a play may stay up.
  play: 1200,
  // A quiet spell older than this gives a harmless push no extra time.
  patience: 4000,
  push: 700,
  // The longest a play may stay up, and the last one of the match.
  longest: 4000,
  finish: 5000,
  // Reduced motion shows a still picture. Hold it for reading, by size.
  calm: [0, 1200, 1600, 2000],
  // Slow motion runs from just before the hit until just after it.
  slowRate: 0.45,
  slowBefore: 250,
  slowAfter: 400,
  slowPlays: 5,
  slowApart: 12,
  // The instant replay: slower still until the robot has come down, and then on
  // to the last spark if there is time.
  againRate: 0.35,
  againBefore: 400,
  againAfter: 650,
  againLongest: 4000,
  // The longest the action stands still for the end of a key call.
  hold: 2600,
  // A line that can't start this soon after its frame is a caption. So is the
  // call on a big play that can't start this soon after the hit.
  late: 1800,
  lateCall: 1000,
  playerLine: 5200,
  // Words of the hosts that the next ones replace sooner can't be read.
  glance: 1500,
};

// What a frame without a play takes at its own speed, and at the very least.
function quietTime(step) {
  const { lastEvent: e } = step.after;
  if (e.timeout) return [600, 130];
  if (e.action === "wait") return [Math.max(300, step.walk), 60];
  if (step.effects.length)
    return [step.length + 100, step.length / pace.actionRate];
  return [Math.max(step.length, 200), step.length / pace.walkRate];
}

// Longer stretches give up more. The curve never reaches its limit.
function pressed(ms, spent) {
  const { brisk } = pace;
  if (ms <= brisk) return ms;
  const room =
    Math.max(brisk, Math.min(pace.quiet, pace.still - spent)) - brisk;
  return brisk + room * (1 - Math.exp(-(ms - brisk) / (room || 1)));
}

// A round is often paid on a step on which somebody only ends a turn. The play
// to watch is then the last big one of that turn.
function playBehind(facts, end) {
  const turn = facts[end].step?.after.lastEvent;
  if (turn?.action !== "wait") return end;
  for (let i = end - 1; facts[i]?.step; i--) {
    const { seat, round } = facts[i].step.after.lastEvent;
    if (seat !== turn.seat || round !== turn.round) break;
    if (facts[i].size > 1 && facts[i].landed) return i;
  }
  return end;
}

// The plays that run in slow motion, by the ranking that picks highlights.
// Nothing slows down for a play that changed nothing.
function slowFrames(plays, facts) {
  const best = [];
  const pool = plays.filter((p) => facts[p.end].landed);
  const top = pool.filter(isFeature);
  for (const play of top.length ? top : pool.slice(0, 1)) {
    const end = playBehind(facts, play.end);
    if (best.length === pace.slowPlays) break;
    if (best.every((seq) => Math.abs(seq - end) >= pace.slowApart))
      best.push(end);
  }
  return new Set(best);
}

// How long a play stays up. The rest after it counts from the hit, or from the
// end of the slow motion, so the smoke clears while the match goes on.
function playTime({ step, size, at }, { slow, calm, last }) {
  if (calm) return { ms: pace.calm[size] };
  const cap = last ? pace.finish : pace.longest;
  const range = slow && {
    from: Math.max(0, at - pace.slowBefore),
    to: at + pace.slowAfter,
    rate: pace.slowRate,
  };
  const fit = range && onScreen(step.length, range) <= cap ? range : undefined;
  const whole = onScreen(step.length, fit);
  const read = onScreen(fit ? fit.to : at, fit) + pace.rest[size];
  return {
    ms: Math.max(whole, Math.min(cap, Math.max(pace.play, read))),
    ...(fit && { slow: fit }),
  };
}

// The best play with something to see in it is shown a second time. If the last
// step settled a close match, that comes first.
const spectacle = new Set(["ko", "deliver", "Transpose"]);
function instantReplay(plays, facts) {
  const close = plays.filter((p) => p.category === "Photo finish");
  const seq = [...close, ...plays]
    .map((p) => playBehind(facts, p.end))
    .find(
      (end) =>
        facts[end].landed &&
        facts[end].step.effects.some((e) => spectacle.has(e.kind)),
    );
  if (!seq) return;
  const { step, at } = facts[seq];
  const window = {
    from: Math.max(0, at - pace.againBefore),
    to: at + pace.againAfter,
    rate: pace.againRate,
  };
  const ms = Math.min(pace.againLongest, onScreen(step.end, window));
  return { seq, replay: { ms, ...window } };
}

// Time for each frame of a stretch without a play. It runs at its own speed
// under the end of a key call, for `talking` ms, and again for the last `near`
// steps before a big play. What lies between is pressed.
function quietRun(steps, { talking, spent, near }) {
  const times = steps.map(quietTime);
  const own = times.reduce((n, [ms]) => n + ms, 0);
  const free = [];
  let under = 0,
    lead = 0;
  times.forEach(([ms], n) => {
    if (under < talking) under += ms;
    else if (n >= times.length - near) lead += ms;
    else free.push(n);
  });
  const slack = own - under - lead;
  const room = pressed(own - under, under ? 0 : spent) - lead;
  const scale = slack ? Math.max(0, room / slack) : 1;
  return times.map(([ms, least], n) =>
    free.includes(n) ? Math.max(least, Math.min(ms, ms * scale)) : ms,
  );
}

// `plays` is rankedPlays() of the same tape, `log` the lines on it. Leave
// `channels` empty for a viewer without voices: nothing is spoken and nothing
// waits. `calm` is for reduced motion, `clip` a range to play on its own.
export function directReplay(
  frames,
  { plays = [], log = [], channels = [], calm = false, clip, speed = 1 } = {},
) {
  const first = clip ? Math.max(0, clip.start - 1) : 0;
  const last = clip?.end ?? frames.length - 1;
  const facts = frames.map((s, i) => {
    if (!i || i < first || i > last) return { size: 0 };
    const step = matchStep(frames[i - 1], s);
    return { step, ...landing(frames[i - 1], s, step) };
  });
  const slow = calm ? new Set() : slowFrames(plays, facts);
  // Whatever ranks as a highlight is a big play here too.
  for (const seq of slow) facts[seq].size = Math.max(2, facts[seq].size);
  const again =
    calm || clip || speed > 1 ? undefined : instantReplay(plays, facts);
  // Voices stop at 1.2 times their speed. Past 2x only the opener and the
  // result still fit. Nobody needs to hear that a robot changed floors.
  const heard = (c) =>
    speed > 2
      ? c.host === "anchor" && (!c.seq || c.seq === last)
      : !c.host || !climbed(c.seq);
  const climbed = (seq) =>
    frames[seq].lastEvent?.action === "climb" && !facts[seq].landed;
  const spoken = log.filter(
    (c) => c.text && channels.includes(c.channel) && heard(c),
  );
  const bots = new Map(frames[0].seats.map((a) => [a.id, a.bot]));
  const time = (line) => lineMs(line, bots.get(line.seat));
  // The opener, the result and the call on a big play. The action may stand
  // still for the end of these, and nothing else is said over them.
  const key = new Map();
  for (const c of spoken)
    if (
      c.host === "anchor" &&
      !c.brief &&
      (!c.seq || c.seq === last || facts[c.seq].size > 1)
    )
      key.set(c.seq, c);

  const entries = frames.map(() => ({
    ms: 0,
    rate: 1,
    size: 0,
    say: [],
    captions: [],
  }));
  const starts = frames.map(() => 0);
  let t = 0,
    // When something last landed, and when the key call on air ends.
    since = 0,
    called = 0;
  const place = (i, entry) => {
    Object.assign(entries[i], entry);
    starts[i] = t;
    if (key.has(i)) {
      entries[i].key = key.get(i);
      called = t + time(entries[i].key);
    }
    t += entry.ms + (entry.replay?.ms ?? 0);
  };
  const hold = (i) => {
    if (!called) return;
    // The player asks the voice itself. This is only the likely wait.
    entries[i].gate = true;
    t += Math.max(0, Math.min(pace.hold, called - t));
  };

  place(first, { ms: clip ? 650 : pace.opening });
  hold(first);
  since = clip ? t : t - (pace.still - pace.first);
  for (let i = first + 1; i <= last;) {
    const { step, size, landed } = facts[i];
    if (size) {
      if (size > 1 || key.has(i)) hold(i - 1);
      const time = playTime(facts[i], {
        slow: slow.has(i),
        calm,
        last: i === last && !clip,
      });
      if (!landed && t - since > pace.patience)
        time.ms = Math.max(step.length, pace.push);
      const { at } = facts[i];
      const second = again?.seq === i && again.replay;
      place(i, {
        size,
        landed,
        at,
        ...time,
        ...(second && { replay: second }),
      });
      if (landed) since = starts[i] + onScreen(at, time.slow);
      i++;
      continue;
    }
    let end = i + 1;
    while (end <= last && !facts[end].size) end++;
    const steps = facts.slice(i, end).map((f) => f.step);
    const times = quietRun(steps, {
      talking: clip ? Infinity : called - t,
      spent: t - since,
      near: facts[end]?.size > 1 ? pace.runUp : 0,
    });
    for (const [n, ms] of times.entries()) {
      // Only the movement is sped up. A pause has nothing to speed up.
      const rate = Math.max(
        1,
        Math.min(steps[n].length, quietTime(steps[n])[0]) / ms,
      );
      place(i + n, { ms, rate, ...(rate >= pace.hurry && { hurry: true }) });
    }
    i = end;
  }
  // Speech keeps close to its own pace however fast the replay runs.
  voice(entries, starts, spoken, time, speed / voiceRate(speed));
  // A clip may be about the climb, so there it is shown.
  const unread = fleeting(entries, starts, log, {
    skip: clip ? () => false : climbed,
    glance: pace.glance * speed,
  });
  caption(entries, log, unread);
  shoot(entries, first, last);
  countUp(entries);
  return { entries, starts, total: t, first, last };
}

// A fast stretch goes by one number, its average, or the tag would flicker with
// every step. Stretches that share a tag are one.
function countUp(entries) {
  let own = 0,
    shown = 0,
    gap = 0,
    run = [];
  const close = () => {
    for (const e of run) e.hurry = own / shown;
    own = shown = gap = 0;
    run = [];
  };
  for (const e of entries) {
    if (e.hurry) {
      own += e.ms * e.rate;
      shown += e.ms;
      gap = 0;
      run.push(e);
    } else if ((gap += e.ms) >= pace.tag) close();
  }
  close();
}

// One voice at a time. Key calls have their place. Fill the air between them
// with the calls on big plays, before Pip's word on anything older, then with
// the replies, other calls and what the players said themselves.
function voice(entries, starts, spoken, time, stretch) {
  const air = [];
  const free = (from, to) => !air.some((b) => from < b.to && to > b.from);
  const say = (line, from, ms) => air.push({ from, to: from + ms, line });
  for (const [seq, { key }] of entries.entries())
    if (key) say(key, starts[seq], time(key) * stretch);
  const fresh = freshLines(spoken);
  // What is at stake sits on a quiet frame, and never costs a play its call.
  const onPlay = (c) => c.brief && entries[c.seq].size > 1;
  const rank = (c) =>
    onPlay(c)
      ? 0
      : c.host === "color" && entries[c.seq].key
        ? 1
        : c.brief || c.channel === "All"
          ? 2
          : c.host === "anchor"
            ? 3
            : c.host
              ? 4
              : 5;
  // Nobody starts on an earlier frame once the next big play is on.
  const until = (line) => {
    const next = entries.findIndex((e, i) => i > line.seq && e.size > 1);
    return starts[next] ?? Infinity;
  };
  const latest = (line) => {
    const { at, slow } = entries[line.seq];
    return onPlay(line) ? onScreen(at, slow) + pace.lateCall : pace.late;
  };
  const rest = spoken
    .filter((c) => entries[c.seq].ms && c !== entries[c.seq].key)
    .map((line) => ({ line, rank: rank(line), ms: time(line) }))
    .filter(
      ({ line, ms }) =>
        line.host ||
        (ms <= pace.playerLine && (line.channel === "Picket" || fresh(line))),
    )
    .sort((a, b) => a.rank - b.rank || a.line.seq - b.line.seq);
  for (const { line, ms } of rest) {
    const setup =
      line.host === "color" &&
      air.find((b) => b.line.seq === line.seq && b.line.host === "anchor");
    // Pip never answers a question nobody heard.
    if (line.host === "color" && !setup) continue;
    const at = starts[line.seq],
      end = until(line);
    const turns = setup ? [setup.to] : [at, ...air.map((b) => b.to)];
    const from = turns
      .filter((x) => x >= at && x < end && (setup || x <= at + latest(line)))
      .sort((a, b) => a - b)
      .find((x) => free(x, x + ms * stretch));
    if (from !== undefined) say(line, from, ms * stretch);
  }
  air.sort((a, b) => a.from - b.from);
  for (const { line } of air) entries[line.seq].say.push(line);
}

// The frames on which the hosts say something that is neither voiced nor worth
// a place on the screen. The log beside the replay still has it.
function fleeting(entries, starts, log, { skip, glance }) {
  const pairs = new Set(
    log.filter((c) => c.host && !c.brief).map((c) => c.seq),
  );
  const calls = new Set(log.filter((c) => c.host).map((c) => c.seq));
  const unread = new Set();
  let next = Infinity;
  for (const seq of [...calls].sort((a, b) => b - a)) {
    const { ms, say } = entries[seq];
    if (!ms) continue;
    const quiet = pairs.has(seq) && !say.some((c) => c.host);
    if (quiet && (skip(seq) || next - starts[seq] < glance)) unread.add(seq);
    else next = starts[seq];
  }
  return unread;
}

// Whatever else is on a frame and not voiced there is for reading.
function caption(entries, log, unread) {
  const told = new Set(entries.flatMap(({ say }) => say.map(lineId)));
  for (const line of log.filter(spokenLine)) {
    const id = lineId(line);
    if (told.has(id)) continue;
    told.add(id);
    if (line.host && unread.has(line.seq)) continue;
    entries[line.seq].captions.push(line);
  }
}

// What the camera should be on: wide while time is pressed, with the actor
// otherwise, and already in close where a big play is about to land. `play` is
// the frame the shot is about. The camera picks the angle and the cuts.
function shoot(entries, first, last) {
  for (let i = first; i <= last; i++) {
    const { size, hurry } = entries[i];
    const ahead = entries
      .slice(i, Math.min(last, i + pace.runUp) + 1)
      .findIndex((entry) => entry.size > 1);
    entries[i].shot =
      ahead >= 0
        ? { kind: "close", play: i + ahead }
        : {
            kind: !size && (hurry || i === first) ? "wide" : "follow",
            play: i,
          };
  }
}
