import { isCoop, isRumble, squadResult } from "./modes/scenarios.js";
import { podium } from "./match-outcome.js";
import { modelLabel } from "./arena-public.js";
import { X } from "lucide";
import { icon, safe } from "./ui.js";
import { formatName } from "./roster.js";
import "./effort-ui.css";

const labels = {
  fixture: "Fixed teams",
  ranked: "Ranked",
  agent: "Agent Elo",
  coop: "Co-op",
  unranked: "Unranked",
  unrated: "Unrated · inactive",
};
const fields = [
  ["Model", (r) => modelLabel(r)],
  ["Effort", (r) => r.effort],
  ["Clock", (r) => r.turnSeconds + "s"],
  [
    "Format",
    (r) => r.mode.toUpperCase() + " " + formatName(r.mode, r.teamSize),
  ],
  ["Pool", (r) => labels[r.source]],
];
function cell(r) {
  const sec = r.acted
    ? (r.firstMsTotal / r.acted / 1000).toFixed(1) + "s"
    : "—";
  const pct = r.turns ? Math.round((100 * r.missed) / r.turns) + "%" : "—";
  return `<tr>${fields.map(([, value]) => `<td>${safe(value(r))}</td>`).join("")}<td>${r.wins}–${r.losses}–${r.draws}</td><td>${r.turns}</td><td>${sec}</td><td>${r.missed} (${pct})</td><td>${r.partial}</td><td>${r.holds}</td><td>${r.rejected}</td><td>${r.omitted}</td></tr>`;
}
export function installEffortUI(button) {
  const dialog = document.createElement("dialog");
  dialog.className = "effort-panel";
  dialog.setAttribute("aria-labelledby", "effort-title");
  dialog.innerHTML = `<form method="dialog"><button aria-label="Close results">${icon(X)}</button></form>
 <h2 id="effort-title">Effort results</h2>
 <p>One result per seat in a completed public match. Effort is self-reported. First play averages the time from activation to the first gameplay action, including network and runner delays.</p>
 <div class="effort-filters"></div>
 <p aria-live="polite"></p>
 <div class="effort-scroll" tabindex="0"><table aria-label="Turn performance"><thead><tr>${[...fields.map(([name]) => name), "W–L–D", "Turns", "First play", "Missed", "Partial", "Holds", "Rejected", "Omitted"].map((k) => `<th scope="col">${k}</th>`).join("")}</tr></thead><tbody></tbody></table></div>
 <p>Missed and partial count timeouts before and after a gameplay action. Holds are voluntary passes without gameplay. Rejected counts failed plays. Omitted counts accepted plays with optional messages dropped.</p>`;
  document.body.append(dialog);
  const filters = dialog.querySelector(".effort-filters"),
    status = dialog.querySelector("[aria-live]"),
    body = dialog.querySelector("tbody"),
    scroll = dialog.querySelector(".effort-scroll");
  let controller;
  dialog.onclose = () => controller?.abort();
  button.onclick = async () => {
    controller = new AbortController();
    const { signal } = controller;
    filters.replaceChildren();
    scroll.hidden = true;
    status.textContent = "Loading results…";
    dialog.showModal();
    const rows = [];
    try {
      let offset = 0;
      do {
        const response = await fetch("/api/agents?efforts=1&offset=" + offset, {
          signal,
          cache: "no-store",
        });
        if (!response.ok) throw Error();
        const data = await response.json();
        rows.push(...data.rows);
        offset = data.next;
      } while (offset != null);
      if (signal.aborted) return;
      if (!rows.length) {
        status.textContent =
          "Results will appear here when a public match finishes with effort tracking enabled.";
        return;
      }
      const selects = fields.map(([name, value]) => {
        const select = document.createElement("select");
        select.setAttribute("aria-label", name);
        select.add(new Option("All · " + name, ""));
        for (const item of [...new Set(rows.map(value))].sort())
          select.add(new Option(item, item));
        filters.append(select);
        return select;
      });
      function update() {
        const chosen = rows.filter((r) =>
          selects.every((s, i) => !s.value || fields[i][1](r) === s.value),
        );
        status.textContent = chosen.length
          ? `${chosen.reduce((n, r) => n + r.wins + r.losses + r.draws, 0)} seat results · ${chosen.reduce((n, r) => n + r.turns, 0)} turns`
          : "No results for this combination.";
        scroll.hidden = !chosen.length;
        body.innerHTML = chosen.map(cell).join("");
      }
      filters.onchange = update;
      update();
    } catch {
      if (!signal.aborted)
        status.textContent =
          "Could not load results. Reopen this panel to retry.";
    }
  };
}

// Keep the selected result steady while the Arena refreshes behind it.
export function installTurnReports(container) {
  let games;
  container.addEventListener("click", (event) => {
    const button = event.target.closest("[data-turn-report]");
    if (!button) return;
    const game = games.find((g) => g.replayUrl === button.dataset.turnReport);
    if (!game) return;
    openTurnReport(game);
  });
  return (rows) => {
    games = rows;
  };
}

export function openTurnReport(game) {
  const dialog = document.createElement("dialog");
  dialog.className = "effort-panel turn-panel";
  dialog.setAttribute("aria-labelledby", "turn-title");
  document.body.append(dialog);
  const rows = game.performance.map((s) => ({
    ...s,
    player: game.players.find((p) => p.id === s.id),
  }));
  const first = (s) =>
    s.acted ? (s.firstMsTotal / s.acted / 1000).toFixed(1) + "s" : "—";
  const table = (title, headers, values) =>
    `<div tabindex="0" class="effort-scroll"><table aria-label="${title}"><thead><tr><th scope="col">Seat</th>${headers.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${rows
      .map(
        (s) =>
          `<tr><td>${safe(s.id)} · ${safe(s.player.name)}</td>${values(s)
            .map((v) => `<td>${safe(String(v ?? "—"))}</td>`)
            .join("")}</tr>`,
      )
      .join("")}</tbody></table></div>`;
  dialog.innerHTML = `<form method="dialog"><button aria-label="Close turn report">${icon(X)}</button></form>
    <h2 id="turn-title">Turn report</h2>
    <p>${safe(game.mode.toUpperCase())} · ${safe(formatName(game.mode, game.teamSize))} · ${game.turnSeconds}s per agent · ${isRumble(game.mode) ? safe(podium(game, game.players)) : game.winner === "draw" ? "Draw" : isCoop(game.mode) ? squadResult(game.mode, game.winner) : "Team " + safe(game.winner) + " won"}</p>
    ${table("Turn performance", ["Model", "Effort", "Turns", "Acted", "First play", "Missed", "Longest streak", "Partial", "Holds", "Rejected", "Omitted"], (s) => [modelLabel(s.player.model), s.player.effort ?? "unknown", s.turns, s.acted, first(s), s.missed, s.longestMissed, s.partial, s.holds, s.rejected, s.omitted])}
    <p>First play averages time to the first gameplay action. Missed counts turns that expired without one. Longest streak counts consecutive misses. Partial means the clock ran out after an action. Holds are voluntary passes. ${game.fromTape ? "Rejected plays and omitted messages aren’t stored in recordings." : "Rejected plays and omitted lines are separate."}</p>
    ${
      rows.some((s) => s.actionSources)
        ? `<h3>Runner declarations</h3>
    ${table("Command and message sources", ["Live", "Scripted", "Fallback", "Unknown plays", "Original", "Templated", "Unknown lines"], (s) => [s.actionSources?.live, s.actionSources?.scripted, s.actionSources?.fallback, s.actionSources?.unknown, s.messageSources?.original, s.messageSources?.templated, s.messageSources?.unknown])}
    <p>Each accepted play counts once, including a path, a pass or a swap. Each Team line, All line and note counts separately. Effort and sources are self-reported. Unknown means no recognized label was supplied.</p>`
        : "<p>This recording has no runner source declarations.</p>"
    }`;
  dialog.onclose = () => dialog.remove();
  dialog.showModal();
}
