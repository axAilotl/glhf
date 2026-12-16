import { namedBark } from "./agent-name.js";
import { lines } from "./patrol.js";
import { caption, clearCaption } from "./scene.js";
import { audio, bus, sound, audible, onSilence, duck } from "./mixer.js";
import { voiceData } from "./voice-data.js";
import { courierVoice } from "./voices.js";
import { footstep } from "./match-sound.js";
import { effectSounds } from "./gear-sounds.js";
import { soloGear } from "./solo-effects.js";
let speaker, active, pending, previousId;
export function cancelSpeech() {
  active = pending = null;
  speaker?.stop();
  speaker = null;
  window.speechSynthesis?.cancel();
  duck(false);
}
onSilence(cancelSpeech);

// Real dialogue takes priority over prerecorded ambience. Leave one reply
// waiting so a fast MCP turn doesn't cut off the robot in mid-sentence.
async function speak(line) {
  const { text, bot, clip, tier } = line;
  if (active && active.clip == null) {
    if (clip == null) pending = line;
    return;
  }
  if (active) cancelSpeech();
  caption(line);
  if (!audible("voices")) return;
  active = line;
  const voice = bot ? courierVoice(bot) : undefined;
  const finish = () => {
    if (active !== line) return;
    const next = pending;
    speaker = active = pending = null;
    duck(false);
    if (next) speak(next);
  };
  try {
    let raw;
    if (clip == null) {
      raw = await voiceData(text, voice);
    } else raw = await (await fetch("/voices/" + clip + ".mp3")).arrayBuffer();
    const buffer = await audio.decodeAudioData(raw);
    if (active !== line) return;
    const source = audio.createBufferSource();
    speaker = source;
    source.buffer = buffer;
    source.onended = finish;
    const gain = audio.createGain();
    gain.gain.value = bot ? 0.9 * voice.gain : 0.65;
    if (bot) {
      const filter = audio.createBiquadFilter();
      filter.type = "highpass";
      // A radio has little bass. Leave enough to tell a big chassis by.
      filter.frequency.value = 160;
      source.playbackRate.value = voice.rate;
      source.connect(filter).connect(gain);
      const echo = audio.createDelay();
      echo.delayTime.value = 0.025;
      const wet = audio.createGain();
      wet.gain.value = 0.29;
      filter.connect(echo).connect(wet).connect(gain);
    } else if (clip == null) {
      // Give live picketers a small bullhorn peak and a voice for each rank.
      const horn = audio.createBiquadFilter();
      horn.type = "peaking";
      horn.frequency.value = 1450;
      horn.gain.value = 5;
      source.playbackRate.value = { 1: 1.13, 2: 1.02, 3: 0.88 }[tier] ?? 1.02;
      source.connect(horn).connect(gain);
    } else source.connect(gain);
    gain.connect(bus.voices);
    duck(true);
    source.start();
  } catch {
    if (active !== line) return;
    if (!window.speechSynthesis) return finish();
    const fallback = new SpeechSynthesisUtterance(text);
    fallback.onend = fallback.onerror = finish;
    duck(true);
    fallback.volume = bus.voices.gain.value;
    window.speechSynthesis.speak(fallback);
  }
}

export function dialogue(s) {
  if (s.speech)
    return {
      text: s.speech.text,
      at: s.pos,
      bot: s.bot,
      name: s.actor === "Agent" ? s.agentName : undefined,
    };
  const text = namedBark(s);
  if (text) {
    const id = s.bark.text
      ? s.lastEvent?.director?.speaker
      : s.patrol[s.visitors.findIndex((p) => String(p) === String(s.bark.at))]
          ?.id;
    const unit = s.patrol.find((u) => u.id === id);
    return { text, at: s.bark.at, id, tier: unit?.tier };
  }
}
export function feedback(old, s) {
  if (s.phase === "setup") {
    cancelSpeech();
    clearCaption();
    previousId = null;
    return;
  }
  const fresh = old.phase === "setup";
  if (fresh || s.tick !== old.tick) {
    if (fresh) {
      sound("sawtooth", 60, 330, 0.44, 0.04);
      sound("noise", 500, 4000, 0.55, 0.15);
    } else if (String(s.pos) !== String(old.pos)) {
      footstep(s.bot);
    }
    effectSounds(soloGear(old, s), sound);
    if (s.jump?.kind === "climb") {
      sound("sine", 640, 640, 0.17, 0.045);
      sound("sine", 960, 960, 0.24, 0.055, 0.12);
    }
    if (s.impact) {
      sound("noise", 2300, 95, 0.32, 0.65, 0.08);
      sound("sine", 155, 39, 0.37, 0.45, 0.085);
      sound("triangle", 640, 115, 0.24, 0.19, 0.15);
    } else if (s.threat) {
      for (const time of [0, 0.12])
        sound("square", 510, 350, 0.09, 0.038, time);
    }
    if (s.alarms > old.alarms)
      for (const t of [0, 0.22]) sound("sawtooth", 330, 740, 0.21, 0.07, t);
    if (
      s.boxes > old.boxes ||
      s.rescued > old.rescued ||
      s.ammo > old.ammo ||
      s.repairs.length < old.repairs?.length ||
      s.boosts.length < old.boosts?.length ||
      (old.parcel && !s.parcel) ||
      s.phase === "won"
    )
      (s.phase === "won" ? [392, 494, 587, 784, 988] : [650, 975]).forEach(
        (n, i) => sound("triangle", n, n, 0.38, 0.16, i * 0.085),
      );
    if (s.phase === "lost") sound("sawtooth", 270, 47, 0.7, 0.09);
  }
  const line = dialogue(s);
  if (line && previousId !== s.seq) {
    previousId = s.seq;
    speak(line);
  } else if (
    !line &&
    (fresh || s.tick !== old.tick) &&
    s.bark?.tick === s.tick
  ) {
    const { at, clip } = s.bark;
    speak({ text: lines[clip], at, clip });
  }
}
