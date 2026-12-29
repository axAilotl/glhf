import { recordedName, actorLabel, namedBark } from "./agent-name.js";
import { likeButton } from "./reaction.js";
import { buildText } from "./bot-builder.js";
import { chassisLabel, isCustom } from "./drives.js";
import { soloRun } from "./result-title.js";
import { describe } from "./run.js";
import { frames, normalizeTape } from "./tape.js";
import { icon, $, safe, toast, show, modal } from "./ui.js";
import { openLinks, share } from "./sharing.js";
import { overlay } from "./play.js";
import { coatFrames, coatSolo } from "./slime-coat.js";
import { caption, draw, thumbs } from "./scene.js";
import { music } from "./mixer.js";
import { dialogue, feedback, cancelSpeech } from "./audio.js";
import { tiers } from "./patrol.js";
import { orderLabels } from "./director.js";
import {
  ArrowLeft,
  Download,
  FileUp,
  Film,
  Globe,
  Link2,
  MessageCircle,
  Pause,
  Play,
  Share2,
  SkipBack,
  SkipForward,
  Trash2,
} from "lucide";
import "./replay.css";

const libraryKey = "glhf-film-2";
const titles = { won: "Delivered", lost: "Failed", playing: "Partial run" };
const defaultTitle = (tape) => soloRun(tape.initial, recordedName(tape));
const isMoment = (s) => !!(s.speech || s.lastEvent?.note || namedBark(s));

function library() {
  return JSON.parse(localStorage.getItem(libraryKey) || "[]");
}
export function saveTape(tape) {
  const records = [tape, ...library().filter((r) => r.id !== tape.id)].slice(
    0,
    12,
  );
  try {
    localStorage.setItem(libraryKey, JSON.stringify(records));
  } catch {
    toast("Browser storage full. Download this replay to keep it.");
  }
}
function download(tape) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(tape)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download =
    "GLHF-" + tape.initial.layout + "-" + tape.id.slice(0, 8) + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function film(tape, i) {
  const { initial, phase, created, events } = tape;
  const quote =
    events.find((e) => e.director?.line)?.director.line ??
    events.find((e) => e.text)?.text;
  const date = new Date(created).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const poster = thumbs[chassisLabel(initial.bot)];
  return `<div class="film-row">
    <button data-film="${i}">
      <img src="${poster}" alt="">
      <span><b>${safe(defaultTitle(tape))}</b>
      <small>${safe(initial.goal)} · ${titles[phase]} · ${events.length} events</small>
      <span class="film-caption">${quote ? "“" + safe(quote) + "”" : safe(date)}</span></span>
    </button>
    <div class="film-actions">
      <button data-share-film="${i}" aria-label="Share replay" title="Share replay">${icon(Share2)} Share</button>
      <button data-download="${i}" aria-label="Download replay" title="Download replay">${icon(Download)}</button>
      <button data-remove="${i}" aria-label="Delete replay" title="Delete replay">${icon(Trash2)}</button>
    </div>
  </div>`;
}
export function shareReplay(tape, onBack) {
  share("replay", tape, { title: defaultTitle(tape), onBack });
}
export function openLibrary(watch) {
  const films = library();
  const back = () => openLibrary(watch);
  show(
    "Saved replays",
    `<div class="row"><small>This browser · ${films.length} / 12</small>
      <button id="replay-links" class="textbtn">${icon(Link2)} My links</button></div>
    <a href="/multiplayer?replays" class="textbtn browse-replays" target="_blank" rel="noopener">${icon(Globe)} Multiplayer replays</a>
    <a href="/community?kind=replay" class="textbtn browse-replays" target="_blank" rel="noopener">${icon(Globe)} Browse community replays</a>
    <div class="film-list">${
      films.map(film).join("") ||
      "<p>Start a mission to record your first replay, or open a replay file below.</p>"
    }</div>
    <label class="outline import-film">${icon(FileUp)} Load replay file<input id="import" type="file" accept=".json,application/json"></label>`,
  );
  $("#replay-links").onclick = () => openLinks("replay", back);
  for (const [i, tape] of films.entries()) {
    $('[data-film="' + i + '"]').onclick = () => {
      modal.close();
      watch(tape);
    };
    $('[data-share-film="' + i + '"]').onclick = () => shareReplay(tape, back);
    $('[data-download="' + i + '"]').onclick = () => download(tape);
    $('[data-remove="' + i + '"]').onclick = () => {
      show(
        "Delete replay?",
        `<p>Remove <b>${safe(defaultTitle(tape))}</b> from this browser? Shared links will still work.</p>
      <div class="row"><button class="outline" id="keep-film">Cancel</button><button class="dark" id="delete-film">Delete replay</button></div>`,
      );
      $("#keep-film").onclick = back;
      $("#delete-film").onclick = () => {
        localStorage.setItem(
          libraryKey,
          JSON.stringify(library().filter((t) => t.id !== tape.id)),
        );
        back();
      };
    };
  }
  $("#import").onchange = async (e) => {
    try {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 3000000) throw Error();
      const raw = JSON.parse(await file.text());
      if (raw?.version === 4) {
        sessionStorage.glhfArenaImport = JSON.stringify({
          kind: "replay",
          data: raw,
        });
        location.href = "/multiplayer?import";
        return;
      }
      const tape = normalizeTape(raw);
      if (!modal.open || !e.target.isConnected) return;
      modal.close();
      watch(tape);
    } catch {
      show(
        "Invalid replay",
        '<p>Choose a GLHF replay file under 3 MB.</p><button class="outline" id="back-film">Back to replays</button>',
      );
      $("#back-film").onclick = back;
    }
  };
}

function entry(s, i) {
  const e = s.lastEvent;
  const plan = e?.director;
  const line = namedBark(s);
  const rank = line ? (tiers[dialogue(s)?.tier]?.name ?? "Picketer") : "";
  return `<button data-step="${i}" class="${isMoment(s) ? "moment" : ""}">
    <small>${i} · Round ${e?.round ?? 1} · <b>${safe(actorLabel(s) ?? "Setup")}</b> · ${e?.action ?? "Start"}${e?.sprint ? " · Sprint" : ""}${e?.target ? " → " + e.target : ""} · Tile ${s.pos}</small>
    <span class="${s.speech ? "line" : ""}">${safe(describe(s))}</span>
    ${s.carry && (s.phase !== "playing" || s.impact || e?.action === "use") ? `<small>On the forks · ${s.carry.kind}${s.carry.unit.memory ? " · Last sighting " + s.carry.unit.memory.target : ""}</small>` : ""}
    ${e?.quip ? `<span class="line">“${safe(e.quip)}”</span>` : ""}
    ${e?.note ? "<em>" + safe(e.note) + "</em>" : ""}
    ${plan ? `<small class="director-order">${plan.fallback ? "Local plan" : "Clef"} · ${orderLabels[plan.order]}</small>` : ""}
    ${line ? `<span class="picket-line">${rank} “${safe(line)}”</span>` : ""}
  </button>`;
}

function screen(states, title, shared) {
  const initial = states[0];
  const last = states.length - 1;
  const moments = states.filter(isMoment).length;
  return `
  <section class="replay-info">
    <div class="row"><small>${icon(Film)} ${shared ? "Shared replay" : "Replay"} · ${titles[states[last].phase]}</small>
      <button class="dark" id="share-replay">${icon(Share2)} Share</button></div>
    <h2 id="replay-title">${safe(title)}</h2>
    <small>${states[last].agentName ? safe(states[last].agentName) + " · " : ""}${isCustom(initial.bot) ? `Custom (${buildText(initial.bot)})` : initial.bot} · Lv ${initial.level} · ${initial.goal} · ${initial.weapon} + ${initial.utility}</small>
    ${initial.brief ? `<p class="brief">${safe(initial.brief)}</p>` : ""}
  </section>
  <section class="transport">
    <div class="row"><b id="step-title"></b><small id="progress"></small></div>
    <input type="range" aria-label="Replay position" id="seek" min="0" max="${last}" value="0" ${last ? "" : "disabled"}>
    <div class="playback">
      <button id="rew" class="outline" aria-label="Previous action">${icon(SkipBack)}</button>
      <button id="pause" class="dark" ${last ? "" : "disabled"}></button>
      <button id="ff" class="outline" aria-label="Next action">${icon(SkipForward)}</button>
      <select id="speed" aria-label="Playback speed"><option value="1500">1×</option><option value="750">2×</option><option value="375">4×</option></select>
    </div>
  </section>
  <div class="row replay-filter"><h3>Event log</h3>
    <button id="moments" aria-pressed="false" ${moments ? "" : "disabled"}>${icon(MessageCircle)} Voice &amp; notes · ${moments}</button>
  </div>
  <div class="timeline">${states.map(entry).join("")}</div>
  <div class="row replay-footer">
    <button id="exit" class="outline">${icon(ArrowLeft)} ${shared ? "Close replay" : "Return to game"}</button>
    <button id="download" class="textbtn">${icon(Download)} Export</button>
  </div>`;
}

export function replay(tape, exit, { title, url, step } = {}) {
  const states = coatFrames(frames(tape), coatSolo);
  const last = states.length - 1;
  const { theme } = states[0];
  let index = 0,
    timer,
    cue = false;
  title ||= defaultTitle(tape);
  $("aside").innerHTML = screen(states, title, !!url);
  if (url) $("#share-replay").before(likeButton());
  const list = $(".timeline");
  const rows = list.querySelectorAll("[data-step]");
  const seek = $("#seek"),
    pause = $("#pause"),
    filter = $("#moments");

  function stop() {
    music(false, theme);
    clearTimeout(timer);
    timer = null;
    pause.innerHTML = icon(Play) + "Play";
  }
  function center() {
    const b = rows[index];
    if (b.offsetHeight)
      list.scrollTop = b.offsetTop + (b.offsetHeight - list.clientHeight) / 2;
  }
  function go(i, voice = true, automatic = false) {
    const old = states[index],
      s = states[i];
    rows[index].removeAttribute("aria-current");
    index = i;
    overlay(s, true);
    draw(s, automatic ? 1500 / Number($("#speed").value) : 1);
    const line = dialogue(s);
    cue = !!line && !voice;
    // A seek resets the audio queue. A shared quotation waits for Play.
    if (!automatic) feedback(old, { phase: "setup" });
    if (voice && i) feedback(old, s);
    else if (cue) caption(line, true);
    $("#progress").textContent = i + " / " + last;
    $("#step-title").textContent =
      `HP ${s.integrity}/${s.maxHP} · ${s.movesLeft} ${s.movesLeft === 1 ? "move" : "moves"}${s.actionsLeft == null ? "" : " · " + s.actionsLeft + (s.actionsLeft === 1 ? " action" : " actions")} · ${s.gear}` +
      (s.maxAmmo ? " · " + s.ammo + " ammo" : "");
    seek.value = i;
    $("#rew").disabled = i === 0;
    $("#ff").disabled = i === last;
    rows[i].setAttribute("aria-current", "step");
    center();
    if (i === last) stop();
  }
  function schedule() {
    if (index === last) return stop();
    music(true, theme);
    const line = dialogue(states[index])?.text;
    const delay = Math.max(
      Number($("#speed").value),
      line ? Math.max(2500, line.length * 60) : 0,
    );
    timer = setTimeout(advance, delay);
  }
  function advance() {
    if (index === last) return stop();
    go(index + 1, true, true);
    schedule();
  }
  pause.onclick = () => {
    if (timer) {
      cancelSpeech();
      return stop();
    }
    music(true, theme);
    if (cue) {
      cue = false;
      feedback(states[index], states[index]);
      if (index === last) return stop();
      schedule();
    } else {
      if (index === last) go(0, false);
      advance();
    }
    if (timer) pause.innerHTML = icon(Pause) + "Pause";
  };
  seek.oninput = () => {
    stop();
    go(Number(seek.value), false);
  };
  $("#rew").onclick = () => {
    stop();
    go(index - 1);
  };
  $("#ff").onclick = () => {
    stop();
    go(index + 1);
  };
  list.onclick = (e) => {
    const row = e.target.closest("[data-step]");
    if (row) {
      stop();
      go(Number(row.dataset.step));
    }
  };
  filter.onclick = () => {
    const onlyMoments = list.classList.toggle("moments");
    filter.setAttribute("aria-pressed", String(onlyMoments));
    if (onlyMoments) list.scrollTop = 0;
    center();
  };
  $("#exit").onclick = () => {
    stop();
    feedback(states[index], { phase: "setup" });
    exit();
  };
  $("#share-replay").onclick = () => {
    stop();
    share("replay", tape, { title, url, step: index });
  };
  $("#download").onclick = () => download(tape);
  stop();
  go(Number.isInteger(step) ? Math.min(last, Math.max(0, step)) : 0, false);
}
