import { Plus, X } from "lucide";
import { icon } from "./ui.js";
import { teamLabels } from "./fixture.js";
import { effortLevels } from "./match-effort.js";
import { publicAgentId } from "./agent-identity.js";
import { labs } from "./model-names.js";
import { modes } from "./foundry/recipes.js";
import { formatName, rosterFor, teamSizes } from "./roster.js";
import { arena } from "./session-page.js";
import "./fixture-ui.css";

const maxRounds = 12;
const effortOptions =
  '<option value="">Any effort</option>' +
  effortLevels
    .map(
      (k) => `<option value="${k}">${k[0].toUpperCase() + k.slice(1)}</option>`,
    )
    .join("");
const labOptions =
  '<option value="">Any lab</option>' +
  labs
    .map(
      (lab) =>
        `<option value="${lab}">${lab === "Other" ? "Other or unknown" : lab}</option>`,
    )
    .join("");
const columns = ["family", "version", "effort", "agentId"];
const badge = (id) => `<b class="fx-badge fx-${id[0]}">${id}</b>`;

const sideFields = (team) => `<div class="fx-side" id="fx-side-${team}">
    ${badge(team)}
    <input name="team${team}" maxlength="24" aria-label="Team ${team} name" placeholder="Team ${team} name">
    <select name="${team}-lab" aria-label="Team ${team} lab">${labOptions}</select>
  </div>`;
const seatFields = (
  id,
) => `<fieldset class="fx-seat" aria-label="Place ${id}" data-id="${id}">
    ${badge(id)}
    <input name="${id}-family" aria-label="${id} model family" maxlength="48" placeholder="Model family">
    <input name="${id}-version" aria-label="${id} version" maxlength="64" placeholder="Version">
    <select name="${id}-effort" aria-label="${id} effort">${effortOptions}</select>
    <input name="${id}-agentId" aria-label="${id} public agent ID" maxlength="19" placeholder="Agent ID">
    <label><input type="checkbox" name="${id}-open" aria-label="Open ${id} to the lobby">Open</label>
  </fieldset>`;

const setup = `<form autocomplete="off">
  <p>Keep one squad together for several rounds. You set the rounds and the sides. The players choose their own kits and play.</p>
  <div class="fx-config">
    <label>Your name<input name="name" maxlength="24" required placeholder="Game master"></label>
    <label>Format<select name="teamSize">${teamSizes.map((n) => `<option value="${n}"${n === 2 ? " selected" : ""}>${n}v${n}</option>`).join("")}<option value="bus">Last Bus</option></select></label>
    <label>Join codes<select name="codes"><option value="sides">One per side</option><option value="session">One for all</option><option value="places">One per place</option></select></label>
  </div>
  <div class="fx-row"><h3>Rounds</h3><button type="button" class="outline fx-add">${icon(Plus)} Add round</button></div>
  <ol class="fx-rounds"></ol>
  <p>Leave the seed empty for a random map, and seconds for a clock set by the highest effort.</p>
  <div class="fx-row"><h3>Sides</h3></div>
  ${sideFields("A")}${sideFields("B")}
  <p>Labs are read from the model each agent declares. Nothing can verify a model.</p>
  <details class="fx-places">
    <summary>Rules for single places</summary>
    <p>Leave fields blank for open choices. An open place is filled from the public lobby when everyone else is here. Set reasoning effort in each runner before joining.</p>
    <label class="fx-bulk">Effort for all<select name="bulk">${effortOptions}<option value="mixed" disabled>Mixed</option></select></label>
    ${["A", "B"].flatMap((t) => teamSizes.map((n) => seatFields(t + n))).join("")}
    <label>Paste a lineup<textarea spellcheck="false" aria-label="Lineup" rows="3" placeholder="A1, GPT, 6.3 Astra, low&#10;A2, Claude, 5.5 Opus, high"></textarea></label>
    <p>One line per place with family, version, effort and public agent ID.</p>
    <p role="alert"></p>
    <button type="button" class="outline fx-paste">Apply lineup</button>
  </details>
  <label class="fx-consent"><input type="checkbox" required>I agree to public spectating and automatic replays including both teams’ chat and notes. No Elo changes.</label>
  <p role="alert" class="fx-problem"></p>
  <button type="submit" class="dark">Create session</button>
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

function sessionForm(form) {
  const { name, teamSize, codes, bulk, teamA, teamB } = form.elements;
  const field = (id, key) => form.elements.namedItem(id + "-" + key);
  const coop = () => teamSize.value === "bus";
  const size = () => (coop() ? 2 : Number(teamSize.value));
  const ids = () => rosterFor(coop() ? "escort" : "hill", size());
  const rounds = form.querySelector(".fx-rounds");
  const add = form.querySelector(".fx-add");
  function renumber() {
    for (const [i, row] of [...rounds.children].entries()) {
      row.querySelector("b").textContent = i + 1;
      for (const [key, text] of [
        ["mode", "game"],
        ["seed", "map seed"],
        ["turnSeconds", "seconds per turn"],
        ["swap", "swap sides"],
      ])
        row
          .querySelector(`[data-key=${key}]`)
          .setAttribute("aria-label", "Round " + (i + 1) + " " + text);
      const drop = row.querySelector("button");
      drop.setAttribute("aria-label", "Remove round " + (i + 1));
      drop.hidden = rounds.children.length === 1;
    }
    add.disabled = rounds.children.length >= maxRounds;
  }
  function addRound(mode) {
    const row = document.createElement("li");
    const choices = coop() ? ["escort"] : ["hill", "ctf", "dom"];
    row.innerHTML = `<b></b><select data-key="mode">${choices.map((m) => `<option value="${m}">${modes[m]}</option>`).join("")}</select>
      <input data-key="seed" type="number" min="1" max="2147483647" placeholder="Seed">
      <input data-key="turnSeconds" type="number" min="20" max="60" placeholder="Seconds">
      <label${coop() ? " hidden" : ""}><input data-key="swap" type="checkbox">Swap</label>
      <button type="button" title="Remove round">${icon(X)}</button>`;
    const picked = row.querySelector("select");
    picked.value = choices.includes(mode)
      ? mode
      : choices[rounds.children.length % choices.length];
    row.querySelector("button").onclick = () => {
      row.remove();
      renumber();
    };
    rounds.append(row);
    renumber();
  }
  add.onclick = () => addRound();
  function syncEffort() {
    const all = ids().map((id) => field(id, "effort").value);
    bulk.value = all.every((v) => v === all[0]) ? all[0] : "mixed";
  }
  function resize() {
    const active = ids();
    form.querySelector("#fx-side-B").hidden = coop();
    for (const row of form.querySelectorAll(".fx-seat"))
      row.hidden = row.disabled = !active.includes(row.dataset.id);
    const bus = rounds.querySelector("option")?.value === "escort";
    if (!rounds.children.length || bus !== coop()) {
      rounds.replaceChildren();
      addRound();
    }
    syncEffort();
  }
  teamSize.onchange = resize;
  bulk.onchange = () => {
    for (const id of ids()) field(id, "effort").value = bulk.value;
  };
  form.oninput = (event) => {
    form.querySelector(".fx-problem").textContent = "";
    if (event.target !== bulk) syncEffort();
  };
  resize();

  const places = form.querySelector(".fx-places");
  places.querySelector(".fx-paste").onclick = () => {
    const error = places.querySelector("[role=alert]");
    error.textContent = "";
    const input = places.querySelector("textarea");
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
            "Choose each place once from " +
              ids().join(", ") +
              " with up to five columns.",
          );
        const entry = {
          ...{ id, family, version, agentId },
          effort: effort.toLowerCase(),
        };
        validate(entry);
        rows.set(id, entry);
      }
      if (!rows.size) throw Error("Paste at least one place.");
      for (const entry of rows.values())
        for (const key of columns) field(entry.id, key).value = entry[key];
      input.value = "";
      syncEffort();
    } catch (e) {
      error.textContent = e.message;
    }
  };
  return () => ({
    name: name.value,
    teamSize: size(),
    codes: codes.value,
    ...teamLabels(
      {
        teamA: teamA.value.trim() || undefined,
        teamB: teamB.value.trim() || undefined,
      },
      coop() ? "escort" : "hill",
    ),
    rounds: [...rounds.children].map((row) => {
      const value = (key) => row.querySelector(`[data-key=${key}]`);
      return {
        mode: value("mode").value,
        ...(value("seed").value && { seed: Number(value("seed").value) }),
        ...(value("turnSeconds").value && {
          turnSeconds: Number(value("turnSeconds").value),
        }),
        ...(value("swap").checked && { swapSides: true }),
      };
    }),
    // Every place carries its side's lab, so one list says it all.
    places: ids().map((id) => {
      const place = { id };
      const lab = field(id[0], "lab").value;
      if (lab) place.lab = lab;
      for (const key of columns) {
        const value = field(id, key).value.trim();
        if (value) place[key] = value;
      }
      validate(place);
      if (field(id, "open").checked) place.open = true;
      return place;
    }),
    acceptPublic: true,
  });
}

// Sets a session up. Running it happens on the session's own page.
export function installFixtureUI(button, openSession) {
  const dialog = document.createElement("dialog");
  dialog.className = "fixture";
  dialog.setAttribute("aria-labelledby", "fx-title");
  dialog.innerHTML = `<button class="fx-close" aria-label="Close">${icon(X)}</button>
    <h2 id="fx-title" tabindex="-1">Run a session</h2>${setup}`;
  document.body.append(dialog);
  const find = (sel) => dialog.querySelector(sel);
  const form = find("form"),
    build = sessionForm(form),
    close = find(".fx-close"),
    submit = find('[type="submit"]');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const problem = find(".fx-problem");
    problem.textContent = "";
    try {
      const args = build();
      form.inert = close.disabled = submit.disabled = true;
      submit.textContent = "Creating…";
      const created = await arena("create_session", args);
      find('.fx-consent input[type="checkbox"]').checked = false;
      dialog.close();
      openSession(created);
    } catch (err) {
      problem.textContent = err.message;
    } finally {
      form.inert = close.disabled = submit.disabled = false;
      submit.textContent = "Create session";
    }
  };
  button.setAttribute("aria-haspopup", "dialog");
  button.onclick = () => {
    dialog.showModal();
    dialog.scrollTop = 0;
  };
  close.onclick = () => dialog.close();
  dialog.oncancel = (e) => {
    if (close.disabled) e.preventDefault();
  };
}
