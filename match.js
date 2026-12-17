import { areaTiles, isRadial } from "./match-area.js";
import { has, same } from "./board.js";
import { turnOrder } from "./roster.js";
import { inside } from "./board-size.js";
import { courierStats, kitStats } from "./match-kit.js";
import { targetArea } from "./blast.js";
import { bots, weapons, utilities } from "./catalog.js";
import { checkPath, matchPathSteps, sprintReason } from "./movement-budget.js";
import { BELT_RIDE } from "./ground.js";
import { dispatchWarning } from "./objective-status.js";
import { line, workersFor, escortEnd } from "./escort.js";
import { bank, newFlags, ctfClose } from "./modes/ctf.js";
import { meeting, scoreZones } from "./modes/zones.js";
import { assignChaser, picketers, patrolRound } from "./match-patrol.js";
import { damage, landing, worldEffects, expireEffects } from "./match-world.js";
import {
  copyMatch,
  courier,
  directions,
  exhausted,
  pathCost,
  rideBelt,
  routes,
  walkMatch,
} from "./match-movement.js";
import { actionTargets, interact } from "./match-actions.js";

function seat(
  board,
  {
    id,
    team,
    bot,
    name,
    weapon,
    utility,
    control,
    model,
    rating,
    agentId,
    effort,
  },
) {
  if (
    !bots.includes(bot) ||
    !weapons.includes(weapon) ||
    !utilities.includes(utility)
  )
    throw Error("Invalid courier kit.");
  const { maxHP, maxMoves } = courierStats(bot);
  const maxAmmo = kitStats[weapon].ammo ?? 0;
  return {
    id,
    team,
    bot,
    name,
    weapon,
    utility,
    control,
    ...(model ? { model: { ...model } } : {}),
    ...(model && effort && { effort }),
    ...(model && agentId && { agentId }),
    ...(rating != null ? { rating } : {}),
    kind: "courier",
    pos: board.pads[team][Number(id[1]) - 1],
    hp: maxHP,
    maxHP,
    maxMoves,
    movesLeft: 0,
    sprintLeft: 0,
    actionsLeft: 0,
    cooldowns: {},
    gear: weapon,
    maxAmmo,
    ammo: maxAmmo,
    jetCharges: utility === "Jetpack" ? 3 : 0,
    shield: 0,
    stun: 0,
    cover: 0,
    boxes: 0,
    flag: null,
    accept: false,
    parcel: false,
    carry: null,
    trail: [],
    resetReady: bot === "Reboot",
    restarted: false,
  };
}
const order = (s, round) => turnOrder(s.mode, s.seats.length, s.opener, round);
function end(s, outcome) {
  if (!outcome) return false;
  [s.winner, s.reason] = outcome;
  s.phase = "ended";
  s.activeSeat = null;
  s.nextSeats = [];
  return true;
}
function activate(s) {
  const n = s.seats.length;
  const next = order(s, s.round).slice((s.turnIndex - 1) % n);
  if (s.round < s.roundCap) next.push(...order(s, s.round + 1));
  s.activeSeat = next.shift();
  s.nextSeats = next.slice(0, n - 1);
  const a = courier(s);
  let respawn = false;
  if (!a.hp) {
    if (s.mode === "escort") return;
    const pads = s.board.pads[a.team];
    a.pos = landing(s, [pads[Number(a.id[1]) - 1], ...pads], true);
    if (!a.pos) return;
    a.hp = a.maxHP;
    respawn = true;
    s.lastEvent.respawn = a.id;
  }
  for (const key of Object.keys(a.cooldowns))
    if (--a.cooldowns[key] <= 0) delete a.cooldowns[key];
  if (a.shield) a.shield--;
  a.movesLeft = a.stun ? 0 : a.maxMoves;
  a.actionsLeft = respawn ? 0 : 1;
  a.sprintLeft = 0;
  if (s.mode === "ctf") bank(s, a);
}

export function createMatch(board, seats, opener = "A") {
  const { mode, roundCap } = board;
  const escort = mode === "escort";
  if (
    !["ctf", "dom", "hill", "escort"].includes(mode) ||
    !["A", "B"].includes(opener)
  )
    throw Error("Invalid mode or opener.");
  if (!(escort ? seats.length === 2 : [2, 4, 6].includes(seats.length)))
    throw Error("Fill every seat before starting.");
  const s = {
    board,
    mode,
    roundCap,
    seats: seats.map((a) => seat(board, a)),
    opener,
    phase: "playing",
    round: 1,
    turnIndex: 1,
    score: { A: 0, B: 0 },
    winner: null,
    reason: null,
    lastEvent: null,
    zoneIndex: null,
    nextZoneIndex: null,
    owners: board.zones.map(() => null),
    flags: mode === "ctf" ? newFlags(board) : {},
    tiedCaptures: 0,
    parcel: escort ? board.packageAt : null,
    dock: board.dock,
    workers: escort ? workersFor(board) : [],
    patrol: escort ? picketers(board) : [],
    dispatched: null,
    departure: roundCap,
    aboard: 0,
    crates: [...board.crates],
    crateHP: board.crates.map(() => 3),
    repairs: [...board.repairs],
    boosts: [...board.boosts],
    ammoPacks: [...board.ammoAt],
    pickups: [...board.boxesAt],
    fires: [],
    marks: [],
    doubles: [],
  };
  for (const id of order(s, 1))
    if (courier(s, id)?.team !== id[0])
      throw Error("Wrong team or missing seat.");
  if (escort) assignChaser(s);
  if (mode === "hill") meeting(s);
  activate(s);
  return s;
}

function finishRound(s, onPatrol) {
  worldEffects(s);
  if (s.mode === "escort") patrolRound(s, onPatrol?.(s));
  expireEffects(s);
  const outcome =
    s.mode === "escort"
      ? escortEnd(s, true)
      : s.mode === "ctf"
        ? ctfClose(s)
        : scoreZones(s);
  if (end(s, outcome)) return;
  s.round++;
  if (s.mode === "hill") meeting(s);
}
// Returns the frames a belt adds once the next seat is active. A timeout
// passes through here too, so nobody skips a ride by running out the clock.
function advanceTurn(s, onPatrol) {
  const a = courier(s);
  if (s.mode === "escort" && end(s, escortEnd(s, false))) return [];
  if (s.lastEvent.action !== "wait" && !exhausted(a)) return [];
  a.movesLeft = a.sprintLeft = a.actionsLeft = 0;
  if (a.stun) a.stun--;
  do {
    if (s.turnIndex % s.seats.length === 0) finishRound(s, onPatrol);
    if (s.phase === "ended") return [];
    s.turnIndex++;
    activate(s);
  } while (!courier(s).hp); // Disabled co-op seats consume no clock.
  return ride(s, onPatrol);
}
// A disabled rider passes its turn, and the next seat may be on a belt too.
function ride(s, onPatrol) {
  const frames = [];
  while (frames.length < BELT_RIDE) {
    const next = copyMatch(frames.at(-1) ?? s);
    if (!rideBelt(next)) break;
    frames.push(next);
    if (next.lastEvent.stop === "fall") break;
  }
  if (frames.length) frames.push(...advanceTurn(frames.at(-1), onPatrol));
  return frames;
}

export function matchOptions(s, id = s.activeSeat) {
  const a = courier(s, id);
  const active = s.phase === "playing" && !!a && a.id === s.activeSeat;
  const reason = active
    ? a.stun
      ? "Stuck in slime"
      : a.sprintLeft
        ? null
        : sprintReason(a)
    : "Off turn";
  const targets = active ? actionTargets(s, a) : {};
  if (s.phase === "playing" && a && s.mode === "ctf" && a.hp)
    targets.accept = [a.pos];
  const result = {
    routes: active ? routes(s) : [],
    targets,
    ...(targets.use && isRadial(a.gear) && { area: areaTiles(s, a) }),
    sprintReason: reason,
    canSprint: active && (!reason || a.sprintLeft > 0),
  };
  if (targets.use && a.gear === "Mortar")
    result.area = { use: targetArea(s.round) };
  if (active && s.mode === "escort") {
    const convoy = line(s, a);
    result.tail = convoy.map((w) => w.pos);
    if (convoy.length) {
      const splits = {};
      for (const key of ["trample", "grapple", "jump", "use", "use_utility"]) {
        if (!targets[key]) continue;
        if (
          (key === "use" || key === "use_utility") &&
          !["Jetpack", "Grapple", "Portal", "Transpose"].includes(
            key === "use" ? a.gear : a.utility,
          )
        )
          continue;
        splits[key] = convoy.map((w) => w.name);
      }
      result.splits = splits;
    }
    if (targets.dispatch)
      result.dispatch = {
        warning: dispatchWarning(s),
        departure: Math.min(s.round + 2, s.roundCap),
        waiting: s.workers
          .filter((w) => !w.aboard && w.hp)
          .map((w) => ({ name: w.name, pos: w.pos })),
      };
  }
  return result;
}

// One immutable event per accepted tile or interaction. A command can never
// continue into a new activation, even when disabled teammates are skipped.
export function playMatch(state, cmd, onPatrol, zap = false) {
  if (state.phase !== "playing") throw Error("The match is over.");
  const { action, seat = state.activeSeat, target, allowSprint = false } = cmd;
  const a = courier(state, seat);
  if (!a) throw Error("Unknown seat.");
  if (action === "accept") {
    if (
      state.mode !== "ctf" ||
      !a.hp ||
      typeof cmd.accept !== "boolean" ||
      a.accept === cmd.accept
    )
      throw Error("Choose whether to accept handoffs.");
    const s = copyMatch(state);
    courier(s, seat).accept = cmd.accept;
    s.lastEvent = {
      seat,
      action,
      sprint: false,
      message:
        a.name + (cmd.accept ? " accepts handoffs." : " declined handoffs."),
    };
    return [s];
  }
  if (seat !== state.activeSeat) throw Error("Wait for your turn.");
  if (action === "move_path" || directions.includes(action)) {
    if (a.stun) {
      const legal = Object.keys(actionTargets(state, a))
        .filter((key) => key !== "swap")
        .join(", ");
      throw Error(
        `Stuck in slime for ${a.stun} turn${a.stun === 1 ? "" : "s"} including this turn. Available actions include ${legal}. See options.targets.`,
      );
    }
    const steps = action === "move_path" ? cmd.steps : [action];
    checkPath(
      a,
      { steps, allowSprint, target },
      (path) => pathCost(state, a, path),
      matchPathSteps,
    );
    const frames = [];
    for (const step of steps) {
      const next = copyMatch(frames.at(-1) ?? state);
      const blocked = walkMatch(next, step, allowSprint);
      if (blocked) {
        if (!frames.length)
          throw Error(
            blocked === "blocked"
              ? "Blocked tile or connector."
              : "Tail blocked at connector.",
          );
        frames.at(-1).lastEvent.stop = blocked;
        break;
      }
      frames.push(next, ...advanceTurn(next, onPatrol));
      if (
        next.phase === "ended" ||
        next.turnIndex !== state.turnIndex ||
        next.lastEvent.stop
      )
        break;
    }
    return frames;
  }
  const s = copyMatch(state);
  const actor = courier(s);
  const options = actionTargets(s, actor);
  const choices = Object.hasOwn(options, action) ? options[action] : [];
  let at = target == null && choices.length === 1 ? choices[0] : target;
  // Older clients can still point at a tile in the sweep. Never move its center.
  if (
    action === "use" &&
    isRadial(actor.gear) &&
    inside(s.board, at) &&
    !same(actor.pos, at) &&
    has(areaTiles(s, actor), at)
  )
    at = actor.pos;
  if (
    typeof action !== "string" ||
    !inside(s.board, at) ||
    !choices.some((p) => same(p, at))
  ) {
    const error = Error("Choose an available action and highlighted target.");
    if (s.mode === "escort" && (target == null || inside(s.board, target)))
      error.interaction = action;
    throw error;
  }
  s.lastEvent = { seat, action, sprint: false, target: at, message: "" };
  s.lastEvent.message = a.name + " · " + interact(s, actor, action, at);
  if (action === "wait" && zap) {
    damage(s, actor, 1);
    s.lastEvent.spawnZap = 1;
  }
  return [s, ...advanceTurn(s, onPatrol)];
}
