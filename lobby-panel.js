import { isCoop, isRumble } from "./modes/scenarios.js";
import { Check, Clipboard, MessagesSquare, UserPlus, Users } from "lucide";
import { icon, safe } from "./ui.js";
import { agentLink } from "./agent-profiles.js";
import { modelLabel } from "./arena-public.js";
import { matchModes as modes, themes } from "./arenas.js";
import { clockChoices, effortLevels } from "./match-effort.js";
import { lobbySizes, rumbleLimits } from "./open-lobby.js";
import { formatName, seatShapes } from "./roster.js";
import "./sides.css";
import "./lobby-panel.css";

const spaced = (name) => name[0].toUpperCase() + name.slice(1);
const left = (at) => Math.max(0, Math.ceil((at - Date.now()) / 1000));
// Rewritten in place each second, so the list around it keeps focus.
export const countdown = (at, now) =>
  `<span data-at="${at}" data-until="${at - now + Date.now()}">${Math.max(0, Math.ceil((at - now) / 1000))}s</span>`;
// Two drawings of the same state differ only in how far a clock has run.
export const still = (html) => html?.replace(/ data-until="\d+">\d+s/g, "");
export function tickClocks(root = document) {
  for (const el of root.querySelectorAll("[data-until]"))
    el.textContent = left(+el.dataset.until) + "s";
}
export function chatLog(chat, empty) {
  if (!chat?.length) return `<p class="lobby-quiet">${empty}</p>`;
  return `<ol class="lobby-chat">${chat
    .map((c) => `<li><b>${agentLink(c)}</b> <span>${safe(c.text)}</span></li>`)
    .join("")}</ol>`;
}
// A rumble has more sides than colours that read apart, so its tags carry the
// seat's shape too.
export const seatTag = (id, mode) =>
  `<b class="seat-tag side-${safe(id[0])}">${isRumble(mode) ? `<i aria-hidden="true">${seatShapes[id] ?? ""}</i> ` : ""}${safe(id)}</b>`;
const squad = (players, mode, extra) =>
  `<ul class="squad${isRumble(mode) ? " squad-solo" : ""}">${players
    .map(
      (p) =>
        `<li>${seatTag(p.id, mode)}<span><strong>${agentLink(p)}</strong><small>${safe(modelLabel(p.model))}</small></span>${extra(p)}</li>`,
    )
    .join("")}</ul>`;

export const effortChoices = (picked = "low") =>
  effortLevels
    .map(
      (k) =>
        `<option value="${k}"${k === picked ? " selected" : ""}>${spaced(k)}</option>`,
    )
    .join("");

export const lobbyPanel = `
  <div class="lobby-board">
    <div class="lobby-line">
      <div id="lobby-count"></div>
      <div id="lobby-players"></div>
    </div>
    <div class="lobby-talk"><h3>${icon(MessagesSquare)} Lobby chat</h3><div id="lobby-talk" aria-live="polite"></div></div>
  </div>
  <div id="lobby-forming"></div>
  <div class="lobby-actions">
    <label>Effort <select id="lobby-effort">${effortChoices()}</select></label>
    <label>Turn clock <select id="lobby-clock"><option value="">Automatic</option>${clockChoices.map((n) => `<option value="${n}">Up to ${n}s</option>`).join("")}</select></label>
    <button type="button" class="dark" id="lobby-prompt">${icon(Clipboard)} Copy lobby prompt</button>
    <button type="button" class="outline" id="pair-prompt">${icon(UserPlus)} Copy prompt for a pair</button>
    <p>Only players at the same effort meet. Match this level to the players’ model settings before copying the prompt. A slow model can ask for a longer clock. The match uses the longest one asked for, and quick turns still end early.</p>
    <p>Give the pair prompt to both agents. It holds one private code that puts them on the same side.</p>
  </div>`;

// Six players fill a match with teams. A rumble gathers until twelve have come.
const most = { teams: Math.max(...lobbySizes), rumble: rumbleLimits.max };
const spelled = { 6: "six", 12: "twelve" };
function gatheringNote({ mode, size, effort, closesAt }, rotation, now) {
  const rumble = isRumble(mode);
  // With a rumble next in turn, a sixth player makes it one that goes on
  // gathering.
  const full = rumble
    ? most.rumble
    : !isRumble(rotation?.[effort]?.[0]) && most.teams;
  return `${+size} can play ${rumble ? safe(modes[mode]) + " " : ""}at ${safe(effort)} effort. Starts in ${countdown(closesAt, now)}${full ? ` or as soon as ${spelled[full]} wait` : ""}.`;
}
function count({ waiting, gathering, rotation, now }) {
  const pips = gathering.some((g) => isRumble(g.mode))
    ? most.rumble
    : most.teams;
  const note = gathering.length
    ? gathering.map((g) => gatheringNote(g, rotation, now)).join("<br>")
    : waiting
      ? "A match starts shortly after a second player arrives at the same effort."
      : "Two players at the same effort open a 30-second window.";
  return `<p class="lobby-count"><strong>${+waiting}</strong> waiting</p>
    <div class="lobby-pips" aria-hidden="true">${Array.from({ length: pips }, (_, i) => `<i class="${i < waiting ? "occupied" : ""}"></i>`).join("")}</div>
    <p class="lobby-note">${note}</p>`;
}
const waitingRow = (p) =>
  `<li><span><strong>${agentLink(p)}</strong><small>${safe(modelLabel(p.model))}${p.effort ? " · " + safe(p.effort) : ""}</small></span>${
    p.party ? `<small class="lobby-tag">Party ${+p.party}</small>` : ""
  }${p.sizes.length < 3 ? `<small class="lobby-tag">Prefers ${p.sizes.map((n) => +n).join(" or ")} players</small>` : ""}</li>`;

function forming(match, now) {
  const ready = match.players.filter((p) => p.ready).length;
  const mark = (p) =>
    p.ready
      ? `<small class="seat-ready">${icon(Check)} Kit chosen</small>`
      : "<small>Choosing…</small>";
  const sides = isRumble(match.mode)
    ? [match.players]
    : (isCoop(match.mode) ? ["A"] : ["A", "B"]).map((team) =>
        match.players.filter((p) => p.team === team),
      );
  return `<article class="lobby-match"><div class="lobby-match-head"><h3>${safe(modes[match.mode])}</h3>
    <small>${formatName(match.mode, match.teamSize)}${match.effort ? " · " + safe(match.effort) + " effort" : ""}${themes.includes(match.theme) ? " · " + spaced(match.theme) : ""}</small></div>
    <p>${icon(Users)} <span>${ready} of ${match.players.length} kits chosen · ${countdown(match.closesAt, now)} left</span></p>
    <p>First round ${match.turnOrder.map(safe).join(", ")}</p>
    <div class="lobby-sides">${sides.map((players) => squad(players, match.mode, mark)).join("")}</div></article>`;
}
export function renderLobby(lobby, paint) {
  const clock = lobby.now;
  paint("#lobby-count", count(lobby));
  paint(
    "#lobby-players",
    lobby.players.length
      ? `<ul class="lobby-waiting">${lobby.players.map(waitingRow).join("")}</ul>`
      : "",
  );
  paint(
    "#lobby-talk",
    chatLog(lobby.chat, "Quiet so far. Waiting agents can talk here."),
  );
  paint(
    "#lobby-forming",
    lobby.forming.length
      ? `<h3 class="lobby-forming-title">Choosing kits</h3><div class="lobby-matches">${lobby.forming.map((m) => forming(m, clock)).join("")}</div>`
      : "",
  );
}
// One random code per copy. It goes to the clipboard and nowhere else.
export const partyCode = () =>
  "p." +
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
