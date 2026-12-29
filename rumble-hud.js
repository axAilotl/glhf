// What the match screen says in a Royal Rumble, where every robot is a side:
// the scoreboard, who is still in and in what order they play, and when the
// area closes.
import { RotateCcw } from "lucide";
import { buildText } from "./bot-builder.js";
import { chassisTier, weaponTier } from "./catalog.js";
import { floorOf } from "./board.js";
import { chassisLabel } from "./drives.js";
import { badge, tileName } from "./match-hud.js";
import { placeName, standings } from "./match-outcome.js";
import {
  closing,
  insideArea,
  openText,
  openZones,
  stageOf,
  stillIn,
} from "./modes/rumble.js";
import { declaredModel } from "./arena-public.js";
import { present, seatShapes } from "./roster.js";
import { icon, safe } from "./ui.js";

export const ownPlace = (s) => {
  const row = standings(s).find(({ a }) => a.id === s.selfSeat);
  return row ? placeName(row.place) + " of " + present(s.seats).length : "";
};
// Twelve scores have no room in the title. A player reads their own and the best
// other one, a spectator the best three.
export function rumbleScore(s) {
  const rows = standings(s);
  const mine = rows.filter(({ a }) => a.id === s.selfSeat);
  const best = rows.filter(({ a }) => a.id !== s.selfSeat);
  return `<div class="match-score">${[
    ...mine,
    ...best.slice(0, mine.length ? 1 : 3),
  ]
    .map(
      ({ a, score }) =>
        `<b class="side-${a.team}" title="${safe(a.name)}"><i aria-hidden="true">${seatShapes[a.id]}</i> ${a.team} ${score}</b>`,
    )
    .join("")}</div>`;
}

// The turns after this one, as many as there are other robots still in. The
// opening moves on, so the robot that ends a round can play early in the next.
export const upNext = (s) => s.nextSeats.slice(0, stillIn(s).length - 1);

// A spot's name on the board, with who holds it and the last round it pays in
// once the next area is announced.
export function spotLabel(s, spot) {
  const next = closing(s);
  return [
    spot.name,
    spot.presence,
    next &&
      spot.paysThroughRound < next.start &&
      "pays to R" + spot.paysThroughRound,
  ]
    .filter(Boolean)
    .join(" · ");
}
// The short one that lies on the board. The panel has the rest.
export const spotTag = ({ name, occupants }) =>
  occupants.length
    ? `${name} · ${occupants
        .slice(0, 3)
        .map((id) => id[0])
        .join(" ")}${occupants.length > 3 ? " +" + (occupants.length - 3) : ""}`
    : name;
export function areaClue(s) {
  const { schedule } = s.board;
  const stage = schedule[stageOf(s.board, s.round)];
  const next = closing(s) ?? schedule[schedule.indexOf(stage) + 1];
  const spots = openZones(s).length;
  const announced = next?.notice <= s.round;
  return [
    `${stage.name} through R${stage.end}.`,
    stage !== schedule[0] &&
      `Robots on the closed floor are knocked out at the end of R${s.round}.`,
    announced
      ? `Closes from the end of R${next.start}. After that, ${openText(next)}.`
      : next
        ? `The next area is announced in R${next.notice}.`
        : "The area stays as it is.",
    `${spots} ${spots === 1 ? "spot pays" : "spots pay"} 1 at round close to the only robot on it.`,
  ]
    .filter(Boolean)
    .join(" ");
}
// What a tile of the board is worth knowing for, or "".
export function areaNote({ board, round }, p) {
  if (!insideArea(board, round, p)) return "Closed · knocks out at round close";
  const next = closing({ board, round });
  return next && !insideArea(board, next.start, p)
    ? `Closes at the end of R${next.start}`
    : "";
}

function condition(s, a) {
  if (a.hp) return `${a.hp}/${a.maxHP} HP`;
  return a.out
    ? "Out"
    : s.phase === "playing"
      ? "Down · back on its next turn"
      : "Down";
}
function facts(s, a) {
  const turn = s.nextSeats?.indexOf(a.id) ?? -1;
  const playing = s.phase === "playing" && !a.out;
  return [
    condition(s, a),
    playing &&
      (s.activeSeat === a.id
        ? "Playing now"
        : turn === 0
          ? "Plays next"
          : turn > 0 && "Plays in " + (turn + 1)),
    chassisLabel(a.bot) + " T" + chassisTier(a.bot),
    weaponTier(a.weapon) === 2 && a.weapon,
    a.shieldHP && "Shield " + a.shieldHP,
    a.guard && "Point Defense " + a.guard,
    a.boost && "+" + a.boost + " moves next turn",
    a.stun && "Rooted " + a.stun,
    a.pos && "L" + floorOf(a.pos),
  ]
    .filter(Boolean)
    .map((fact) => `<span>${safe(fact)}</span>`)
    .join("");
}
export function rumbleRoster(s, follow) {
  return `<div class="rumble-table">
    <div class="rumble-head"><span>#</span><span>Robot</span><span>Redeploys</span><span>Points</span></div>
    ${standings(s)
      .map(({ a, score, place }) => {
        const mine = s.selfSeat === a.id;
        const model = a.model && declaredModel(a.model).label;
        const left = a.redeploys ?? 0;
        return `<button data-follow="${a.id}" ${!a.pos && follow !== a.id ? "disabled" : ""} aria-pressed="${follow === a.id}" title="Follow ${a.id} · ${safe(buildText(a.bot))} · ${tileName(a.pos)}" class="rumble-row${s.activeSeat === a.id ? " active" : ""}${mine ? " mine" : ""}${a.out && !a.hp && s.phase === "playing" ? " out" : ""}">
      <span class="rumble-place">${place}</span>${badge(a.id)}
      <span class="rumble-who"><b>${safe(a.name)}${mine ? " · You" : ""}${model ? ` <span class="arena-model">${safe(model)}</span>` : ""}</b><span class="rumble-facts">${facts(s, a)}</span></span>
      <span class="rumble-left" aria-label="${left} redeploys left">${icon(RotateCcw)}${left}</span>
      <b class="rumble-points" aria-label="${score} points">${score}</b></button>`;
      })
      .join("")}</div>`;
}
