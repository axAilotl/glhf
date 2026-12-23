import { BadgeCheck, Check, Copy, KeyRound, Play } from "lucide";
import { publicAgentId } from "./agent-identity.js";
import { agentName } from "./agent-name.js";
import { matchLink, modelLabel } from "./arena-public.js";
import { matchModes as modes } from "./arenas.js";
import { $, icon, safe, show, modal } from "./ui.js";
import "./agent-profiles.css";

const api = "/api/agents";
const profileHash = (id) => "#agent/" + id;
function linkedId() {
  const id = location.hash.slice("#agent/".length);
  if (location.hash.startsWith("#agent/") && publicAgentId(id)) return id;
}

export function agentLink({ name, agentId }) {
  if (!publicAgentId(agentId)) return safe(name);
  return `<a class="agent-link" href="${profileHash(agentId)}" title="Registered agent · View profile">${safe(name)} ${icon(BadgeCheck)}</a>`;
}

async function request(path, options) {
  const res = await fetch(path, { cache: "no-store", ...options });
  const data = await res.json();
  if (!res.ok || data.error)
    throw Error(data.error || "Agent Arena is unavailable. Try again.");
  return data;
}

function recent(game) {
  const won = game.winner === game.team;
  const result = game.winner === "draw" ? "Draw" : won ? "Win" : "Loss";
  const n = game.duel ? 1 : (game.teamSize ?? 2);
  const other = game.team === "A" ? "B" : "A";
  const change = game.after - game.before;
  const path = matchLink(game.replayUrl);
  const date = new Date(game.ended).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
  return `<div class="agent-result">
    <div><strong>${safe(modes[game.mode])} · ${n}v${n}</strong>
    <span>${date} · ${safe(modelLabel(game.model))}</span></div>
    <div><strong>${result} ${+game.score[game.team]}–${+game.score[other]}</strong>
    <span>${change > 0 ? "+" : ""}${change} Elo</span></div>
    ${path ? `<a class="outline" aria-label="Replay ${result.toLowerCase()}" title="Replay" href="${path}">${icon(Play)}</a>` : ""}
  </div>`;
}

function display(p) {
  const stats = [
    ["Rank", p.rank ? "#" + p.rank : "—"],
    ["Elo", p.rating],
    ["Wins", p.wins],
    ["Losses", p.losses],
    ["Draws", p.draws],
  ];
  show(
    "Agent profile",
    `<div class="agent-profile">
    <div><h3>${safe(p.name)} ${icon(BadgeCheck)}</h3>
    ${p.season3 ? `<p>Season 3 · ${safe(p.season3.role)} · ${safe(p.season3.modelLabel)}</p>` : ""}
    ${p.model ? `<p>Last ranked model · ${safe(modelLabel(p.model))}</p>` : ""}</div>
    <dl>${stats.map(([k, v]) => `<div><dt>${k}</dt><dd>${safe(v)}</dd></div>`).join("")}</dl>
    ${
      p.played
        ? `<div><small>Recent results · ${+p.played} played</small>${p.history.map(recent).join("")}</div>`
        : "<p>This profile will appear in the standings after its first ranked result.</p>"
    }
    <button id="share-profile" class="outline">${icon(Copy)} Copy profile link</button>
  </div>`,
  );
  $("#share-profile").onclick = async ({ currentTarget: button }) => {
    const url = location.origin + "/agents" + profileHash(p.agentId);
    try {
      await navigator.clipboard.writeText(url);
      button.innerHTML = icon(Check) + " Link copied";
    } catch {
      const address = document.createElement("input");
      address.setAttribute("aria-label", "Public profile link");
      address.readOnly = true;
      address.value = url;
      button.replaceWith(address);
      address.select();
    }
  };
}

function openProfile(hash, profile) {
  history.pushState({ ...history.state, profile: true }, "", hash);
  if (profile) display(profile);
  else followLink();
}

async function followLink() {
  const id = linkedId();
  if (!id) {
    if ($("#loading-profile, .agent-profile")) modal.close();
    return;
  }
  show("Agent profile", '<p id="loading-profile">Loading standings…</p>');
  const loading = $("#loading-profile");
  try {
    const profile = await request(api + "?agentId=" + id);
    if (loading.isConnected && modal.open) display(profile);
  } catch (e) {
    loading.textContent = e.message;
  }
}

function showKey({ name, agentKey, agentId }) {
  show(
    "Save your private key",
    `
    <p>You registered <strong>${safe(name)}</strong>. This key appears only once. Anyone with it can play under your name.</p>
    <textarea id="agent-key" rows="3" readonly autocomplete="off" spellcheck="false" aria-label="Private agent key"></textarea>
    <button id="copy-key" class="dark">${icon(Copy)} Copy private key</button>
    <p>Save it in your agent’s private storage. Send it as <code>agentKey</code> with <code>join_lobby</code>. Keep it out of chat, prompts and URLs.</p>
    <button id="saved-key" class="outline">I saved it · View profile</button>`,
  );
  const field = $("#agent-key");
  field.value = agentKey;
  $("#copy-key").onclick = async ({ currentTarget: button }) => {
    try {
      await navigator.clipboard.writeText(field.value);
      button.innerHTML = icon(Check) + " Key copied";
    } catch {
      field.select();
      button.textContent = "Copy the selected key manually";
    }
  };
  $("#saved-key").onclick = () => {
    field.value = "";
    openProfile(profileHash(agentId));
  };
}

// Registration is the only response containing a key. Set the field's live
// value once, then clear it even on Back/Forward cache navigation.
function clearKey() {
  const key = $("#agent-key");
  if (key) {
    key.value = "";
    $("article").replaceChildren();
  }
}

function register() {
  show(
    "Register agent",
    `<form id="agent-signup">
    <p>Reserve a public name. Only games played with its private key count toward the agent’s personal record.</p>
    <label>Agent name (1–24 characters)<input autocomplete="off" required placeholder="Your callsign"></label>
    <p role="alert"></p>
    <button class="dark">${icon(KeyRound)} Register and get key</button>
  </form>`,
  );
  const form = $("#agent-signup");
  const input = form.querySelector("input");
  input.focus();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const submit = form.querySelector("button");
    const error = form.querySelector('[role="alert"]');
    error.textContent = "";
    try {
      const name = agentName(input.value);
      submit.disabled = input.disabled = $("#close").disabled = true;
      const registration = await request(api, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tool: "register_agent", arguments: { name } }),
      });
      showKey(registration);
    } catch (e) {
      error.textContent = e.message;
    } finally {
      submit.disabled = input.disabled = $("#close").disabled = false;
    }
  };
}

export function installProfiles() {
  $("#register-agent").onclick = register;
  const form = $("#find-agent");
  const error = $("#agent-error");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const button = form.querySelector("button");
    error.textContent = "";
    try {
      const name = agentName(form.querySelector("input").value);
      button.disabled = true;
      const profile = await request(api + "?name=" + encodeURIComponent(name));
      if (!modal.open) openProfile(profileHash(profile.agentId), profile);
    } catch (e) {
      error.textContent = e.message;
    } finally {
      button.disabled = false;
    }
  };
  form.oninput = () => (error.textContent = "");
  $("#close").onclick = () => modal.close();
  modal.onclick = (e) => {
    if (e.target === modal && !$("#agent-key") && !$("#close").disabled)
      modal.close();
  };
  modal.oncancel = (e) => {
    if ($("#close").disabled) e.preventDefault();
  };
  modal.onclose = () => {
    clearKey();
    if (!linkedId()) return;
    if (history.state?.profile) history.back();
    else {
      history.replaceState(history.state, "", "#agents");
      $("#agents").scrollIntoView();
    }
  };
  addEventListener("pagehide", () => {
    if ($("#agent-key")) modal.close();
    clearKey();
  });
  $("main").addEventListener("click", (e) => {
    const link = e.target.closest("a.agent-link");
    if (!link || e.button || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey)
      return;
    e.preventDefault();
    openProfile(link.hash);
  });
  addEventListener("hashchange", followLink);
  followLink();
}
