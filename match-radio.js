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
import {
  captionText,
  lineId,
  speechText,
  spokenChannels,
  spokenLine,
} from "./match-view.js";
import { onScreen } from "./match-pace.js";
import { pace } from "./replay-plan.js";
import { lineMs, readMs, voiceRate } from "./speech-time.js";

// Each host speaks from their own corner. Player and picket voices keep their
// own positions in the mix.
const pans = { anchor: -0.4, color: 0.4 };
const booth = (line) => line.channel === "Booth";
// Sides stand from left to right in the order of their letters.
const sidePan = (side, seats) => {
  const sides = [...new Set(["A", "B", ...seats.map((a) => a.team)])].sort();
  return -0.24 + (0.48 * sides.indexOf(side)) / (sides.length - 1);
};
// A caption that is only read has the box to itself for this share of its
// reading time, and at least this many ms.
const settled = 0.5,
  glance = 1000;

// The same play can include a player call, a reply and an exchange in the
// booth. One voice plays at a time. Only visible messages enter this radio.
// `caption(line, aloud)` shows a player's words, or nothing for no line.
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
    playback,
    lastIndex,
    keyCall,
    // The last frame with a big play on it.
    big = 0,
    // What is in the bubbles.
    bubbles = [],
    reading,
    // While a caption can't be replaced yet, and the latest one to come up then.
    held,
    upNext,
    waiter;

  // Only the replay itself waits: a cut for the whole booth, a big play for
  // the end of a key call, including when a host is queued behind a team
  // call. Manual navigation can still interrupt either voice.
  const pending = (match) =>
    (active && match(active.line)) || queue.some(match);
  const playerOnAir = () => active && !booth(active.line);
  function waitFor(match) {
    if (pending(match))
      return new Promise((resolve) => {
        waiter = { match, resolve };
      });
  }
  function release() {
    waiter?.resolve();
    waiter = undefined;
  }

  // An unspoken line stays up long enough to read. When they come faster than
  // that, the ones in between are left out. Only a voice may cut in.
  function captionOnly(line) {
    if (held) return void (upNext = line);
    clearCaption();
    const ms = readMs(line) / speed;
    caption(line);
    reading = setTimeout(clearCaption, ms);
    held = setTimeout(
      () => {
        held = undefined;
        if (upNext) captionOnly(upNext);
      },
      Math.max(glance, ms * settled),
    );
  }
  function clearCaption() {
    clearTimeout(reading);
    clearTimeout(held);
    held = upNext = undefined;
    caption(null);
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
    const pair = lines.filter((c) => booth(c) && c.seq === seq);
    // Leave Hal's setup in view during Pip's reply.
    write(talking === "anchor" ? pair.slice(0, 1) : pair, hold, talking, level);
  }
  // Fill the bubbles. The mouths move for whoever is talking.
  function write(next, hold, talking = null, level) {
    clearTimeout(fade);
    bubbles = next;
    onBooth(next, talking, level);
    if (hold && next.length) fade = setTimeout(() => write([]), hold);
  }
  // How long the voice on air still takes. A line that is still being fetched
  // could take any time.
  function remaining() {
    if (!active) return 0;
    const { source, start, offset } = active;
    if (!source) return Infinity;
    const length =
      (source.buffer.duration - offset) / source.playbackRate.value;
    return (length - (audio.currentTime - start)) * 1000;
  }
  function silenceVoice() {
    const prior = active;
    active = null;
    prior?.source?.stop();
    duck(false);
    clearCaption();
    show();
  }
  function stop() {
    release();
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
    if (waiter && !pending(waiter.match)) release();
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
      // Pip's reply comes up in its own voice, or to be read if there is time.
      const reply =
        !queue.some((c) => booth(c) && c.seq === line.seq) &&
        !(playback?.untilNext < pace.glance);
      if (line.host === "anchor" && !reply && line.seq >= big)
        write([line], 5500);
      else if (!host) clearCaption();
      else if (line.seq >= big) show(line.seq, null, 5500);
      // The words of a newer play stay. Only this mouth closes.
      else if (bubbles.some((c) => c.seq === big)) onBooth(bubbles, null);
      else show();
      duck(false);
      next();
    };
    try {
      // A faster replay shortens a courier's line without raising its pitch.
      const quick = voiceRate(speed);
      const { stretch } = voice;
      let buffer = job.buffer;
      if (!buffer) {
        const data = await voiceData(
          speechText(line),
          stretch ? { ...voice, stretch: stretch / quick } : voice,
        );
        if (active !== job) return;
        buffer = await audio.decodeAudioData(data);
        if (active !== job) return;
      }
      const source = (job.source = audio.createBufferSource());
      source.buffer = buffer;
      source.playbackRate.value = voice.rate * (stretch ? 1 : quick);
      const pan = audio.createStereoPanner();
      pan.pan.value =
        pans[line.host] ??
        (line.channel === "Picket" ? 0 : sidePan(line.seat[0], couriers));
      const gain = audio.createGain();
      gain.gain.value = voice.gain ?? 1;
      source.connect(pan).connect(gain).connect(bus.voices);
      source.onended = finish;
      if (host) {
        const open = loudness(buffer);
        const rate = source.playbackRate.value;
        const begin = audio.currentTime + (audio.outputLatency || 0);
        job.level = () => open((audio.currentTime - begin) * rate);
        show(line.seq, line.host, 0, job.level);
      } else {
        clearCaption();
        caption(line, true);
      }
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
    const arrived = resume || lastIndex !== seq;
    const opened = !lastIndex && seq > 0 && !replay?.clip;
    paused = !!replay && !replay.playing && !replay.finished;
    speed = replay?.speed ?? 1;
    playback = replay;
    // The director plans around the voices this viewer can hear.
    replay?.hears(
      audible("voices") ? spokenChannels.filter((c) => !muted.has(c)) : [],
    );
    const cue = replay?.cue;
    const fresh = [],
      keys = new Set(),
      spoken = new Set();
    lines = [];
    still = [];
    // A late live exchange sorts *before* newer player chat. A list length
    // cursor would miss the hosts and repeat the tail of the player feed.
    for (const c of messages) {
      if (!spokenLine(c)) continue;
      const key = lineId(c);
      keys.add(key);
      // A script can send the same line to Team and All. Speak it once.
      if (!allowed(c) || spoken.has(key)) continue;
      spoken.add(key);
      lines.push(c);
      if (c.seq === seq) still.push(c);
      if (!replay && seen && !seen.has(key)) fresh.push(c);
    }
    if (replay) {
      replay.waitForBooth = () => waitFor(booth);
      replay.waitForCall = () => waitFor((c) => c === keyCall);
      replay.radioMs = replay.boothMs = 0;
      // Nobody waits for a voice they can't hear.
      for (const c of audible("voices") ? still : []) {
        const ms = lineMs(c, seats.find((a) => a.id === c.seat)?.bot);
        if (booth(c)) replay.boothMs += ms;
        else replay.radioMs += Math.min(5000, ms);
      }
      replay.radioMs = Math.min(12000, replay.radioMs);
      if (paused || resume) stop();
      if (arrived) fresh.push(...still);
    } else if (!seen) fresh.push(...latestCall());
    seen = keys;
    lastIndex = seq;
    if (seq < big) big = 0;
    if (muted.has("Booth")) show();
    if (paused || (!cue && !audible("voices"))) {
      const line = fresh.findLast((c) => !booth(c));
      if (paused) {
        clearCaption();
        caption(still.findLast((c) => !booth(c)));
      } else if (line) captionOnly(line);
      const call = fresh.findLast(booth);
      if (paused) show(seq);
      else if (call)
        show(call.seq, null, Math.max(5500, replay?.boothMs ?? 8000) / speed);
      return;
    }
    const waiting = queue.filter(allowed);
    if (interrupted && !allowed(interrupted.line)) interrupted = null;
    if (active && !allowed(active.line)) silenceVoice();
    if (cue) {
      queue = waiting;
      // What was to be read under the opening card goes away with it.
      if (opened && !playerOnAir()) clearCaption();
      if (arrived) perform(cue);
      return;
    }
    if (!active) caption(null);
    const incoming = waiting.concat(fresh);
    // Keep the latest player lines audible when several arrive on one frame.
    const players = incoming
      .filter((c) => !booth(c))
      .slice(-Math.max(8, seats.length * 2));
    const hosts = incoming.filter(booth);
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
  // The director has picked the voices, their order and what is only read. The
  // viewer has the last word on which channels show at all.
  function perform({ say, key, captions, size, at, slow }) {
    if (key) {
      // A key call talks over anything that has run late.
      queue = [];
      if (active) silenceVoice();
      keyCall = key;
    }
    const read = new Set(captions.map(lineId));
    const quiet = still.filter((c) => read.has(lineId(c)));
    const call = quiet.find((c) => c.host === "anchor");
    let missed;
    if (size > 1) {
      big = lastIndex;
      // Nobody goes back to an earlier play over this one. A player who had to
      // wait too long is read instead.
      missed = queue.findLast((c) => !booth(c));
      queue = [];
      const own = call ?? say.find((c) => c.host === "anchor");
      if (own && active) {
        // A voice that runs late keeps talking, but the words are Hal's on this
        // play. He says them only if that is still about the hit.
        const hit = onScreen(at, slow) / speed;
        if (remaining() > hit + pace.lateCall)
          say = say.filter((c) => !booth(c));
        const { line, level } = active;
        write([own], 5500 / speed, line.host, level);
        // A phone has room for one of them. The player is heard anyway.
        if (!booth(line)) caption(line);
      } else if (!(active && booth(active.line))) show();
    }
    queue.push(...say);
    const line = quiet.findLast((c) => !booth(c)) ?? missed;
    if (line && !playerOnAir()) captionOnly(line);
    if (call && !pending(booth)) show(call.seq, null, 5500 / speed);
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
