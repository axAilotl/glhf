import {
  audio,
  audible,
  bus,
  onSilence,
  onAudible,
  duck,
  prepareAudio,
} from "./mixer.js";
import { prepareVoices, voiceData } from "./voice-data.js";
import { courierVoice, hostVoices } from "./voices.js";
import { loudness } from "./lip-sync.js";
import { captionText, speechText } from "./match-view.js";

// Each host speaks from their own corner. Player and picket voices keep their
// own positions in the mix.
const pans = { anchor: -0.4, color: 0.4 };
export const spokenLine = (c) =>
  c.text && ["Team", "All", "Picket", "Booth"].includes(c.channel);
const booth = (line) => line.channel === "Booth";
export { captionText, speechText };
function duration(line) {
  const n = speechText(line).length;
  return booth(line)
    ? line.host === "anchor"
      ? 1350 + n * 55
      : 400 + n * 56
    : Math.min(5000, 900 + n * 54);
}

// The same play can include a player call, a reply and an exchange in the
// booth. One voice plays at a time. Only visible messages enter this radio.
export function matchRadio(caption, onBooth) {
  prepareAudio();
  prepareVoices();
  let active,
    interrupted,
    queue = [],
    seen,
    still = [],
    lines = [],
    couriers = [],
    fade,
    speed = 1,
    paused = false,
    lastIndex,
    resolveBooth;

  // Only automatic cuts wait, including when a host is queued behind
  // a team call. Manual navigation can still interrupt either voice.
  const pendingBooth = () =>
    (active && booth(active.line)) || queue.some(booth);
  function waitForBooth() {
    if (pendingBooth())
      return new Promise((resolve) => {
        resolveBooth = resolve;
      });
  }
  function releaseBooth() {
    resolveBooth?.();
    resolveBooth = undefined;
  }

  // Two couriers on one chassis still sound a little different.
  function voiceOf(line) {
    if (booth(line)) return hostVoices[line.host];
    if (line.channel === "Picket") return { voice: "kal", rate: 0.86 };
    const speaker = couriers.find((a) => a.id === line.seat);
    const same = couriers.filter((a) => a.bot === speaker?.bot);
    return courierVoice(speaker?.bot, Math.max(0, same.indexOf(speaker)));
  }

  function show(seq, talking = null, hold = 0, level) {
    clearTimeout(fade);
    const pair = lines.filter((c) => booth(c) && c.seq === seq);
    // Leave Hal's setup in view during Pip's reply.
    onBooth(talking === "anchor" ? pair.slice(0, 1) : pair, talking, level);
    if (hold && pair.length) fade = setTimeout(() => onBooth([], null), hold);
  }
  function silenceVoice() {
    const prior = active;
    active = null;
    prior?.source?.stop();
    duck(false);
    caption(null);
    show();
  }
  function stop() {
    releaseBooth();
    queue = [];
    interrupted = null;
    silenceVoice();
  }
  // The live booth can arrive mid-sentence. Keep the decoded player line
  // and its position in buffer seconds so it can finish after the exchange.
  function yieldToBooth() {
    const { line, source, start, offset } = active;
    if (source) {
      const at =
        offset + (audio.currentTime - start) * source.playbackRate.value;
      if (at < source.buffer.duration)
        interrupted = { line, buffer: source.buffer, offset: at };
    } else interrupted = { line, offset: 0 };
    silenceVoice();
  }
  const unsubscribe = onSilence(() => {
    const call = active && booth(active.line) ? active.line : still.find(booth);
    stop();
    caption(still.findLast((c) => !booth(c)));
    if (call) show(call.seq, null, paused ? 0 : 5500);
  });
  // Joining halfway, open on the last thing the hosts said.
  function latestCall() {
    const call = lines.findLast(booth);
    return call ? lines.filter((c) => booth(c) && c.seq === call.seq) : [];
  }
  // Sound came on mid-match. Anything said before that went unheard.
  const unwake = onAudible(() => {
    if (paused || active || queue.length || !audible("voices")) return;
    queue = latestCall();
    next();
  });
  async function next() {
    if (resolveBooth && !pendingBooth()) releaseBooth();
    if (active || (!queue.length && !interrupted)) return;
    if (!audible("voices")) return stop();
    // A seek can resume the exact same line before decoding finishes.
    const resume = interrupted && (!queue.length || !booth(queue[0]));
    const job = (active = resume
      ? interrupted
      : { line: queue.shift(), offset: 0 });
    if (resume) interrupted = null;
    const { line } = job;
    const host = booth(line);
    const voice = voiceOf(line);
    const finish = () => {
      if (active !== job) return;
      active = null;
      if (
        line.host === "anchor" &&
        queue.some((c) => booth(c) && c.seq === line.seq)
      ) {
        onBooth([line], null);
        fade = setTimeout(() => onBooth([], null), 5500);
      } else if (host) show(line.seq, null, 5500);
      else caption(null);
      duck(false);
      next();
    };
    try {
      // A faster replay shortens a courier's line without raising its pitch.
      const pace = Math.min(1.2, Math.max(1, speed));
      const { stretch } = voice;
      let buffer = job.buffer;
      if (!buffer) {
        const data = await voiceData(
          speechText(line),
          stretch ? { ...voice, stretch: stretch / pace } : voice,
        );
        if (active !== job) return;
        buffer = await audio.decodeAudioData(data);
        if (active !== job) return;
      }
      const source = (job.source = audio.createBufferSource());
      source.buffer = buffer;
      source.playbackRate.value = voice.rate * (stretch ? 1 : pace);
      const pan = audio.createStereoPanner();
      pan.pan.value =
        pans[line.host] ??
        (line.channel === "Picket" ? 0 : line.seat[0] === "A" ? -0.24 : 0.24);
      const gain = audio.createGain();
      gain.gain.value = voice.gain ?? 1;
      source.connect(pan).connect(gain).connect(bus.voices);
      source.onended = finish;
      if (host) {
        const open = loudness(buffer);
        const rate = source.playbackRate.value;
        const begin = audio.currentTime + (audio.outputLatency || 0);
        const level = () => open((audio.currentTime - begin) * rate);
        show(line.seq, line.host, 0, level);
      } else caption(line);
      duck(true);
      job.start = audio.currentTime;
      source.start(job.start, job.offset);
    } catch {
      finish();
    }
  }
  function update(messages, replay, muted, seq, seats) {
    couriers = seats;
    const allowed = (c) => !muted.has(c.channel);
    const resume = replay?.playing && (paused || seq < lastIndex);
    paused = !!replay && !replay.playing && !replay.finished;
    speed = replay?.speed ?? 1;
    const fresh = [],
      keys = new Set(),
      spoken = new Set();
    lines = [];
    still = [];
    // A late live exchange sorts *before* newer player chat. A list length
    // cursor would miss the hosts and repeat the tail of the player feed.
    for (const c of messages) {
      if (!spokenLine(c)) continue;
      const key = c.seq + "/" + (c.host ?? c.seat) + "/" + c.text;
      keys.add(key);
      // A script can send the same line to Team and All. Speak it once.
      if (!allowed(c) || spoken.has(key)) continue;
      spoken.add(key);
      lines.push(c);
      if (c.seq === seq) still.push(c);
      if (!replay && seen && !seen.has(key)) fresh.push(c);
    }
    if (replay) {
      if (replay.clip) replay.waitForBooth = waitForBooth;
      replay.radioMs = replay.boothMs = 0;
      for (const c of still) {
        if (booth(c)) replay.boothMs += duration(c);
        else replay.radioMs += duration(c);
      }
      replay.radioMs = Math.min(12000, replay.radioMs);
      if (paused || resume) stop();
      if (resume || lastIndex !== seq) fresh.push(...still);
    } else if (!seen) fresh.push(...latestCall());
    seen = keys;
    lastIndex = seq;
    if (muted.has("Booth")) show();
    if (paused || !audible("voices")) {
      caption(still.findLast((c) => !booth(c)));
      const call = fresh.findLast(booth);
      if (paused) show(seq);
      else if (call)
        show(call.seq, null, Math.max(5500, replay?.boothMs ?? 8000) / speed);
      return;
    }
    const waiting = queue.filter(allowed);
    if (interrupted && !allowed(interrupted.line)) interrupted = null;
    if (active && !allowed(active.line)) silenceVoice();
    if (!active) caption(null);
    const pending = waiting.concat(fresh);
    // Keep the latest player lines audible when several arrive on one frame.
    const players = pending
      .filter((c) => !booth(c))
      .slice(-Math.max(8, seats.length * 2));
    const hosts = pending.filter(booth);
    if (replay) {
      // Keep replay timing and skip stale calls during fast-forward.
      const latest = hosts.at(-1);
      queue = players.concat(hosts.filter((c) => c.seq === latest.seq));
    } else {
      // Never drop Pip's reply when the next live exchange arrives.
      if (hosts.length && active && !booth(active.line)) yieldToBooth();
      queue = hosts.concat(players);
    }
    next();
  }
  return {
    update,
    destroy() {
      unsubscribe();
      unwake();
      stop();
    },
  };
}
