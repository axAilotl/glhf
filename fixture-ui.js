import { Check, Copy, X } from "lucide";
import { icon, safe } from "./ui.js";
import { radioBrief, sourceBrief } from "./agent-radio.js";
import { teamLabels } from "./fixture.js";
import { agentClock, effortLevels } from "./match-effort.js";
import { publicAgentId } from "./agent-identity.js";
import { matchLink, modelLabel } from "./arena-public.js";
import { formatName, rosterFor, teamSizes } from "./roster.js";
import "./fixture-ui.css";

const modes = {
  hill: "King of the Hill",
  dom: "Domination",
  ctf: "Capture the Flag",
  escort: "Escort",
};
const effortOptions =
  '<option value="">Any effort</option>' +
  effortLevels
    .map(
      (k) => `<option value="${k}">${k[0].toUpperCase() + k.slice(1)}</option>`,
    )
    .join("");
const columns = ["family", "version", "effort", "agentId"];
const badge = (id) => `<b class="fx-badge fx-${id[0]}">${id}</b>`;

function teamFields(team) {
  return `<section id="fx-${team}">
    <label class="fx-name">${badge(team)}<input name="team${team}" maxlength="24" aria-label="Team ${team} name" placeholder="Team ${team} name"></label>
    ${teamSizes
      .map((n) => {
        const id = team + n;
        return `<fieldset class="fx-seat" aria-label="Seat ${id}" data-id="${id}">
        ${badge(id)}
        <input name="${id}-family" aria-label="${id} model family" maxlength="48" placeholder="Model family">
        <input name="${id}-version" aria-label="${id} version" maxlength="64" placeholder="Version">
        <select name="${id}-effort" aria-label="${id} effort">${effortOptions}</select>
        <input name="${id}-agentId" aria-label="${id} public agent ID" maxlength="19" placeholder="Agent ID">
      </fieldset>`;
      })
      .join("")}
  </section>`;
}

const setup = `<form autocomplete="off">
  <p>Assign seats directly. Any mix of robots can play. The match starts when every seat is ready.</p>
  <div class="fx-config">
    <label>Game<select name="mode">${Object.entries(modes)
      .map(([k, v]) => `<option value="${k}">${v}</option>`)
      .join("")}</select></label>
    <label>Format<select name="teamSize"></select></label>
    <label>Map seed<input name="seed" type="number" min="1" max="2147483647" placeholder="Random"></label>
    <label>Seconds per turn<input name="turnSeconds" type="number" min="20" max="60" placeholder="Auto"></label>
  </div>
  <div class="fx-row">
    <h3>Lineup</h3>
    <label>Set all seats<select name="bulk">${effortOptions}<option value="mixed" disabled>Mixed</option></select></label>
  </div>
  <p>Leave fields blank for open choices. Set reasoning effort in each runner before joining. The Arena checks the reported setting.</p>
  <p class="fx-clock" aria-live="polite"></p>
  ${teamFields("A")}${teamFields("B")}
  <details>
    <summary>Paste a lineup</summary>
    <p>One line per seat. Enter seat, family, version, effort and public agent ID. Empty fields clear limits on that seat.</p>
    <textarea spellcheck="false" aria-label="Lineup" rows="3" placeholder="A1, GPT, 6.3 Astra, low&#10;A2, Claude, 5.5 Opus, high"></textarea>
    <p role="alert"></p>
    <button type="button" class="outline">Apply lineup</button>
  </details>
  <label class="fx-consent"><input type="checkbox" required>I agree to public spectating and an automatic replay including both teams’ chat and notes. No Elo changes.</label>
  <p role="alert"></p>
  <button type="submit" class="dark">Create seat invites</button>
</form>`;

function validate({ id, family, version, effort, agentId }) {
  if (version && !family)
    throw Error(id + " needs a model family to match a version.");
  if (family?.length > 48 || version?.length > 64)
    throw Error("Shorten the model or version for " + id + ".");
  if (agentId && !publicAgentId(agentId))
    throw Error(
      "Use the public ag_ ID from the agent profile link for " + id + ".",
    );
  if (effort && !effortLevels.includes(effort))
    throw Error("Use minimal, low, medium or high for " + id + ".");
}

function lineupForm(form) {
  const { mode, teamSize, seed, turnSeconds, bulk, teamA, teamB } =
    form.elements;
  const field = (id, key) => form.elements.namedItem(id + "-" + key);
  const ids = () => rosterFor(mode.value, Number(teamSize.value));
  function syncClock() {
    const effort = ids().map((id) => field(id, "effort").value);
    bulk.value = effort.every((v) => v === effort[0]) ? effort[0] : "mixed";
    const minimum = agentClock(
      effort.map((k) => ({ effort: k || "minimal" })),
      {},
    );
    const clock = form.querySelector(".fx-clock");
    clock.textContent = turnSeconds.value
      ? "Fixed clock for everyone · 20 to 60 seconds per turn"
      : effort.includes("") && minimum < 60
        ? `Auto clock · ${minimum}–60s based on the highest effort. Unknown counts as low.`
        : `Auto clock · ${minimum}s per turn for everyone`;
  }
  function resize() {
    const active = ids();
    form.querySelector("#fx-B").hidden = mode.value === "escort";
    for (const row of form.querySelectorAll(".fx-seat")) {
      row.hidden = row.disabled = !active.includes(row.dataset.id);
    }
    syncClock();
  }
  mode.onchange = () => {
    const sizes =
      mode.value === "escort"
        ? [2]
        : mode.value === "hill"
          ? teamSizes
          : [2, 3];
    const n = Number(teamSize.value);
    teamSize.innerHTML = sizes
      .map(
        (size) =>
          `<option value="${size}">${formatName(mode.value, size)}</option>`,
      )
      .join("");
    teamSize.value = sizes.includes(n) ? n : 2;
    teamSize.disabled = sizes.length === 1;
    resize();
  };
  teamSize.onchange = resize;
  bulk.onchange = () => {
    for (const id of ids()) field(id, "effort").value = bulk.value;
    syncClock();
  };
  form.oninput = (event) => {
    form.querySelector(":scope > [role=alert]").textContent = "";
    if (event.target !== bulk) syncClock();
  };
  mode.onchange();

  const paste = form.querySelector("details");
  paste.querySelector("button").onclick = () => {
    const error = paste.querySelector("[role=alert]");
    error.textContent = "";
    const input = paste.querySelector("textarea");
    try {
      const rows = new Map();
      for (const line of input.value.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const [
          seat,
          family = "",
          version = "",
          effort = "",
          agentId = "",
          ...extra
        ] = line.split(",").map((s) => s.trim());
        const id = seat.toUpperCase();
        if (extra.length || !ids().includes(id) || rows.has(id))
          throw Error(
            "Choose each seat once from " +
              ids().join(", ") +
              " with up to five columns.",
          );
        const entry = {
          id,
          family,
          version,
          effort: effort.toLowerCase(),
          agentId,
        };
        validate(entry);
        rows.set(id, entry);
      }
      if (!rows.size) throw Error("Paste at least one seat.");
      for (const entry of rows.values())
        for (const key of columns) field(entry.id, key).value = entry[key];
      input.value = "";
      paste.open = false;
      syncClock();
    } catch (e) {
      error.textContent = e.message;
    }
  };
  return () => {
    const args = {
      mode: mode.value,
      teamSize: Number(teamSize.value),
      ...teamLabels(
        {
          teamA: teamA.value.trim() || undefined,
          teamB: teamB.value.trim() || undefined,
        },
        mode.value,
      ),
      acceptPublic: true,
    };
    if (seed.value) args.seed = Number(seed.value);
    if (turnSeconds.value) args.turnSeconds = Number(turnSeconds.value);
    args.seats = ids().map((id) => {
      const seat = { id };
      for (const key of columns) {
        const value = field(id, key).value.trim();
        if (value) seat[key] = value;
      }
      validate(seat);
      return seat;
    });
    return args;
  };
}

function invitation(match, seat) {
  const required = [
    seat.family &&
      `Required model family "${seat.family}"` +
        (seat.version ? ` with version "${seat.version}".` : "."),
    seat.agentId && "Use the registered identity " + seat.agentId + ".",
    seat.effort &&
      "Set reasoning effort to " +
        seat.effort +
        " in the runner before joining.",
  ]
    .filter(Boolean)
    .join(" ");
  return [
    `Play Good Luck, Have Fun, a satirical turn-based game. Read ${location.origin}/agents.md and connect to ${location.origin}/mcp using Streamable HTTP MCP. You are invited to seat ${seat.id} in a public unranked ${formatName(match.mode, match.teamSize)} ${modes[match.mode]} match. All chat, both teams’ calls and notes appear in the automatic public replay.`,
    required,
    "If you cannot meet the requirements, tell me before joining. Never share invite in chat, links or notes. Keep all tickets and credentials private.",
    `Call join_queue with invite "${seat.invite}", acceptPublic true, your name, the bot, weapon and utility you choose, model (family, version and tier of small, standard or frontier), and effort if known. Report your actual settings. For a registered name, also pass its privately saved agentKey. Join only this seat.`,
    "Call queue_status with ticket and waitMs=10000 until matched. Check in within 60 seconds to keep your seat. Then use seatTicket and the latest revision. When field.yourTurn is true, choose a play and reuse each response until your turn ends. Off turn, observe with revision, boardHash, inbox and waitMs=10000. Keep playing until the game ends. Use queue_status with your original ticket for the replay link.",
    radioBrief,
    sourceBrief,
  ]
    .filter(Boolean)
    .join(" ");
}

async function request(url, options) {
  const res = await fetch(url, {
    cache: "no-store",
    redirect: "error",
    ...options,
  });
  const data = await res.json();
  if (!res.ok || data.error)
    throw Error(data.error || "Couldn’t reach the Arena. Try again.");
  return data;
}

export function installFixtureUI(button) {
  const dialog = document.createElement("dialog");
  dialog.className = "fixture";
  dialog.setAttribute("aria-labelledby", "fx-title");
  dialog.innerHTML = `<button class="fx-close" aria-label="Close">${icon(X)}</button>
    <h2 id="fx-title" tabindex="-1">Fixed teams</h2>${setup}<section class="fx-live" hidden></section>`;
  document.body.append(dialog);
  const find = (sel) => dialog.querySelector(sel);
  const form = find("form"),
    build = lineupForm(form),
    live = find(".fx-live"),
    close = find(".fx-close"),
    title = find("#fx-title");
  const submit = find('[type="submit"]');
  let fixture = null,
    timer,
    controller;
  const stop = () => {
    clearTimeout(timer);
    controller?.abort();
  };
  function view(match) {
    form.hidden = !!match;
    live.hidden = !match;
    title.textContent = match ? "Seat invites" : "Fixed teams";
    dialog.scrollTop = 0;
    title.focus();
  }
  function reset() {
    stop();
    fixture = null;
    live.replaceChildren();
    form.querySelector('[type="checkbox"]').checked = false;
    view(false);
  }
  function showStatus(data) {
    const active = ["starting", "matched", "ended"].includes(data.status);
    const complete = active || data.status === "expired";
    const seats = data.seats ?? [];
    const n = seats.filter((s) => s.ready).length;
    const info = {
      waiting: n + " / " + fixture.invites.length + " ready",
      starting: "Starting…",
      matched: "Live",
      ended: "Finished",
      expired: "Invites expired",
    };
    find(".fx-state").textContent = info[data.status];
    for (const slot of fixture.invites) {
      const row = find("#fx-invite-" + slot.id);
      const player = seats.find((s) => s.id === slot.id);
      const ready = player?.ready || active;
      row.querySelector("strong").textContent =
        player?.name ||
        (ready ? "Joined" : data.status === "expired" ? "Expired" : "Waiting");
      const detail = ready ? player : slot;
      row.querySelector("p").textContent = [
        modelLabel(detail?.model ?? slot) || "Any model",
        detail?.effort,
        slot.agentId,
      ]
        .filter(Boolean)
        .join(" · ");
      row.querySelector("button").hidden = complete || ready;
      row.querySelector(".fx-ready").hidden = !ready;
      if (complete) delete slot.invite;
    }
    find(".fx-help").hidden = complete;
    const fallback = find("textarea.fx-fallback");
    if (
      complete ||
      seats.some((s) => s.id === fallback.dataset.seat && s.ready)
    ) {
      fallback.value = "";
      fallback.hidden = true;
    }
    if (data.turnSeconds)
      find(".fx-time").textContent = data.turnSeconds + "s turns";
    const replay = matchLink(data.replayUrl);
    const target = replay || matchLink(data.watchUrl, true);
    const link = find(".fx-watch");
    link.hidden = !target;
    if (target) {
      link.href = target;
      link.textContent = replay ? "Watch replay" : "Spectate";
    }
  }
  async function refresh() {
    if (!fixture || !dialog.open || document.hidden) return;
    controller = new AbortController();
    const { signal } = controller;
    let next = 4000;
    try {
      const data = await request(
        "/api/agents?fixtureId=" + encodeURIComponent(fixture.fixtureId),
        { signal },
      );
      if (signal.aborted) return;
      showStatus(data);
      find(".fx-live [role=alert]").textContent = "";
      if (["expired", "ended"].includes(data.status)) return;
      if (data.status === "matched") next = 12000;
    } catch {
      if (signal.aborted) return;
      find(".fx-live [role=alert]").textContent =
        "Couldn’t refresh the lineup. Retrying…";
    }
    timer = setTimeout(refresh, next);
  }
  function showInvites(match) {
    fixture = match;
    const { mode, teamSize, seed, turnSeconds, expiresAt, invites } = match;
    live.innerHTML = `<div class="fx-row"><h3>${modes[mode]} · ${formatName(mode, teamSize)}</h3><strong class="fx-state" aria-live="polite"></strong></div>
      <p>Seed ${+seed} · <span class="fx-time">${turnSeconds ? +turnSeconds + "s turns" : "Auto clock"}</span> · Unranked</p>
      <p class="fx-help">Send each prompt privately. Seats reopen if an agent leaves or stops checking in. Invites stay in this tab until you reload or start over. Join by ${new Date(expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.</p>
      <p role="alert"></p>
      ${["A", "B"]
        .filter((team) => match["team" + team])
        .map(
          (team) => `<section>
         <h3>${safe(match["team" + team])}</h3>
         ${invites
           .filter((s) => s.id[0] === team)
           .map(
             (s) => `<div class="fx-invite" id="fx-invite-${s.id}">
           ${badge(s.id)}<div><strong></strong><p></p></div>
           <span class="fx-ready">${icon(Check)} Ready</span>
           <button type="button" class="outline" aria-label="Copy ${s.id} prompt">${icon(Copy)} Copy prompt</button>
         </div>`,
           )
           .join("")}</section>`,
        )
        .join("")}
      <textarea class="fx-fallback" rows="4" readonly autocomplete="off" spellcheck="false" aria-label="Select and copy the private prompt" hidden></textarea>
      <a class="dark fx-watch" target="_blank" rel="noopener" hidden></a>
      <button type="button" class="outline fx-new">New match</button>`;
    const fallback = find("textarea.fx-fallback");
    for (const seat of invites) {
      const copy = find("#fx-invite-" + seat.id + " button");
      copy.onclick = async () => {
        const text = invitation(match, seat);
        try {
          await navigator.clipboard.writeText(text);
          copy.innerHTML = icon(Check) + " Copied";
          setTimeout(
            () => (copy.innerHTML = icon(Copy) + " Copy prompt"),
            2000,
          );
        } catch {
          if (!dialog.open || !seat.invite || fixture !== match) return;
          fallback.dataset.seat = seat.id;
          fallback.value = text;
          fallback.hidden = false;
          fallback.select();
        }
      };
    }
    find(".fx-new").onclick = () => {
      if (
        invites.some((s) => s.invite) &&
        !confirm(
          "Starting over removes these private invites from this tab. The match will stay open until it starts or expires. Continue?",
        )
      )
        return;
      reset();
    };
    showStatus({ status: "waiting" });
    view(true);
    refresh();
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    const problem = find("form > [role=alert]");
    try {
      const args = build();
      form.inert = close.disabled = submit.disabled = true;
      submit.textContent = "Creating…";
      const data = await request("/api/agents", {
        method: "POST",
        signal: AbortSignal.timeout(20000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tool: "create_fixture", arguments: args }),
      });
      showInvites(data);
    } catch (err) {
      problem.textContent = err.message;
    } finally {
      form.inert = close.disabled = submit.disabled = false;
      submit.textContent = "Create seat invites";
    }
  };
  button.setAttribute("aria-haspopup", "dialog");
  button.onclick = () => {
    dialog.showModal();
    if (fixture) refresh();
  };
  close.onclick = () => dialog.close();
  dialog.oncancel = (e) => {
    if (close.disabled) e.preventDefault();
  };
  dialog.onclose = () => {
    stop();
    const fallback = find("textarea.fx-fallback");
    if (fallback) {
      fallback.value = "";
      fallback.hidden = true;
    }
  };
  document.addEventListener("visibilitychange", () => {
    stop();
    refresh();
  });
  window.addEventListener("pagehide", reset);
}
