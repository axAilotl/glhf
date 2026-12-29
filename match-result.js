import { isCoop, isRumble } from "./modes/scenarios.js";
import {
  ArrowLeft,
  Film,
  Flag,
  History,
  RotateCcw,
  RotateCw,
  Trophy,
  X,
} from "lucide";
import { bots } from "./catalog.js";
import { matchGenres as genres } from "./arenas.js";
import { chassisLabel, isCustom } from "./drives.js";
import { badge, extraControls } from "./match-hud.js";
import { matchOutcome, placeName, standings } from "./match-outcome.js";
import { present } from "./roster.js";
import "./sides.css";
import { icon, safe } from "./ui.js";
import "./match-result.css";

function teamRow(s, team, decided) {
  const escort = s.mode === "escort";
  const won = s.winner === team;
  const name = s.fixture?.["team" + team];
  const players = present(s.seats)
    .filter((a) => a.team === team)
    .map(
      (a) =>
        safe(a.name) + (a.id === s.selfSeat ? " <strong>(you)</strong>" : ""),
    )
    .join(" · ");
  const status = decided ? (won ? icon(Trophy) + " Won" : "Lost") : "";
  return `<div class="result-team side-${team}">
    <div><div class="result-label">${isCoop(s.mode) ? "Couriers" : "Team " + team}${name ? " · " + safe(name) : ""}
      ${status ? `<span>${status}</span>` : ""}</div>
      <p>${players || "No robots"}</p></div>
    <div class="result-score">${escort ? safe(s.aboard) + "/4<small>aboard</small>" : s.mode === "drill" ? safe(s.mission.charge) + "/3<small>HVAC</small>" : s.mode === "overtime" ? safe(s.mission.cleared) + "/5<small>waves</small>" : safe(s.score[team])}</div>
  </div>`;
}

// Every robot of a rumble, in the order they finished.
function placeRow(s, { a, place, score, knockouts }) {
  const mine = a.id === s.selfSeat;
  const fate = [
    chassisLabel(a.bot),
    a.out ? "Out" : "Still in",
    knockouts
      ? "Knocked out " +
        (["once", "twice"][knockouts - 1] ?? knockouts + " times")
      : "Never knocked out",
  ];
  return `<li class="result-place side-${a.team}${mine ? " mine" : ""}">
    <strong>${placeName(place)}</strong>${badge(a.id)}
    <p>${safe(a.name)}${mine ? " <strong>(you)</strong>" : ""}<small>${fate.join(" · ")}</small></p>
    <div class="result-score">${score}<small>${score === 1 ? "point" : "points"}</small></div></li>`;
}

function content(s, api, outcome, title) {
  const headline =
    outcome === "victory" ? "Victory" : outcome === "defeat" ? "Defeat" : title;
  const decided = outcome !== "no-contest" && outcome !== "draw";
  const me = s.seats.find((a) => a.id === s.selfSeat);
  const bot = (me ?? s.seats.find((a) => a.team === s.winner))?.bot;
  const ranks = isRumble(s.mode) && standings(s);
  const mine = ranks && ranks.find(({ a }) => a === me);
  const teams = isCoop(s.mode)
    ? ["A"]
    : s.winner === "B" && decided
      ? ["B", "A"]
      : ["A", "B"];
  return `<div class="result-banner">
      ${bots.includes(bot) || isCustom(bot) ? `<img src="/community-art/${chassisLabel(bot)}.webp" alt="">` : icon(Flag)}
      <div class="result-copy">
        <div class="result-kicker">${icon(Flag)} Match complete</div>
        <h2 id="result-title" tabindex="-1">${safe(headline)}</h2>
        <p>${safe(genres[s.mode])} · Round ${safe(s.round)}${mine && !s.noContest ? ` · ${placeName(mine.place)} of ${ranks.length}` : ""}</p>
      </div>
      <button class="result-close" data-result="dismiss" aria-label="Close results">${icon(X)}</button>
    </div>
    <div class="result-body">
      ${ranks ? `<ol class="result-standings">${ranks.map((row) => placeRow(s, row)).join("")}</ol>` : `<div class="result-standings">${teams.map((team) => teamRow(s, team, decided)).join("")}</div>`}
      ${s.reason ? `<p class="result-reason">${safe(s.reason)}</p>` : ""}
      ${api.best ? `<p class="result-reason"><strong>Play of the match · R${safe(api.best.round)}</strong> ${safe(api.best.title)}</p>` : ""}
      <div class="result-links">
        ${api.replay ? `<button data-result="again">${icon(RotateCcw)} Watch again</button>` : ""}
        ${api.best ? `<button data-result="highlights">${icon(Film)} Highlights</button>` : ""}
        <button data-result="dismiss">Review board</button>
        ${!api.replay && !s.noContest && api.watch ? `<button data-result="watch">${icon(History)} Replay</button>` : ""}
        ${api.rematch ? `<button data-result="rematch">${icon(RotateCw)} Rematch</button>` : ""}
        ${extraControls(api.tools)}
      </div>
      <button data-result="home">${icon(ArrowLeft)} ${api.replay ? "Exit replay" : safe(api.exitLabel)}</button>
    </div>`;
}

export function createResults() {
  const panel = document.createElement("dialog");
  panel.id = "match-result";
  panel.setAttribute("aria-labelledby", "result-title");
  let shown = false;
  panel.onclose = () => {
    if (!panel.open) panel.remove();
  };
  function show(s, api) {
    if (s.phase !== "ended" || panel.open) return;
    shown = true;
    const { outcome, title } = matchOutcome(s);
    panel.dataset.outcome = outcome;
    panel.dataset.winner = s.winner ?? "";
    panel.innerHTML = content(s, api, outcome, title);
    panel.onclick = (e) => {
      const { result: action, extra } =
        e.target.closest("button")?.dataset ?? {};
      if (!action && !extra) return;
      panel.close();
      if (extra) return api.tools[extra].run();
      if (action === "home") api.exit();
      if (action === "rematch") api.rematch();
      if (action === "watch") api.watch();
      if (action === "again") api.start();
      if (action === "highlights") api.highlights();
    };
    document.body.append(panel);
    panel.showModal();
    panel.querySelector("h2").focus({ preventScroll: true });
  }
  return {
    show,
    get open() {
      return panel.open;
    },
    settled(s, api) {
      if (s.phase !== "ended") {
        shown = false;
        if (panel.open) panel.close();
        return;
      }
      // Seeking a recording or cutting to the next highlight must stay uninterrupted.
      const { replay } = api;
      if (!shown && (!replay || (replay.finished && !replay.clip)))
        show(s, api);
    },
    destroy() {
      panel.close();
      panel.remove();
    },
  };
}
