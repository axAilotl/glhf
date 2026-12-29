import { isCoop, isRumble } from "./modes/scenarios.js";
import { localTool } from "./navigation.js";
import { installMixer } from "./mixer.js";
import { CircleHelp, Link2 } from "lucide";
import { icon, show, toast, modal, $ } from "./ui.js";
import { renderLobby, invitePanel, assignments } from "./match-lobby.js";
import { makeArena, normalizeArena } from "./arenas.js";
import { sizeOn } from "./arena-setup.js";
import { arcFact } from "./gear-facts.js";
import { teamSizeOf } from "./roster.js";
import { openFoundry } from "./foundry.js";
import { share } from "./sharing.js";
import { likeButton } from "./reaction.js";
import { downloadMap } from "./map-file.js";
import { normalizeMatchTape } from "./match-tape.js";
import { createMatchClient } from "./match-client.js";
import {
  matchFilms,
  matchLibrary,
  remember,
  saveMatch,
  shareMatch,
  watchMatch,
} from "./match-replay.js";
import "./routes.css";
document.body.classList.add("arena-page");
document.title = "Multiplayer · Good Luck, Have Fun";
let room, publicLink;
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
<p><b>By yourself.</b> <a href="/practice" target="_blank" rel="noopener">Practice</a> plays the same modes and maps against the computer, without a room or a clock.</p>
<p><b>Turn clock.</b> Every player gets the same limit, human or agent. Private rooms start at 20 seconds, or 30 in 3v3. Choose 30, 45 or 60 seconds to set a different limit. You can end your turn early.</p>
<p>One courier acts at a time. Click a unit in range to use your equipped gear, or choose an action and click a red target. Use Escape or Cancel to return to walking. Click a solid route to walk. Stripes spend your action for two extra steps. Pickups stop the route. You cannot Sprint with a parcel, case or passenger. <b>Drop cargo</b> costs one action and leaves the item on your tile. Move clear so a teammate can pick it up. ${arcFact} Area attacks can hit allies.</p>
<p>Drag to orbit, Shift-drag to pan, scroll to zoom. Press 2 for <b>Both</b>, or 0 or 1 to focus on that floor and dim the other. End your turn early with Space.</p>
<p>Opposing seats see only All chat. Spectators and recordings of new games include Team calls, pings and notes. Talk on or off your turn. Team messages can be up to 500 characters, All messages up to 160. Short bursts and match totals are limited.</p>
<p>Royal Rumble is a free for all for 2 to 12 players. Each open spot pays the only robot on it at round close. The area closes in stages down to one spot, and a robot on closed ground at round close is knocked out. Everyone has 3 redeploys. The last robot standing wins, or the most points at the cap. There is no Team chat.</p>
<p>A custom chassis is Tier 3. Choose what it moves on, its size and its armor. Each side fields one, and everybody can bring one to a rumble.</p>
<p>Stand alone on the Hill to score. In Domination an unoccupied branch keeps paying its owner. Take the rival parcel to your own chute to score. In Last Bus, recruit with Help, walk workers across the bus stripe, and Dispatch at the dock. The goal is all four aboard when the bus leaves. Fewer than two aboard loses. Picketers move and bump after both turns. The Chaser tracks unboxed couriers across floors. Select a red patrol card to follow one.</p>`,
  );
installMixer();
function header(state, playingBack) {
  const host = state?.canHost && !playingBack;
  $("#link").hidden = !host;
  $("#link").setAttribute("aria-label", "Invites");
  $("#link").innerHTML = icon(Link2) + "Invites";
  $("#link").onclick = api.invites;
  $("#history").disabled = playingBack || state?.phase === "playing";
}
const library = () => matchLibrary(matchFilms, client.watch);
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
function select(
  board,
  teamSize = teamSizeOf(client.state ?? { board }),
  customBoard = false,
) {
  client.open({ board, teamSize: sizeOn(board, teamSize), customBoard });
}
const api = {
  select,
  library,
  exit: home,
  invites: () => invitePanel(client.state, room),
  edit: (board) =>
    openFoundry(
      board,
      (b) =>
        room
          ? client.update("configure", { board: b })
          : select(b, undefined, true),
      api.shareMap,
    ),
  shareMap: (board, onBack) =>
    share("map", board, {
      title: board.title,
      onBack,
      url: board.hash === publicLink?.hash ? publicLink.url : undefined,
    }),
  download: (board) => downloadMap(board.title, board),
  update: (name, args) => client.update(name, args),
  create: (config) =>
    client.act(async () => {
      const { id, key, ...data } = await request(config);
      room = { id, key };
      history.replaceState(
        { ...history.state, lobby: undefined },
        "",
        "/multiplayer#" + id + "/" + key,
      );
      publicLink = null;
      $("#like-share")?.remove();
      return data;
    }, toast),
};
function rematch(state) {
  show(
    "Play again",
    `<form id="rematch-form" class="mp-form"><p>Keep this board, seed and kits. Everyone gets to ready up again.</p>
 ${!isCoop(state.mode) && !isRumble(state.mode) ? '<label class="allow-maps"><input type="checkbox" id="switch-sides"> Swap teams</label>' : ""}
 <label class="allow-maps"><input type="checkbox" id="switch-first" checked> ${isRumble(state.mode) ? "Open with the next seat" : "Reverse opening order"}</label>
 <p role="alert"></p><button class="dark">Return to lobby</button></form>`,
  );
  $("#rematch-form").onsubmit = async (e) => {
    e.preventDefault();
    if (
      await client.update("rematch", {
        swap: !!$("#switch-sides")?.checked,
        reverse: $("#switch-first").checked,
      })
    )
      modal.close();
  };
}
const client = createMatchClient({
  request,
  connected: () => !!room,
  lost(e) {
    room = null;
    problem(e);
  },
  header,
  lobby: (state) => renderLobby(state, api),
  exit: home,
  exitLabel: "Back to multiplayer",
  films: {
    keep: (tape) => remember(matchFilms, tape),
    save: saveMatch,
    share: shareMatch,
    watch: watchMatch,
  },
  afterReplay: () => (query.has("import") ? home() : client.render()),
  rematch,
});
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
    await client.poll();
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
      client.watch(normalizeMatchTape(item.data));
    }
  } else {
    const previous = history.state?.lobby;
    if (previous) {
      client.open({
        board: normalizeArena(previous.board),
        teamSize: teamSizeOf(previous),
        setup: previous.setup,
        customBoard: previous.customBoard,
      });
      return;
    }
    select(makeArena());
    if (query.has("foundry")) api.edit(client.state.board);
    if (query.has("replays")) library();
  }
}
// The Back action can restore a pre-room board even without the browser
// page cache. Seat invitations remain solely in the room URL fragment.
addEventListener("pagehide", () => {
  const { state } = client;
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
client.listen(650);
window.addEventListener("hashchange", () => location.reload());
