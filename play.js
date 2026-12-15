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
  Timer,
  Layers,
} from "lucide";
import { $, icon, safe, show, modal, textPrompt } from "./ui.js";
import { kits, upgrades, kitStats } from "./catalog.js";
import { rotate, zoom, setFloor, viewFloor } from "./scene.js";
import { dirs, distance } from "./game.js";
import { has, floorOf, canRide } from "./board.js";
import { stride } from "./mobility.js";
import { linkLabels } from "./decks.js";
import { orderLabels } from "./director.js";
import { describe } from "./run.js";
function floors(s) {
  if (s.floors !== 2) return "";
  return `<div class="deck-bar"><div class="deck-buttons">${[0, 1].map((z) => `<button data-floor-view="${z}" aria-pressed="${viewFloor() === z}" aria-label="View floor ${z}">${icon(Layers)} L${z}${floorOf(s.pos) === z ? " · You" : ""}${floorOf(s.parcel ?? s.dock) === z ? (s.parcel ? " · Parcel" : " · Dock") : ""}</button>`).join("")}</div>
 <div class="links-key">${Object.entries(linkLabels)
   .filter(([k]) => s[k]?.length)
   .map(
     ([k, v]) =>
       `<span class="${k} ${canRide(s.bot, k) ? "" : "no-ride"}">${v}</span>`,
   )
   .join("")}</div></div>`;
}
let timer;
function countdown(deadline) {
  clearInterval(timer);
  const el = $("#turn-clock");
  if (!el) return;
  const update = () => {
    if (!el.isConnected) return clearInterval(timer);
    const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    el.classList.toggle("late", left <= 5);
    el.querySelector("span").textContent = left
      ? "Agent · " + left + "s"
      : "Passing…";
  };
  timer = setInterval(update, 200);
  update();
}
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
 <div class="space"></div>${floors(s)}<div class="hint">Round ${s.turn}/${s.limit} · ${s.floors === 2 ? "L" + floorOf(s.pos) + " · " : ""}Tile ${s.pos.slice(0, 2)} · ${s.actor || "Ready"}</div>`;
  document
    .querySelectorAll("[data-floor-view]")
    .forEach((b) => (b.onclick = () => setFloor(Number(b.dataset.floorView))));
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
  return `<div class="loadout">${[s.weapon, s.utility].map((v, i) => `<button class="outline" aria-pressed="${s.gear === v}" data-slot="${v}" title="${kits[v]}">${s.gear === v ? "" : icon(Repeat)}<span>${v}<small>${s.cooldowns[v] ? "Recharge " + s.cooldowns[v] : i ? (v === "Jetpack" ? s.jetCharges + "/3 charges" : "Utility") : s.maxAmmo ? s.ammo + "/" + s.maxAmmo + " ammo" : "Melee"}</small></span></button>`).join("")}</div>
 <p class="gear-hint">${s.carry && s.gear === "Forklift" ? "Choose an adjacent landing to release your passenger." : kits[s.gear]}</p>
 ${effects(s)}`;
}
function effects(s) {
  const items = [];
  if (s.carry)
    items.push("Carrying " + s.carry.kind + " · " + s.carry.unit.hp + " HP");
  if (s.double) items.push("Double · " + s.double.remaining + " left");
  if (s.gear === "Double" && !s.double)
    items.push("Moves recorded · " + (s.trail?.length ?? 0) + "/3");
  if (s.fires?.length) items.push("Hot tiles ×" + s.fires.length);
  for (const m of s.marks ?? [])
    items.push(
      "Impact · L" +
        floorOf(m.at) +
        " · " +
        m.at.slice(0, 2) +
        " in " +
        m.remaining +
        " turn",
    );
  return items.length
    ? `<div class="active-effects">${items.map((item) => "<b>" + item + "</b>").join("")}</div>`
    : "";
}
function tactical(s, btn) {
  const { kind, allowed } = s.connector ?? {};
  const skill = upgrades[s.bot];
  const shove = s.shoveTargets?.length ? btn("shove", "Shove [V]") : "";
  const cross = kind
    ? btn(
        "climb",
        linkLabels[kind] +
          (allowed
            ? " → L" + (1 - floorOf(s.pos)) + " [C]"
            : canRide(s.bot, kind)
              ? " blocked"
              : " unavailable"),
        !allowed,
      )
    : "";
  const spent = s.bot === "Reboot" ? !s.resetReady : !s.specialExits?.length;
  const special = skill
    ? btn(
        "special",
        skill.title +
          (s.specialCooldown
            ? " · " + s.specialCooldown + " rounds"
            : s.bot === "Reboot" && spent
              ? " · spent"
              : " [F]"),
        spent,
      )
    : "";
  return cross || special || shove
    ? `<div class="tactical">${cross}${special}${shove}</div>`
    : "";
}
export function play(s, { send, change, watch, publish, note, setNote, wins }) {
  overlay(s);
  const done = s.phase !== "playing";
  const btn = (a, label, disabled = false) =>
    `<button class="outline" aria-label="${a}" data-action="${a}" ${disabled ? "disabled" : ""}>${label}</button>`;
  const near = (p) => floorOf(p) === floorOf(s.pos) && distance(p, s.pos) === 1;
  const empty = s.gear === s.weapon && s.ammo === 0;
  const spent =
    empty || s.cooldown > 0 || (s.gear === "Jetpack" && !s.jetCharges);
  const unlocked = Object.keys(upgrades).find(
    (b) => upgrades[b].deliveries === wins,
  );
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
 <div class="row"><h2>${goal}</h2>${!done && s.deadline ? `<small id="turn-clock">${icon(Timer)}<span></span></small>` : ""}</div>
 <div class="row round"><b>Round ${s.turn} / ${s.limit}</b><b>${done ? s.cleared + " cleared" : s.movesLeft + (s.movesLeft === 1 ? " move left" : " moves left")}</b></div>
 ${status(s, done)}
 ${
   done
     ? `<p>${s.phase === "won" ? (unlocked ? unlocked + (wins === 1 ? " and Boinger" : "") + " unlocked · " : "") + s.used + " gear uses · " + s.workersLost + " workers lost." : s.log[0]}</p>`
     : `
 ${equipment(s)}
 ${tactical(s, btn)}
 <div class="turn-controls"><div class="pad">${[
   "north",
   "west",
   "south",
   "east",
 ]
   .map((a, i) => {
     const move = stride(s, dirs[a]);
     const drop = move?.fall ? (upgrades[s.bot] ? " ↓" : " ↓−1") : "";
     return btn(
       a,
       icon([ArrowUp, ArrowLeft, ArrowDown, ArrowRight][i]) +
         ["W", "A", "S", "D"][i] +
         drop,
       !move,
     );
   })
   .join("")}</div>
 <div class="act">${btn("use", s.gear === "Forklift" ? (s.carry ? "Drop [E]" : "Lift [E]") : "Use [E]", spent)}${btn("ask", "Ask [Q]", !s.visitors.some(near))}${btn("box", "Box ×" + s.boxes, !s.boxes || s.cover || s.threat || s.suspicion || has(s.sight, s.pos))}${btn("break", "Break", !s.crates.some(near) || !kitStats[s.gear].breakage || spent)}</div></div>
 <div class="row controls">${btn("help", icon(HardHat) + "Help", !s.workers.some(near) && s.carry?.kind !== "worker")}<button id="say" class="outline">${icon(MessageCircle)}Say</button>${btn("wait", icon(StepForward) + "End round")}</div>`
 }
 <div class="feed" aria-live="polite"><small>${s.lastEvent ? s.actor + " · " + s.lastEvent.action + " · " + s.pos : "Mission feed"}</small>
 <p>${safe(describe(s))}</p>${s.lastEvent?.note ? "<p>" + safe(s.lastEvent.note) + "</p>" : ""}</div>
 ${done ? '<button class="primary" id="retry">Play again</button>' : ""}
 <div class="row footer-actions"><button class="textbtn" id="back">${icon(Settings2)}Setup</button>${done ? `<button class="textbtn" id="share-result">${icon(Share2)}Share replay</button>` : `<button class="textbtn" id="note">${icon(NotebookPen)}${note ? "Edit note" : "Add note"}</button>`}<button class="textbtn" id="watch">${icon(History)}Replay</button></div>`;
  countdown(s.deadline);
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
        const targets =
          action === "shove"
            ? s.shoveTargets
            : action === "special"
              ? s.specialExits
              : action === "use"
                ? s.targets?.length
                  ? s.targets
                  : s.exits
                : null;
        if (targets?.length > 1) {
          const heading =
            action === "shove"
              ? "Shove"
              : action === "special"
                ? upgrades[s.bot].title
                : s.gear;
          show(
            heading + " · Choose tile",
            [0, 1]
              .map((z) => {
                const cells = targets
                  .map((p, i) =>
                    floorOf(p) === z
                      ? `<button data-exit="${i}" class="outline">${p[0]}, ${p[1]}${has(s.visitors, p) ? " · Picket" : has(s.workers, p) ? " · Worker" : has(s.voids, p) ? " · Drop" : ""}</button>`
                      : "",
                  )
                  .join("");
                return cells
                  ? `<small>Floor ${z}</small><div class="landings">${cells}</div>`
                  : "";
              })
              .join(""),
          );
          document.querySelectorAll("[data-exit]").forEach(
            (x) =>
              (x.onclick = () => {
                modal.close();
                if ($("#back")?.isConnected)
                  send("play", { action, target: targets[x.dataset.exit] });
              }),
          );
        } else send("play", { action });
      }),
  );
}
