import { operationGoals, operationStatus } from "./modes/brief.js";
import {
  chuteName,
  isCoop,
  isRumble,
  isSquad,
  isScenario,
  parcelName,
} from "./modes/scenarios.js";
import { warnings } from "./modes/operations.js";
import "./highlight-controls.css";
import "./sides.css";
import { matchOutcome } from "./match-outcome.js";
import { returnRound, stepsAway } from "./modes/ctf.js";
import { turnsLeft, domination } from "./objective-status.js";
import { agentGraceMs, turnBudget, turnMs } from "./turn-clock.js";
import {
  Flag,
  MapPin,
  Timer,
  Radio,
  Bot,
  Gamepad2,
  ChevronRight,
  Trophy,
  LogOut,
  Pause,
  Play,
  FastForward,
  StepBack,
  StepForward,
  Share2,
  Download,
  RotateCw,
  History,
} from "lucide";
import { chassisTier, weaponTier } from "./catalog.js";
import { floorOf } from "./board.js";
import { buildText } from "./bot-builder.js";
import { chassisLabel, isCustom } from "./drives.js";
import { present, seatShapes } from "./roster.js";
import { icon, safe } from "./ui.js";
import { declaredModel, matchLink } from "./arena-public.js";
import { matchModes as modes } from "./arenas.js";
import {
  areaClue,
  ownPlace,
  rumbleRoster,
  rumbleScore,
  spotLabel,
  spotTag,
  upNext,
} from "./rumble-hud.js";
import { clipLabel, openClipTitle } from "./highlight-picks.js";

export const badge = (id) =>
  `<b class="seat-badge side-${id[0]}"><span aria-hidden="true">${seatShapes[id]}</span>${id}</b>`;
export const tileName = (p) =>
  p ? `L${floorOf(p)} · ${p.slice(0, 2)}` : "Off board";
export function seat(s, id) {
  return s.seats.find((a) => a.id === id);
}
export function actor(s, id) {
  return seat(s, id) ?? s.patrol.find((u) => u.id === id);
}
export function patrolLabel(s, u) {
  const role = isSquad(s.mode)
    ? u.name + " " + u.id
    : u.chaser
      ? "Chaser"
      : u.name;
  if (u.stun) return role + " · Stunned";
  if (!u.pursuit) return role;
  const target =
    s.workers.find((w) => w.id === u.pursuit)?.name ??
    (u.pursuit.startsWith("D") ? "Decoy" : u.pursuit);
  return role + " → " + target;
}
export function caption(s) {
  const e = s.lastEvent;
  return e
    ? [
        e.message?.startsWith(e.seat + " ") ? "" : e.seat,
        e.message || e.action,
        e.stop,
      ]
        .filter(Boolean)
        .join(" · ")
    : "Match started";
}
function zonePin(s, i, kind) {
  const z = s.board.zones[i],
    at = z.tiles[Math.floor(z.tiles.length / 2)];
  return {
    at,
    tiles: z.tiles,
    label: z.name,
    kind,
    team: ["A", "B"].includes(s.owners?.[i]) ? s.owners[i] : null,
    index: i,
  };
}
export function objectives(s) {
  const b = s.board;
  if (isRumble(s.mode))
    return operationGoals(s, s.team).map((spot) => ({
      ...spot,
      at: spot.tiles[Math.floor(spot.tiles.length / 2)],
      label: spotLabel(s, spot),
      tag: spotTag(spot),
      team: spot.presence === "contested" ? null : spot.presence,
    }));
  if (isScenario(s.mode)) {
    const pins = operationGoals(s, s.team).map((g) => ({
      ...g,
      kind: g.kind === "upcoming" ? "next" : g.kind,
      at: g.tiles[Math.floor(g.tiles.length / 2)],
      label:
        g.name +
        (g.kind === "gate"
          ? g.confirmed
            ? " · boarding"
            : g.candidate
              ? " · possible"
              : ""
          : g.latched
            ? " · on"
            : g.holder
              ? " · " + g.holder
              : g.carrier
                ? " · " + g.carrier
                : ""),
    }));
    for (const incoming of warnings(s))
      for (const deck of [0, 1]) {
        const tiles = incoming.sites.filter((p) => floorOf(p) === deck);
        if (tiles.length)
          pins.push({
            kind: "incoming",
            label: "R" + incoming.round + " · " + tiles.length + " incoming",
            at: tiles[0],
            tiles,
          });
      }
    return pins;
  }
  if (s.mode === "dom") return b.zones.map((_, i) => zonePin(s, i, "branch"));
  if (s.mode === "hill") {
    const pins = [zonePin(s, s.zoneIndex, "meeting")];
    if (s.nextZoneIndex != null) pins.push(zonePin(s, s.nextZoneIndex, "next"));
    return pins;
  }
  if (s.mode === "ctf")
    return ["A", "B"]
      .flatMap((team) => {
        const flag = s.flags[team];
        const at = flag.at ?? seat(s, flag.carrier)?.pos;
        return [
          {
            label:
              parcelName(team) +
              (flag.carrier
                ? " · " + flag.carrier
                : returnRound(flag)
                  ? " · returns R" + returnRound(flag)
                  : ""),
            at,
            team,
            kind: "flag",
          },
          { label: chuteName(team), at: b.chutes[team], team, kind: "chute" },
        ];
      })
      .filter((pin) => pin.at);
  if (s.mode === "escort") {
    const bus = b.bus;
    const pins = [
      {
        at: bus[Math.floor(bus.length / 2)],
        tiles: bus,
        label: "Bus",
        kind: "bus",
      },
    ];
    if (!s.dispatched) {
      const carrier = s.seats.find((a) => a.parcel);
      pins.unshift({ at: s.dock, label: "Dispatch", kind: "chute" });
      const at = s.parcel ?? carrier?.pos;
      if (at)
        pins.unshift({
          label: "Parcel" + (carrier ? " · " + carrier.id : ""),
          at,
          kind: "parcel",
        });
    }
    return pins;
  }
}
// What the turn clock says. A room without a turn limit has no deadline.
export function turnClock(s, now) {
  if (!s.deadline) return { text: "No limit", urgent: false };
  const budget = turnBudget(s);
  const secs = Math.max(
    0,
    Math.ceil(Math.min(budget, s.deadline - now) / 1000),
  );
  const grace = secs > 0 && budget > turnMs && secs * 1000 <= agentGraceMs;
  return {
    text: (grace ? "Grace " : "") + String(secs).padStart(2, "0") + "s",
    urgent: secs <= 5,
  };
}
export function titleBar(s, replay) {
  const ended = s.phase === "ended";
  const status = replay
    ? replay.clip
      ? "Highlight"
      : "Replay"
    : ended
      ? "Result"
      : !s.selfSeat
        ? "Spectating"
        : s.selfSeat === s.activeSeat
          ? "Your turn"
          : "Waiting";
  const result = ended ? matchOutcome(s).title : "";
  const remaining =
    s.mode === "escort" && s.dispatched && !ended ? turnsLeft(s) : null;
  const score = isSquad(s.mode)
    ? `<div class="match-receipts"><strong>${safe(operationStatus(s))}</strong><strong>${s.mode === "overtime" ? s.score.A + " pts · " : ""}${s.seats.filter((a) => a.hp).length}/${present(s.seats).length} up</strong></div>`
    : s.mode === "escort"
      ? `<div class="match-receipts"><strong>Dispatch ${s.dispatched ? "R" + safe(s.dispatched) : "· waiting"}</strong><strong>Aboard · ${safe(s.aboard)}/4</strong>${remaining ? `<strong>Turns · A1 ${remaining.A1} · A2 ${remaining.A2}</strong>` : ""}</div>`
      : isRumble(s.mode)
        ? rumbleScore(s)
        : `<div class="match-score"><b class="side-A">A ${s.score.A}</b><b class="side-B">${s.score.B} B</b></div>`;
  const upcoming = isRumble(s.mode) ? upNext(s) : s.nextSeats;
  const event = replay && replay.index !== replay.start ? s.lastEvent : null;
  const action = event
    ? " · " +
      safe(event.seat) +
      " " +
      safe(event.timeout ? "timeout" : event.action)
    : "";
  const label = s.unratedSeats?.length
    ? (s.unratedReason ?? "Unrated · inactive " + s.unratedSeats.join(", "))
    : s.fixture
      ? "Exhibition · " +
        // The name of a rumble is the event's, not a side's.
        (isRumble(s.mode) ? "" : "A ") +
        s.fixture.teamA +
        (s.fixture.teamB ? " vs B " + s.fixture.teamB : "")
      : s.publicMatch
        ? s.ranked
          ? "Ranked"
          : "Public"
        : "";
  return `<div class="match-title"><div><small>${safe(s.board.title || s.board.layout)} / ${status}${isRumble(s.mode) && s.selfSeat ? " · " + ownPlace(s) : ""}${action}${label ? " · " + safe(label) : ""}</small><h2>${ended ? safe(result) : modes[s.mode]}</h2></div>${score}</div>
  <div class="match-ticker">
    <span>R ${s.round}/${s.roundCap}</span>
    <span>Turn ${s.turnIndex}${s.mode === "overtime" ? "" : "/" + s.roundCap * s.seats.length}</span>
    ${
      ended
        ? ""
        : `<span class="seat-order">${badge(s.activeSeat)}${upcoming
            .slice(0, present(s.seats).length > 4 ? 5 : 2)
            .map((id) => icon(ChevronRight) + badge(id))
            .join(
              "",
            )}${upcoming.length > 5 ? `<small>+${upcoming.length - 5}</small>` : ""}</span>`
    }
    ${ended || replay?.cue ? "" : replay ? `<span class="frame-time" title="Recorded turn clock">${s.untimed ? "No limit" : Math.ceil((s.lastEvent?.turnIndex === s.turnIndex ? s.lastEvent.remaining : turnBudget(s)) / 1000) + "s"}</span>` : `<strong id="match-time">${icon(Timer)}<span></span></strong>`}
  </div>`;
}
// Older recordings settled a tie in another way and have no record.
function closestCarry({ bestCarry }) {
  if (!bestCarry) return "";
  const [a, b] = ["A", "B"].map((team) => {
    const steps = bestCarry[team];
    return `Team ${team} ${steps === null ? "none" : stepsAway(steps)}`;
  });
  return ` The closest carry wins a tie: ${a}, ${b}.`;
}
export function mission(s, pins) {
  const b = s.board;
  let clue = "";
  if (s.mode === "drill") {
    clue =
      s.mission.charge === 3
        ? "Archive open. Take the glass records to the loading dock by R18. The carrier loses 1 move and Sprint."
        : "Hold both HVAC plates at three consecutive round closes after the picketers act. Key opens the gate. Chain link blocks walking. Crates break.";
  } else if (s.mode === "flights") {
    clue =
      operationStatus(s) +
      ". Your cargo at departure earns 2. Uncontested Customs adds 1 on delivery. Departures displays offer an early scan.";
  } else if (s.mode === "overtime") {
    clue =
      "Each occupied meeting scores 1 per wave round. Hold at least one at the bell. No respawns. Two rounds to resupply between waves.";
  } else if (isRumble(s.mode)) {
    clue = areaClue(s);
  } else if (s.mode === "hill") {
    const room = b.schedule[s.zoneIndex];
    const next = s.nextZoneIndex == null ? null : b.schedule[s.nextZoneIndex];
    clue = `Hold ${pins[0].label} through R${room.end} · ${next ? "Next in R" + next.start : "1 point per round"}`;
  } else if (s.mode === "dom") {
    const { pointsLeft, afterRound, clinchIfHeld } = domination(s);
    clue =
      `${pointsLeft} points left · ${afterRound} after this round. ` +
      (clinchIfHeld
        ? `Team ${clinchIfHeld} can clinch if control holds.`
        : "Contested branches stop paying.");
  } else if (s.mode === "ctf") {
    clue =
      "Carry the rival parcel to your own chute. Both teams get a reply." +
      closestCarry(s);
  } else {
    clue = s.dispatched
      ? `${s.aboard}/4 aboard. The goal is all 4. Bus leaves after R${s.departure}. Fewer than 2 aboard loses.`
      : "Use Help beside a worker, lead workers onto the bus and dispatch the parcel at the dock. The goal is all 4 aboard. The bus leaves 2 rounds after dispatch. Fewer than 2 aboard loses.";
  }
  if (s.shiftLead)
    clue +=
      " Shift Lead " +
      s.shiftLead +
      " can suggest plans. Each player decides independently.";
  if (s.partnerIssue) {
    const { seat, action, turns } = s.partnerIssue;
    clue = `${seat} tried ${action} and passed for ${turns} turns. ` + clue;
  }
  const replay = matchLink(s.replayUrl);
  const notice =
    !s.publicMatch || s.noContest
      ? ""
      : replay
        ? `<a href="${replay}">Watch public replay</a>`
        : s.phase === "ended"
          ? '<a href="/agents">Check Agent Arena for the replay</a>'
          : "Replay posts automatically.";
  return `<div class="objective-strip">
  ${pins.map((p, i) => `<button data-pin="${i}" class="${p.team ? "side-" + p.team : ""}" title="${tileName(p.at)}">${icon(p.kind === "flag" ? Flag : MapPin)}${p.kind === "next" ? "Next · " : ""}${safe(p.label)}${p.team && p.kind === "branch" ? " · " + p.team : ""}<b>L${floorOf(p.at)}</b></button>`).join("")}
  </div><p class="match-clue">${safe(s.phase === "ended" ? s.reason : clue)}${notice ? " " + notice : ""}</p>`;
}
export function roster(s, follow) {
  if (isRumble(s.mode)) return rumbleRoster(s, follow);
  const crew = present(s.seats);
  return `<div class="match-roster${crew.length > 4 ? " by-team" : ""}">${[
    "A",
    "B",
  ]
    .flatMap((team) =>
      crew
        .filter((a) => a.team === team)
        .map((a) => {
          const cargo =
            a.carry?.name ||
            a.carry?.kind ||
            (a.parcel
              ? s.mode === "drill"
                ? "Glass records"
                : s.mode === "flights"
                  ? "Cargo"
                  : "Parcel"
              : a.flag
                ? "Parcel " + a.flag
                : "");
          const health = a.hp
            ? `${a.hp}/${a.maxHP} HP`
            : s.mode === "overtime"
              ? "Out for the shift"
              : "Disabled";
          const human = a.control === "Human";
          // A narrow card wraps between two facts, never inside one.
          const facts = [
            `${chassisLabel(a.bot)} T${chassisTier(a.bot)}`,
            weaponTier(a.weapon) === 2 && a.weapon,
            health,
            a.shieldHP && "Shield " + a.shieldHP,
            a.guard && "Point Defense " + a.guard,
            a.boost && "+" + a.boost + " moves next turn",
            a.stun && "Rooted " + a.stun,
            a.accept && "Accepting",
            a.pos && "L" + floorOf(a.pos),
          ]
            .filter(Boolean)
            .map((fact) => safe(fact).replaceAll(" ", "&nbsp;"))
            .join("&nbsp;· ");
          return `<button ${!a.pos && follow !== a.id ? "disabled" : ""} data-follow="${a.id}" aria-pressed="${follow === a.id}" title="Follow ${a.id} · ${human ? "Human" : "Agent"} · ${isCustom(a.bot) ? buildText(a.bot) + " · " : ""}${tileName(a.pos)}" class="member ${s.activeSeat === a.id ? "active" : ""}">
     ${badge(a.id)}
     <span><b>${s.shiftLead === a.id || s.shiftLeads?.[a.team] === a.id ? "Lead · " : ""}${safe(a.name)}${s.selfSeat === a.id ? " · You" : ""}</b>${a.model ? `<span class="arena-model">${safe(declaredModel(a.model).label)}${a.effort ? " · " + safe(a.effort) + " effort" : ""}${a.rating != null ? " · " + safe(a.rating) + " Elo" : ""}</span>` : ""}<span>${facts}</span>${cargo ? "<span>↳ " + safe(cargo) + "</span>" : ""}</span>
     ${icon(follow === a.id ? Radio : human ? Gamepad2 : Bot)}
    </button>`;
        }),
    )
    .join("")}</div>`;
}
function patrolPanel(s, follow) {
  if (!isCoop(s.mode) || !s.patrol.length) return "";
  const patrol = s.patrol
    .filter((u) => u.pos && u.hp)
    .sort((a, b) => Number(!!b.chaser) - Number(!!a.chaser));
  const call = s.comms?.findLast((c) => c.channel === "Picket");
  const rule = !patrol.length
    ? "No picketers on foot."
    : s.mode === "drill" && s.board.patrolEntries
      ? "Picketers cross the east fence in one patrol phase. They pursue the glass carrier first unless hidden or unreachable. Each bump costs 1 HP."
      : isSquad(s.mode)
        ? "Picketers pursue couriers across floors at round close, before control is checked. Each bump costs 1 HP."
        : patrol[0].chaser
          ? "The Chaser tracks unboxed couriers across floors. After both turns it moves up to 2 tiles. Others move 1. Each bump costs 1 HP."
          : "After both turns, picketers can move 1 tile and bump a courier or worker for 1 HP.";
  return `<section class="mp-patrol" aria-label="Picketers">
    <div><strong>Picketers · ${patrol.length}</strong>${patrol.length ? "<small>Select to follow</small>" : ""}</div>
    ${
      patrol.length
        ? `<div class="mp-patrol-list">${patrol
            .map(
              (u) =>
                `<button data-follow="${safe(u.id)}" aria-pressed="${follow === u.id}" title="Follow picketer · ${safe(u.hp)} HP · ${tileName(u.pos)}">
        <span>${safe(patrolLabel(s, u))}</span><b>L${floorOf(u.pos)}</b>
      </button>`,
            )
            .join("")}</div>`
        : ""
    }
    <p>${rule}</p>
    ${call ? `<strong class="mp-impacts">R${call.round} · ${call.source === "Clef" ? "Clef Flash" : "Local"} · ${safe(call.order)}</strong>` : ""}
    ${s.patrolReport ? `<strong class="mp-impacts">${safe(s.patrolReport)}</strong>` : ""}
  </section>`;
}
function acting(a) {
  return `${chassisLabel(a.bot)} · ${a.movesLeft} move${a.movesLeft === 1 ? "" : "s"}${a.sprintLeft ? " + " + a.sprintLeft + " sprint" : ""} · ${a.actionsLeft} action${a.actionsLeft === 1 ? "" : "s"}`;
}
export function activeLabel(s, follow) {
  const a = seat(s, s.activeSeat);
  return `<div class="current-seat">${a && s.phase !== "ended" ? badge(a.id) + "<strong>" + safe(a.name) + "</strong><span>" + acting(a) + "</span>" : "<strong>Final standings</strong>"}</div>
    ${roster(s, follow)}${patrolPanel(s, follow)}`;
}
export function shipPreview(s) {
  const { warning, departure } = s.options.dispatch;
  return safe(warning ?? `Bus leaves after R${departure}.`);
}
// Controls that only some matches have, on the tool bar and the result.
export const extraControls = (tools = []) =>
  tools
    .map(
      (tool, i) =>
        `<button data-extra="${i}" ${tool.disabled ? "disabled" : ""}>${icon(tool.icon)} ${safe(tool.text)}</button>`,
    )
    .join("");
export function endControls({
  results,
  exit,
  share,
  download,
  watch,
  rematch,
  replay,
  turnReport,
  tools,
}) {
  return `<div class="match-tools">${extraControls(tools)}${[
    ["results", Trophy, "Results", results],
    ["exit", LogOut, "Exit", exit],
    ["watch", History, "Replay", !replay && watch],
    ["turnReport", Timer, "Turn report", turnReport],
    ["share", Share2, "Share", share],
    ["download", Download, "Save", download],
    ["rematch", RotateCw, "Rematch", !replay && rematch],
  ]
    .filter(([, , , can]) => can)
    .map(
      ([id, i, text]) =>
        `<button data-match-tool="${id}">${icon(i)}${text}</button>`,
    )
    .join(
      "",
    )}${watch || replay || rematch ? '<a class="textbtn" href="/feedback" target="_blank" rel="noreferrer">Feedback</a>' : ""}</div>`;
}
function playback({
  index,
  total,
  playing,
  speed,
  moments,
  start = 0,
  clip,
  position,
  count,
  view,
  progress,
}) {
  const cuts = clip
    ? `<div class="mp-highlight">
    <div class="row"><small>Clip ${position + 1}/${count} · ${safe(clipLabel(clip))} · R${clip.round}</small><button class="clip-out" data-match-tool="exit">Exit</button></div>
    <strong>${safe(openClipTitle(clip))}</strong>
    <div class="row">
      ${position ? `<button data-match-tool="previousClip">Previous</button>` : ""}
      <button data-match-tool="full">Full replay</button>
      ${count > 1 ? `<button data-match-tool="nextClip">${position + 1 < count ? "Next clip" : "Restart reel"}</button>` : ""}
    </div></div>`
    : count
      ? `<button data-match-tool="highlights">${icon(Play)} Watch highlights</button>`
      : "";
  return `<div class="match-playback">${cuts}<div class="match-view" role="group" aria-label="Pace">
    ${[
      [
        "broadcast",
        "Broadcast",
        "Quiet turns pass quickly. Big plays get their time.",
      ],
      ["every", "Every turn", "Every turn at the same pace."],
    ]
      .map(
        ([id, label, title]) =>
          `<button data-view="${id}" title="${title}" aria-pressed="${view === id}">${label}</button>`,
      )
      .join("")}</div><div class="row">
    <button data-step="-1" aria-label="Previous frame">${icon(StepBack)}</button>
    <button id="mp-toggle">${icon(playing ? Pause : Play)}${playing ? "Pause" : "Play"}</button>
    <button data-step="1" aria-label="Next frame">${icon(StepForward)}</button>
    <button id="mp-rate">${icon(FastForward)}${speed}×</button>
    <small id="mp-progress">${progress}</small>
    </div>
    <input id="mp-seek" aria-label="Seek replay" type="range" min="${start}" max="${total}" value="${index}"/>
    <div class="match-moments">${moments.map((m) => `<button data-seek="${m.index}"><small>#${m.index}</small>${safe(m.label)}</button>`).join("")}</div>
    </div>`;
}

// The time runs on while a frame is up.
export function showProgress(area, { progress }) {
  const el = area.querySelector("#mp-progress");
  if (el && el.textContent !== progress) el.textContent = progress;
}

// Preserve the range control during an active drag and keep keyboard focus
// on transport controls while the rest of the board advances.
export function syncPlayback(area, replay) {
  if (!replay) return area.replaceChildren();
  const seek = area.querySelector("#mp-seek");
  if (!seek) {
    area.innerHTML = playback(replay);
    return showChapter(area, replay);
  }
  const { playing, index, speed, view, moments } = replay;
  seek.value = index;
  for (const b of area.querySelectorAll("[data-view]"))
    b.setAttribute("aria-pressed", String(b.dataset.view === view));
  area.querySelector("#mp-toggle").innerHTML =
    icon(playing ? Pause : Play) + (playing ? "Pause" : "Play");
  area.querySelector("#mp-rate").innerHTML = icon(FastForward) + speed + "×";
  showProgress(area, replay);
  for (const [i, b] of area.querySelectorAll("[data-seek]").entries())
    if (b.lastChild.data !== moments[i].label)
      b.lastChild.data = moments[i].label;
  showChapter(area, replay);
}

// Mark the chapter that is playing and keep it in the list's own window. The
// page doesn't move.
function showChapter(area, { moments, index }) {
  const now = moments.findLast((m) => m.index <= index)?.index;
  const list = area.querySelector(".match-moments");
  for (const b of list.children) {
    const current = b.dataset.seek === String(now);
    if (current === (b.ariaCurrent === "true")) continue;
    b.ariaCurrent = String(current);
    if (current)
      list.scrollTop +=
        b.getBoundingClientRect().top - list.getBoundingClientRect().top;
  }
}
