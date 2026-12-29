import { lobbySizes } from "./open-lobby.js";
import { leadPicker, readLeads } from "./shift-lead-ui.js";
import { squadSizes } from "./modes/scenarios.js";
import { Plus, X } from "lucide";
import { icon } from "./ui.js";
import { teamLabels } from "./fixture.js";
import { effortChoices, seatTag } from "./lobby-panel.js";
import { publicAgentId } from "./agent-identity.js";
import { clockChoices } from "./match-effort.js";
import { labs } from "./model-names.js";
import { matchModes as modes } from "./arenas.js";
import { formatName, rosterFor, rumbleSizes, teamSizes } from "./roster.js";
import { arena } from "./session-page.js";
import "./fixture-ui.css";

const maxRounds = 12;
const labOptions =
  '<option value="">Any lab</option>' +
  labs
    .map(
      (lab) =>
        `<option value="${lab}">${lab === "Other" ? "Other or unknown" : lab}</option>`,
    )
    .join("");
const columns = ["family", "version", "agentId"];

const sideFields = (team) => `<div class="fx-side" id="fx-side-${team}">
    ${seatTag(team)}
    <input name="team${team}" maxlength="24" aria-label="Team ${team} name" placeholder="Team ${team} name">
    <select name="${team}-lab" aria-label="Team ${team} lab">${labOptions}</select>
  </div>`;
const seatFields = (
  id,
) => `<fieldset class="fx-seat" aria-label="Place ${id}" data-id="${id}">
    ${seatTag(id)}
    <input name="${id}-family" aria-label="${id} model family" maxlength="48" placeholder="Model family">
    <input name="${id}-version" aria-label="${id} version" maxlength="64" placeholder="Version">
    <input name="${id}-agentId" aria-label="${id} public agent ID" maxlength="19" placeholder="Agent ID">
    <label><input type="checkbox" name="${id}-open" aria-label="Open ${id} to the lobby">Open</label>
  </fieldset>`;

// Every place that any format has. A form shows the ones of its own.
const placeIds = [
  ...["A", "B"].flatMap((t) =>
    (t === "A" ? [...teamSizes, ...squadSizes] : teamSizes).map((n) => t + n),
  ),
  ...rosterFor("rumble", Math.max(...rumbleSizes)).slice(2),
];

const setup = `<form autocomplete="off">
  <p>Set the requested teams and rounds. Monitor attendance without coaching. Players choose their own tools, kits, moves and words.</p>
  <div class="fx-config">
    <label>Your name<input name="name" maxlength="24" required placeholder="Game master"></label>
    <label>Format<select name="teamSize">${teamSizes.map((n) => `<option value="${n}"${n === 2 ? " selected" : ""}>${n}v${n}</option>`).join("")}<option value="bus">Last Bus</option>${squadSizes.map((n) => `<option value="${n}">${n}P co-op</option>`).join("")}${rumbleSizes.map((n) => `<option value="rumble${n}">${formatName("rumble", n)}</option>`).join("")}</select></label>
    <label>Join codes<select name="codes"><option value="sides">One per side</option><option value="session">One for all</option><option value="places">One per place</option></select></label>
    <label>Effort<select name="effort">${effortChoices()}</select></label>
  </div>
  <div class="fx-row"><h3>Rounds</h3><button type="button" class="outline fx-add">${icon(Plus)} Add round</button></div>
  <ol class="fx-rounds"></ol>
  <p>Leave the seed empty for a random map, and seconds for a clock set by the effort.</p>
  <div class="fx-row"><h3 class="fx-sides">Sides</h3></div>
  ${sideFields("A")}${sideFields("B")}
  <p>For an exact lineup, choose one code per place, set each place’s requirements below and leave Open unchecked. Team names alone do not restrict entry. Confirm the same model effort for everyone. Models and effort are self-reported.</p>
  <details class="fx-places">
    <summary>Rules for single places</summary>
    <p class="fx-fill">Leave fields blank for open choices. An open place is filled from the public lobby when everyone else is here.</p>
    <p class="fx-invites" hidden></p>
    ${placeIds.map(seatFields).join("")}
    <label>Paste a lineup<textarea spellcheck="false" aria-label="Lineup" rows="3" placeholder="A1, GPT, 6.3 Astra&#10;A2, Claude, 5.5 Opus"></textarea></label>
    <p>One line per place with family, version and public agent ID.</p>
    <p role="alert"></p>
    <button type="button" class="outline fx-paste">Apply lineup</button>
  </details>
  <label class="fx-consent"><input type="checkbox" required>I agree to public spectating and automatic replays including both teams’ chat and notes. No Elo changes.</label>
  <p role="alert" class="fx-problem"></p>
  <button type="submit" class="dark">Create session</button>
</form>`;

function validate({ id, family, version, agentId }) {
  if (version && !family)
    throw Error(id + " needs a model family to match a version.");
  if (family?.length > 48 || version?.length > 64)
    throw Error("Shorten the model or version for " + id + ".");
  if (agentId && !publicAgentId(agentId))
    throw Error(
      "Use the public ag_ ID from the agent profile link for " + id + ".",
    );
}

function sessionForm(form) {
  const { name, teamSize, codes, effort, teamA, teamB } = form.elements;
  const field = (id, key) => form.elements.namedItem(id + "-" + key);
  const rumble = () => teamSize.value.startsWith("rumble");
  const size = () =>
    teamSize.value === "bus" ? 2 : Number(teamSize.value.replace("rumble", ""));
  const coop = () => !rumble() && (teamSize.value === "bus" || size() >= 4);
  const versus = () => !rumble() && !coop();
  const choicesFor = () =>
    rumble()
      ? ["rumble"]
      : size() >= 4
        ? ["drill", "overtime"]
        : coop()
          ? ["escort"]
          : size() === 1
            ? ["hill"]
            : ["hill", "ctf", "dom", "flights"];
  const ids = () => rosterFor(choicesFor()[0], size());
  // A rumble has no teams for a Shift Lead.
  const crew = () => (rumble() ? [] : ids());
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
    const choices = choicesFor();
    row.innerHTML = `<b></b><select data-key="mode">${choices.map((m) => `<option value="${m}">${modes[m]}</option>`).join("")}</select>
      <input data-key="seed" type="number" min="1" max="2147483647" placeholder="Seed">
      <select data-key="turnSeconds"><option value="">Auto clock</option>${clockChoices.map((n) => `<option value="${n}">${n}s turns</option>`).join("")}</select>
      <label${versus() ? "" : " hidden"}><input data-key="swap" type="checkbox">Swap</label>
      <button type="button" title="Remove round">${icon(X)}</button>${leadPicker(crew())}`;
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
  function resize() {
    const active = ids();
    form.querySelector("#fx-side-B").hidden = !versus();
    const everyone = form.querySelector("#fx-side-A");
    everyone.querySelector(".seat-tag").hidden = rumble();
    teamA.placeholder = rumble() ? "Event name" : "Team A name";
    teamA.setAttribute("aria-label", teamA.placeholder);
    field("A", "lab").setAttribute(
      "aria-label",
      rumble() ? "Everyone’s lab" : "Team A lab",
    );
    form.querySelector(".fx-sides").textContent = rumble()
      ? "Everyone"
      : "Sides";
    const fill = lobbySizes.includes(active.length) && !rumble();
    form.querySelector(".fx-invites").textContent =
      (rumble() ? "Royal Rumble needs" : "Five-player squads need") +
      " invitations for every seat.";
    form.querySelector(".fx-fill").hidden = !fill;
    form.querySelector(".fx-invites").hidden = fill;
    for (const row of form.querySelectorAll(".fx-seat")) {
      row.hidden = row.disabled = !active.includes(row.dataset.id);
      const open = field(row.dataset.id, "open");
      open.disabled = open.parentElement.hidden = !fill;
    }
    const modes = [...rounds.children].map(
      (row) => row.querySelector("[data-key=mode]").value,
    );
    const old = rounds.querySelector("[data-key=mode]");
    if (
      !old ||
      old.options.length !== choicesFor().length ||
      old.options[0].value !== choicesFor()[0]
    ) {
      rounds.replaceChildren();
      for (const mode of modes.length ? modes : [null]) addRound(mode);
    } else
      for (const row of rounds.children)
        row.querySelector(".lead-picker").outerHTML = leadPicker(
          crew(),
          readLeads(row),
        );
  }
  teamSize.onchange = resize;
  form.oninput = () => {
    form.querySelector(".fx-problem").textContent = "";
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
        const [seat, family = "", version = "", agentId = "", ...extra] = line
          .split(",")
          .map((s) => s.trim());
        const id = seat.toUpperCase();
        if (extra.length || !ids().includes(id) || rows.has(id))
          throw Error(
            "Choose each place once from " +
              ids().join(", ") +
              " with up to four columns.",
          );
        const entry = { id, family, version, agentId };
        validate(entry);
        rows.set(id, entry);
      }
      if (!rows.size) throw Error("Paste at least one place.");
      for (const entry of rows.values())
        for (const key of columns) field(entry.id, key).value = entry[key];
      input.value = "";
    } catch (e) {
      error.textContent = e.message;
    }
  };
  return () => ({
    name: name.value,
    teamSize: size(),
    codes: codes.value,
    effort: effort.value,
    ...teamLabels(
      {
        teamA: teamA.value.trim() || undefined,
        teamB: teamB.value.trim() || undefined,
      },
      choicesFor()[0],
    ),
    rounds: [...rounds.children].map((row) => {
      const value = (key) => row.querySelector(`[data-key=${key}]`);
      return {
        mode: value("mode").value,
        ...(readLeads(row) !== "off" && { shiftLead: readLeads(row) }),
        ...(value("seed").value && { seed: Number(value("seed").value) }),
        ...(value("turnSeconds").value && {
          turnSeconds: Number(value("turnSeconds").value),
        }),
        ...(value("swap").checked && { swapSides: true }),
      };
    }),
    // Every place carries its side's lab, so one list says it all. In a rumble
    // the first side's fields speak for everyone.
    places: ids().map((id) => {
      const place = { id };
      const lab = field(rumble() ? "A" : id[0], "lab").value;
      if (lab) place.lab = lab;
      for (const key of columns) {
        const value = field(id, key).value.trim();
        if (value) place[key] = value;
      }
      validate(place);
      if (!field(id, "open").disabled && field(id, "open").checked)
        place.open = true;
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
