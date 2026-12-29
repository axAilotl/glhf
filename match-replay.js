import { clipLink } from "./clip-link.js";
import { highlights, playOfMatch, rankedPlays } from "./highlight-picks.js";
import { replayLog } from "./match-log.js";
import { music } from "./mixer.js";
import { matchStep } from "./match-pace.js";
import { replayCards } from "./replay-cards.js";
import { replayClock } from "./replay-clock.js";
import { replayMoments } from "./replay-moments.js";
import { directReplay, pace } from "./replay-plan.js";
import { traceFrames } from "./battle-marks.js";
import { History, Download, Trash2, Play, Link2 } from "lucide";
import { show, icon, toast, safe, modal, $ } from "./ui.js";
import { matchFrames, normalizeMatchTape } from "./match-tape.js";
import { spokenLine } from "./match-view.js";
import { voiceRate } from "./speech-time.js";
import { localStore } from "./local-store.js";
import { share, openLinks } from "./sharing.js";
import { matchModes as modes } from "./arenas.js";
import { renderMatch, closeMatch } from "./match-screen.js";
const title = (t) =>
  modes[t.initial.board.mode] + " · " + t.initial.board.title;
// The lists of finished matches in this browser. Practice has its own, so it
// never pushes out a real match, and nothing there can be shared.
export const matchFilms = {
  title: "Match replays",
  about:
    "The last 12 finished matches stay on this browser. New recordings include both team channels, pings and notes.",
  links: true,
  storage: localStore("glhf-arena"),
};
export const practiceFilms = {
  title: "Practice matches",
  about:
    "The last 12 finished practice matches stay on this browser. Download one to keep it.",
  links: false,
  storage: localStore("glhf-practice"),
};
export async function remember({ storage }, tape) {
  try {
    await storage("put", tape);
    const recent = await library(storage);
    for (const t of recent.slice(12)) await storage("delete", t.id);
  } catch {
    toast("Could not save locally. Download a copy to keep it.");
  }
}
const library = async (storage) =>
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
export async function matchLibrary(films, watch) {
  const { storage } = films;
  const records = await library(storage).catch(() => []);
  const back = () => matchLibrary(films, watch);
  show(
    films.title,
    `<div class="mp-form">
 <p>${films.about}</p>
 ${films.links ? `<div class="seat-pair"><button id="match-links" class="outline">${icon(Link2)} My links</button><a class="outline" href="/?library=replay">${icon(History)} Solo runs</a></div>` : ""}
 ${records.map((t, i) => `<div class="invite-line"><button data-watch-match="${i}" style="flex:1;text-align:left;justify-content:start">${icon(Play)}<span>${safe(title(t))}<small>${t.events.length} actions · ${new Date(t.created).toLocaleString()}</small></span></button><button title="Download" data-save-match="${i}">${icon(Download)}</button><button title="Delete" data-delete-match="${i}">${icon(Trash2)}</button></div>`).join("")}
 <label>Load match replay<input type="file" id="load-match" accept=".json,application/json"></label>
 <p id="match-error" role="alert"></p></div>`,
  );
  if (films.links) $("#match-links").onclick = () => openLinks("replay", back);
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
// Show the whole play, then leave a beat after anything but a footstep.
function frameMs(before, frame) {
  const e = frame.lastEvent;
  const { length } = before ? matchStep(before, frame) : { length: 0 };
  return Math.max(
    e?.from ? length : Math.max(750, length + 180),
    e?.note ? Math.min(2900, 900 + e.note.length * 28) : 0,
  );
}

// Broadcast is the way to watch. Every turn is there for study.
const viewKey = "glhf-replay-view";
function savedView() {
  try {
    return localStorage.getItem(viewKey) === "every" ? "every" : "broadcast";
  } catch {
    return "broadcast";
  }
}
function saveView(view) {
  try {
    localStorage.setItem(viewKey, view);
  } catch {
    // Private browsing may refuse. The choice still holds for this recording.
  }
}
const minutes = (ms) =>
  Math.floor(ms / 60000) +
  ":" +
  String(Math.floor(ms / 1000) % 60).padStart(2, "0");

export function watchMatch(
  tape,
  exit,
  {
    url,
    step = 0,
    reel,
    position = 0,
    speed = 1,
    view = savedView(),
    shareable = true,
  } = {},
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
      view: replay.view,
      shareable,
    });
  }
  function full(step) {
    cancelTimer();
    watchMatch(tape, exit, {
      url,
      step,
      speed: replay.speed,
      view: replay.view,
      shareable,
    });
  }
  const frames = traceFrames(matchFrames(tape));
  const { theme } = tape.initial.board;
  const jumps = clip ? [] : replayMoments(frames);
  let timer, plan, clock, stay, cards;
  // Whether this viewer has watched to the result.
  let seen = false;
  function cancelTimer() {
    clearTimeout(timer);
    timer = undefined;
  }
  // Go on once a voice is done, or at the latest after `ms`, in case the
  // browser stalls decoding audio.
  function after(voice, ms, next) {
    if (!voice) return next();
    const fallback = (timer = setTimeout(next, ms));
    voice.then(() => {
      if (timer !== fallback) return;
      cancelTimer();
      next();
    });
  }
  // The voice rate caps at 1.2× even on a 4× reel. Allow the reply to finish.
  const heardOut = (next) => after(replay.waitForBooth(), 20000, next);
  const autoCut = () => heardOut(() => playClip(position + 1));
  const plays = rankedPlays(tape);
  const replay = {
    frames,
    index: 0,
    start,
    clip,
    count: clips.length,
    position,
    total: clip?.end ?? frames.length - 1,
    speed,
    view,
    radioMs: 0,
    boothMs: 0,
    // The last play counts as playing until all of it has been seen. Only then
    // is the replay `finished`. Paused in between, it is `held` there.
    playing: !!clip,
    finished: false,
    held: false,
    // While the best play of the match is shown a second time.
    again: false,
    // The list beside a broadcast must not give the result away.
    get moments() {
      const told = seen || this.view === "every";
      return jumps.map(({ index, label, blind }) => ({
        index,
        label: told ? label : blind,
      }));
    },
    ...replayLog(tape, frames, clip),
    get before() {
      return frames[this.index - 1];
    },
    // This frame's part of the plan. Nothing in Every turn.
    get cue() {
      return plan?.entries[this.index];
    },
    // Fast or slow motion belongs to playing. A single step has its own pace.
    get moving() {
      return this.playing || this.finished ? this.cue : undefined;
    },
    get hurry() {
      return !!this.moving?.hurry;
    },
    // The stretch of this step that runs in slow motion. The second look at the
    // best play has its own.
    get slow() {
      return this.again ? this.cue.replay : this.moving?.slow;
    },
    get tempo() {
      return this.moving ? stay.tempo : this.speed;
    },
    get progress() {
      if (!plan) return this.index + "/" + this.total;
      const { starts, total } = plan;
      const at = this.playing
        ? clock.position(this.index, performance.now())
        : this.finished
          ? total
          : starts[this.index];
      return minutes(at) + " / " + minutes(total);
    },
    // How long the words of the hosts can stay, before a big play or the next of
    // their words takes them down.
    get untilNext() {
      if (!plan) return Infinity;
      const { entries, starts } = plan;
      const next = entries.findIndex(
        ({ size, say, captions }, i) =>
          i > this.index &&
          i <= this.total &&
          (size > 1 || [...say, ...captions].some((c) => c.host)),
      );
      const now = clock.position(this.index, performance.now());
      return next < 0 ? Infinity : (starts[next] - now) / this.speed;
    },
    // The radio says which voices can be heard. Plan again when that changes.
    channels: [],
    // Without a radio there is nobody to wait for.
    waitForBooth() {},
    hears(channels) {
      if (channels.join() === this.channels.join()) return;
      this.channels = channels;
      this.direct();
    },
    direct() {
      const { channels } = this;
      plan =
        this.view === "broadcast"
          ? directReplay(frames, {
              plays,
              log: this.log,
              channels,
              clip,
              speed: this.speed,
              calm: matchMedia("(prefers-reduced-motion: reduce)").matches,
            })
          : undefined;
      clock =
        plan &&
        replayClock(plan, {
          last: this.total,
          speed: this.speed,
          voiced: voiceFrames,
        });
    },
    watchAs(next) {
      this.view = next;
      saveView(next);
      this.direct();
      draw(this.index);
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
      const { index, held } = this;
      const last = index === this.total;
      this.playing = !this.playing;
      if (this.playing) return draw(last && !held ? start : index, held);
      draw(index);
      this.held = last;
    },
    rate(speed) {
      this.speed = speed;
      this.direct();
      draw(this.index);
    },
  };
  const voiceFrames = new Set(replay.log.filter(spokenLine).map((c) => c.seq));
  const controls = {
    replay,
    best: playOfMatch(frames, plays),
    start: () => replay.toggle(),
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
    // Practice records itself as untimed, and stays in this browser.
    ...(shareable &&
      !tape.initial.untimed && {
        share: () => {
          replay.seek(replay.index);
          shareMatch(
            tape,
            clip && url
              ? { url: clipLink(url, clip) }
              : { step: replay.index, url },
          );
        },
      }),
    exit: () => {
      cancelTimer();
      music(false, theme);
      closeMatch();
      exit();
    },
  };
  function draw(i, advance = false) {
    cancelTimer();
    const from = Math.max(
      start,
      Math.min(replay.total, Number.isInteger(i) ? i : 0),
    );
    const now = performance.now();
    const goesOn = plan && advance && replay.playing;
    if (!goesOn) clock?.stop();
    replay.again = replay.held = false;
    const was = replay.index;
    replay.index = goesOn ? clock.through(from, now) : from;
    stay = clock?.stay(from, replay.index, now);
    const frame = frames[replay.index];
    // The board is past a step that is played again. Take it back first.
    controls.frames =
      replay.index > from
        ? frames.slice(from, replay.index + 1)
        : advance && from === was
          ? [replay.before, frame]
          : undefined;
    const last = replay.index === replay.total;
    const cut = last && clip && position + 1 < clips.length;
    // Without a plan the result only waits for the board.
    replay.finished = last && !cut && !plan && replay.playing;
    if (last && !cut && !plan) replay.playing = false;
    replay.animated = advance || replay.playing;
    music(replay.playing, theme);
    show(frame);
    const next = cut ? autoCut : () => draw(replay.index + 1, true);
    if (plan) return perform(from, now, frame, cut, next);
    if (!replay.playing) return;
    // Let the action run under commentary. Hold only the time the hosts
    // still need before the next voice cue. Paused frames show both lines.
    let hold = replay.boothMs;
    for (let j = replay.index + 1; hold > 1200 && j < replay.total; j++) {
      if (voiceFrames.has(j)) break;
      hold = Math.max(1200, hold - frameMs(frames[j - 1], frames[j]));
    }
    timer = setTimeout(
      next,
      Math.max(
        clip && replay.index === start
          ? 650
          : frameMs(frames[replay.index - 1], frame),
        replay.radioMs + hold,
        cut ? 1900 : 0,
      ) / replay.speed,
    );
  }
  // Keep to the plan. Before a big play, hear the last call out.
  function perform(from, began, frame, cut, next) {
    // Drawing may have told the director which voices can be heard.
    if (!clock.counting) stay = clock.stay(from, replay.index, began);
    const ms = Math.max(0, began + stay.ms - performance.now());
    if (!replay.playing) return;
    const wait = replay.cue.gate && !cut;
    // The last play has landed and the hosts have had their say. Now the result
    // may cover the board.
    const finish = () => {
      replay.again = replay.playing = replay.animated = false;
      replay.finished = true;
      controls.frames = undefined;
      music(false, theme);
      show(frame);
    };
    const done = () => {
      if (replay.index === replay.total && !cut) return heardOut(finish);
      after(
        wait && replay.waitForCall(),
        pace.hold / voiceRate(replay.speed),
        () => {
          if (wait) clock.stop();
          next();
        },
      );
    };
    timer = setTimeout(
      replay.cue.replay ? () => lookAgain(frame, done) : done,
      cut ? Math.max(ms, 1900 / replay.speed) : ms,
    );
  }
  // An instant replay runs the step on the board once more.
  function lookAgain(frame, done) {
    const ends = performance.now() + replay.cue.replay.ms / replay.speed;
    replay.again = true;
    controls.frames = [replay.before, frame];
    show(frame);
    timer = setTimeout(done, ends - performance.now());
  }
  function show(frame) {
    seen ||= replay.finished;
    renderMatch(frame, controls);
    cards ??= replayCards(document.querySelector(".board-frame"));
    cards.update(frame, replay.cue, replay);
  }
  closeMatch();
  replay.direct();
  draw(clip ? start : step);
}
