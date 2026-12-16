// A workbench for Hal and Pip, for promotion and for judging their moves. The
// game never links here and the build leaves it out: run `npx vite` and open
// /studio/. `studio/export.mjs` presses the same buttons from a terminal.
import * as T from "three";
import { hostNames } from "../broadcast.js";
import { performer, reactions, roles } from "../host-moves.js";
import { hostStage } from "../host-stage.js";
import { loudness } from "../lip-sync.js";
import { voiceData } from "../voice-data.js";
import { hostVoices } from "../voices.js";
import { bundle } from "./bundle.js";

const $ = (s) => document.querySelector(s);
const canvas = $("#set");
const renderer = new T.WebGLRenderer({
  canvas,
  alpha: true,
  antialias: true,
  preserveDrawingBuffer: true,
});
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFShadowMap;
let stage,
  size,
  frozen = false,
  audio,
  mix,
  // What "WebM" records: the last thing asked for.
  act = () => react("color", "spin");

function build() {
  const who = $("#who").value;
  size = $("#size").value.split("x").map(Number);
  renderer.setSize(...size, false);
  stage = hostStage(who === "both" ? null : who, true);
  $("#moves").innerHTML = stage.cast
    .map(
      ({ role }) =>
        `<h2>${hostNames[role]}</h2>` +
        Object.keys(reactions[role])
          .map((name) => `<button data-move="${role}/${name}">${name}</button>`)
          .join(""),
    )
    .join("");
}
function draw(now = performance.now()) {
  for (const host of stage.cast) host.pose(now);
  stage.frame($("#shot").value, size[0] / size[1]);
  renderer.render(stage.scene, stage.cam);
}
(function loop(now) {
  requestAnimationFrame(loop);
  if (stage && !frozen) draw(now);
})();

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function react(role, name) {
  for (const host of stage.cast)
    if (host.role === role) host.react(name, performance.now());
  await wait(reactions[role][name].ms + 350);
}
function sound() {
  if (!audio) {
    audio = new AudioContext();
    mix = audio.createMediaStreamDestination();
  }
  return audio.resume();
}
async function say(role, text) {
  await sound();
  const voice = hostVoices[role];
  const buffer = await audio.decodeAudioData(await voiceData(text, voice));
  const source = audio.createBufferSource(),
    gain = audio.createGain();
  source.buffer = buffer;
  source.playbackRate.value = voice.rate;
  gain.gain.value = voice.gain;
  source.connect(gain);
  gain.connect(audio.destination);
  gain.connect(mix);
  const open = loudness(buffer),
    begin = audio.currentTime;
  for (const host of stage.cast) {
    host.speak(
      host.role === role
        ? () => open((audio.currentTime - begin) * voice.rate)
        : null,
    );
    host.listen(host.role !== role);
  }
  source.start();
  await new Promise((resolve) => (source.onended = resolve));
  for (const host of stage.cast) {
    host.speak(null);
    host.listen(false);
  }
}
async function exchange() {
  const lines = new FormData($("#exchange"));
  for (const { role } of stage.cast)
    if (lines.get(role).trim()) await say(role, lines.get(role));
  await wait(500);
}

const save = {
  png: () => new Promise((resolve) => canvas.toBlob(resolve, "image/png")),
  webp: () =>
    new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.9)),
  async webm() {
    const stream = canvas.captureStream(60);
    // A recorder given a silent track waits for sound that never comes.
    if (act === exchange) {
      await sound();
      for (const track of mix.stream.getAudioTracks()) stream.addTrack(track);
    }
    const recorder = new MediaRecorder(stream, {
      mimeType: "video/webm;codecs=vp9" + (act === exchange ? ",opus" : ""),
      videoBitsPerSecond: 16e6,
    });
    const parts = [];
    recorder.ondataavailable = (e) => parts.push(e.data);
    const done = new Promise((resolve) => (recorder.onstop = resolve));
    // Start from rest, whatever was played last.
    for (const host of stage.cast) host.settle(null, performance.now());
    recorder.start();
    await wait(400);
    await act();
    recorder.stop();
    await done;
    return new Blob(parts, { type: "video/webm" });
  },
  glb: () => bundle(stage.cast),
};
async function download(kind) {
  const status = $('[role="status"]');
  status.textContent = "Exporting…";
  try {
    const url = URL.createObjectURL(await save[kind]());
    const link = document.createElement("a");
    link.href = url;
    link.download = "glhf-" + $("#who").value + "." + kind;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    status.textContent = "Saved " + link.download;
  } catch (e) {
    status.textContent = e.message;
    throw e;
  }
}

$("#who").onchange = $("#size").onchange = build;
$("#moves").onclick = (e) => {
  const move = e.target.dataset.move?.split("/");
  if (!move) return;
  act = () => react(...move);
  act();
};
$("#exchange").onsubmit = (e) => {
  e.preventDefault();
  act = exchange;
  act();
};
for (const button of document.querySelectorAll("[data-save]"))
  button.onclick = () => download(button.dataset.save);
$("[name=anchor]").value =
  "Flag banked. Team A leads one to nothing with two rounds left.";
$("[name=color]").value = "Do they get a receipt for that, Hal?";
build();

// For export.mjs: hold a reaction at one moment instead of running the clock.
window.studio = {
  reactions,
  roles,
  download,
  get stage() {
    return stage;
  },
  resume: () => (frozen = false),
  hold(poses = {}, at = 1400) {
    frozen = true;
    for (const host of stage.cast) {
      const [name, share = 0.5] = poses[host.role] ?? [];
      Object.assign(host, performer(host.model));
      if (name) host.react(name, at);
      const end = at + (name ? share * reactions[host.role][name].ms : 0);
      // Walk up to the moment so hair and hands have settled into it.
      for (let t = at - 500; t < end; t += 16) host.pose(t);
      host.pose(end);
    }
    stage.frame($("#shot").value, size[0] / size[1]);
    renderer.render(stage.scene, stage.cam);
  },
};
