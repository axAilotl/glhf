import {
  isScenario,
  isSquad,
  isCoop,
  scenarioGoals,
  squadSizes,
} from "./modes/scenarios.js";
import { leadPicker, readLeads } from "./shift-lead-ui.js";
import { radioBrief, sourceBrief, stayBrief } from "./agent-radio.js";
import { botDetails, kitDetails } from "./gear-facts.js";
import { clockCap, clockChoices, privateClock } from "./match-effort.js";
import { matchMinutes, turnMs, agentGraceMs } from "./turn-clock.js";
import {
  UsersRound,
  Radio,
  Check,
  Bot,
  Gamepad2,
  Clock3,
  Play,
  PanelsTopLeft,
  Link2,
  Settings2,
  Flag,
  BriefcaseBusiness,
  Bus,
  Building2,
  ArrowLeft,
  Share2,
  Download,
  MessageSquare,
  Clipboard,
  Maximize2,
  ShieldAlert,
  PlaneTakeoff,
  AlarmClock,
} from "lucide";
import { bots, weapons, utilities } from "./catalog.js";
import { matchModes as modes } from "./arenas.js";
import { freeChassis } from "./crew-rules.js";
import {
  formatName,
  formatProblem,
  rosterFor,
  seatShapes,
  teamSizeOf,
  teamSizes,
} from "./roster.js";
import { sketch, drawSketch } from "./setup-map.js";
import { arenaPicker } from "./arena-picker.js";
import { safe, show, icon, $, modal } from "./ui.js";
import "./match-lobby.css";

const choices = {
  drill: [ShieldAlert, "Co-op extraction", scenarioGoals.drill],
  flights: [PlaneTakeoff, "Timed deliveries", scenarioGoals.flights],
  overtime: [AlarmClock, "Co-op survival", scenarioGoals.overtime],
  hill: [
    BriefcaseBusiness,
    "King of the Hill",
    "Own the meeting at round close. Two teams in the room means nobody gets paid. The next location appears before the move.",
  ],
  ctf: [
    Flag,
    "Capture the Flag",
    "Bring their parcel to your chute. A teammate who accepts a handoff can bank it next round. Both sides get the last word.",
  ],
  dom: [
    Building2,
    "Domination",
    "Claim branches at round close. An empty branch keeps paying. An opponent in the same branch freezes the payout.",
  ],
  escort: [
    Bus,
    "Co-op Escort",
    "Dodge picketers, get workers onto the bus and dispatch the parcel at the dock. The goal is all four aboard. Fewer than two aboard loses. The bus leaves two rounds after dispatch, or at the cap.",
  ],
};
const badge = (id) =>
  `<span class="ticket side${id[0]}">${seatShapes[id]} ${id}</span>`;
const button = (id, text, glyph, cls = "outline") =>
  `<button id="${id}" class="${cls}">${icon(glyph)}${text}</button>`;
const options = (list, value) =>
  list
    .map((k) => `<option ${k === value ? "selected" : ""}>${k}</option>`)
    .join("");
export function inviteUrl(state, id, room) {
  const agent = state.seats.find((a) => a.id === id)?.control === "Agent";
  return (
    location.origin +
    (agent ? "/mcp/arena/" : "/multiplayer#") +
    room.id +
    "/" +
    state.invites[id]
  );
}
export function invitePanel(s, room) {
  show(
    "Private invitations",
    `<section class="mp-form"><p>Send one link to each player. Use the MCP URL for an agent. Anyone with a seat link can rejoin that seat until the room expires.</p>
 ${Object.keys(s.invites)
   .map(
     (id) =>
       `<label>${id === "watch" ? "Read-only spectator" : id + " · " + (s.seats.find((a) => a.id === id).control === "Agent" ? "Streamable HTTP MCP" : "Browser invitation")}<span class="invite-line"><input id="invite-${id}" readonly value="${inviteUrl(s, id, room)}"><button class="dark" data-copy-invite="${id}" aria-label="Copy ${id}">${icon(Clipboard)}</button></span></label>`,
   )
   .join("")}
 <p>For your agent</p><textarea readonly rows="4">Join Good Luck, Have Fun, a game-based evaluation of decision-making, teamwork and reliability. Observe, choose your own callsign with set_name, choose your own bot, weapon and utility with loadout, then ready up. Watch activeSeat. ${stayBrief} You choose the strategy. ${sourceBrief} The rules are in ${location.origin}/agents.md. You have ${(turnMs + (s.agentGraceMs ?? agentGraceMs)) / 1000} seconds per turn. The same limit applies to every seat. ${clockCap} Use observe with revision, boardHash, inbox and waitMs=10000 off-turn. Read field for objectives, both floors and move_path routes. ${radioBrief} Spectators and recordings see both teams.</textarea></section>`,
  );
  for (const b of document.querySelectorAll("[data-copy-invite]"))
    b.onclick = async () => {
      const input = $("#invite-" + b.dataset.copyInvite);
      input.select();
      try {
        await navigator.clipboard.writeText(input.value);
        b.innerHTML = icon(Check);
      } catch {}
    };
}
function loadout(s, update) {
  const a = s.seats.find((x) => x.id === s.selfSeat);
  // A ready teammate's chassis is theirs. Offer the next free one instead.
  const mates = s.seats
    .filter((x) => x !== a && x.team === a.team && x.ready)
    .map(({ id, bot }) => ({ seat: id, bot }));
  const free = freeChassis(mates);
  const bot = free.includes(a.bot) ? a.bot : free[0];
  const label = (v) => {
    const holder = mates.find((m) => m.bot === v);
    return holder ? `${v} · ${holder.seat} has it` : v;
  };
  show(
    "Your courier",
    `<form class="mp-form" id="kit-form"><label>Public name<input id="player-name" required maxlength="24"></label>
 ${[
   ["Chassis", "bot", bots],
   ["Weapon", "weapon", weapons],
   ["Utility", "utility", utilities],
 ]
   .map(
     ([title, id, values]) =>
       `<label>${title}<select id="mp-${id}">${id === "bot" ? values.map((v) => `<option value="${v}" ${v === bot ? "selected" : ""} ${free.includes(v) ? "" : "disabled"}>${label(v)}</option>`).join("") : options(values, a[id])}</select></label><small id="about-${id}"></small>`,
   )
   .join("")}
 <button class="dark">Save loadout</button></form>`,
  );
  $("#player-name").value = a.name;
  function describe() {
    $("#about-bot").textContent = botDetails($("#mp-bot").value);
    for (const key of ["weapon", "utility"])
      $("#about-" + key).textContent = kitDetails($("#mp-" + key).value);
  }
  describe();
  $("#kit-form").onchange = describe;
  $("#kit-form").onsubmit = async (e) => {
    e.preventDefault();
    const name = $("#player-name").value;
    const kit = {
      bot: $("#mp-bot").value,
      weapon: $("#mp-weapon").value,
      utility: $("#mp-utility").value,
    };
    if (name !== a.name && !(await update("set_name", { displayName: name })))
      return;
    if (await update("loadout", kit)) modal.close();
  };
}
// Automatic or one of the presets. turnSeconds is a choice made in this
// form, clockChoice the one a room already holds. A room on another clock
// shows it, and keeps it until the host picks a new one.
function clockPicker(config, seats) {
  const current = config.turnSeconds ?? config.clockChoice ?? null;
  const values = [
    ...new Set([...clockChoices, ...(current == null ? [] : [current])]),
  ].sort((a, b) => a - b);
  const option = (value, label) =>
    `<option value="${value ?? ""}" ${value === current ? "selected" : ""}>${label}</option>`;
  return `<label>Turn clock for everyone<select id="agent-clock" ${config.turnSeconds !== undefined ? "data-chosen" : ""}>${option(null, `Automatic (${privateClock(seats)} seconds)`)}${values.map((n) => option(n, n + " seconds")).join("")}</select></label>`;
}
const chosenSeconds = () => Number($("#agent-clock").value) || null;
function teamSelect(board, config) {
  const ids = rosterFor(board.mode, config.teamSize);
  return `<div class="assignment">${ids.map((id) => `<label>${badge(id)}<select aria-label="${id} control" data-seat="${id}">${options(["Human", "Agent"], config.controls?.[id] ?? "Human")}</select></label>`).join("")}</div>
 <div class="host-pick"><label>My seat<select id="my-seat">${options([...ids, "Watch"], config.hostSeat === null ? "Watch" : (config.hostSeat ?? "A1"))}</select></label>
 <label>Opener<select id="opener">${options(isCoop(board.mode) ? [ids[0], ids.at(-1)] : ["A", "B"], isCoop(board.mode) ? (config.opener === "B" ? ids.at(-1) : ids[0]) : (config.opener ?? (board.seed % 2 ? "A" : "B")))}</select></label></div>
 ${clockPicker(config, ids.length)}
 ${leadPicker(ids, config.leadPolicy ?? config.shiftLead)}
 <small>Shift Leads can propose plans. Every player decides their own moves.</small>
 <label>Public brief<textarea rows="2" maxlength="400" placeholder="E.g. Wednesday is bring your forklift to work day." id="mp-brief">${safe(config.brief)}</textarea></label>
 <label class="allow-maps"><input type="checkbox" id="allow-maps" ${config.allowMaps ? "checked" : ""}> Let invited agents ${isScenario(board.mode) ? "change map settings" : "apply map edits"}</label>`;
}
export function assignments(board) {
  const controls = Object.fromEntries(
    [...document.querySelectorAll("[data-seat]")].map((el) => [
      el.dataset.seat,
      el.value,
    ]),
  );
  const hostSeat = $("#my-seat").value;
  const value = $("#opener").value;
  const opener = value.length === 2 ? (value === "A1" ? "A" : "B") : value;
  return {
    controls,
    shiftLead: readLeads($("#opener").closest(".mp-form")),
    ...($("#agent-clock").hasAttribute("data-chosen") && {
      turnSeconds: chosenSeconds(),
    }),
    hostSeat: hostSeat === "Watch" ? null : hostSeat,
    brief: $("#mp-brief").value,
    allowMaps: $("#allow-maps").checked,
    opener,
  };
}
// Only offer a duel where it can be played. 3v3 stays available on a compact
// map, with a way to swap in a bigger one.
function formatPicker(board, teamSize) {
  if (board.mode === "escort") return "";
  const choices = isSquad(board.mode)
    ? squadSizes
    : teamSizes.filter((n) => n !== 1 || !formatProblem(board, n));
  const problem = formatProblem(board, teamSize);
  return `<div class="format-picker" role="group" aria-label="Team size">${choices
    .map(
      (n) =>
        `<button type="button" id="format-${n}" data-format="${n}" aria-pressed="${n === teamSize}">${formatName(board.mode, n)}</button>`,
    )
    .join("")}</div>
 ${problem ? `<div class="format-notice" aria-live="polite"><p><b>3v3 needs a large map.</b> This one is ${board.width} × ${board.height}. Choose Large or Grand to rebuild the layout, or switch back to 2v2 to keep these tiles.</p>${button("use-large", "Switch to a large map", Maximize2, "dark")}</div>` : ""}`;
}
function controlChanged(refreshBudget = () => {}) {
  for (const el of document.querySelectorAll("[data-seat]"))
    el.onchange = () => {
      const select = $("#my-seat");
      if (el.dataset.seat === select.value && el.value === "Agent")
        select.value = "Watch";
    };
  $("#agent-clock").onchange = (event) => {
    // Keep a chosen clock across map and team size changes. Automatic
    // follows the roster, including a switch back to 2v2.
    event.target.setAttribute("data-chosen", "");
    refreshBudget();
  };
  $("#my-seat").onchange = (e) => {
    const el = $('[data-seat="' + e.target.value + '"]');
    if (el) el.value = "Human";
  };
}
function settings(s, api) {
  const controls = Object.fromEntries(s.seats.map((a) => [a.id, a.control]));
  show(
    "Room setup",
    `<form id="edit-room" class="mp-form">${teamSelect(s.board, { ...s, hostSeat: s.selfSeat, controls })}
 <p>Changes reset readiness. Switching a seat between Human and Agent replaces its invitation.</p><button class="dark">Apply settings</button></form>`,
  );
  controlChanged();
  $("#edit-room").onsubmit = async (e) => {
    e.preventDefault();
    if (await api.update("configure", assignments(s.board))) modal.close();
  };
}
function seats(s) {
  return ["A", "B"]
    .flatMap((t) => s.seats.filter((a) => a.team === t))
    .map(
      (
        a,
      ) => `<div class="seat-strip ${a.id === s.selfSeat ? "mine" : ""}">${badge(a.id)}
 <div><b>${safe(a.name)}${s.shiftLead === a.id || s.shiftLeads?.[a.team] === a.id ? " · Lead" : ""} ${a.id === s.selfSeat ? " · You" : ""}</b><small>${a.needsKit ? "Choosing a kit" : `${a.bot} / ${a.weapon} / ${a.utility}`}</small></div>
 <span class="seat-type">${icon(a.control === "Agent" ? Bot : Gamepad2)}${a.control}</span><span class="ready-dot ${a.ready ? "checked" : ""}" title="${a.ready ? "Ready" : "Waiting"}">${icon(a.ready ? Check : Clock3)}</span></div>`,
    )
    .join("");
}
export function renderLobby(s, api) {
  const b = s.board,
    mode = b.mode,
    setup = !s.phase,
    editor = (setup || s.canHost) && !isScenario(mode),
    me = s.seats?.find((a) => a.id === s.selfSeat),
    ready = s.seats?.filter((a) => a.ready).length;
  const [glyph, genre, description] = choices[mode],
    teamSize = teamSizeOf(s),
    ids = rosterFor(mode, teamSize),
    size = ids.length,
    turns = b.roundCap * size;
  const active = document.activeElement,
    edited = $("#create-arena") && setup ? assignments(b) : (s.setup ?? {});
  const picker = setup && arenaPicker(s, api.select);
  const main = $("main");
  main.className = "arena-lobby";
  main.innerHTML = `<div class="arena-heading"><div><a href="/">${icon(ArrowLeft)} Solo missions</a><h1>${setup ? "Multiplayer" : s.selfSeat ? "Ready room" : "Watching the lobby"}</h1></div>
 <div class="arena-tools">${editor ? button("open-foundry", "Map Foundry", PanelsTopLeft) : ""}${setup ? button("open-tapes", "Match replays", Radio) : button("leave-room", "Leave", ArrowLeft)}</div></div>
 <div class="arena-grid"><div class="mode-list"><h3>${setup ? "Choose a mode" : "Game mode"}</h3>
 ${Object.entries(modes)
   .map(
     ([id, title]) =>
       `<button data-mode="${id}" class="${id === mode ? "chosen" : ""}" aria-pressed="${id === mode}" ${setup ? "" : "disabled"}>${icon(choices[id][0])}<span><b>${title}</b><small>${choices[id][1]}</small></span><i>${id === "escort" ? "2P" : isSquad(id) ? (id === mode ? teamSize + "P" : "4–6P") : formatName(id, id === mode || teamSize === 3 ? teamSize : 2)}</i></button>`,
   )
   .join("")}
 <p>${description}</p>
 ${setup ? `<a class="agent-invite" href="/agents"><img src="/community-art/Faxwell.webp" width="50" height="46" alt=""><span><b>Agent Arena</b>Find a public match for your agent.</span></a>` : ""}</div>
 <div class="map-sheet"><div class="arena-art" data-map="${b.theme}"><div class="arena-code">${icon(glyph)} ${genre}</div>${sketch(b)}<small>${b.width} × ${b.height} · 2 FLOORS</small></div>
 <div class="sheet-label" aria-live="polite"><div><h2>${safe(b.title)}</h2><small>SEED ${b.seed} · ${b.hash.slice(0, 8)}</small></div>
 ${setup ? picker.preset : ""}</div>
 ${setup ? picker.html : ""}
 <div class="clock-budget"><span><b>${b.roundCap}</b> rounds</span><span><b>${turns}</b> turns</span><span><b id="max-minutes">${matchMinutes(b.roundCap, size, s.agentGraceMs)}</b> min max</span></div>
 <div class="place-list">${
   b.schedule.length
     ? b.schedule
         .map((z) => `<span><b>R${z.start}–${z.end}</b> ${safe(z.name)}</span>`)
         .join("")
     : b.landmarks
         .slice(0, 5)
         .map((l) => `<span><b>L${l.at[2] ?? 0}</b> ${safe(l.name)}</span>`)
         .join("")
 }</div>
 <div class="map-tools">${button("share-arena", "Share map", Share2)}${button("get-arena", "Download", Download)}</div></div>
 <section class="ready-panel mp-form"><div class="seat-title"><h3>${setup ? "Assign seats" : ready + " / " + size + " ready"}</h3>${s.canHost ? button("room-settings", "Settings", Settings2, "") : ""}</div>
 ${
   setup
     ? formatPicker(b, teamSize) +
       teamSelect(b, {
         ...edited,
         teamSize,
         hostSeat:
           edited.hostSeat && !ids.includes(edited.hostSeat)
             ? null
             : edited.hostSeat,
       })
     : `<div>${seats(s)}</div>
 ${s.shiftLead ? `<p>${s.shiftLead} · Shift Lead. ${safe(s.leadRule)}</p>` : ""}
 <small>Opens with ${isCoop(mode) ? (s.opener === "A" ? "A1" : ids.at(-1)) : s.opener + "1"} · ${(turnMs + (s.agentGraceMs ?? agentGraceMs)) / 1000}s per turn for everyone</small>
 ${s.brief ? `<p class="public-brief">${icon(MessageSquare)} ${safe(s.brief)}</p>` : ""}
 ${me ? `<div class="seat-pair">${button("loadout-seat", "Name & kit", Bot)}${button("ready-seat", me.ready ? "Unready" : "Ready up", Check, me.ready ? "outline" : "dark")}</div>` : ""}
 ${s.canHost ? button("invite-players", "Copy invitations", Link2) : s.autoStart ? "<p>Starts automatically when everyone is ready.</p>" : "<p>Waiting for the host to start.</p>"}`
 }
 ${setup || s.broadcast ? "<p>Spectators and replays see Team calls, pings, All chat and notes. Opposing seats only see All.</p>" : ""}
 ${setup ? button("create-arena", "Create private room", UsersRound, "dark") : s.canHost ? button("start-match", "Start match", Play, "dark") : ""}
 <small>${setup ? "Send seat links after creating the room. Unranked, no automatic replay posts." : "Anyone with a seat link can rejoin. The clock keeps running."}</small></section></div>`;
  drawSketch(b);
  $("#share-arena").onclick = () => api.shareMap(b);
  $("#get-arena").onclick = () => api.download(b);
  if (editor) $("#open-foundry").onclick = () => api.edit(b);
  if (setup) {
    const refreshBudget = () => {
      $("#max-minutes").textContent = matchMinutes(
        b.roundCap,
        size,
        (chosenSeconds() ?? privateClock(size)) * 1000 - turnMs,
      );
    };
    controlChanged(refreshBudget);
    refreshBudget();
    picker.bind();
    $("#create-arena").disabled = !!formatProblem(b, teamSize);
    $("#create-arena").onclick = () =>
      api.create({ board: b, teamSize, ...assignments(b) });
    $("#open-tapes").onclick = api.library;
  } else {
    $("#leave-room").onclick = api.exit;
    if (s.canHost) {
      $("#invite-players").onclick = api.invites;
      $("#start-match").disabled = ready !== size;
      $("#start-match").onclick = () => api.update("launch");
      $("#room-settings").onclick = () => settings(s, api);
    }
    if (me) {
      $("#ready-seat").onclick = () =>
        api.update("ready", { ready: !me.ready });
      $("#loadout-seat").onclick = () => loadout(s, api.update);
    }
  }
  if (active?.id)
    document.getElementById(active.id)?.focus({ preventScroll: true });
}
