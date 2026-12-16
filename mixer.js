// One browser audio clock and three mix buses for every board and recording.
import { Volume2, VolumeX, Music2, AudioLines, Radio, X } from "lucide";
import { $, icon } from "./ui.js";
import { LEAD, tracks, trackFor, trackURL } from "./tracks.js";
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
  // The wanted track, its decoded file, and the copy now playing.
  track,
  buffer,
  loading,
  playback,
  fading,
  offset = 0;
const CROSSFADE = 1.4;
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
// Only the current board's track is ever loaded.
function load() {
  if (!track || buffer?.track === track || loading?.track === track) return;
  const job = (loading = { track, abort: new AbortController() });
  fetch(trackURL(track), { signal: job.abort.signal })
    .then((res) => {
      if (!res.ok) throw Error("Music unavailable");
      return res.arrayBuffer();
    })
    .then((data) => audio.decodeAudioData(data))
    .then((data) => {
      if (loading !== job) return;
      loading = null;
      buffer = { track: job.track, data };
      score();
    })
    .catch(() => {
      if (loading === job) loading = null;
    });
}
// The stretch of the file that repeats, in seconds.
function loopOf({ track, data }) {
  const { seconds } = tracks[track];
  return seconds ? [LEAD, seconds] : [0, data.duration];
}
function silenceTrack(fade) {
  const { node, gain } = playback,
    t = audio.currentTime;
  if (fade) {
    const level = gain.gain.value;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setValueAtTime(level, t);
    gain.gain.linearRampToValueAtTime(0, t + fade);
    fading = node;
    node.onended = () => {
      if (fading === node) fading = null;
    };
  }
  node.stop(t + fade);
  playback = null;
}
function score() {
  if (!playing || !audible("music")) {
    fading?.stop();
    if (playback) {
      const { from, length, start } = playback;
      const heard = playback.offset - from + audio.currentTime - start;
      if (playback.track === track) offset = from + (heard % length);
      silenceTrack(0);
    }
    return;
  }
  // The old track plays on until the new one is ready to take over.
  if (buffer?.track !== track) return load();
  if (playback?.track === track) return;
  const [from, length] = loopOf(buffer),
    fade = playback ? CROSSFADE : 0;
  if (playback) silenceTrack(fade);
  const node = audio.createBufferSource(),
    gain = audio.createGain(),
    start = audio.currentTime;
  offset ||= from;
  node.buffer = buffer.data;
  node.loop = true;
  node.loopStart = from;
  node.loopEnd = from + length;
  gain.gain.setValueAtTime(fade ? 0 : 1, start);
  if (fade) gain.gain.linearRampToValueAtTime(1, start + fade);
  node.connect(gain).connect(bus.music);
  node.start(start, offset);
  playback = { track, node, gain, from, length, start, offset };
  credit();
}
// Follow the board's theme. Without one there is nothing to load yet.
export function music(on, theme) {
  const next = on || theme ? trackFor(theme) : track;
  if (on === playing && next === track) return;
  playing = on;
  if (next !== track) {
    track = next;
    offset = 0;
    // Drop a download nobody is waiting for any more.
    loading?.abort.abort();
    loading = null;
    if (!playback) credit();
  }
  score();
  hint();
}
function credit() {
  const line = $("#track-title");
  if (line) line.textContent = tracks[track ?? "warehouse"].title;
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
 <small>${icon(Music2)} <span><span id="track-title"></span> · GLHF</span></small>`;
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
  credit();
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
