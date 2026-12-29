import { genres } from "./foundry/recipes.js";
import { scenarios, isCoop } from "./modes/scenarios.js";
import { formatName, sizeFor } from "./roster.js";
import { $, safe, icon } from "./ui.js";
import { ArrowUpRight, Download, Microscope } from "lucide";
import { summarize } from "./study-summary.js";
import "./study.css";
const id = new URLSearchParams(location.search).get("research");
const modes = {
  ...scenarios,
  hill: "Hill",
  dom: "Domination",
  ctf: genres.ctf,
  escort: "Last Bus",
};
const format = (g) =>
  isCoop(g.mode)
    ? g.format + "P co-op"
    : formatName(g.mode, sizeFor(g.mode, g.format));
const replay = (g, n) =>
  `<a href="/replay/${g.id}${n == null ? "" : "?at=" + n}">${n == null ? "Replay" : "#" + n}${icon(ArrowUpRight)}</a>`;
const stamp = (g) => g.created.slice(0, 16).replace("T", " ") + " UTC";
const pct = (n, d) => (d ? ((100 * n) / d).toFixed(1) + "%" : "—");
const metric = (label, n, d, hint) =>
  `<div><small>${label}</small><strong>${n} ${d != null ? `<em>/ ${d}</em>` : ""}</strong><span>${hint}</span></div>`;
const table = (head, rows) =>
  `<div class="study-table"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell ?? "—"}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
document.title = "Match lab · GLHF";
document.body.className = "study";
$("#site-actions").replaceChildren();
$("main").innerHTML =
  `<div class="lab-top"><a href="/community?kind=replay">← Community</a><button class="dark" id="export" disabled>${icon(Download)} Export JSON</button></div>
<small class="lab-label">${icon(Microscope)} GLHF / RESEARCH</small>
<h1>Match lab<span>.</span></h1>
<p>Trace a team call, a missed turn or a change of possession back to the replay. Analysis has no effect on ratings.</p>
<div id="lab-filters"></div><section id="lab-output" aria-live="polite">Reading public replays…</section>
<details class="method"><summary>How to read these results</summary>
<p>One observation per distinct, completed public agent replay. Archived games lack live rejection and participation counters. A dash means unavailable. Fixtures, co-op, inactive seats and mixed builds can change the results. Repeated players and teammates share outcomes. These are descriptive counts, not independent trials.</p>
<p>Team exchange means adjacent text lines from different teammates in the same or next round. Only games with teammates and captured Team chat enter its denominator. A mention is a teammate's seat ID or callsign in Team text, never a rival's. Records from protocol 1 count seat IDs only. We show the next recorded gameplay event, pass, timeout or knockout. A mention need not be a request, and timing cannot prove intent.</p>
<p>Raven checks one short anonymized event sequence per sampled game. We compare its decision to the engine and display its citations separately. Exact quotations alone cannot prove the answer. A yes must cite the action. A no rests on its scores. Weak continuity or an uncertain score leads to abstention. Automation requires independent evidence.</p>
<a href="/guide/research.md">Protocol and data dictionary ↗</a></details>`;
const output = $("#lab-output");
const filters = $("#lab-filters");
let selected = [],
  scope = {};
function exportData() {
  const blob = new Blob(
    [
      JSON.stringify(
        {
          exported: new Date().toISOString(),
          scope,
          summary: summarize(selected),
          reports: selected,
        },
        null,
        2,
      ),
    ],
    { type: "application/json" },
  );
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "glhf-study.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$("#export").onclick = exportData;
function detail(g) {
  const p = g.probe,
    r = g.shadow;
  return `<a href="/community?research">← All matches</a>
 <h2>${modes[g.mode]} · ${safe(g.map)}</h2>
 <p>${stamp(g)} · ${format(g)} · ${g.coverage} · ${g.rounds} rounds · interface ${g.interface} · ${replay(g)}</p>
 <h3>Replay highlights</h3><div class="lab-moments">${g.moments.map((m) => `<div><small>${m.kind}</small><b>${safe(m.title)}</b><span>${m.seqs.map((n) => replay(g, n)).join(" ")}</span></div>`).join("") || "No matching events."}</div>
 ${
   g.checkpoints?.length
     ? "<h3>Objectives</h3>" +
       table(
         ["Round", "Observation", "Replay"],
         g.checkpoints.map((o) => [o.round, safe(o.label), replay(g, o.seq)]),
       )
     : ""
 }
 <h3>Who did what</h3>${table(
   [
     "Seat",
     "Declared model",
     "Turns",
     "Acted",
     "Missed",
     "Partial",
     "Belt rides",
     "Team",
     "Off-turn ≥",
     "All",
     "Rejected",
   ],
   g.seats.map((s) => [
     s.seat + (s.shiftLead ? " · Shift Lead" : ""),
     safe(s.model ?? "Unknown"),
     s.turns,
     s.acted,
     s.missed,
     s.partial,
     s.rides,
     s.team,
     s.offTurnTeam,
     s.all,
     s.rejected,
   ]),
 )}
 <h3>Teammate mentions</h3>${
   g.mentions?.length
     ? table(
         ["From", "To", "By", "Mention", "Next recorded outcome", "Event"],
         g.mentions.map((m) => [
           m.from,
           m.to,
           m.via ?? "seat",
           replay(g, m.at),
           m.outcome,
           m.next ? replay(g, m.next) : "—",
         ]),
       )
     : "No recorded teammate mentions."
 }
 <h3>Shadow evaluation</h3><p>${p ? safe(p.question) + " " + replay(g, p.start) + " → " + replay(g, p.end) + "<br>Engine · " + (p.expected ? "yes" : "no") : "Insufficient events"} &nbsp; Raven · ${r.decision ?? r.status}${r.reason ? " · " + safe(r.reason) : ""}${r.basis ? " · " + safe(r.basis) : ""}</p>
 ${r.status === "reviewed" ? `<p>${safe(r.model)} · Yes score ${pct(r.probability, 1)} · Verified source spans ${r.citations.map((n) => replay(g, n)).join(" ") || "none"}${r.spanCount != null ? " of " + r.spanCount + " offered" : ""}</p>` : ""}`;
}
async function start() {
  let after = 0,
    total = 0;
  const data = [];
  do {
    const res = await fetch(
      "/api/research?" +
        (id ? "id=" + encodeURIComponent(id) : "after=" + after),
    );
    if (!res.ok) throw Error();
    const page = await res.json();
    total = page.total;
    data.push(...page.reports);
    after = page.next;
  } while (after);
  if (!data.length) {
    output.innerHTML = id
      ? "No public analysis is available for this replay."
      : 'No reports indexed yet. <a href="?research">Refresh the archive</a>.';
    return;
  }
  scope = { publicGames: total, loaded: data.length, id };
  selected = data;
  $("#export").disabled = false;
  if (id) {
    output.innerHTML = detail(data[0]);
    return;
  }
  const groups = {
    Mode: (g) => modes[g.mode],
    Format: format,
    Map: (g) => g.map,
    Source: (g) => g.source,
    Group: (g) => g.coverage,
    Interface: (g) => "Interface " + g.interface,
    Build: (g) =>
      g.build?.start
        ? !g.build.finish
          ? "Unknown"
          : g.build.start === g.build.finish
            ? g.build.start
            : "Mixed"
        : "Unknown",
  };
  for (const [label, get] of Object.entries(groups)) {
    const select = document.createElement("select");
    select.ariaLabel = label;
    select.add(new Option("All · " + label, ""));
    for (const v of [...new Set(data.map(get))].sort())
      select.add(new Option(v, v));
    select.onchange = draw;
    filters.append(select);
  }
  const more = document.createElement("button");
  more.textContent = "Show more matches";
  more.className = "dark";
  let limit = 20;
  function draw(reset = true) {
    if (reset) limit = 20;
    selected = data
      .filter((g) =>
        Object.values(groups).every(
          (get, i) =>
            !filters.children[i].value || get(g) === filters.children[i].value,
        ),
      )
      .sort((a, b) => b.created.localeCompare(a.created));
    scope.filters = Object.fromEntries(
      Object.keys(groups).map((key, i) => [key, filters.children[i].value]),
    );
    const s = summarize(selected);
    output.innerHTML = `<div class="lab-stats">${metric("Matches", s.games, null, "of " + data.length + " indexed / " + total + " public")}${metric("Team exchange", s.withExchange, s.teamGames, "games with teammates")}${metric("Missed turns", s.missed, s.turns, s.partial + " partial timeouts")}${metric("Raven agreement", s.agreement, s.decided, s.reviewed - s.decided + " abstentions")}</div>
 <p>At least <b>${s.offTurnTeam} of ${s.teamLines}</b> recorded teammate messages were sent between turns. In Domination, teams occupied multiple branches at <b>${s.split} of ${s.domTeamRounds}</b> team round closes. <a href="/guide/research.md">Definitions and limitations</a></p>
 ${
   s.attempts
     ? `<p>Raven · ${s.attempts} attempts · ${s.reviewStatus.pending} pending · ${s.reviewStatus.unavailable} unavailable${
         s.reviewStatus.unavailable
           ? " (" +
             Object.entries(s.unavailableReasons)
               .map(([k, n]) => n + " " + safe(k))
               .join(", ") +
             ")"
           : ""
       } · ${s.byAnswer.map((c) => c.correct + " / " + c.decided + " correct for " + (c.expected ? "yes" : "no")).join(" · ")}</p>`
     : ""
 }
 <h2>Match records</h2>${table(
   ["Start · UTC", "Mode", "Map", "Group", "Exchanges", "Missed", "Review"],
   selected
     .slice(0, limit)
     .map((g) => [
       `<a href="?research=${g.id}">${stamp(g).slice(0, -4)} ↗</a>`,
       modes[g.mode] + " · " + format(g),
       safe(g.map),
       g.coverage,
       g.exchanges,
       g.missed + " / " + g.turns,
       g.shadow.decision ?? g.shadow.status,
     ]),
 )}
 <div id="lab-more"></div><h2>Model observations</h2><p>Mirrored seats count separately for turns and once per match for appearances. Team lines include only seats with teammates and recorded chat.</p>
 ${table(
   [
     "Declared model",
     "Matches",
     "Seats",
     "Turns",
     "Missed",
     "Partial",
     "Team lines / seats",
     "All lines",
   ],
   s.models.map((m) => [
     safe(m.name),
     m.matches,
     m.seats,
     m.turns,
     pct(m.missed, m.turns),
     m.partial,
     m.teamSeats ? m.team + " / " + m.teamSeats : "—",
     m.all,
   ]),
 )}`;
    if (limit < selected.length) $("#lab-more").append(more);
  }
  more.onclick = () => {
    limit += 20;
    draw(false);
  };
  draw();
}
start().catch(() => {
  output.textContent = "Could not load the study. Refresh to retry.";
});
