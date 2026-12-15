import {
  ArrowLeft,
  Volume2,
  VolumeX,
  PlugZap,
  Clipboard,
  CircleHelp,
  History,
} from "lucide";
import { BOX_STEPS } from "./board.js";
import {
  agentCode,
  makeEvent,
  playEvent,
  startRun,
  restoreRun,
} from "./run.js";
import { setup } from "./game.js";
import { draw } from "./scene.js";
import { feedback, click, toggle, muted } from "./audio.js";
import { lobby } from "./lobby.js";
import { play } from "./play.js";
import { newCapture, appendCapture } from "./tape.js";
import { openSharedMap } from "./map-library.js";
import { saveTape, openLibrary, replay, shareReplay } from "./replay.js";
import { $, show, toast, icon, modal } from "./ui.js";
import "./strategy.css";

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
    return setup({
      ...JSON.parse(localStorage.config || "{}"),
      level: level(),
    });
  } catch {
    toast("Saved map could not be loaded. Using Dock 01.");
    return setup();
  }
}
const unlocked = () => !!localStorage.win || s.unlocked;
function sound() {
  $("#sound").innerHTML = icon(muted() ? VolumeX : Volume2);
}
sound();
document.addEventListener(
  "click",
  (e) => {
    if (e.target.closest("button:not([data-action]):not(#sound)")) click();
  },
  true,
);
$("#sound").onclick = () => {
  toggle();
  sound();
};
$("#close").onclick = () => modal.close();
$("#help").innerHTML = icon(CircleHelp);
$("#history").innerHTML = icon(History) + "<span>Replays</span>";
$("#history").onclick = () => openLibrary(watch);
$("#help").onclick = () =>
  show(
    "Employee handbook",
    `
<p>Find the yellow parcel and carry it to the green dock. Tap adjacent tiles or use WASD. Drag to orbit, scroll or pinch to zoom, and Shift-drag to pan. Directions stay fixed to the grid.</p>
<p><b>One move, one tile.</b> When your last move is spent, picketers act. Using gear, asking, helping, breaking a crate or hiding ends the round. Swap with X any time. A first delivery earns +1 HP at level 2, and three deliveries earn +1 move at level 3.</p>
<p><b>Patrols.</b> Rookies have 2 HP and see 4 tiles. Lookouts have 3 HP and see 6. Marshals have 5 HP and watch a cone 3 tiles deep. Two consecutive steps in orange or making noise triggers an alarm. Leave a red tile before the round ends to dodge a shove. A hit can drop the parcel.</p>
<p><b>Picketer AI.</b> Rookies forget quickly. Lookouts follow your last visible exit for one patrol phase and Marshals for two. Ask still confuses them. Live AI chooses team orders and improvises lines using game facts. Local patrols take over whenever the models are unavailable. Replays use the recorded actions and voices.</p>
<p><b>Interact.</b> Tap a picketer to use the equipped weapon or a striped crate to break it in one or two hits. Q distracts an adjacent picketer. Rescue a worker in a yellow hat by moving next to them and tapping Help. Rescues are optional. Portal crosses one thin wall into the highlighted exit. It cannot cross gaps or crates.</p>
<p><b>Items.</b> Green repairs up to 2 HP, gold adds 2 moves this round and pink refills ranged ammo. Each preset has two blue boxes. Carry both and use one at a time out of sight for ${BOX_STEPS} hidden steps. Occupied tiles are always blocked.</p>
<p>Delivery has no penalty for combat. Ghost fails on an alarm. Asking, breaking crates and activating either slot make noise. Pacifist forbids Use. Rush leaves six extra rounds. Complete a delivery to unlock Boinger.</p>
<p>Your last 12 runs stay on this browser. Share a replay from any action, or save a custom board in My maps and share it for others to remix. Manage published links under My links.</p><button class="dark" id="ok">Got it</button>`,
  );
modal.addEventListener("click", (e) => {
  if (e.target.id === "ok" || e.target === modal) modal.close();
});
function watch(record, options) {
  if (watching || busy) return;
  watching = true;
  clearTimeout(drain);
  $("#history").disabled = true;
  $("#link").innerHTML =
    icon(ArrowLeft) + (options?.url ? "Back to GLHF" : "Back to game");
  $("#viewer").classList.add("playing");
  replay(
    record,
    () => {
      if (options?.url) leaveShare();
      watching = false;
      $("#history").disabled = $("#link").disabled = false;
      paint();
      pump();
    },
    options,
  );
}
function paint() {
  $("#link").innerHTML =
    icon(PlugZap) +
    (key && !liveSolo
      ? connected
        ? "Agent online"
        : "Agent link"
      : "Connect agent");
  $("#viewer").classList.toggle("playing", s.phase !== "setup");
  if (s.phase === "setup")
    lobby(s, { linked: key, send, change, unlocked: unlocked() });
  else
    play(s, {
      send,
      change,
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
  s = next;
  if (s.phase === "setup") {
    localStorage.config = JSON.stringify(setup(s));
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
// Local playback of accepted events prevents network polling from skipping any step.
function pump() {
  clearTimeout(drain);
  if (watching || !queue.length) return;
  const frame = queue.shift();
  if (frame.actor === "Agent") connected = true;
  update(frame);
  if (queue.length) drain = setTimeout(pump, frame.speech ? 900 : 400);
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
    { config: setup(s), unlocked: unlocked() },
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
    else {
      const next = playEvent(s, makeEvent(s, name, args, "Human"));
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
    `<p>Add this private Streamable HTTP MCP URL to your agent. Anyone with it can play this room for 24 hours.</p>
 <textarea rows="3" readonly>${location.origin}/mcp/${code}</textarea>
 <button id="copy" class="dark">${icon(Clipboard)} Copy MCP URL</button>
 ${s.phase === "setup" ? '<label><input type="checkbox" id="allow" ' + (s.agentSetup ? "checked" : "") + "> Let the agent edit mission setup and build maps</label>" : ""}
 <p>Send your agent this prompt</p><textarea readonly rows="6">Play Good Luck, Have Fun with me. This is a satirical game simulation. Observe and follow my mission brief. If I ask for a custom map and agentSetup is enabled, preview and apply edit_map before launch. Use launch when ready. Submit one action per play using the current revision. Include a short public note describing your objective. Use say for in-character banter. Swap between weapon and utility as needed. Read movesLeft and threats before acting.</textarea>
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
    update(setup({ ...(s.initial ?? s), level: level() }));
  };
};
for (const [type, action] of Object.entries({
  crate: "break",
  picketer: "use",
  worker: "help",
  portal: "use",
})) {
  document.addEventListener(type, (e) => {
    if (watching || s.phase !== "playing" || modal.open) return;
    if (type === "picketer" && s.gear !== s.weapon)
      return toast("Swap to your weapon first.");
    send("play", { action, target: e.detail });
  });
}
document.onkeydown = (e) => {
  if (
    watching ||
    modal.open ||
    s.phase !== "playing" ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    e.repeat
  )
    return;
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
    e: "use",
    b: "box",
    h: "help",
    r: "break",
    x: "swap",
    " ": "wait",
  }[e.key.toLowerCase()];
  if (a) {
    e.preventDefault();
    if (a === "swap") send("play", { action: a });
    else document.querySelector('[data-action="' + a + '"]')?.click();
  }
};
function leaveShare() {
  if (location.pathname === "/") return;
  history.replaceState(null, "", "/");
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
      openSharedMap(record, (board) => {
        leaveShare();
        return change(board);
      });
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
else paint();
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
        update(setup(s.initial ?? s));
      }
    }
  }
  setTimeout(poll, 650);
}
poll();
