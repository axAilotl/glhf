import { restoreRun, playEvent, makeEvent, describe } from "./run.js";
import { icon, $, safe, toast, show, modal } from "./ui.js";
import { overlay } from "./play.js";
import { draw } from "./scene.js";
import { feedback } from "./audio.js";
import { SkipBack, SkipForward, Play, Pause, Download, Trash2 } from "lucide";
const libraryKey = "glhf-film-2";
function library() {
  return JSON.parse(localStorage.getItem(libraryKey) || "[]");
}
export function newTape(s) {
  return {
    version: 2,
    id: s.runId,
    created: new Date().toISOString(),
    initial: s.initial,
    events: [],
    phase: s.phase,
  };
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
    new Blob([JSON.stringify(tape, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download =
    "GLHF-" + tape.initial.layout + "-" + tape.id.slice(0, 8) + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
// Rebuild from accepted commands, never from positions supplied by a replay file.
export function frames(tape) {
  if (
    tape.version !== 2 ||
    !Array.isArray(tape.events) ||
    tape.events.length > 4096
  )
    throw Error("Unsupported replay.");
  const states = [restoreRun(tape.initial, tape.id)];
  for (const raw of tape.events) {
    const s = states.at(-1);
    const e = makeEvent(
      s,
      raw.action === "say" ? "say" : "play",
      raw,
      raw.actor === "Agent" ? "Agent" : "Human",
    );
    states.push(playEvent(s, e));
  }
  return states;
}
export function openLibrary(watch) {
  const films = library();
  show(
    "Saved replays",
    `<p>Last 12 runs on this browser. Exports include public briefing, captions, dialogue and moves.</p>
 <div class="film-list">${films.map((t, i) => `<div class="row"><button data-film="${i}"><span>${safe(t.initial.layout)} · ${safe(t.initial.bot)}<small>${safe(t.phase)} · ${t.events.length} events · ${new Date(t.created).toLocaleDateString()}</small></span></button><button data-download="${i}" aria-label="Download replay">${icon(Download)}</button><button data-remove="${i}" aria-label="Delete replay">${icon(Trash2)}</button></div>`).join("") || "Your first replay appears when you launch a run."}</div>
 <label class="outline upload">Load replay file <input id="import" type="file" accept=".json,application/json"></label>`,
  );
  for (const [i, tape] of films.entries()) {
    $('[data-film="' + i + '"]').onclick = () => {
      modal.close();
      watch(tape);
    };
    $('[data-download="' + i + '"]').onclick = () => download(tape);
    $('[data-remove="' + i + '"]').onclick = () => {
      localStorage.setItem(
        libraryKey,
        JSON.stringify(films.filter((t) => t.id !== tape.id)),
      );
      openLibrary(watch);
    };
  }
  $("#import").onchange = async (e) => {
    try {
      const file = e.target.files[0];
      if (file.size > 3000000) throw Error();
      const t = JSON.parse(await file.text());
      if (typeof t.id !== "string" || !/^[a-z0-9-]{1,64}$/i.test(t.id))
        throw Error();
      const states = frames(t);
      modal.close();
      watch({
        ...newTape(states[0]),
        events: states.slice(1).map((s) => s.lastEvent),
        phase: states.at(-1).phase,
      });
    } catch {
      show("Invalid replay", "<p>Choose a GLHF v2 replay file under 3 MB.</p>");
    }
  };
}
export function replay(tape, exit) {
  const states = frames(tape);
  let index = 0,
    timer;
  const last = states.length - 1;
  $("aside").innerHTML =
    `<div class="row"><h2>Replay</h2><button id="download" class="outline">${icon(Download)} Export</button></div>
 <h3>${safe(tape.initial.bot)} · ${safe(tape.initial.goal)} · Lv ${states[0].level}</h3>
 <p class="brief">${safe(tape.initial.brief) || "Deliver the parcel."}</p>
 <div class="row"><b id="step-title"></b><small id="progress"></small></div>
 <input type="range" aria-label="Replay position" id="seek" min="0" max="${last}" value="0">
 <div class="row"><button id="rew" class="outline" aria-label="Previous action">${icon(SkipBack)}</button><button id="pause" class="dark"></button><button id="ff" class="outline" aria-label="Next action">${icon(SkipForward)}</button><select id="speed" aria-label="Playback speed"><option value="1500">1×</option><option value="750">2×</option><option value="375">4×</option></select></div>
 <div class="timeline">${states.map((s, i) => `<button data-step="${i}"><small>${i} · Round ${s.lastEvent?.round ?? 1} · ${s.actor ?? "Setup"} · ${s.lastEvent?.action ?? "Start"}${s.lastEvent?.target ? " → " + s.lastEvent.target : ""} · Tile ${s.pos}</small><span>${safe(describe(s))}</span>${s.lastEvent?.note ? "<em>" + safe(s.lastEvent.note) + "</em>" : ""}</button>`).join("")}</div>
 <button id="exit" class="outline">Return to game</button>`;
  function stop() {
    clearTimeout(timer);
    timer = null;
    $("#pause").innerHTML = icon(Play) + "Play";
  }
  function go(i, voice = true) {
    const old = states[index];
    index = i;
    const s = states[i];
    overlay(s, true);
    draw(s);
    if (voice && i) feedback(old, s);
    else feedback(s, { phase: "setup" });
    $("#progress").textContent = i + " / " + last;
    $("#step-title").textContent =
      "HP " +
      s.integrity +
      "/" +
      s.maxHP +
      " · " +
      s.movesLeft +
      (s.movesLeft === 1 ? " move" : " moves") +
      " · " +
      s.gear +
      (s.maxAmmo ? " · " + s.ammo + " ammo" : "");
    $("#seek").value = i;
    $("#rew").disabled = i === 0;
    $("#ff").disabled = i === last;
    $(".timeline [aria-current]")?.removeAttribute("aria-current");
    const b = $('[data-step="' + i + '"]');
    b.setAttribute("aria-current", "true");
    const list = $(".timeline");
    list.scrollTop = b.offsetTop - list.clientHeight / 3;
    if (i >= last) stop();
  }
  function advance() {
    if (index >= last) return stop();
    go(index + 1);
    if (index < last)
      timer = setTimeout(
        advance,
        Math.max(Number($("#speed").value), states[index].speech ? 2500 : 0),
      );
  }
  $("#pause").onclick = () => {
    if (timer) return stop();
    if (index === last) go(0);
    $("#pause").innerHTML = icon(Pause) + "Pause";
    advance();
  };
  $("#seek").oninput = (e) => {
    stop();
    go(+e.target.value, false);
  };
  $("#rew").onclick = () => {
    stop();
    go(index - 1);
  };
  $("#ff").onclick = () => {
    stop();
    go(index + 1);
  };
  document.querySelectorAll("[data-step]").forEach(
    (b) =>
      (b.onclick = () => {
        stop();
        go(+b.dataset.step);
      }),
  );
  $("#exit").onclick = () => {
    stop();
    feedback(states[index], { phase: "setup" });
    exit();
  };
  $("#download").onclick = () => download(tape);
  stop();
  go(0, false);
}
