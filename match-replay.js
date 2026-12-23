import { clipLink } from "./clip-link.js";
import { highlights } from "./highlight-picks.js";
import { replayLog } from "./match-log.js";
import { spokenLine } from "./match-radio.js";
import { music } from "./mixer.js";
import { matchStep } from "./match-pace.js";
import { coatFrames, coatMatch } from "./slime-coat.js";
import { History, Download, Trash2, Play, Link2 } from "lucide";
import { show, icon, toast, safe, modal, $ } from "./ui.js";
import { matchFrames, normalizeMatchTape } from "./match-tape.js";
import { share, openLinks } from "./sharing.js";
import { matchModes as modes } from "./arenas.js";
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
    else if (e.action === "drop") label = "Drop cargo";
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

export function watchMatch(
  tape,
  exit,
  { url, step = 0, reel, position = 0, speed = 1 } = {},
) {
  const clip = reel?.[position].clip;
  const clips = reel ?? highlights(tape).map((clip) => ({ tape, url, clip }));
  // Render the lead-in frame silently, then animate the first captured move.
  const start = clip ? Math.max(0, clip.start - 1) : 0;
  function playClip(index) {
    cancelTimer();
    const record = clips[index];
    watchMatch(record.tape, exit, {
      url: record.url,
      reel: clips,
      position: index,
      speed: replay.speed,
    });
  }
  function full(step) {
    cancelTimer();
    watchMatch(tape, exit, { url, step, speed: replay.speed });
  }
  const frames = coatFrames(matchFrames(tape), coatMatch);
  const { theme } = tape.initial.board;
  let timer;
  function cancelTimer() {
    clearTimeout(timer);
    timer = undefined;
  }
  function autoCut() {
    const done = replay.waitForBooth();
    if (!done) return playClip(position + 1);
    // The voice rate caps at 1.2× even on a 4× reel. Allow the reply to
    // finish, with a timeout in case the browser stalls decoding audio.
    const fallback = setTimeout(() => playClip(position + 1), 20000);
    timer = fallback;
    done.then(() => {
      if (timer === fallback) playClip(position + 1);
    });
  }
  const replay = {
    index: 0,
    start,
    clip,
    count: clips.length,
    position,
    total: clip?.end ?? frames.length - 1,
    speed,
    radioMs: 0,
    boothMs: 0,
    playing: !!clip,
    moments: clip ? [] : moments(frames),
    ...replayLog(tape, frames, clip),
    get before() {
      return frames[this.index - 1];
    },
    seek(i, id) {
      if (clip && (i < start || i > this.total)) return full(i);
      this.playing = false;
      this.focusSeat = id;
      draw(i);
      delete this.focusSeat;
    },
    // One step forward shows the play itself. Steps back and seeks don't.
    step(by) {
      this.playing = false;
      const next = Math.max(start, Math.min(this.total, this.index + by));
      draw(next, next === this.index + 1);
    },
    toggle() {
      this.playing = !this.playing;
      draw(this.playing && this.index === this.total ? start : this.index);
    },
    rate(speed) {
      this.speed = speed;
      draw(this.index);
    },
  };
  const voiceFrames = new Set(replay.log.filter(spokenLine).map((c) => c.seq));
  const controls = {
    replay,
    highlights: () => playClip(0),
    ...(frames[0].seats.every((s) => s.model) && {
      turnReport: async () => {
        replay.seek(replay.index);
        const [{ openTurnReport }, { replayReport }] = await Promise.all([
          import("./effort-ui.js"),
          import("./turn-report.js"),
        ]);
        openTurnReport(replayReport(tape, frames.at(-1)));
      },
    }),
    previousClip: () => playClip(position - 1),
    nextClip: () => playClip((position + 1) % clips.length),
    full: () => full(replay.index),
    download: () => saveMatch(tape),
    share: () => {
      replay.seek(replay.index);
      shareMatch(
        tape,
        clip && url
          ? { url: clipLink(url, clip) }
          : { step: replay.index, url },
      );
    },
    exit: () => {
      cancelTimer();
      music(false, theme);
      closeMatch();
      exit();
    },
  };
  function draw(i, advance = false) {
    cancelTimer();
    replay.index = Math.max(
      start,
      Math.min(replay.total, Number.isInteger(i) ? i : 0),
    );
    const frame = frames[replay.index];
    replay.finished =
      advance && replay.playing && replay.index === replay.total;
    const cut =
      replay.index === replay.total && clip && position + 1 < clips.length;
    if (replay.index === replay.total && !cut) replay.playing = false;
    replay.animated = advance || replay.playing;
    music(replay.playing, theme);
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
      cut ? autoCut : () => draw(replay.index + 1, true),
      Math.max(
        clip && replay.index === start
          ? 650
          : frameMs(frames[replay.index - 1], frame),
        replay.radioMs + hold,
        cut ? 1900 : 0,
      ) / replay.speed,
    );
  }
  closeMatch();
  draw(clip ? start : step);
}
