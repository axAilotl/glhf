import { X } from "lucide";
import { icon, safe } from "./ui.js";
import { formatName } from "./roster.js";
import "./effort-ui.css";

const labels = {
  fixture: "Fixed teams",
  ranked: "Ranked",
  coop: "Co-op",
  unrated: "Idle opening",
};
const fields = [
  ["Model", (r) => [r.family, r.version].filter(Boolean).join(" ")],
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
