import { lines } from "./patrol.js";
import { caption, clearCaption } from "./scene.js";
import voiceURL from "@echogarden/flite-wasi/flite.wasm?url";
let audio, noise, speaker, voiceModule, active, pending, previousId;
export const muted = () => localStorage.mute === "yes";
function unlock() {
  if (muted() || !window.AudioContext) return;
  if (!audio) {
    audio = new AudioContext();
    noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  }
  if (audio.state === "suspended") audio.resume();
}
for (const event of ["pointerdown", "keydown", "click"])
  document.addEventListener(event, unlock, true);
function sound(type, hz, end, duration, volume, delay = 0) {
  if (!audio || muted()) return;
  const src =
    type === "noise" ? audio.createBufferSource() : audio.createOscillator();
  const gain = audio.createGain(),
    t = audio.currentTime + delay;
  let freq;
  if (type === "noise") {
    src.buffer = noise;
    const filter = audio.createBiquadFilter();
    filter.type = "bandpass";
    src.connect(filter).connect(gain);
    freq = filter.frequency;
  } else {
    src.type = type;
    src.connect(gain);
    freq = src.frequency;
  }
  freq.setValueAtTime(hz, t);
  freq.exponentialRampToValueAtTime(end, t + duration);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.linearRampToValueAtTime(volume, t + 0.009);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  gain.connect(audio.destination);
  src.start(t);
  src.stop(t + duration);
}
export function click() {
  sound("noise", 2600, 900, 0.09, 0.19);
  sound("triangle", 430, 90, 0.075, 0.09);
}
function cancelSpeech() {
  active = pending = null;
  speaker?.stop();
  speaker = null;
  window.speechSynthesis?.cancel();
}
export function toggle() {
  localStorage.mute = muted() ? "no" : "yes";
  if (muted()) {
    cancelSpeech();
    audio?.suspend();
  } else {
    unlock();
    click();
  }
}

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
  if (muted() || !audio) return;
  active = line;
  const finish = () => {
    if (active !== line) return;
    const next = pending;
    speaker = active = pending = null;
    if (next) speak(next);
  };
  try {
    let raw;
    if (clip == null) {
      voiceModule ??= WebAssembly.compileStreaming(fetch(voiceURL));
      const { synth } = await import("./speech.js");
      raw = await synth(await voiceModule, text);
    } else raw = await (await fetch("/voices/" + clip + ".mp3")).arrayBuffer();
    const buffer = await audio.decodeAudioData(raw);
    if (active !== line) return;
    const source = audio.createBufferSource();
    speaker = source;
    source.buffer = buffer;
    source.onended = finish;
    const gain = audio.createGain();
    gain.gain.value = bot ? 0.9 : 0.65;
    if (bot) {
      const filter = audio.createBiquadFilter();
      filter.type = "highpass";
      filter.frequency.value = 340;
      source.playbackRate.value = {
        Dusty: 1.21,
        Biscuit: 0.94,
        Otto: 1.06,
        Tread: 0.8,
      }[bot];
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
    gain.connect(audio.destination);
    source.start();
  } catch {
    if (active !== line) return;
    if (!window.speechSynthesis) return finish();
    const fallback = new SpeechSynthesisUtterance(text);
    fallback.onend = fallback.onerror = finish;
    window.speechSynthesis.speak(fallback);
  }
}

export function dialogue(s) {
  if (s.speech) return { text: s.speech.text, at: s.pos, bot: s.bot };
  if (s.bark?.text && s.bark.tick === s.tick) {
    const id = s.lastEvent?.director?.speaker;
    const unit = s.patrol.find((u) => u.id === id);
    return { text: s.bark.text, at: s.bark.at, id, tier: unit?.tier };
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
      if (s.bot === "Dusty") {
        sound("triangle", 140, 490, 0.32, 0.055);
        sound("noise", 1200, 380, 0.34, 0.12);
      } else
        for (const t of [0, 0.14]) {
          sound("sine", 180, 45, 0.16, 0.2, t);
          sound("noise", 1800, 350, 0.14, 0.22, t);
        }
    }
    if (s.impact) {
      sound("noise", 2300, 95, 0.32, 0.65, 0.08);
      sound("sine", 155, 39, 0.37, 0.45, 0.085);
      sound("triangle", 640, 115, 0.24, 0.19, 0.15);
    } else if (s.threat) {
      for (const time of [0, 0.12])
        sound("square", 510, 350, 0.09, 0.038, time);
    }
    if (s.cover > old.cover) {
      sound("noise", 4400, 350, 0.43, 0.3);
      sound("noise", 900, 170, 0.33, 0.24, 0.12);
    }
    if (s.alarms > old.alarms)
      for (const t of [0, 0.22]) sound("sawtooth", 330, 740, 0.21, 0.07, t);
    if (s.used > old.used || s.lastEvent?.action === "break") {
      sound("noise", 2400, 90, 0.35, 0.38);
      if (["Magnet", "Portal", "Bubble"].includes(s.gear)) {
        const base = { Magnet: 150, Portal: 275, Bubble: 465 }[s.gear];
        for (let i = 0; i < 3; i++)
          sound("sine", base, base * (2 + i), 0.44, 0.19, i * 0.065);
      } else if (s.gear === "Bass") {
        for (let i = 0; i < 3; i++)
          sound("sine", 155, 37, 0.3, 0.28, i * 0.125);
      } else if (s.gear === "Slime") {
        for (let i = 0; i < 4; i++)
          sound("sine", 190 + i * 57, 650, 0.11, 0.12, i * 0.055);
      } else if (s.gear === "Boomer") {
        sound("triangle", 450, 1200, 0.16, 0.13);
        sound("triangle", 1200, 290, 0.22, 0.13, 0.13);
      } else if (s.gear === "Chainsword")
        for (let i = 0; i < 6; i++)
          sound("sawtooth", 115 + i * 25, 59, 0.155, 0.11, i * 0.047);
      else
        sound(
          "triangle",
          s.gear === "Boinger" ? 100 : 760,
          s.gear === "Boinger" ? 950 : 65,
          0.34,
          0.23,
        );
    }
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
