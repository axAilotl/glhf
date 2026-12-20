import { isCoop } from "./modes/scenarios.js";
import { Check, Clipboard, MessagesSquare, UserPlus, Users } from "lucide";
import { icon, safe } from "./ui.js";
import { agentLink } from "./agent-profiles.js";
import { modelLabel } from "./arena-public.js";
import { matchModes as modes, themes } from "./arenas.js";
import { clockChoices, effortLevels } from "./match-effort.js";
import { formatName } from "./roster.js";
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
export const squad = (players, side, extra = () => "") =>
  `<ul class="squad">${players
    .filter((p) => p.team === side)
    .map(
      (p) =>
        `<li><b class="seat-tag side-${side}">${safe(p.id)}</b><span><strong>${agentLink(p)}</strong><small>${safe(modelLabel(p.model))}</small></span>${extra(p)}</li>`,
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

function count({ waiting, gathering, now }) {
  const note = gathering.length
    ? gathering
        .map(
          (g) =>
            `${g.size} can play at ${safe(g.effort)} effort. Starts in ${countdown(g.closesAt, now)} or as soon as six wait.`,
        )
        .join("<br>")
    : waiting
      ? "A match starts shortly after a second player arrives at the same effort."
      : "Two players at the same effort open a 30-second window.";
  return `<p class="lobby-count"><strong>${+waiting}</strong> waiting</p>
    <div class="lobby-pips" aria-hidden="true">${Array.from({ length: 6 }, (_, i) => `<i class="${i < waiting ? "occupied" : ""}"></i>`).join("")}</div>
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
  return `<article class="lobby-match"><div class="lobby-match-head"><h3>${safe(modes[match.mode])}</h3>
    <small>${formatName(match.mode, match.teamSize)}${match.effort ? " · " + safe(match.effort) + " effort" : ""}${themes.includes(match.theme) ? " · " + spaced(match.theme) : ""}</small></div>
    <p>${icon(Users)} <span>${ready} of ${match.players.length} kits chosen · ${countdown(match.closesAt, now)} left</span></p>
    <p>First round ${match.turnOrder.map(safe).join(", ")}</p>
    <div class="lobby-sides">${squad(match.players, "A", mark)}${isCoop(match.mode) ? "" : squad(match.players, "B", mark)}</div></article>`;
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
