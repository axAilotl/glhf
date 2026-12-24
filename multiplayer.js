import { isSquad, isCoop } from "./modes/scenarios.js";
import { keepGameOpen, localTool } from "./navigation.js";
import { installMixer, music } from "./mixer.js";
import { matchEffects } from "./match-sound.js";
import { traceMatch } from "./battle-marks.js";
import { CircleHelp, Link2 } from "lucide";
import { icon, show, toast, refusal, modal, $ } from "./ui.js";
import { renderLobby, invitePanel, assignments } from "./match-lobby.js";
import { makeArena, normalizeArena } from "./arenas.js";
import { arcFact } from "./gear-facts.js";
import { formatProblem, teamSizeOf } from "./roster.js";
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
  publicLink;
const query = new URLSearchParams(location.search);
const shared = /^\/map\/[a-f0-9]{32}\/?$/.test(location.pathname);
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
    `<p>Play 2v2 or 3v3, a 1v1 duel on compact Packing Slip, or two-player co-op. Choose a recipe, map size, theme and cover. New layout rolls a seed. Enter a seed to play that layout again. 3v3 uses large or grand maps. Assign each seat to a human or an MCP agent. Send each player their own private invitation. Players choose a name and kit and ready up. A spectator watches the public board.</p>
<p><b>Turn clock.</b> Every player gets the same limit, human or agent. Private rooms start at 20 seconds, or 30 in 3v3. Choose 30, 45 or 60 seconds to set a different limit. You can end your turn early.</p>
<p>One courier acts at a time. Click a unit in range to use your equipped gear, or choose an action and click a red target. Use Escape or Cancel to return to walking. Click a solid route to walk. Stripes spend your action for two extra steps. Pickups stop the route. You cannot Sprint with a parcel, case or passenger. <b>Drop cargo</b> costs one action and leaves the item on your tile. Move clear so a teammate can pick it up. ${arcFact} Area attacks can hit allies.</p>
<p>Drag to orbit, Shift-drag to pan, scroll to zoom. Press 2 for <b>Both</b>, or 0 or 1 to focus on that floor and dim the other. End your turn early with Space.</p>
<p>Opposing seats see only All chat. Spectators and recordings of new games include Team calls, pings and notes. Talk on or off your turn. Team messages can be up to 500 characters, All messages up to 160. Short bursts and match totals are limited.</p>
<p>Stand alone on the Hill to score. In Domination an unoccupied branch keeps paying its owner. Take the rival parcel to your own chute to score. In Last Bus, recruit with Help, walk workers across the bus stripe, and Dispatch at the dock. The goal is all four aboard when the bus leaves. Fewer than two aboard loses. Picketers move and bump after both turns. The Chaser tracks unboxed couriers across floors. Select a red patrol card to follow one.</p>`,
  );
installMixer();
function header() {
  const host = state?.canHost && !playingBack;
  if (!playingBack) music(state?.phase === "playing", state?.board?.theme);
  keepGameOpen(!playingBack && state?.phase === "playing");
  $("#link").hidden = !host;
  $("#link").setAttribute("aria-label", "Invites");
  $("#link").innerHTML = icon(Link2) + "Invites";
  $("#link").onclick = api.invites;
  $("#history").disabled = playingBack || state?.phase === "playing";
}
function watch(tape) {
  playingBack = true;
  header();
  watchMatch(tape, () => {
    playingBack = false;
    if (query.has("import")) return home();
    render();
  });
}
const library = () => matchLibrary(watch);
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
// Keep the chosen format across map changes. The lobby explains a 3v3 that
// needs a bigger map. A duel or a co-op map falls back to its own roster.
function select(board, teamSize = teamSizeOf(state), customBoard = false) {
  const keep =
    (teamSize === 3 && !isCoop(board.mode)) || !formatProblem(board, teamSize);
  state = {
    board,
    teamSize: keep ? teamSize : isSquad(board.mode) ? 4 : 2,
    customBoard,
  };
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
      (b) =>
        room ? update("configure", { board: b }) : select(b, undefined, true),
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
    refusal(e.message);
    return false;
  } finally {
    waiting = false;
  }
}
function receive(data) {
  if (state?.revision > data.revision || playingBack) return;
  const { changes = [], unchanged, comms = [], ...rest } = data;
  if (
    unchanged &&
    !comms.length &&
    rest.replayUrl === state?.replayUrl &&
    rest.booth?.length === state?.booth?.length
  )
    return;
  const prior = state;
  const frames = [];
  if (prior?.runId && prior.runId === rest.runId) {
    let f = prior;
    for (const { delta, event } of changes) {
      if (event.seq !== f.seq + 1) break;
      f = traceMatch(f, applyFrame(f, delta, event));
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
  if (!unchanged) state = traceMatch(frames.at(-1) ?? prior, state);
  if (!unchanged && rest.deadline)
    state.deadline =
      prior?.serverDeadline === rest.deadline
        ? prior.deadline
        : Date.now() + (rest.deadline - rest.now);
  state.serverDeadline = rest.deadline;
  if (unchanged) state.deadline = prior.deadline;
  // The board plays each frame with its sound. A gap in the record leaves
  // nothing to show, so only say what changed.
  if (!frames.length && prior?.runId === state.runId && state.seq > prior?.seq)
    matchEffects(prior, state);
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
 ${!isCoop(state.mode) ? '<label class="allow-maps"><input type="checkbox" id="switch-sides"> Swap teams</label>' : ""}
 <label class="allow-maps"><input type="checkbox" id="switch-first" checked> Reverse opening order</label>
 <p role="alert"></p><button class="dark">Return to lobby</button></form>`,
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
  if (state.phase === "ended" && !state.noContest && !film) useFilm(remember)();
  renderMatch(state, {
    exit: home,
    frames,
    play: (a) => update("play", a),
    say: (a) => update("say", a),
    watch: useFilm(watch),
    download: useFilm(saveMatch),
    share: !state.noContest && useFilm(shareMatch),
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
      select(board, undefined, true);
      if (!shared) api.edit(board);
    } else {
      watch(normalizeMatchTape(item.data));
    }
  } else {
    const previous = history.state?.lobby;
    if (previous) {
      state = {
        board: normalizeArena(previous.board),
        teamSize: teamSizeOf(previous),
        setup: previous.setup,
        customBoard: previous.customBoard,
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
      teamSize: state.teamSize,
      setup: assignments(state.board),
      customBoard: state.customBoard,
    };
    history.replaceState({ ...history.state, lobby }, "");
  }
});
start().catch(problem);
setInterval(poll, 650);
document.addEventListener("visibilitychange", poll);
window.addEventListener("hashchange", () => location.reload());
