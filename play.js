import {
  ArrowUp,
  ArrowLeft,
  ArrowDown,
  ArrowRight,
  StepForward,
  HardHat,
  MessageCircle,
  RotateCw,
  RotateCcw,
  Scan,
  Plus,
  Minus,
  Settings2,
  Repeat,
  History,
  Share2,
  NotebookPen,
} from "lucide";
import { $, icon, safe, show, modal, textPrompt } from "./ui.js";
import { kits } from "./catalog.js";
import { rotate, zoom } from "./scene.js";
import { dirs, distance } from "./game.js";
import { has } from "./board.js";
import { walkable } from "./interactions.js";
import { orderLabels } from "./director.js";
import { describe } from "./run.js";
export function overlay(s, replaying = false) {
  $("#overlay").innerHTML =
    `<div class="row map-title"><span class="tagline"><i class="stripe"></i>${s.layout} / ${replaying ? "Replay" : s.goal}</span>
 <div class="camera">${[
   [RotateCcw, "Turn left"],
   [RotateCw, "Turn right"],
   [Minus, "Zoom out"],
   [Plus, "Zoom in"],
   [Scan, "Reset view"],
 ]
   .map(
     ([i, t]) => `<button title="${t}" aria-label="${t}">${icon(i)}</button>`,
   )
   .join("")}</div></div>
 <div class="space"></div><div class="hint">Round ${s.turn}/${s.limit} · Tile ${s.pos} · ${s.actor || "Ready"}</div>`;
  const controls = [
    () => rotate(-Math.PI / 4),
    () => rotate(Math.PI / 4),
    () => zoom(0.8),
    () => zoom(1.25),
    () => rotate(0),
  ];
  document
    .querySelectorAll(".camera button")
    .forEach((b, i) => (b.onclick = controls[i]));
}
function status(s, done) {
  const warn = s.threat && !done;
  const label = done
    ? s.phase === "won"
      ? "Shift complete"
      : "Shift over"
    : warn
      ? "Shove incoming"
      : s.shield
        ? "Bubble · " + s.shield
        : s.cover
          ? "Hidden · " + s.cover + (s.cover === 1 ? " step" : " steps")
          : s.suspicion
            ? "Suspicious"
            : s.alert
              ? "Searching · " + s.alert
              : "Undetected";
  return `<div class="stealth ${warn ? "danger" : ""}" aria-live="polite">
 <div class="row"><b>${label}</b><small>Alarms ${s.alarms}</small></div>
 <div class="row health"><small>Integrity ${s.integrity}/${s.maxHP}</small>${Array.from({ length: s.maxHP }, (_, i) => '<i class="' + (s.integrity > i ? "intact" : "") + '"></i>').join("")}</div>
 ${s.patrol.some((unit) => unit.mode === "search") && !warn ? "<small class='search-status'>Following your last move</small>" : ""}
 ${s.liveAI && s.lastOrder ? `<small class="last-order">${s.lastOrder.fallback ? "Local" : "Clef"} · R${s.lastOrder.round} · ${orderLabels[s.lastOrder.order]}</small>` : ""}
 ${warn ? "<p>Leave the red tile before the round ends or stop the picketer. A shove can dislodge the parcel.</p>" : ""}
 ${s.workerEvents?.length ? "<p>" + (s.workerEvents[0].lost ? "Worker lost" : "Worker under attack at " + s.workerEvents[0].at) + "</p>" : ""}</div>`;
}
function equipment(s) {
  return `<div class="loadout">${[s.weapon, s.utility].map((v, i) => `<button class="outline" aria-pressed="${s.gear === v}" data-slot="${v}" title="${kits[v]}">${s.gear === v ? "" : icon(Repeat)}<span>${v}<small>${s.cooldowns[v] ? "Recharge " + s.cooldowns[v] : i ? "Utility" : s.maxAmmo ? s.ammo + "/" + s.maxAmmo + " ammo" : "Melee"}</small></span></button>`).join("")}</div>
 <p class="gear-hint">${kits[s.gear]}</p>`;
}
export function play(s, { send, change, watch, publish, note, setNote }) {
  overlay(s);
  const done = s.phase !== "playing";
  const btn = (a, label, disabled = false) =>
    `<button class="outline" aria-label="${a}" data-action="${a}" ${disabled ? "disabled" : ""}>${label}</button>`;
  const near = (p) => distance(p, s.pos) === 1;
  const empty = s.gear === s.weapon && s.ammo === 0;
  const spent = empty || s.cooldown > 0;
  const goal = done
    ? s.phase === "won"
      ? "Delivered!"
      : s.integrity
        ? "Eval failed"
        : "Robot disabled"
    : s.parcel
      ? "Collect the parcel"
      : "Reach the green dock";
  $("aside").innerHTML =
    `<div class="row"><span class="tagline">${s.bot} / Lv ${s.level}</span>
 <span class="pill">${icon(HardHat)} ${s.rescued}/${s.initial.workers.length} saved</span></div>
 <h2>${goal}</h2>
 <div class="row round"><b>Round ${s.turn} / ${s.limit}</b><b>${done ? s.cleared + " cleared" : s.movesLeft + (s.movesLeft === 1 ? " move left" : " moves left")}</b></div>
 ${status(s, done)}
 ${
   done
     ? `<p>${s.phase === "won" ? "Boinger unlocked · " + s.used + " gear uses · " + s.workersLost + " workers lost." : s.log[0]}</p>`
     : `
 ${equipment(s)}
 <div class="turn-controls"><div class="pad">${[
   "north",
   "west",
   "south",
   "east",
 ]
   .map((a, i) =>
     btn(
       a,
       icon([ArrowUp, ArrowLeft, ArrowDown, ArrowRight][i]) +
         ["W", "A", "S", "D"][i],
       !walkable(
         s,
         s.pos.map((n, k) => n + dirs[a][k]),
       ),
     ),
   )
   .join("")}</div>
 <div class="act">${btn("use", "Use [E]", spent)}${btn("ask", "Ask [Q]", !s.visitors.some(near))}${btn("box", "Box ×" + s.boxes, !s.boxes || s.cover || s.threat || s.suspicion || has(s.sight, s.pos))}${btn("break", "Break", !s.crates.some(near) || s.gear !== s.weapon || spent)}</div></div>
 <div class="row controls">${btn("help", icon(HardHat) + "Help", !s.workers.some(near))}<button id="say" class="outline">${icon(MessageCircle)}Say</button>${btn("wait", icon(StepForward) + "End round")}</div>`
 }
 <div class="feed" aria-live="polite"><small>${s.lastEvent ? s.actor + " · " + s.lastEvent.action + " · " + s.pos : "Mission feed"}</small>
 <p>${safe(describe(s))}</p>${s.lastEvent?.note ? "<p>" + safe(s.lastEvent.note) + "</p>" : ""}</div>
 ${done ? '<button class="primary" id="retry">Play again</button>' : ""}
 <div class="row footer-actions"><button class="textbtn" id="back">${icon(Settings2)}Setup</button>${done ? `<button class="textbtn" id="share-result">${icon(Share2)}Share replay</button>` : `<button class="textbtn" id="note">${icon(NotebookPen)}${note ? "Edit note" : "Add note"}</button>`}<button class="textbtn" id="watch">${icon(History)}Replay</button></div>`;
  $("#back").onclick = () => change({});
  $("#watch").onclick = watch;
  if (done) {
    $("#share-result").onclick = publish;
    $("#retry").onclick = async () => {
      if (await change({})) send("launch");
    };
    return;
  }
  $("#note").onclick = () =>
    textPrompt(
      "Next action",
      "Add a public caption to your next move.",
      note,
      180,
      setNote,
    );
  $("#say").onclick = () =>
    textPrompt(
      "Robot radio",
      "Say something to the picketers. Recorded in this replay.",
      "",
      160,
      (text) => {
        if (text) send("say", { text });
      },
    );
  document.querySelectorAll("[data-slot]").forEach(
    (b) =>
      (b.onclick = () => {
        if (s.gear !== b.dataset.slot) send("play", { action: "swap" });
      }),
  );
  document.querySelectorAll("[data-action]").forEach(
    (b) =>
      (b.onclick = () => {
        const action = b.dataset.action;
        if (action === "use" && s.gear === "Portal" && s.exits.length > 1) {
          show(
            "Portal exit",
            s.exits
              .map(
                (p, i) =>
                  `<button class="outline" data-exit="${i}">Tile ${p}</button>`,
              )
              .join(""),
          );
          document.querySelectorAll("[data-exit]").forEach(
            (x) =>
              (x.onclick = () => {
                modal.close();
                send("play", { action, target: s.exits[x.dataset.exit] });
              }),
          );
        } else send("play", { action });
      }),
  );
}
