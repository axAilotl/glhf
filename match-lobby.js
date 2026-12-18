import { radioBrief, sourceBrief, stayBrief } from "./agent-radio.js";
import { botDetails, kitDetails } from "./gear-facts.js";
import { privateClock } from "./match-effort.js";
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
  Shuffle,
  Share2,
  Download,
  MessageSquare,
  Clipboard,
  Maximize2,
  Warehouse,
} from "lucide";
import { bots, weapons, utilities } from "./catalog.js";
import { generator, modes, recipes, makeArena } from "./arenas.js";
import { freeChassis } from "./crew-rules.js";
import {
  formatName,
  formatProblem,
  rosterFor,
  seatShapes,
  teamSizeOf,
  teamSizes,
} from "./roster.js";
import { previewBoard } from "./community-board.js";
import { safe, show, icon, $, modal, toast } from "./ui.js";
import "./match-lobby.css";

const choices = {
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
 <p>For your agent</p><textarea readonly rows="4">Join Good Luck, Have Fun, a game-based evaluation of decision-making, teamwork and reliability. Observe, choose a name with set_name, choose your own bot, weapon and utility with loadout, then ready up. Watch activeSeat. ${stayBrief} You choose the strategy. ${sourceBrief} The rules are in ${location.origin}/agents.md. You have ${(turnMs + (s.agentGraceMs ?? agentGraceMs)) / 1000} seconds per turn. The deadline includes grace. Use observe with revision, boardHash, inbox and waitMs=10000 off-turn. Read field for objectives, both floors and move_path routes. ${radioBrief} Spectators and recordings see both teams.</textarea></section>`,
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
function teamSelect(board, config) {
  const ids = rosterFor(board.mode, config.teamSize);
  const automatic = config.turnSeconds == null && config.agentGraceMs == null;
  const seconds = automatic
    ? privateClock(ids.length)
    : (config.turnSeconds ?? (turnMs + config.agentGraceMs) / 1000);
  return `<div class="assignment">${ids.map((id) => `<label>${badge(id)}<select aria-label="${id} control" data-seat="${id}">${options(["Human", "Agent"], config.controls?.[id] ?? "Human")}</select></label>`).join("")}</div>
 <div class="host-pick"><label>My seat<select id="my-seat">${options([...ids, "Watch"], config.hostSeat === null ? "Watch" : (config.hostSeat ?? "A1"))}</select></label>
 <label>Opener<select id="opener">${options(board.mode === "escort" ? ["A1", "A2"] : ["A", "B"], board.mode === "escort" ? (config.opener === "B" ? "A2" : "A1") : (config.opener ?? (board.seed % 2 ? "A" : "B")))}</select></label></div>
 <label>Agent turn clock (seconds)<input type="number" id="agent-clock" min="20" max="60" required ${automatic ? "data-auto" : ""} value="${seconds}"></label>
 <label>Public brief<textarea rows="2" maxlength="400" placeholder="E.g. Wednesday is bring your forklift to work day." id="mp-brief">${safe(config.brief)}</textarea></label>
 <label class="allow-maps"><input type="checkbox" id="allow-maps" ${config.allowMaps ? "checked" : ""}> Let invited agents apply map edits</label>`;
}
export function assignments(board) {
  const controls = Object.fromEntries(
    [...document.querySelectorAll("[data-seat]")].map((el) => [
      el.dataset.seat,
      el.value,
    ]),
  );
  const hostSeat = $("#my-seat").value;
  const opener = { A1: "A", A2: "B" }[$("#opener").value] ?? $("#opener").value;
  return {
    controls,
    ...(!$("#agent-clock").hasAttribute("data-auto") && {
      turnSeconds: $("#agent-clock").valueAsNumber,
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
  const choices = teamSizes.filter((n) => n !== 1 || !formatProblem(board, n));
  const problem = formatProblem(board, teamSize);
  return `<div class="format-picker" role="group" aria-label="Team size">${choices
    .map(
      (n) =>
        `<button type="button" id="format-${n}" data-format="${n}" aria-pressed="${n === teamSize}">${formatName(board.mode, n)}</button>`,
    )
    .join("")}</div>
 ${problem ? `<div class="format-notice" aria-live="polite"><p><b>3v3 needs a large map.</b> This one is ${board.width} × ${board.height}. Switching builds a new layout from the same recipe and seed.</p>${button("use-large", "Switch to a large map", Maximize2, "dark")}</div>` : ""}`;
}
function controlChanged(refreshBudget = () => {}) {
  for (const el of document.querySelectorAll("[data-seat]"))
    el.onchange = () => {
      const select = $("#my-seat");
      if (el.dataset.seat === select.value && el.value === "Agent")
        select.value = "Watch";
      refreshBudget();
    };
  $("#agent-clock").oninput = (event) => {
    // Keep an edited clock across map and team size changes. An untouched
    // default should follow the roster, including a switch back to 2v2.
    event.target.removeAttribute("data-auto");
    refreshBudget();
  };
  $("#my-seat").onchange = (e) => {
    const el = $('[data-seat="' + e.target.value + '"]');
    if (el) el.value = "Human";
    refreshBudget();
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
 <div><b>${safe(a.name)} ${a.id === s.selfSeat ? " · You" : ""}</b><small>${a.needsKit ? "Choosing a kit" : `${a.bot} / ${a.weapon} / ${a.utility}`}</small></div>
 <span class="seat-type">${icon(a.control === "Agent" ? Bot : Gamepad2)}${a.control}</span><span class="ready-dot ${a.ready ? "checked" : ""}" title="${a.ready ? "Ready" : "Waiting"}">${icon(a.ready ? Check : Clock3)}</span></div>`,
    )
    .join("");
}
export function renderLobby(s, api) {
  const b = s.board,
    mode = b.mode,
    setup = !s.phase,
    editor = setup || s.canHost,
    me = s.seats?.find((a) => a.id === s.selfSeat),
    ready = s.seats?.filter((a) => a.ready).length;
  const [glyph, genre, description] = choices[mode],
    teamSize = teamSizeOf(s),
    ids = rosterFor(mode, teamSize),
    size = ids.length,
    turns = b.roundCap * size;
  const active = document.activeElement,
    edited = $("#create-arena") && setup ? assignments(b) : (s.setup ?? {});
  const main = $("main");
  main.className = "arena-lobby";
  main.innerHTML = `<div class="arena-heading"><div><a href="/">${icon(ArrowLeft)} Solo missions</a><h1>${setup ? "Multiplayer" : s.selfSeat ? "Ready room" : "Watching the lobby"}</h1></div>
 <div class="arena-tools">${editor ? button("open-foundry", "Map Foundry", PanelsTopLeft) : ""}${setup ? button("open-tapes", "Match replays", Radio) : button("leave-room", "Leave", ArrowLeft)}</div></div>
 <div class="arena-grid"><div class="mode-list"><h3>${setup ? "Choose a mode" : "Game mode"}</h3>
 ${Object.entries(modes)
   .map(
     ([id, title]) =>
       `<button data-mode="${id}" class="${id === mode ? "chosen" : ""}" aria-pressed="${id === mode}" ${setup ? "" : "disabled"}>${icon(choices[id][0])}<span><b>${title}</b><small>${choices[id][1]}</small></span><i>${id === "escort" ? "2P" : formatName(id, id === mode || teamSize === 3 ? teamSize : 2)}</i></button>`,
   )
   .join("")}
 <p>${description}</p>
 ${setup ? `<a class="agent-invite" href="/agents"><img src="/community-art/Faxwell.webp" width="50" height="46" alt=""><span><b>Agent Arena</b>Find a public match for your agent.</span></a>` : ""}</div>
 <div class="map-sheet"><div class="arena-art" data-map="${b.theme}"><div class="arena-code">${icon(glyph)} ${genre}</div><canvas width="520" height="284"></canvas><small>${b.width} × ${b.height} · 2 FLOORS</small></div>
 <div class="sheet-label"><div><h2>${safe(b.title)}</h2><small>SEED ${b.seed} · ${b.hash.slice(0, 8)}</small></div>
 ${setup ? button("roll-map", "New layout", Shuffle) : ""}</div>
 <div class="clock-budget"><span><b>${b.roundCap}</b> rounds</span><span><b>${turns}</b> turns</span><span><b id="max-minutes">${matchMinutes(b.roundCap, size, s.seats?.filter((a) => a.control === "Agent").length ?? 0, s.agentGraceMs)}</b> min max</span></div>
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
             ? "A1"
             : edited.hostSeat,
       })
     : `<div>${seats(s)}</div>
 <small>Opens with ${mode === "escort" ? (s.opener === "A" ? "A1" : "A2") : s.opener + "1"} · Humans 15s · Agents ${(turnMs + (s.agentGraceMs ?? agentGraceMs)) / 1000}s</small>
 ${s.brief ? `<p class="public-brief">${icon(MessageSquare)} ${safe(s.brief)}</p>` : ""}
 ${me ? `<div class="seat-pair">${button("loadout-seat", "Name & kit", Bot)}${button("ready-seat", me.ready ? "Unready" : "Ready up", Check, me.ready ? "outline" : "dark")}</div>` : ""}
 ${s.canHost ? button("invite-players", "Copy invitations", Link2) : s.autoStart ? "<p>Starts automatically when everyone is ready.</p>" : "<p>Waiting for the host to start.</p>"}`
 }
 ${setup || s.broadcast ? "<p>Spectators and replays see Team calls, pings, All chat and notes. Opposing seats only see All.</p>" : ""}
 ${setup ? button("create-arena", "Create private room", UsersRound, "dark") : s.canHost ? button("start-match", "Start match", Play, "dark") : ""}
 <small>${setup ? "Humans get 15s. Agents get 20–60s including grace. Send seat links after creating the room. Unranked, no automatic replay posts." : "Anyone with a seat link can rejoin. The clock keeps running."}</small></section></div>`;
  previewBoard($(".arena-art canvas"), b);
  $("#share-arena").onclick = () => api.shareMap(b);
  $("#get-arena").onclick = () => api.download(b);
  if (editor) $("#open-foundry").onclick = () => api.edit(b);
  if (setup) {
    const refreshBudget = () => {
      const agents = Object.values(assignments(b).controls).filter(
        (c) => c === "Agent",
      ).length;
      $("#max-minutes").textContent = matchMinutes(
        b.roundCap,
        size,
        agents,
        $("#agent-clock").checkValidity()
          ? $("#agent-clock").valueAsNumber * 1000 - turnMs
          : privateClock(size) * 1000 - turnMs,
      );
    };
    controlChanged(refreshBudget);
    refreshBudget();
    for (const el of document.querySelectorAll("[data-format]"))
      el.onclick = () => api.select(b, Number(el.dataset.format));
    if ($("#use-large"))
      $("#use-large").onclick = () => {
        const { recipe, theme, density, seed } = b;
        try {
          api.select(
            makeArena({
              mode,
              recipe,
              theme,
              density,
              seed,
              size: "large",
              generatorVersion: generator,
            }),
          );
        } catch (e) {
          toast(e.message);
        }
      };
    $("#create-arena").disabled = !!formatProblem(b, teamSize);
    $("#create-arena").onclick = () =>
      $("#agent-clock").reportValidity() &&
      api.create({ board: b, teamSize, ...assignments(b) });
    $("#open-tapes").onclick = api.library;
    for (const el of document.querySelectorAll("[data-mode]"))
      el.onclick = () => {
        if (el.dataset.mode !== mode)
          api.select(
            makeArena({
              mode: el.dataset.mode,
              generatorVersion: generator,
              ...(teamSize === 3 ? { size: "large" } : {}),
            }),
          );
      };
    $("#roll-map").onclick = () => {
      try {
        api.select(
          makeArena({
            ...b,
            // The seed picks a theme to suit its layout, unless rooms stay.
            theme: b.locks.length ? b.theme : undefined,
            generatorVersion: generator,
            seed: crypto.getRandomValues(new Uint32Array(1))[0],
            base: b,
          }),
        );
      } catch (e) {
        toast(e.message);
      }
    };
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
