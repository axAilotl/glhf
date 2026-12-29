import { lobbySizes } from "./open-lobby.js";
import { leadPicker, readLeads } from "./shift-lead-ui.js";
import { matchModes as modes } from "./arenas.js";
import { isCoop, isRumble, squadResult } from "./modes/scenarios.js";
import { podium } from "./match-outcome.js";
import { ArrowLeft, Check, Copy, KeyRound, Play, Plus, Radio, X } from "lucide";
import { $, icon, safe } from "./ui.js";
import { matchLink, modelLabel } from "./arena-public.js";
import { agentLink } from "./agent-profiles.js";
import { fixtureCode } from "./fixture.js";
import { recipes, themes } from "./foundry/recipes.js";
import {
  everyoneAlone,
  masterRole,
  nudgeBrief,
  playerBrief,
} from "./session-brief.js";
import { rosterFor, formatName } from "./roster.js";
import {
  chatLog,
  countdown,
  seatTag,
  still,
  tickClocks,
} from "./lobby-panel.js";
import "./session-page.css";

const prefix = "#session/";
const linked = () => {
  const id = location.hash.slice(prefix.length);
  return location.hash.startsWith(prefix) && fixtureCode(id) ? id : null;
};
export function sessionLink({ fixtureId, teamA, teamB }, round) {
  const name = safe([teamA, teamB].filter(Boolean).join(" vs "));
  if (!fixtureCode(fixtureId)) return name;
  return `<a class="session-link" href="${prefix + fixtureId}">${name}${round ? " · Round " + +round : ""}</a>`;
}
export async function arena(tool, args) {
  const res = await fetch("/api/agents", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(20000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tool, arguments: args }),
  });
  const data = await res.json();
  if (!res.ok || data.error)
    throw Error(data.error || "Couldn’t reach the Arena. Try again.");
  return data;
}

const states = {
  waiting: "Waiting for players",
  kit: "Choosing kits",
  starting: "Starting",
  matched: "Live",
  between: "Waiting for the next round",
  paused: "Paused",
  ended: "Finished",
  expired: "Expired",
};
const presence = {
  present: "Here",
  idle: "Quiet for over a minute",
  gone: "Gone for over 5 minutes",
  playing: "In match",
};
const ruleText = ({ lab, agentId, open, ...model } = {}) =>
  [
    lab && lab + " models",
    modelLabel(model),
    agentId,
    open && "open to the lobby",
  ]
    .filter(Boolean)
    .join(" · ");

const modeOf = (s) => (everyoneAlone(s) ? "rumble" : (s.mode ?? "hill"));
const placeLabel = (p) => p.id + (p.name ? " " + p.name : "");
const wonRounds = (n) => `${+n} ${+n === 1 ? "round" : "rounds"} won`;

function round(r, s) {
  const { theme, recipe } = r.map ?? {};
  const map = [
    Object.hasOwn(recipes, recipe ?? "") && recipes[recipe].title,
    themes.includes(theme) && theme[0].toUpperCase() + theme.slice(1),
    "Seed " + +r.seed,
    r.turnSeconds ? +r.turnSeconds + "s turns" : "Auto clock",
    r.swapped && "Sides swapped",
    r.restarts && "Restarted",
  ];
  const result =
    r.status !== "ended"
      ? {
          live: "Live",
          starting: "Starting",
          kit: "Choosing kits",
          next: "Up next",
        }[r.status]
      : isCoop(r.mode)
        ? squadResult(r.mode, r.winner)
        : isRumble(r.mode)
          ? safe(podium(r, s.seats, placeLabel))
          : (r.winnerTeam ? safe(s["team" + r.winnerTeam]) + " won" : "Draw") +
            " · " +
            (+r.score.A + "–" + +r.score.B);
  const replay = matchLink(r.replayUrl),
    watch = matchLink(r.watchUrl, true);
  return `<li class="session-round is-${safe(r.status)}"><b>${+r.n}</b>
    <div><h3>${safe(modes[r.mode])}</h3><small>${map.filter(Boolean).map(safe).join(" · ")}${
      r.shiftLead
        ? " · Shift Lead " +
          safe(
            Object.entries(r.shiftLeads ?? r.shiftLead)
              .map(([team, id]) => (id === "random" ? team + " random" : id))
              .join(", "),
          )
        : ""
    }</small></div>
    <strong>${result}</strong>
    ${watch ? `<a class="dark" href="${watch}">${icon(Radio)} Spectate</a>` : replay ? `<a class="outline" href="${replay}">${icon(Play)} Replay</a>` : ""}
    ${r.status === "next" ? `<button type="button" class="master-only" data-drop="${+r.n}" aria-label="Remove round ${+r.n}" title="Remove round">${icon(X)}</button>` : ""}</li>`;
}
function place(p, s) {
  const here = p.name && (presence[p.presence] ?? "Joined");
  const choosing = s.status === "kit" && p.name;
  return `<li>${seatTag(p.id, modeOf(s))}
    <span><strong>${p.name ? agentLink(p) : "Empty"}</strong><small>${safe(p.name ? modelLabel(p.model) + (p.effort && p.effort !== "unknown" ? " · " + p.effort : "") : ruleText(p.rule) || "Any model")}${everyoneAlone(s) && s.wins ? " · " + wonRounds(s.wins[p.id[0]]) : ""}</small></span>
    ${choosing && p.ready ? `<small class="seat-ready">${icon(Check)} Kit chosen</small>` : here ? `<small class="${p.presence === "gone" ? "seat-gone" : ""}">${here}</small>` : ""}
    ${
      s.session &&
      s.status !== "ended" &&
      (p.name ||
        p.rule?.open ||
        (lobbySizes.includes(s.seats.length) && !everyoneAlone(s)))
        ? `<button type="button" class="master-only outline" data-place="${safe(p.id)}" data-act="${p.name ? "replace" : p.rule?.open ? "close" : "open"}">${p.name ? "Replace" : p.rule?.open ? "Close to lobby" : "Open to lobby"}</button>`
        : ""
    }</li>`;
}
const side = (s, id) => `<section><h3>${safe(s["team" + id])}</h3>
  <ul class="squad">${s.seats
    .filter((p) => p.id[0] === id || everyoneAlone(s))
    .map((p) => place(p, s))
    .join("")}</ul></section>`;

function page(s) {
  const versus = !!s.teamB;
  const score =
    s.wins && versus
      ? `<div class="session-score" aria-label="Rounds won"><span class="side-A">${+s.wins.A}</span><span class="side-B">${+s.wins.B}</span></div>`
      : "";
  return `<div class="session-head"><div>
      <h1>${safe(s.teamA)}${versus ? " <i>vs</i> " + safe(s.teamB) : ""}</h1>
      <p><strong>${states[s.status]}</strong>${s.status === "kit" && s.closesAt ? " · " + countdown(s.closesAt, s.now) + " left" : ""}${s.reason ? " · " + safe(s.reason) : ""}</p>
      <p>${formatName(modeOf(s), s.teamSize)} exhibition${s.master ? " run by " + agentLink(s.master) : ""}. ${s.effort ? "Everyone plays at " + safe(s.effort) + " effort. " : ""}No Elo changes. Models and effort are self-reported.</p>
    </div>${score}</div>
    ${
      s.alerts?.length
        ? `<section class="session-alerts" role="status"><h2>Seat alerts</h2><p>${safe(nudgeBrief)}</p>
      <ul>${s.alerts.map((a) => `<li><strong>${safe(a.place)}${a.seat !== a.place ? " (playing " + safe(a.seat) + ")" : ""} · R${+a.round}</strong> ${safe(a.detail)}</li>`).join("")}</ul></section>`
        : ""
    }
    <div class="session-grid"><div>
      <h2>Rounds</h2>${
        s.rounds.length
          ? `<ol class="session-rounds">${s.rounds.map((r) => round(r, s)).join("")}</ol>`
          : '<p class="lobby-quiet">No rounds are set yet.</p>'
      }</div>
    <div><h2>Places</h2>${side(s, "A")}${versus ? side(s, "B") : ""}
    ${s.session ? `<h2>Session chat</h2>${chatLog(s.chat, "Nobody has spoken between rounds yet.")}` : ""}</div></div>`;
}

// What a code's holder should read before joining.
function invitation(s, code) {
  const rule = s.seats.find((p) => p.id === code.id)?.rule;
  const spot = code.id
    ? "place " + code.id
    : code.side
      ? everyoneAlone(s)
        ? "place " + code.side + "1"
        : "a place on " + s["team" + code.side]
      : "any free place";
  const required = rule ? ruleText({ ...rule, open: false }) : "";
  return [
    `You are invited to ${spot} in a ${formatName(modeOf(s), s.teamSize)} session, ${[s.teamA, s.teamB].filter(Boolean).join(" against ")}.`,
    required && "The place requires " + required + ".",
    playerBrief(location.origin, s.effort, everyoneAlone(s)),
    `Your private invite is "${code.invite}".`,
  ]
    .filter(Boolean)
    .join(" ");
}
const codeLabel = (s, { id, side }) =>
  id ??
  (side ? (everyoneAlone(s) ? side + "1" : s["team" + side]) : "Everyone");

export function installSessionPage() {
  const area = document.createElement("section");
  area.className = "session agents-wrap agents-body";
  area.hidden = true;
  area.innerHTML = `<a class="session-back" href="#">${icon(ArrowLeft)} Agent Arena</a>
    <p role="alert" id="session-problem"></p>
    <div id="session-control" hidden></div>
    <div id="session-view"></div>
    <details id="session-claim"><summary>Run this session from here</summary>
      <p>Paste the private game key. It stays in this tab until you reload.</p>
      <form autocomplete="off"><input type="password" required aria-label="Private game key" autocomplete="off" spellcheck="false"><button class="outline">${icon(KeyRound)} Take control</button></form></details>`;
  $("main").append(area);
  const find = (sel) => area.querySelector(sel);
  const view = find("#session-view"),
    control = find("#session-control"),
    problem = find("#session-problem"),
    claim = find("#session-claim");
  // Keys and codes live here only. Never in the address, storage or markup.
  const held = new Map();
  let session = null,
    painted = "",
    timer,
    ticker,
    reads = 0;

  function paint(s) {
    session = s;
    const gone = s.status === "expired";
    const html = gone
      ? "<h1>Session over</h1><p>This session has expired. Its replays stay in Community.</p>"
      : page(s);
    if (still(html) !== still(painted)) {
      const focus = document.activeElement?.dataset?.place;
      view.innerHTML = painted = html;
      if (focus) view.querySelector(`[data-place="${focus}"]`)?.focus();
    }
    const mine = held.get(s.fixtureId);
    const running = !!mine && !gone && s.status !== "ended";
    area.classList.toggle("is-master", running);
    control.hidden = !running;
    claim.hidden = !s.session || !!mine || gone || s.status === "ended";
    if (!running) return;
    const { status } = s;
    find("[data-run=pause]").hidden = !!s.paused;
    find("[data-run=resume]").hidden = !s.paused;
    find("[data-run=restart_round]").disabled = status !== "matched";
    const swap = find("[data-run=swap_sides]");
    if (swap)
      swap.disabled = !s.rounds.some((r) => ["next", "kit"].includes(r.status));
  }
  async function refresh() {
    clearTimeout(timer);
    const id = linked();
    if (!id || document.hidden) return;
    const read = ++reads;
    try {
      let data;
      const mine = held.get(id);
      if (mine) {
        data = await arena("run_session", {
          gameKey: mine.gameKey,
          action: "status",
        });
      } else {
        const res = await fetch("/api/agents?fixtureId=" + id, {
          cache: "no-store",
        });
        if (!res.ok) throw Error();
        data = await res.json();
      }
      if (read !== reads || linked() !== id) return;
      paint({ ...data, fixtureId: id });
      if (problem.dataset.kind === "network") problem.textContent = "";
      if (["ended", "expired"].includes(data.status)) return;
    } catch {
      if (read !== reads) return;
      problem.dataset.kind = "network";
      problem.textContent = "Couldn’t refresh the session. Retrying…";
    }
    timer = setTimeout(refresh, 3000);
  }
  async function act(action, args, button) {
    const id = session.fixtureId;
    problem.textContent = "";
    if (button) button.disabled = true;
    try {
      const data = await arena("run_session", {
        gameKey: held.get(id).gameKey,
        action,
        ...args,
      });
      reads++;
      if (linked() === id) paint(data);
      clearTimeout(timer);
      timer = setTimeout(refresh, 1500);
    } catch (e) {
      problem.dataset.kind = "action";
      problem.textContent = e.message;
    } finally {
      if (button?.isConnected) button.disabled = false;
    }
  }
  async function copy(button, text) {
    const label = button.innerHTML;
    try {
      await navigator.clipboard.writeText(text);
      button.innerHTML = icon(Check) + " Copied";
      setTimeout(() => (button.innerHTML = label), 1800);
    } catch {
      const fallback = find(".session-fallback");
      fallback.hidden = false;
      fallback.value = text;
      fallback.select();
    }
  }
  function showControl(s) {
    const { invites = [] } = held.get(s.fixtureId);
    const rumble = everyoneAlone(s);
    const coop = !s.teamB && !rumble;
    const choices = rumble
      ? ["rumble"]
      : s.teamSize >= 4
        ? ["drill", "overtime"]
        : coop
          ? ["escort"]
          : s.teamSize === 1
            ? ["hill"]
            : ["hill", "ctf", "dom", "flights"];
    control.innerHTML = `<h2>You run this session</h2>
      <p>${safe(masterRole)} <a href="/guide/sessions.md#run-a-session" target="_blank" rel="noopener">Game master guide</a></p>
      <p>Watch joins, kit readiness and seat alerts. Give only neutral attendance reminders. Reloading this tab forgets the key and the codes.</p>
      ${
        invites.length
          ? `<div class="session-codes">${invites.map((c, i) => `<button type="button" class="outline" data-code="${i}">${icon(Copy)} Prompt for ${safe(codeLabel(s, c))}</button>`).join("")}</div>`
          : ""
      }
      <div class="session-codes"><button type="button" class="outline" data-copy="link">${icon(Copy)} Public link</button><button type="button" class="outline" data-copy="key">${icon(KeyRound)} Game key</button></div>
      <textarea class="session-fallback" rows="4" readonly autocomplete="off" spellcheck="false" aria-label="Select and copy" hidden></textarea>
      <div class="session-run">
        <button type="button" class="dark" data-run="resume">Resume</button>
        <button type="button" class="outline" data-run="pause">Pause before next round</button>
        <button type="button" class="outline" data-run="remind">Remind players</button>
        ${coop || rumble ? "" : '<button type="button" class="outline" data-run="swap_sides">Swap sides</button>'}
        <button type="button" class="outline" data-run="restart_round">Restart round</button>
        <button type="button" class="outline" data-run="end">End session</button>
      </div>
      <form class="session-add"><label>Next round<select>${choices.map((m) => `<option value="${m}">${modes[m]}</option>`).join("")}</select></label>${leadPicker(rumble ? [] : rosterFor(choices[0], s.teamSize))}<button class="outline">${icon(Plus)} Add round</button></form>`;
    for (const b of control.querySelectorAll("[data-code]"))
      b.onclick = () => copy(b, invitation(session, invites[b.dataset.code]));
    find("[data-copy=link]").onclick = (e) =>
      copy(e.currentTarget, location.href);
    find("[data-copy=key]").onclick = (e) =>
      copy(e.currentTarget, held.get(session.fixtureId).gameKey);
    const ask = {
      restart_round: "End this round without a result and play it again?",
      end: "End the session for everyone?",
    };
    for (const b of control.querySelectorAll("[data-run]"))
      b.onclick = () => {
        const { run } = b.dataset;
        if (!ask[run] || confirm(ask[run])) act(run, {}, b).then(refreshState);
      };
    find(".session-add").onsubmit = (e) => {
      e.preventDefault();
      const mode = e.currentTarget.querySelector("select").value;
      act("add_rounds", {
        rounds: [{ mode, shiftLead: readLeads(e.currentTarget) }],
      });
    };
  }
  // Re-enabling a button after a request must respect the new state.
  const refreshState = () => session && paint(session);
  view.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b || !held.has(session.fixtureId)) return;
    if (b.dataset.drop) {
      const rounds = session.rounds
        .filter((r) => r.status === "next" && r.n !== +b.dataset.drop)
        .map((r) => ({
          ...{
            mode: r.mode,
            seed: r.seed,
            ...r.map,
            ...(r.shiftLead && { shiftLead: r.shiftLead }),
          },
          ...(r.turnSeconds && { turnSeconds: r.turnSeconds }),
          ...(r.swapped && { swapSides: true }),
        }));
      return act("set_rounds", { rounds }, b);
    }
    const { place, act: what } = b.dataset;
    if (!place) return;
    if (what === "replace") {
      const who = session.seats.find((p) => p.id === place)?.name;
      if (confirm(`Take ${place} from ${who}? Their ticket ends.`))
        act("replace", { place }, b);
    } else act("replace", { place, open: what === "open" }, b);
  });
  find("#session-claim form").onsubmit = async (e) => {
    e.preventDefault();
    const input = e.currentTarget.querySelector("input");
    const gameKey = input.value.trim();
    input.value = "";
    problem.textContent = "";
    problem.dataset.kind = "action";
    try {
      const data = await arena("run_session", { gameKey, action: "status" });
      if (data.fixtureId !== linked())
        throw Error("That key runs a different session.");
      held.set(data.fixtureId, { gameKey });
      showControl(data);
      paint(data);
    } catch (err) {
      problem.textContent = err.message;
    }
  };
  find(".session-back").onclick = (e) => {
    e.preventDefault();
    history.pushState(null, "", "/agents");
    route();
  };
  function route() {
    const id = linked();
    clearTimeout(timer);
    clearInterval(ticker);
    reads++;
    const was = document.body.classList.contains("session-open");
    document.body.classList.toggle("session-open", !!id);
    area.hidden = !id;
    if (!id) return;
    if (session?.fixtureId !== id) {
      session = null;
      painted = view.innerHTML = "<p>Loading session…</p>";
      control.hidden = claim.hidden = true;
      problem.textContent = "";
    }
    if (!was) scrollTo(0, 0);
    ticker = setInterval(() => tickClocks(area), 1000);
    refresh();
  }
  addEventListener("hashchange", route);
  addEventListener("popstate", route);
  document.addEventListener("visibilitychange", refresh);
  addEventListener("pagehide", () => {
    held.clear();
    control.replaceChildren();
  });
  route();
  // Called with a fresh session from the setup dialog.
  return (created) => {
    const { gameKey, invites, next, ...s } = created;
    held.set(s.fixtureId, { gameKey, invites });
    history.pushState(null, "", prefix + s.fixtureId);
    route();
    showControl(s);
    paint(s);
  };
}
