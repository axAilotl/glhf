import { keepGameOpen, localTool, returnToPreviousPage } from "./navigation.js";
import { CircleHelp, Link2, Volume2, VolumeX } from "lucide";
import { icon, show, toast, modal, $ } from "./ui.js";
import { renderLobby, invitePanel, assignments } from "./match-lobby.js";
import { makeArena, normalizeArena } from "./arenas.js";
import { openFoundry } from "./foundry.js";
import { share } from "./sharing.js";
import { likeButton } from "./reaction.js";
import { downloadMap } from "./map-file.js";
import { applyFrame, normalizeMatchTape } from "./match-tape.js";
import { renderMatch, closeMatch } from "./match-screen.js";
import {
  matchLibrary,
  remember,
  saveMatch,
  shareMatch,
  watchMatch,
} from "./match-replay.js";
import "./routes.css";
document.body.classList.add("arena-page");
document.title = "Multiplayer · Good Luck, Have Fun";
let room,
  state,
  playingBack = false,
  waiting = false,
  polling = false,
  film,
  publicLink,
  gameAudio;
const query = new URLSearchParams(location.search);
const shared = location.pathname.match(/^\/(map|replay)\/([a-f0-9]{32})\/?$/);
const key = location.hash.match(/^#([a-f0-9]{32})\/([a-f0-9]{32})$/);
const home = () => location.assign("/multiplayer");
localTool("foundry", "#open-foundry");
$("#close").onclick = () => modal.close();
modal.addEventListener("click", (e) => {
  if (e.target === modal) modal.close();
});
$("#help").innerHTML = icon(CircleHelp);
$("#help").onclick = () =>
  show(
    "Multiplayer",
    `<p>Assign each seat to a human or an MCP agent. Send each player their own private invitation. Players choose a name and kit and ready up. A spectator watches the public board.</p>
<p><b>15 seconds per turn.</b> One courier acts at a time. Click a solid route to walk. Stripes spend your action for two extra steps. Pickups stop the route. You cannot Sprint with a flag, parcel or passenger.</p>
<p>Drag to orbit, Shift-drag to pan, scroll to zoom. Use the floor controls for upper routes. End your turn early with Space.</p>
<p>Team chat and pings are private. Everyone can read All chat. Only public lines go into replays. One line and one ping per player each round.</p>
<p>Stand alone on the Hill to score. In Domination an unoccupied branch keeps paying its owner. Take a rival flag to your own chute to score. In Last Bus, recruit with Help, walk workers across the bus stripe, and Dispatch at the dock. Get two aboard before the bus leaves.</p>`,
  );
function soundButton() {
  $("#sound").innerHTML = icon(localStorage.mute === "yes" ? VolumeX : Volume2);
}
soundButton();
$("#sound").onclick = () => {
  localStorage.mute = localStorage.mute === "yes" ? "no" : "yes";
  soundButton();
  if (localStorage.mute === "yes") window.speechSynthesis?.cancel();
};
document.addEventListener("pointerdown", () => {
  if (!gameAudio && window.AudioContext) gameAudio = new AudioContext();
  gameAudio?.resume();
});
function sound(turn) {
  if (!gameAudio || localStorage.mute === "yes") return;
  const tone = gameAudio.createOscillator(),
    gain = gameAudio.createGain(),
    now = gameAudio.currentTime;
  tone.type = "triangle";
  tone.frequency.setValueAtTime(turn ? 350 : 145, now);
  tone.frequency.exponentialRampToValueAtTime(turn ? 710 : 64, now + 0.09);
  gain.gain.setValueAtTime(0.06, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
  tone.connect(gain).connect(gameAudio.destination);
  tone.start();
  tone.stop(now + 0.2);
}
function header() {
  const host = state?.canHost && !playingBack;
  keepGameOpen(playingBack || state?.phase === "playing");
  $("#link").hidden = !host;
  $("#link").setAttribute("aria-label", "Invites");
  $("#link").innerHTML = icon(Link2) + "Invites";
  $("#link").onclick = api.invites;
  $("#history").disabled = playingBack || state?.phase === "playing";
}
function watch(tape, opts) {
  playingBack = true;
  header();
  watchMatch(
    tape,
    () => {
      if (shared && returnToPreviousPage()) return;
      playingBack = false;
      if (shared || query.has("import")) return home();
      render();
    },
    opts,
  );
}
const library = () => matchLibrary((t) => watch(t));
$("#history").onclick = library;
async function request(body) {
  const response = await fetch(
    "/arena" + (room ? "/" + room.id + "/" + room.key : ""),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  const data = await response.json();
  if (!response.ok && response.status !== 409)
    throw Error(data.error || "Room unavailable.");
  return data;
}
function select(board, duel = false) {
  state = { board, duel };
  render();
}
const api = {
  select,
  library,
  exit: home,
  invites: () => invitePanel(state, room),
  edit: (board) =>
    openFoundry(
      board,
      (b) => (room ? update("configure", { board: b }) : select(b)),
      api.shareMap,
    ),
  shareMap: (board, onBack) =>
    share("map", board, {
      title: board.title,
      onBack,
      url: board.hash === publicLink?.hash ? publicLink.url : undefined,
    }),
  download: (board) => downloadMap(board.title, board),
  update,
  create: async (config) => {
    if (waiting) return;
    waiting = true;
    try {
      const { id, key, ...data } = await request(config);
      room = { id, key };
      history.replaceState(
        { ...history.state, lobby: undefined },
        "",
        "/multiplayer#" + id + "/" + key,
      );
      publicLink = null;
      $("#like-share")?.remove();
      receive(data);
    } catch (e) {
      toast(e.message);
    } finally {
      waiting = false;
    }
  },
};
function cursor() {
  return state?.revision
    ? {
        revision: state.revision,
        since: state.seq,
        inbox: state.inbox,
        boardHash: state.board.hash,
        runId: state.runId,
      }
    : {};
}
async function update(name, args = {}) {
  if (waiting || playingBack) return false;
  waiting = true;
  try {
    const data = await request({ ...cursor(), ...args, name });
    receive(data);
    if (data.error) throw Error(data.error);
    return true;
  } catch (e) {
    toast(e.message);
    return false;
  } finally {
    waiting = false;
  }
}
function receive(data) {
  if (state?.revision > data.revision || playingBack) return;
  const { changes = [], unchanged, comms = [], ...rest } = data;
  if (unchanged && !comms.length && rest.replayUrl === state?.replayUrl) return;
  const prior = state;
  const frames = [];
  if (prior?.runId && prior.runId === rest.runId) {
    let f = prior;
    for (const { delta, event } of changes) {
      if (event.seq !== f.seq + 1) break;
      f = applyFrame(f, delta, event);
      frames.push(f);
    }
  }
  const oldMessages = prior?.runId === rest.runId ? (prior?.comms ?? []) : [];
  state = {
    ...(unchanged ? prior : {}),
    ...rest,
    comms: [...oldMessages, ...comms].filter(
      (c) => !c.ping || (rest.round ?? prior?.round) - c.round < 2,
    ),
    board: rest.board ?? prior?.board,
  };
  if (!unchanged && rest.deadline)
    state.deadline =
      prior?.serverDeadline === rest.deadline
        ? prior.deadline
        : Date.now() + (rest.deadline - rest.now);
  state.serverDeadline = rest.deadline;
  if (unchanged) state.deadline = prior.deadline;
  if (frames.length || prior?.activeSeat !== state.activeSeat)
    sound(state.activeSeat === state.selfSeat);
  if (prior?.runId !== state.runId) film = null;
  render(frames);
}
async function recording() {
  if (!film) {
    film = request({ name: "replay" })
      .then((raw) => normalizeMatchTape(raw))
      .catch((e) => {
        film = null;
        throw e;
      });
  }
  return film;
}
const useFilm = (fn) => () =>
  recording()
    .then((t) => fn(t))
    .catch((e) => toast(e.message));
function rematch() {
  show(
    "Play again",
    `<form id="rematch-form" class="mp-form"><p>Keep this board, seed and kits. Everyone gets to ready up again.</p>
 ${state.mode !== "escort" ? '<label class="allow-maps"><input type="checkbox" id="switch-sides"> Swap teams</label>' : ""}
 <label class="allow-maps"><input type="checkbox" id="switch-first" checked> Reverse opening order</label>
 <button class="dark">Return to lobby</button></form>`,
  );
  $("#rematch-form").onsubmit = async (e) => {
    e.preventDefault();
    if (
      await update("rematch", {
        swap: !!$("#switch-sides")?.checked,
        reverse: $("#switch-first").checked,
      })
    )
      modal.close();
  };
}
function render(frames = []) {
  header();
  if (!state.phase || state.phase === "lobby") {
    closeMatch();
    return renderLobby(state, api);
  }
  if (state.phase === "ended" && !film) useFilm(remember)();
  renderMatch(state, {
    exit: home,
    frames,
    play: (a) => update("play", a),
    say: (a) => update("say", a),
    watch: useFilm(watch),
    download: useFilm(saveMatch),
    share: useFilm(shareMatch),
    rematch: state.canHost ? rematch : null,
  });
}
async function poll() {
  if (!room || waiting || polling || playingBack || document.hidden) return;
  polling = true;
  const before = state;
  try {
    const data = await request({ ...cursor(), name: "observe" });
    if (!waiting && before === state && room) receive(data);
  } catch (e) {
    if (!state || /expired|invitation/.test(e.message)) {
      room = null;
      problem(e);
    }
  } finally {
    polling = false;
  }
}
function problem(e) {
  $("main").innerHTML = "";
  show(
    "Could not open this game",
    '<p id="open-error"></p><a class="outline" href="/multiplayer">Back to multiplayer</a>',
  );
  $("#open-error").textContent = e.message;
}
async function start() {
  if (key && !shared) {
    room = { id: key[1], key: key[2] };
    await poll();
  } else if (shared || query.has("import")) {
    let item;
    if (shared) {
      const res = await fetch(
        "/api/share" + location.pathname.replace(/\/$/, ""),
      );
      if (!res.ok) throw Error("This shared link is unavailable.");
      item = await res.json();
      $("#sound").before(likeButton());
    } else {
      item = JSON.parse(sessionStorage.glhfArenaImport);
      delete sessionStorage.glhfArenaImport;
    }
    if (item.kind === "map") {
      const board = normalizeArena(item.data);
      if (shared) publicLink = { url: location.href, hash: board.hash };
      select(board);
      if (!shared) api.edit(board);
    } else
      watch(normalizeMatchTape(item.data), {
        url: shared ? location.href : null,
        step: Number(query.get("at")),
      });
  } else {
    const previous = history.state?.lobby;
    if (previous) {
      state = {
        board: normalizeArena(previous.board),
        duel: previous.duel,
        setup: previous.setup,
      };
      render();
      return;
    }
    select(makeArena());
    if (query.has("foundry")) api.edit(state.board);
    if (query.has("replays")) library();
  }
}
// The Back action can restore a pre-room board even without the browser
// page cache. Seat invitations remain solely in the room URL fragment.
addEventListener("pagehide", () => {
  if (!room && !shared && state?.board && !state.phase && $("#create-arena")) {
    const lobby = {
      board: state.board,
      duel: state.duel,
      setup: assignments(state.board),
    };
    history.replaceState({ ...history.state, lobby }, "");
  }
});
start().catch(problem);
setInterval(poll, 650);
document.addEventListener("visibilitychange", poll);
window.addEventListener("hashchange", () => location.reload());
