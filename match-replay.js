import { replayLog } from "./match-log.js";
import { spokenLine } from "./match-radio.js";
import { music } from "./mixer.js";
import { matchStep } from "./match-pace.js";
import { coatFrames, coatMatch } from "./slime-coat.js";
import { History, Download, Trash2, Play, Link2 } from "lucide";
import { show, icon, toast, safe, modal, $ } from "./ui.js";
import { matchFrames, normalizeMatchTape } from "./match-tape.js";
import { share, openLinks } from "./sharing.js";
import { modes } from "./arenas.js";
import { renderMatch, closeMatch } from "./match-screen.js";
const title = (t) =>
  modes[t.initial.board.mode] + " · " + t.initial.board.title;
const storeName = "matches";
async function storage(method, arg) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("glhf-arena", 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore(storeName, { keyPath: "id" });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(
        storeName,
        method === "getAll" ? "readonly" : "readwrite",
      );
      const op = tx.objectStore(storeName)[method](...(arg ? [arg] : []));
      tx.oncomplete = () => {
        db.close();
        resolve(op.result);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}
export async function remember(tape) {
  try {
    await storage("put", tape);
    const recent = await library();
    for (const t of recent.slice(12)) await storage("delete", t.id);
  } catch {
    toast("Could not save locally. Download a copy to keep it.");
  }
}
const library = async () =>
  (await storage("getAll")).sort((a, b) => b.created.localeCompare(a.created));
export function saveMatch(tape) {
  const link = document.createElement("a");
  link.download =
    "GLHF-" + tape.initial.board.recipe + "-" + tape.id.slice(0, 8) + ".json";
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(tape)], { type: "application/json" }),
  );
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
export function shareMatch(tape, options = {}) {
  share("replay", tape, { title: title(tape), ...options });
}
export async function matchLibrary(watch) {
  const records = await library().catch(() => []);
  const back = () => matchLibrary(watch);
  show(
    "Match replays",
    `<div class="mp-form">
 <p>The last 12 finished matches stay on this browser. New recordings include both team channels, pings and notes.</p>
 <div class="seat-pair"><button id="match-links" class="outline">${icon(Link2)} My links</button><a class="outline" href="/?library=replay">${icon(History)} Solo runs</a></div>
 ${records.map((t, i) => `<div class="invite-line"><button data-watch-match="${i}" style="flex:1;text-align:left;justify-content:start">${icon(Play)}<span>${safe(title(t))}<small>${t.events.length} actions · ${new Date(t.created).toLocaleString()}</small></span></button><button title="Download" data-save-match="${i}">${icon(Download)}</button><button title="Delete" data-delete-match="${i}">${icon(Trash2)}</button></div>`).join("")}
 <label>Load match replay<input type="file" id="load-match" accept=".json,application/json"></label>
 <p id="match-error" role="alert"></p></div>`,
  );
  $("#match-links").onclick = () => openLinks("replay", back);
  for (const [i, t] of records.entries()) {
    $('[data-watch-match="' + i + '"]').onclick = () => {
      modal.close();
      watch(t);
    };
    $('[data-save-match="' + i + '"]').onclick = () => saveMatch(t);
    $('[data-delete-match="' + i + '"]').onclick = async () => {
      if (confirm("Delete this local recording?")) {
        await storage("delete", t.id);
        back();
      }
    };
  }
  $("#load-match").onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      if (file.size > 3000000) throw Error("Use a GLHF match file under 3 MB.");
      const t = normalizeMatchTape(JSON.parse(await file.text()));
      modal.close();
      watch(t);
    } catch {
      $("#match-error").textContent =
        "Choose a GLHF multiplayer recording under 3 MB.";
    }
  };
}
function moments(frames) {
  return frames.flatMap((s, index) => {
    const before = frames[index - 1],
      e = s.lastEvent;
    let label;
    if (!e) label = "Start";
    else if (e.timeout) label = e.seat + " timeout";
    else if (e.action === "dispatch") label = "Dispatch";
    else if (e.action === "handoff") label = "Handoff";
    else if (s.aboard !== before.aboard) label = s.aboard + "/4 aboard";
    else if (s.score.A !== before.score.A || s.score.B !== before.score.B)
      label = s.score.A + " – " + s.score.B;
    else if (e.announcement) label = e.announcement;
    else if (e.note) label = e.note;
    else if (s.phase === "ended") label = "Finish";
    return label ? [{ index, label }] : [];
  });
}
// Show the whole play, then leave a beat after anything but a footstep.
function frameMs(before, frame) {
  const e = frame.lastEvent;
  const { length } = before ? matchStep(before, frame) : { length: 0 };
  return Math.max(
    e?.from ? length : Math.max(750, length + 180),
    e?.note ? Math.min(2900, 900 + e.note.length * 28) : 0,
  );
}

export function watchMatch(tape, exit, { url, step = 0 } = {}) {
  const frames = coatFrames(matchFrames(tape), coatMatch);
  let timer;
  const replay = {
    index: 0,
    total: frames.length - 1,
    speed: 1,
    radioMs: 0,
    boothMs: 0,
    playing: false,
    moments: moments(frames),
    ...replayLog(tape, frames),
    seek(i, id) {
      this.playing = false;
      this.focusSeat = id;
      draw(i);
      delete this.focusSeat;
    },
    // One step forward shows the play itself. Steps back and seeks don't.
    step(by) {
      this.playing = false;
      const next = Math.max(0, Math.min(this.total, this.index + by));
      draw(next, next === this.index + 1);
    },
    toggle() {
      this.playing = !this.playing;
      draw(this.index === this.total ? 0 : this.index);
    },
    rate(speed) {
      this.speed = speed;
      draw(this.index);
    },
  };
  const voiceFrames = new Set(replay.log.filter(spokenLine).map((c) => c.seq));
  const controls = {
    replay,
    download: () => saveMatch(tape),
    share: () => {
      replay.seek(replay.index);
      shareMatch(tape, { step: replay.index, url });
    },
    exit: () => {
      clearTimeout(timer);
      music(false);
      closeMatch();
      exit();
    },
  };
  function draw(i, advance = false) {
    clearTimeout(timer);
    replay.index = Math.max(
      0,
      Math.min(replay.total, Number.isInteger(i) ? i : 0),
    );
    const frame = frames[replay.index];
    replay.finished =
      advance && replay.playing && replay.index === replay.total;
    if (replay.index === replay.total) replay.playing = false;
    replay.animated = advance || replay.playing;
    music(replay.playing);
    renderMatch(frame, controls);
    if (!replay.playing) return;
    // Let the action run under commentary. Hold only the time the hosts
    // still need before the next voice cue. Paused frames show both lines.
    let hold = replay.boothMs;
    for (let j = replay.index + 1; hold > 1200 && j < replay.total; j++) {
      if (voiceFrames.has(j)) break;
      hold = Math.max(1200, hold - frameMs(frames[j - 1], frames[j]));
    }
    timer = setTimeout(
      () => draw(replay.index + 1, true),
      Math.max(
        frameMs(frames[replay.index - 1], frame),
        replay.radioMs + hold,
      ) / replay.speed,
    );
  }
  closeMatch();
  draw(step);
}
