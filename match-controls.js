import {
  ArrowUp,
  ArrowRight,
  ArrowDown,
  ArrowLeft,
  ChevronsRight,
  Repeat,
  StepForward,
  Crosshair,
  Check,
  Send,
  VolumeX,
  Volume2,
  Radio,
} from "lucide";
import { icon, safe } from "./ui.js";
import { speaker, channelName, decision, openLog } from "./match-log.js";
import { matchRadio } from "./match-radio.js";
import { same } from "./board.js";
import { kitDetails } from "./match-kit.js";
import { badge, seat, shipPreview, tileName } from "./match-hud.js";

export const movement = ["north", "east", "south", "west", "climb"];
const labels = {
  special: "Reset",
  grapple: "Grapple",
  trample: "Trample",
  ask: "Ask",
  throw: "Throw",
  break: "Break",
  handoff: "Handoff",
  help: "Recruit",
  follow: "Follow",
  stay: "Stay",
  restart: "Restart",
  dispatch: "Dispatch",
  shove: "Shove",
};
export function actionName(a, key) {
  if (key === "use_utility")
    return a.utility === "Forklift"
      ? a.carry
        ? "Set down"
        : "Lift"
      : "Use " + a.utility;
  if (key === "use")
    return a.gear === "Forklift"
      ? a.carry
        ? "Set down"
        : "Lift"
      : "Use " + a.gear;
  if (key === "box") return "Box ×" + a.boxes;
  return labels[key] ?? key;
}
export function single(options, dir) {
  return options.routes.find((r) => r.steps.length === 1 && r.steps[0] === dir);
}
function gearDetails(a, value) {
  if (a.cooldowns[value]) return "Ready in " + a.cooldowns[value];
  if (value === a.weapon)
    return a.maxAmmo ? a.ammo + "/" + a.maxAmmo + " ammo" : "Melee";
  if (value === "Jetpack") return a.jetCharges + "/3 charges";
  return "Utility";
}
export function controls(s, { aim, sprint, canMove, replay }) {
  if (s.phase === "ended" || replay || !s.selfSeat) return "";
  const a = seat(s, s.selfSeat);
  if (a.control !== "Human") return "";
  const { targets, splits } = s.options;
  const accept = targets.accept
    ? `<button class="mp-accept" data-do="accept" aria-pressed="${a.accept}">${a.accept ? icon(Check) : ""}Accept handoffs · ${a.accept ? "On" : "Off"}</button>`
    : "";
  if (!canMove) return accept;
  const parts = Object.keys(targets).filter(
    (k) =>
      !["accept", "swap", "wait"].includes(k) &&
      !(k === "use_utility" && a.gear === a.utility),
  );
  const parked = aim
    ? splits?.[aim]
    : Object.values(splits ?? {}).find((row) => row.length);
  const actions = parts
    .map(
      (k) =>
        `<button data-do="${k}" aria-pressed="${aim === k}">${targets[k].length > 1 ? icon(Crosshair) : ""}${actionName(a, k)}</button>`,
    )
    .join("");
  const buttons = movement
    .map((dir, i) => {
      const r = single(s.options, dir);
      if (i === 4 && !r) return "";
      const label =
        i === 4
          ? "Climb [C]"
          : icon([ArrowUp, ArrowRight, ArrowDown, ArrowLeft][i]) +
            ["W", "D", "S", "A"][i];
      return `<button aria-label="${dir}" data-step-dir="${dir}" ${!r || (r.sprint && !sprint && !a.sprintLeft) ? "disabled" : ""}>${label}</button>`;
    })
    .join("");
  return `<div class="match-controls">
   <div class="mp-slots">${[a.weapon, a.utility]
     .map(
       (
         name,
       ) => `<button data-do="swap" aria-pressed="${a.gear === name}" ${a.gear === name || !targets.swap ? "disabled" : ""} title="${safe(kitDetails(name))}">
     ${a.gear === name ? "" : icon(Repeat)}<span>${name}<small>${gearDetails(a, name)}</small></span></button>`,
     )
     .join("")}</div>
   <div class="mp-acts">${actions || "<span>No targets in range</span>"}${accept}</div>
   ${parked?.length ? '<p class="dispatch-preview">Jump parks ' + safe(parked.join(", ")) + "</p>" : ""}
   ${targets.dispatch ? '<p class="dispatch-preview">' + shipPreview(s) + "</p>" : ""}
   <div class="mp-steps">${buttons}
    ${!a.movesLeft && s.options.canSprint && !a.sprintLeft ? `<button id="mp-sprint" aria-pressed="${sprint}" title="Add 2 sprint steps on next movement · Shift+WASD">${icon(ChevronsRight)}Sprint</button>` : ""}
    <button data-do="wait">${icon(StepForward)}End turn</button>
   </div>
  </div>`;
}

export function createChat({ send, ping, mute, focus }) {
  const root = document.querySelector("#mp-chat");
  const muted = new Set();
  let current, playback;
  const notes = new Map();
  const box = document.querySelector("#mp-caption");
  const radio = matchRadio((c) => {
    box.hidden = !c;
    if (c)
      box.innerHTML =
        badge(c.seat) +
        "<span><b>" +
        safe(seat(current, c.seat)?.name) +
        " · " +
        channelName(c) +
        "</b>" +
        safe(c.text) +
        "</span>";
  });
  let channel = "Team",
    chosen,
    scrollKey;
  root.innerHTML = `<div class="row"><h3>${icon(Radio)}Comms</h3>
  <div class="mp-channels"></div><button class="outline" id="show-log" hidden>Transcript</button></div>
  <div id="mp-lines" role="log" aria-live="polite"></div>
  <form id="mp-form"><select aria-label="Message channel"><option>Team</option><option>All</option></select>
  <input aria-label="Message" placeholder="Message your team" maxlength="160" required autocomplete="off"><button aria-label="Send" title="One line per channel each round">${icon(Send)}</button></form>
  <div id="mp-pings"></div>`;
  const form = root.querySelector("form"),
    select = form.querySelector("select"),
    field = form.querySelector("input");
  const lines = root.querySelector("#mp-lines");
  const logButton = root.querySelector("#show-log");
  logButton.onclick = () => openLog(current, playback, notes.values());
  select.onchange = () => {
    channel = select.value;
    mute();
    field.focus();
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const text = field.value.trim();
    if (
      text &&
      (await send({ text, channel })) !== false &&
      field.value.trim() === text
    )
      field.value = "";
  };
  root.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const { silence, at, call } = b.dataset;
    if (silence) {
      if (muted.has(silence)) muted.delete(silence);
      else muted.add(silence);
      mute(silence, muted.has(silence));
    }
    if (at) focus(at.split(",").map(Number));
    if (call) ping(chosen === call ? null : call);
  });
  function update(s, selected, replay, frames = []) {
    current = s;
    playback = replay;
    logButton.hidden = !!s.selfSeat && !replay;
    if (!replay && !s.selfSeat)
      for (const frame of [...frames, s]) {
        const n = decision(frame.lastEvent);
        if (n) notes.set(n.seq, n);
      }
    chosen = selected;
    const playing =
      !replay &&
      s.selfSeat &&
      s.phase === "playing" &&
      seat(s, s.selfSeat)?.control === "Human";
    form.hidden = !playing;
    const canReadTeam = !!s.selfSeat || s.broadcast;
    root.querySelector(".mp-channels").innerHTML = (
      canReadTeam ? ["Team", "All"] : ["All"]
    )
      .map(
        (channel) =>
          `<button data-silence="${channel}" aria-pressed="${muted.has(channel)}" aria-label="Mute ${channel}">${icon(muted.has(channel) ? VolumeX : Volume2)}${channel}</button>`,
      )
      .join("");
    const recent = (s.comms ?? []).filter(
      (c) =>
        c.channel === "All" ||
        (canReadTeam && (!s.selfSeat || c.seat[0] === s.selfSeat[0])),
    );
    radio.update(recent, replay, muted);
    const any = (ping) =>
      recent.some(
        (c) =>
          c.seat === s.selfSeat &&
          s.round === c.round &&
          !!c.ping === ping &&
          (ping || c.channel === channel),
      );
    field.disabled = form.querySelector("button").disabled = any(false);
    field.placeholder = field.disabled
      ? channel + " sent this round"
      : channel === "Team"
        ? current.broadcast
          ? "Team · spectators can read"
          : "Message your team"
        : "Everyone can read this";
    const visible = recent.filter(
      (c) => !muted.has(c.channel) && (!c.ping || s.round - c.round < 2),
    );
    const log =
      visible
        .slice(-80)
        .map(
          (c) =>
            `<div>${badge(c.seat)}<span><small>${safe(speaker(s, c))} · ${channelName(c)} · R${c.round} · ${tileName(c.at)}</small>${c.ping ? `<button data-at="${c.at}">${safe(c.ping)} ${safe(s.board.landmarks.find((l) => same(l.at, c.at))?.name)} ↗</button>` : safe(c.text)}</span></div>`,
        )
        .join("") || "<p>No messages yet</p>";
    if (log !== scrollKey) {
      const bottom =
        lines.scrollHeight - lines.clientHeight - lines.scrollTop < 12;
      lines.innerHTML = log;
      if (bottom || !scrollKey) lines.scrollTop = lines.scrollHeight;
      scrollKey = log;
    }
    root.querySelector("#mp-pings").innerHTML = playing
      ? `<span>Team ping</span>${["GO", "HOLD", "PASS", "HELP"].map((p) => `<button data-call="${p}" aria-pressed="${chosen === p}" ${any(true) ? "disabled" : ""}>${p}</button>`).join("")}`
      : "";
    return visible.filter((c) => c.ping);
  }
  return { update, destroy: radio.destroy };
}
