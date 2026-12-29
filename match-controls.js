import { gearStatus, noTargets } from "./gear-status.js";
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
import {
  speaker,
  channelName,
  openLog,
  spectatorFeed,
  radioBadge,
  feedRow,
} from "./match-log.js";
import { matchRadio } from "./match-radio.js";
import { captionText, chatChannels, chatLimits } from "./match-view.js";
import { boothOverlay } from "./booth-overlay.js";
import { kitDetails } from "./gear-facts.js";
import { seat, shipPreview } from "./match-hud.js";

export const movement = ["north", "east", "south", "west", "climb"];
const labels = {
  special: "Reset",
  grapple: "Grapple",
  trample: "Trample",
  jump: "Jump",
  leap: "Jump",
  ask: "Ask",
  throw: "Throw",
  break: "Break",
  handoff: "Handoff",
  drop: "Drop cargo",
  scan: "Scan",
  help: "Recruit",
  follow: "Follow",
  stay: "Stay",
  restart: "Restart",
  dispatch: "Dispatch",
  shove: "Shove",
};
export function actionName(a, key) {
  if (key === "gear") return a.gear;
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
    ? splits?.[aim === "gear" ? "use" : aim]
    : Object.values(splits ?? {}).find((row) => row.length);
  const actions = parts
    .map(
      (k) =>
        `<button data-do="${k}" ${k === "use" ? 'title="' + safe(kitDetails(a.gear)) + '"' : ""} aria-pressed="${aim === k}">${targets[k].length > 1 ? icon(Crosshair) : ""}${actionName(a, k)}</button>`,
    )
    .concat(
      // A chassis move on its cooldown keeps its place in the row.
      ["jump", "leap", "trample"]
        .filter((k) => a.cooldowns[k])
        .map(
          (k) =>
            `<button disabled>${labels[k]} · ready in ${a.cooldowns[k]}</button>`,
        ),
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
       ) => `<button data-do="${a.gear === name ? "gear" : "swap"}" aria-pressed="${a.gear === name}" ${a.gear !== name && !targets.swap ? "disabled" : ""} title="${safe(kitDetails(name))}">
     ${a.gear === name ? "" : icon(Repeat)}<span>${name}<small>${gearStatus(a, name)}</small></span></button>`,
     )
     .join("")}</div>
   <div class="mp-acts">${actions || `<span>${noTargets(s.options)}</span>`}${accept}</div>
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
  const feed = spectatorFeed();
  const box = document.querySelector("#mp-caption");
  const booth = boothOverlay();
  const radio = matchRadio((c, aloud) => {
    box.hidden = !c;
    box.classList.toggle("aloud", !!aloud);
    if (c)
      box.innerHTML =
        radioBadge(c) +
        "<span><b>" +
        safe(
          (seat(current, c.seat)?.name ?? speaker(current, c)) +
            " · " +
            channelName(c),
        ) +
        "</b>" +
        safe(captionText(c)) +
        "</span>";
  }, booth.caption);
  let channel = "Team",
    chosen,
    scrollKey;
  root.innerHTML = `<div class="row"><h3>${icon(Radio)}Comms</h3>
  <button class="outline" id="show-log" hidden>Transcript</button></div>
  <div class="mp-channels"></div>
  <div id="mp-lines" role="log" aria-live="polite"></div>
  <form id="mp-form"><select aria-label="Message channel"><option>Team</option><option>All</option></select>
  <input aria-label="Message" placeholder="Message your team" maxlength="${chatLimits.Team.chars}" required autocomplete="off"><button aria-label="Send" title="Send message">${icon(Send)}</button></form>
  <div id="mp-pings"></div>`;
  const form = root.querySelector("form"),
    select = form.querySelector("select"),
    field = form.querySelector("input");
  const lines = root.querySelector("#mp-lines");
  const logButton = root.querySelector("#show-log");
  logButton.onclick = () => openLog(current, playback, feed.liveNotes);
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
    const { silence, at, call, jump, player } = b.dataset;
    if (jump != null) return playback?.seek(Number(jump), player);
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
    const watching = !s.selfSeat;
    const entries = watching
      ? feed.entries(s, replay, frames)
      : (s.comms ?? []);
    chosen = selected;
    const playing =
      !replay &&
      s.selfSeat &&
      s.phase === "playing" &&
      seat(s, s.selfSeat)?.control === "Human";
    form.hidden = !playing;
    // Nobody has teammates in a rumble, so it has no Team chat and no pings.
    const alone = !chatChannels(s.mode).includes("Team");
    if (alone) channel = select.value = "All";
    select.hidden = alone;
    const canReadTeam = !alone && (!!s.selfSeat || s.broadcast);
    const channels = canReadTeam ? ["Team", "All"] : ["All"];
    if (s.mode === "escort" && s.patrol.length) channels.push("Picket");
    if (watching) channels.push("Booth");
    root.querySelector(".mp-channels").innerHTML = channels
      .map(
        (channel) =>
          `<button data-silence="${channel}" aria-pressed="${muted.has(channel)}" aria-label="Mute ${channel}">${icon(muted.has(channel) ? VolumeX : Volume2)}${channel}</button>`,
      )
      .join("");
    const recent = entries.filter(
      (c) =>
        c.channel === "All" ||
        c.channel === "Picket" ||
        (watching && (c.channel === "Booth" || c.channel === "Note")) ||
        (c.channel === "Team" &&
          canReadTeam &&
          (watching || c.seat[0] === s.selfSeat[0])),
    );
    booth.show(watching && !muted.has("Booth"));
    if (watching) booth.frame(s, replay);
    radio.update(recent, replay, muted, s.seq, s.seats);
    const usedText = recent.filter(
      (c) => c.seat === s.selfSeat && !c.ping && c.channel === channel,
    ).length;
    const usedPing = recent.filter(
      (c) => c.seat === s.selfSeat && c.ping,
    ).length;
    field.maxLength = chatLimits[channel].chars;
    field.disabled = form.querySelector("button").disabled =
      usedText >= chatLimits[channel].match;
    field.placeholder = field.disabled
      ? channel + " match limit reached"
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
        .map((c) => feedRow(s, c, replay))
        .join("") || "<p>No messages yet</p>";
    if (log !== scrollKey) {
      const bottom =
        lines.scrollHeight - lines.clientHeight - lines.scrollTop < 12;
      lines.innerHTML = log;
      if (bottom || !scrollKey) lines.scrollTop = lines.scrollHeight;
      scrollKey = log;
    }
    root.querySelector("#mp-pings").innerHTML =
      playing && !alone
        ? `<span>Team ping</span>${["GO", "HOLD", "PASS", "HELP"].map((p) => `<button data-call="${p}" aria-pressed="${chosen === p}" ${usedPing >= chatLimits.ping.match ? "disabled" : ""}>${p}</button>`).join("")}`
        : "";
    const e = s.lastEvent;
    const note =
      watching &&
      e &&
      visible.findLast(
        (c) =>
          c.channel === "Note" &&
          c.turnIndex === e.turnIndex &&
          c.seat === e.seat,
      );
    return { pings: visible.filter((c) => c.ping), note };
  }
  return {
    update,
    stepped: booth.stepped,
    destroy() {
      radio.destroy();
      booth.destroy();
    },
  };
}
