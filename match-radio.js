import { audio, audible, bus, onSilence, duck } from "./mixer.js";
import { voiceData } from "./voice-data.js";

// Only feed the radio messages visible to this seat. Preserve bursts in
// arrival order, including several seats speaking on the opening frame.
export function matchRadio(caption) {
  let source,
    active,
    queue = [],
    seen,
    wasPlaying = false,
    lastIndex;
  function stop() {
    queue = [];
    active = null;
    source?.stop();
    source = null;
    duck(false);
    caption(null);
  }
  const unsubscribe = onSilence(stop);
  async function next() {
    if (active || !queue.length) return;
    if (!audible("voices")) return stop();
    const line = (active = queue.shift());
    const finish = () => {
      if (active !== line) return;
      source = active = null;
      caption(null);
      duck(false);
      next();
    };
    try {
      const data = await voiceData(line.text);
      if (active !== line) return;
      const buffer = await audio.decodeAudioData(data);
      if (active !== line) return;
      source = audio.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value =
        { A1: 1.09, A2: 1.19, B1: 0.92, B2: 1.01 }[line.seat] ?? 1;
      const pan = audio.createStereoPanner();
      pan.pan.value = line.seat[0] === "A" ? -0.24 : 0.24;
      source.connect(pan).connect(bus.voices);
      source.onended = finish;
      caption(line);
      duck(true);
      source.start();
    } catch {
      finish();
    }
  }
  function update(messages, replay, muted) {
    const lines = messages.filter(
      (c) => c.text && ["Team", "All"].includes(c.channel),
    );
    const allowed = (c) => !muted.has(c.channel);
    let fresh = [];
    if (
      replay &&
      ((!replay.playing && !replay.finished) || (replay.playing && !wasPlaying))
    )
      stop();
    if (replay?.playing && !wasPlaying)
      fresh = lines.filter((c) => c.seq === replay.index);
    else if (
      seen != null &&
      lines.length > seen &&
      (!replay ||
        ((replay.playing || replay.finished) && lastIndex !== replay.index))
    )
      fresh = lines.slice(seen);
    seen = lines.length;
    wasPlaying = !!replay?.playing;
    lastIndex = replay?.index;
    const waiting = queue.filter(allowed);
    if (active && !allowed(active)) stop();
    if (!audible("voices")) return;
    queue = waiting.concat(fresh.filter(allowed)).slice(-8);
    next();
  }
  return {
    update,
    destroy() {
      unsubscribe();
      stop();
    },
  };
}
