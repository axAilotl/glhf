// One browser audio clock and three mix buses for every board and recording.
import { Volume2, VolumeX, Music2, AudioLines, Radio, X } from "lucide";
import { $, icon } from "./ui.js";
import "./mixer.css";

export let audio;
export const bus = {};
const channels = [
  ["music", Music2, "Music", 42],
  ["effects", AudioLines, "Effects", 78],
  ["voices", Radio, "Voices", 90],
];
const levels = {};
const silence = new Set(),
  wakers = new Set();
let noise,
  playing = false,
  ducked = false,
  source,
  buffer,
  loading,
  offset = 0,
  started = 0;
const muted = () => localStorage.mute === "yes";
export const audible = (channel) =>
  audio?.state === "running" &&
  !muted() &&
  !document.hidden &&
  levels[channel] > 0;
export function onSilence(fn) {
  silence.add(fn);
  return () => silence.delete(fn);
}
// Called once the browser lets sound through, e.g. after the first tap.
export function onAudible(fn) {
  wakers.add(fn);
  return () => wakers.delete(fn);
}
function sync() {
  const off = muted() || document.hidden;
  if (off || !levels.voices) for (const stop of silence) stop();
  if (!audio) return;
  for (const [key] of channels) {
    const v = off ? 0 : levels[key] / 100;
    const gain = key === "music" ? v * 0.34 * (ducked ? 0.25 : 1) : v;
    bus[key].gain.setTargetAtTime(
      gain,
      audio.currentTime,
      off ? 0.008 : key === "music" && !ducked ? 0.16 : 0.025,
    );
  }
  score();
  hint();
}
export function duck(on) {
  if (ducked === on) return;
  ducked = on;
  if (audio)
    bus.music.gain.setTargetAtTime(
      audible("music") ? levels.music * 0.0034 * (on ? 0.25 : 1) : 0,
      audio.currentTime,
      on ? 0.035 : 0.23,
    );
}
// Fetch and decode ahead of time, so Play or a live match starts in tune.
function load() {
  if (buffer || loading) return;
  loading = fetch("/overtime.mp3")
    .then((res) => {
      if (!res.ok) throw Error("Music unavailable");
      return res.arrayBuffer();
    })
    .then((data) => audio.decodeAudioData(data))
    .then((decoded) => {
      buffer = decoded;
      loading = null;
      score();
    })
    .catch(() => {
      loading = null;
    });
}
function score() {
  if (!playing || !audible("music")) {
    if (source) {
      offset = (offset + audio.currentTime - started) % buffer.duration;
      source.stop();
      source = null;
    }
    return;
  }
  if (source || loading) return;
  if (!buffer) {
    load();
    return;
  }
  source = audio.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.connect(bus.music);
  started = audio.currentTime;
  source.start(started, offset);
}
export function music(on) {
  if (on === playing) return;
  playing = on;
  score();
  hint();
}
function hint() {
  $("#sound").classList.toggle(
    "needs-gesture",
    playing && audio?.state !== "running" && !muted(),
  );
}
// Warm everything up as a match or recording opens. Following a link inside
// the site usually counts as permission to play, so ask for it right away. A
// cold link stays silent until the first tap, which then starts at once.
export function prepareAudio() {
  open();
  if (audio) load();
}
function open() {
  if (!window.AudioContext) return;
  if (!audio) {
    audio = new AudioContext();
    audio.addEventListener("statechange", () => {
      sync();
      if (audio.state === "running") for (const wake of wakers) wake();
    });
    for (const [key] of channels) {
      const g = audio.createGain();
      g.gain.value = 0;
      g.connect(audio.destination);
      bus[key] = g;
    }
    noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    sync();
  }
  if (audio.state !== "running" && !muted() && !document.hidden)
    audio.resume().catch(() => {});
}
function unlock() {
  if (!muted() && !document.hidden) prepareAudio();
}
export function sound(type, hz, end, duration, volume, delay = 0) {
  if (!audible("effects")) return;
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
  gain.gain.linearRampToValueAtTime(volume, t + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  gain.connect(bus.effects);
  src.start(t);
  src.stop(t + duration);
}
function click() {
  sound("noise", 2600, 900, 0.09, 0.19);
  sound("triangle", 430, 90, 0.075, 0.09);
}
export function installMixer() {
  const button = $("#sound");
  const panel = document.createElement("section");
  panel.id = "sound-mix";
  panel.setAttribute("popover", "auto");
  panel.setAttribute("aria-label", "Sound mixer");
  panel.innerHTML = `<div class="row"><h3>Sound mix</h3><button id="mute-all"></button><button id="close-mix" aria-label="Close sound mixer">${icon(X)}</button></div>
 ${channels.map(([key, symbol, label]) => `<label>${icon(symbol)}${label}<input id="mix-${key}" type="range" aria-label="${label} volume" min="0" max="100"><output for="mix-${key}"></output></label>`).join("")}
 <small>${icon(Music2)} Unauthorized Overtime · GLHF</small>`;
  document.body.append(panel);
  button.setAttribute("popovertarget", panel.id);
  button.setAttribute("aria-label", "Sound settings");
  function refresh() {
    const off = muted();
    button.title = off ? "Sound settings · muted" : "Sound settings";
    button.innerHTML = icon(off ? VolumeX : Volume2);
    $("#mute-all").innerHTML =
      icon(off ? VolumeX : Volume2) + (off ? "Unmute" : "Mute all");
    $("#mute-all").setAttribute("aria-pressed", String(off));
  }
  refresh();
  for (const [key, , , initial] of channels) {
    const el = $("#mix-" + key);
    const name = "glhf-level-" + key;
    el.value = localStorage.getItem(name) ?? initial;
    function read() {
      levels[key] = el.valueAsNumber;
      el.nextElementSibling.value = el.value;
    }
    read();
    el.oninput = () => {
      localStorage.setItem(name, el.value);
      read();
      sync();
    };
    if (key === "effects") el.onchange = click;
  }
  $("#mute-all").onclick = () => {
    localStorage.mute = muted() ? "no" : "yes";
    refresh();
    unlock();
    sync();
    click();
  };
  $("#close-mix").onclick = () => panel.hidePopover();
  for (const event of ["pointerdown", "keydown", "click"])
    document.addEventListener(event, unlock, true);
  document.addEventListener(
    "click",
    (e) => {
      if (
        e.target.closest(
          "button:not([data-action]):not([data-do]):not(#mute-all)",
        )
      )
        click();
    },
    true,
  );
  document.addEventListener("visibilitychange", sync);
  window.addEventListener("pagehide", () => {
    for (const stop of silence) stop();
    audio?.suspend();
  });
  window.addEventListener("pageshow", () => {
    if (audio && !muted()) unlock();
  });
}
