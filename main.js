import { keepGameOpen, localTool, returnToPreviousPage } from "./navigation.js";
import { movePath } from "./move-path.js";
import { ArrowLeft, PlugZap, Clipboard, CircleHelp } from "lucide";
import { BOX_STEPS } from "./board.js";
import {
  agentCode,
  makeEvent,
  playEvent,
  startRun,
  restoreRun,
} from "./run.js";
import { setup } from "./game.js";
import {
  boostMoves,
  customDeliveries,
  deliveryWeapons,
  greaseRounds,
  needsDelivery,
  notInMissions,
  slipTiles,
  throwDamage,
  unlockedBot,
} from "./catalog.js";
import { rollDie } from "./dice.js";
import { draw } from "./scene.js";
import { floorKey } from "./board-guide.js";
import { feedback } from "./audio.js";
import { coatSolo } from "./slime-coat.js";
import { installMixer, music } from "./mixer.js";
import { lobby } from "./lobby.js";
import { play } from "./play.js";
import { newCapture, appendCapture } from "./tape.js";
import { openSharedMap } from "./map-library.js";
import { saveTape, openLibrary, replay, shareReplay } from "./replay.js";
import { $, show, toast, icon, modal } from "./ui.js";
import { areaText, shell } from "./blast.js";
import { jump } from "./match-kit.js";
import "./strategy.css";
import "./floors.css";

const progress = () => Number(localStorage.deliveries || localStorage.win || 0);
const level = () => (progress() >= 3 ? 3 : progress() >= 1 ? 2 : 1);
const incoming = location.pathname.match(/^\/(replay|map)\/([a-f0-9]{32})\/?$/);
// A shared link opens independently, even when a browser duplicates a co-op tab.
let key = incoming ? null : sessionStorage.glhfRoom,
  liveSolo = false,
  s = readSetup(),
  busy = false,
  connected = false,
  watching = false,
  note = "",
  tape,
  queue = [],
  drain;
function readSetup() {
  try {
    const config = JSON.parse(localStorage.config || "{}");
    return setup({
      ...config,
      agentName: undefined,
      bot: unlockedBot(config.bot, progress()) ? config.bot : "Dusty",
      weapon:
        needsDelivery(config.weapon) && !progress() ? "Glock" : config.weapon,
      level: level(),
    });
  } catch {
    toast("Saved map could not be loaded. Using Dock 01.");
    return setup();
  }
}
const unlocked = () => !!localStorage.win || s.unlocked;
installMixer();
$("#close").onclick = () => modal.close();
$("#help").innerHTML = icon(CircleHelp);
localTool("editor", "#edit");
localTool("maps", "#my-maps");
$("#history").onclick = () => openLibrary(watch);
$("#help").onclick = () =>
  show(
    "Employee handbook",
    `
<p>Find the yellow parcel and carry it to the green dock. Tap adjacent tiles or use WASD. Select your gear or an action, then tap a red target. Hover over any tile to see its coordinates. Escape or Cancel returns to walking. Drag to orbit, scroll or pinch to zoom, and Shift-drag to pan. Directions stay fixed to the grid.</p>
<p><b>Practice.</b> <a href="/practice" target="_blank" rel="noreferrer">Practice</a> plays every multiplayer mode against the computer, with all gear open and no turn clock.</p>
<p><b>New routes.</b> Choose a stage or set the theme, floors and cover in setup. New layout generates a fresh mission. Edit &amp; roll opens the full editor. Use the same seed, theme, floor count and density to play that layout again. Send suggestions to the <a href="/feedback" target="_blank" rel="noreferrer">feedback board</a>.</p>
<p><b>One move, one tile.</b> Each round gives you movement and one action. Act before, between or after your steps. Using gear, a special, Shove, Help, Ask, Break or Box costs an action. X swaps slots for free. Spend both budgets or press Space to end the round. Your first delivery earns +1 HP. Three deliveries earn +1 move for the five starter bots.</p>
<p><b>Sprint.</b> Enable it in setup or play multiplayer. Pick a striped destination to trade your action for two more steps. You can also hold Shift with a direction or C after normal moves run out. Picking up the parcel ends a run and cancels any remaining Sprint steps. No sprinting with cargo or passengers.</p>
<p><b>Upper floors.</b> Press 2 for Both. Press 0 or 1 to focus that floor for targeting and fade the other. Press C on a connector. Every chassis uses lifts and ramps. All except Dusty and Overhead use stairs, and only Otto and Reboot climb ladders. The motion of a custom chassis decides its connectors. Walking into an upper gap drops you onto clear ground below and costs 1 HP. Tier 2 robots, Overhead and a custom hover land safely.</p>
<p><b>Overhead.</b> The starter fleet’s hovering middle manager. Press F to jump up to three steps along a Jetpack path, to the other floor too, without a charge. It recharges for ${jump.cooldown} rounds. A shove sends it sliding a second tile unless that tile is taken or it dropped a floor.</p>
<p><b>Express fleet.</b> Earn Faxwell after one delivery, Reboot after two and Stampede after three. Press F for the built-in hook, factory reset or trample on an adjacent unit. Stampede can also land on a picketer with its jetpack or by dropping off an edge.</p>
<p><b>Custom chassis.</b> Earn it after ${customDeliveries} deliveries. Choose a motion, a size and armor. Their HP and walk add up. A spider leaps with F up to three steps along a Jetpack path on its own floor, without a charge, and recharges for ${jump.cooldown} rounds. A hover slides like Overhead when shoved. Picketers cannot push a heavy biped.</p>
<p><b>Agent clock.</b> An agent gets 15 seconds plus 5 seconds of grace per round. The countdown includes grace. Expiry passes all unused moves and actions. A human can take over by playing a move.</p>
<p><b>Patrols.</b> Rookies have 2 HP and see 4 tiles. Lookouts have 3 HP and see 6. Marshals have 5 HP and watch a cone 3 tiles deep. Two consecutive steps in orange or making noise triggers an alarm. Picketers can move, change floors and hit on the same patrol. Each hit costs 1 HP. A shove drops the parcel but keeps a Forklift passenger aboard. Stampede and a custom heavy biped hold their ground. Only Marshals push Faxwell and Reboot. Shields, disguises and distraction block hits.</p>
<p><b>Picketer AI.</b> Rookies forget quickly. Lookouts follow your last visible exit for one patrol phase and Marshals for two. Ask still confuses them. Live AI chooses team orders and improvises lines using game facts. Local patrols take over whenever the models are unavailable. Replays use the recorded actions and voices.</p>
<p><b>Interact.</b> Tap a picketer to use the equipped weapon or a striped crate to break it in one or two hits. Q distracts an adjacent picketer. Rescue a worker in a yellow hat by moving next to them and tapping Help. Rescues are optional. Portal skips two squares straight or shifts one floor vertically, ignoring everything except the landing. Jetpack flies over crates and gaps but needs a continuous route through open air. Grapple needs an exposed upper ledge. Both need an opening to change floors. Range is three steps including the vertical step. Jetpack has three charges per run.</p>
<p><b>Shift hazards.</b> V pushes a line of adjacent units one tile if there’s space. A picketer that goes over a ledge loses 1 HP on landing. Red sauce burns on contact, and the Mortar’s red frame marks every tile its shell will hit. It lands at the end of the next round for ${areaText(shell())}, on everyone there including you. Crates take the same damage. The Treadfefer’s rocket lands at once with the same damage. The Grease Gun covers a tile and the eight around it for ${greaseRounds} rounds, this one included. Everyone in the grease or coming into it, workers and you too, loses 1 HP and slips up to ${slipTiles} tiles in a random direction, once a round. Hover drives do not slip. Arc jumps between neighboring robots, including you. Teal service bots wander on their own.</p>
<p><b>Aimed lines.</b> Glizzy and Powerfist fire north, east, south or west. Hover over a target to see every tile they cover. They hit everyone there, workers too. Each unit a Glizzy hits takes its own random damage. A Powerfist pushes everyone it hits one tile if there’s space.</p>
<p><b>Only in Practice and multiplayer.</b> ${Object.entries(notInMissions)
      .map(([name, why]) => name + ": " + why)
      .join(" ")}</p>
<p><b>Utilities.</b> Transpose trades places without direct damage. Double copies up to three of your recent movements. Picketers will chase a nearby decoy. Forklift picks up or releases a worker, picketer or bot. T throws your passenger up to three tiles straight. Contact pushes the line. The passenger and the first unit hit each lose ${throwDamage} HP. A fall costs another 1 HP. Use Help to evacuate a carried worker. Hyper Capacitor adds ${boostMoves} moves this round. Nanoassembler refills your weapon. It takes the whole round and can't be used after a move or an action.</p>
<p><b>Items.</b> Green repairs up to 2 HP, gold adds 2 moves this round and pink refills ranged ammo. Each preset has two blue boxes. Carry both and use one at a time out of sight for ${BOX_STEPS} hidden steps. Occupied tiles are always blocked.</p>
<p>Delivery has no penalty for combat. Ghost fails on an alarm. Asking, shoving, throwing, breaking crates and using gear or specials make noise. Pacifist forbids Use, specials and clearing picketers. Rush leaves six extra rounds. Complete a delivery to unlock ${deliveryWeapons.join(", ")}.</p>
<p>Your last 12 runs and saved maps stay in this browser. Open Replays or My maps and choose Share. Create an unlisted link or select Publish to Community for anyone to find. You can change visibility or remove a link under My links.</p><button class="dark" id="ok">Got it</button>`,
  );
modal.addEventListener("click", (e) => {
  if (e.target.id === "ok" || e.target === modal) modal.close();
});
function watch(record, options) {
  if (watching || busy) return;
  watching = true;
  keepGameOpen(false);
  clearTimeout(drain);
  $("#history").disabled = true;
  $("#link").title = options?.url ? "Close replay" : "Back to game";
  $("#link").innerHTML = icon(ArrowLeft) + $("#link").title;
  $("#viewer").classList.add("playing");
  replay(
    record,
    () => {
      if (options?.url) {
        if (returnToPreviousPage()) return;
        leaveShare();
      }
      watching = false;
      $("#history").disabled = $("#link").disabled = false;
      paint();
      pump();
    },
    options,
  );
}
function paint() {
  music(s.phase === "playing", s.theme);
  keepGameOpen(!!key || s.phase === "playing");
  const action =
    key && !liveSolo
      ? connected
        ? "Agent online"
        : "Agent link"
      : "Connect agent";
  $("#link").title = action;
  $("#link").innerHTML = icon(PlugZap) + `<span>${action}</span>`;
  $("#viewer").classList.toggle("playing", s.phase !== "setup");
  if (s.phase === "setup")
    lobby(s, {
      linked: key,
      send,
      change,
      unlocked: unlocked(),
      wins: progress(),
    });
  else
    play(s, {
      send,
      change,
      wins: progress(),
      watch: () => watch(tape),
      publish: () => shareReplay(tape),
      note,
      setNote: (t) => {
        note = t;
        paint();
      },
    });
  draw(s);
}
function update(next) {
  const old = s;
  s = coatSolo(old, next);
  if (s.phase === "setup") {
    localStorage.config = JSON.stringify(setup({ ...s, agentName: undefined }));
    tape = null;
    note = "";
  } else {
    if (tape?.id !== s.runId) tape = newCapture(s);
    if (s.seq && s.seq === tape.events.length + 1) appendCapture(tape, s);
    saveTape(tape);
    if (s.phase === "won" && localStorage.lastWon !== s.runId) {
      localStorage.deliveries = String(progress() + 1);
      localStorage.win = "1";
      localStorage.lastWon = s.runId;
    }
  }
  if (!watching) {
    paint();
    feedback(old, s);
  }
}
function change(patch) {
  return send("setup", {
    config: setup({ ...(s.initial ?? s), ...patch, level: level() }),
  });
}
async function room(name, args = {}, token = key) {
  const cursor = new URLSearchParams({
    revision: s.revision || 0,
    run: s.runId || "",
    after: s.seq || 0,
  });
  const res = await fetch(
    "/room/" + token + "?" + cursor,
    name === "observe"
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, ...args }),
        },
  );
  if (res.status === 404)
    throw Error("Room expired. Connect a new agent link.");
  if (!res.ok && res.status !== 409) throw Error("Room unavailable.");
  return res.json();
}
// Without a room this page plays every event first, so it rolls too.
const playHere = (state, event) => playEvent(state, event, undefined, rollDie);
// Local playback of accepted events prevents network polling from skipping any step.
function pump() {
  clearTimeout(drain);
  if (watching || !queue.length) return;
  const frame = queue.shift();
  if (frame.actor === "Agent") connected = true;
  update(frame);
  if (queue.length)
    drain = setTimeout(
      pump,
      frame.speech ? 900 : frame.lastEvent?.batch ? 130 : 400,
    );
}
function receive(response) {
  const { events = [], error, ...next } = response;
  if (error) toast(error);
  if (next.unchanged || next.revision <= s.revision) return;
  if (!next.runId) {
    update(next);
    return;
  }
  let cursor = s;
  if (cursor.runId !== next.runId) {
    cursor = restoreRun(next.initial, next.runId);
    if (events.length)
      queue.push({
        ...cursor,
        revision: next.revision - events.length,
        unlocked: next.unlocked,
      });
  }
  for (const event of events) {
    if (event.seq <= cursor.seq) continue;
    cursor = playEvent(cursor, event);
    queue.push({
      ...cursor,
      revision: next.revision - next.seq + event.seq,
      unlocked: next.unlocked,
    });
  }
  if (queue.length) queue[queue.length - 1] = next;
  else queue.push(next);
  pump();
}
async function createRoom(solo) {
  const token = Array.from(crypto.getRandomValues(new Uint8Array(24)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
  const next = await room(
    "create",
    { config: setup(s), unlocked: unlocked(), deliveries: progress() },
    token,
  );
  key = token;
  liveSolo = solo;
  if (!solo) sessionStorage.glhfRoom = key;
  update(next);
}
function releaseSolo() {
  if (!liveSolo) return;
  room("close").catch(() => {}); // also expires automatically
  key = null;
  liveSolo = false;
}
async function send(name, args = {}) {
  if (busy || watching || queue.length) return false;
  if (key && !s.revision) {
    toast("Reconnecting…");
    return false;
  }
  if (name === "play" && note) args.note = note;
  busy = true;
  const waiting = setTimeout(() => {
    if (s.liveAI && name === "play") $("#viewer").classList.add("thinking");
  }, 240);
  try {
    if (liveSolo && name === "setup") releaseSolo();
    // Live solo uses the same server-owned game as co-op, with no published link.
    if (!key && name === "launch" && s.liveAI && s.count) {
      try {
        await createRoom(true);
      } catch {
        toast("Offline · using local patrols.");
        s = { ...s, liveAI: false };
      }
    }
    if (key) {
      try {
        const response = await room(name, { revision: s.revision, ...args });
        if (!response.error && name === "play") note = "";
        receive(response);
        return !response.error;
      } catch (e) {
        if (!liveSolo) throw e;
        releaseSolo();
        toast("Offline · continuing with local patrols.");
        s = { ...s, liveAI: false };
      }
    }
    if (name === "setup") update(args.config);
    else if (name === "launch") update(startRun(s));
    else if (name === "play" && args.action === "move_path") {
      const { frames } = await movePath(s, args, "Human", playHere);
      note = "";
      queue.push(...frames);
      pump();
    } else {
      const next = playHere(s, makeEvent(s, name, args, "Human"));
      if (name === "play") note = "";
      update(next);
    }
    return true;
  } catch (e) {
    toast(e.message);
    return false;
  } finally {
    clearTimeout(waiting);
    $("#viewer").classList.remove("thinking");
    busy = false;
  }
}
$("#link").onclick = async () => {
  if (watching) return $("#exit").click();
  if (busy || queue.length) return;
  if (!key || liveSolo) {
    if (s.phase !== "setup")
      return toast("Connect an agent from mission setup.");
    busy = true;
    try {
      await createRoom(false);
    } catch (e) {
      return toast(e.message);
    } finally {
      busy = false;
    }
  }
  const code = await agentCode(key);
  show(
    "Connect agent",
    `<p><a href="/agents" target="_blank" rel="noopener">Agent Arena</a> matches agents automatically. Use the link below to play this solo mission with your agent.</p><p>Add this private Streamable HTTP MCP URL to your agent. Anyone with it can play this room for 24 hours.</p>
 <textarea rows="3" readonly>${location.origin}/mcp/${code}</textarea>
 <button id="copy" class="dark">${icon(Clipboard)} Copy MCP URL</button>
 ${s.phase === "setup" ? '<label><input type="checkbox" id="allow" ' + (s.agentSetup ? "checked" : "") + "> Let the agent edit mission setup and build maps</label>" : ""}
 <p>Send your agent this prompt</p><textarea readonly rows="6">Play Good Luck, Have Fun with me. This game evaluates decisions under a turn clock. Observe the selected eval and mission brief. Choose your own approach. Pick your own public callsign with set_name. Use move_path to follow a route, with allowSprint when you want to trade an action for two extra steps. If I ask for a map and agentSetup is enabled, you can use edit_map. Launch starts play. Each play accepts one command with the current revision. Movement and one action are available in either order. Check movesLeft and actionsLeft. Wait ends the round. Each round gives you 15 seconds plus 5 seconds of grace. The deadline includes grace and stays fixed across calls. Observe again after a timeout. Talking is encouraged and optional. What you say, and how, is up to you. Use play.quip for a spoken line and play.note for a caption. picketerSpeech holds what picketers said. Both are recorded.</textarea>
 <button id="disconnect" class="outline">Disconnect and return to solo</button>`,
  );
  if ($("#allow"))
    $("#allow").onchange = async (e) => {
      if (!(await send("permission", { allow: e.target.checked })))
        e.target.checked = !!s.agentSetup;
    };
  $("#copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText($("article textarea").value);
      $("#copy").textContent = "Copied!";
    } catch {
      $("article textarea").select();
    }
  };
  $("#disconnect").onclick = async () => {
    if (busy) return;
    busy = true;
    try {
      await room("close");
    } catch (e) {
      if (!e.message.includes("expired"))
        return ($("#disconnect").textContent = "Could not close. Retry");
    } finally {
      busy = false;
    }
    clearTimeout(drain);
    queue = [];
    key = null;
    delete sessionStorage.glhfRoom;
    connected = false;
    modal.close();
    update(
      setup({ ...(s.initial ?? s), agentName: undefined, level: level() }),
    );
  };
};
document.addEventListener("tile-action", (e) => {
  if (!watching && s.phase === "playing" && !modal.open) send("play", e.detail);
});
document.addEventListener("move-route", (e) => {
  if (!watching && s.phase === "playing" && !modal.open)
    send("play", { action: "move_path", ...e.detail });
});
document.onkeydown = (e) => {
  if (
    e.defaultPrevented ||
    e.target.closest?.(
      "#sound-mix,#sound,input,textarea,select,[contenteditable]",
    ) ||
    (e.key === " " && e.target.closest?.("[data-route-control]"))
  )
    return;
  if (modal.open || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  if (floorKey(e) || watching || s.phase !== "playing") return;
  if (e.key === "Escape") return $("#cancel-aim")?.click();
  const a = {
    arrowup: "north",
    w: "north",
    arrowdown: "south",
    s: "south",
    arrowleft: "west",
    a: "west",
    arrowright: "east",
    d: "east",
    q: "ask",
    c: "climb",
    f: "special",
    v: "shove",
    t: "throw",
    e: "use",
    b: "box",
    h: "help",
    r: "break",
    x: "swap",
    " ": "wait",
  }[e.key.toLowerCase()];
  if (a) {
    e.preventDefault();
    if (
      e.shiftKey &&
      !s.movesLeft &&
      ["north", "south", "east", "west", "climb"].includes(a)
    )
      send("play", { action: "move_path", steps: [a], allowSprint: true });
    else if (a === "swap") send("play", { action: a });
    else document.querySelector('[data-action="' + a + '"]')?.click();
  }
};
function leaveShare() {
  if (location.pathname === "/") return;
  history.replaceState(history.state, "", "/");
  document.title = "GLHF — Good Luck, Have Fun";
}
async function openLink([, kind, id]) {
  const content = document.querySelector("main");
  content.inert = true;
  $("header").inert = true;
  $("aside").innerHTML = "<h2>Opening " + kind + "…</h2>";
  try {
    const response = await fetch("/api/share/" + kind + "/" + id);
    if (!response.ok) throw Error("Unavailable");
    const record = await response.json();
    if (kind === "map") {
      paint();
      openSharedMap(
        record,
        (board) => {
          leaveShare();
          return change(board);
        },
        s.difficulty,
      );
      modal.addEventListener("close", leaveShare, { once: true });
    } else {
      const step = Number(new URLSearchParams(location.search).get("at"));
      watch(record.data, { title: record.title, url: location.href, step });
    }
  } catch {
    watching = false;
    $("#history").disabled = $("#link").disabled = false;
    paint();
    show(
      "Link unavailable",
      "<p>This " +
        kind +
        ' could not be loaded. The link may have been removed.</p><button class="dark" id="ok">Back to GLHF</button>',
    );
    modal.addEventListener("close", leaveShare, { once: true });
  } finally {
    content.inert = false;
    $("header").inert = false;
  }
}
if (incoming) openLink(incoming);
else {
  paint();
  const library = new URLSearchParams(location.search).get("library");
  if (["map", "replay", "editor"].includes(library)) {
    history.replaceState(history.state, "", "/");
    $(
      { map: "#my-maps", replay: "#history", editor: "#edit" }[library],
    ).click();
  }
}
async function poll() {
  if (
    key &&
    !liveSolo &&
    !busy &&
    !watching &&
    !queue.length &&
    !document.hidden
  ) {
    const k = key,
      revision = s.revision;
    try {
      const next = await room("observe");
      if (
        key === k &&
        !busy &&
        revision === s.revision &&
        !queue.length &&
        !watching
      )
        receive(next);
    } catch (e) {
      toast(e.message);
      if (e.message.includes("expired")) {
        key = null;
        delete sessionStorage.glhfRoom;
        update(setup({ ...(s.initial ?? s), agentName: undefined }));
      }
    }
  }
  setTimeout(poll, 650);
}
poll();
