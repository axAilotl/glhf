import {
  isRumble,
  isScenario,
  isSquad,
  squadSizes,
} from "./modes/scenarios.js";
import {
  insideArea,
  nextOrder,
  redeploys,
  roundOrder,
  rumbleOutcome,
} from "./modes/rumble.js";
import {
  beginOperation,
  beginRound,
  immediateOutcome,
  operationClose,
} from "./modes/operations.js";
import {
  areaTiles,
  directedTiles,
  isDirected,
  isRadial,
} from "./match-area.js";
import { cardinal } from "./units.js";
import { floorOf, has, same } from "./board.js";
import { formatProblem, sidesOf, turnOrder } from "./roster.js";
import { inside } from "./board-size.js";
import {
  charges,
  courierStats,
  kitStats,
  readyNextTurn,
  returnWalk,
} from "./match-kit.js";
import { markOf, targetArea } from "./blast.js";
import { noDice } from "./dice.js";
import { weapons, utilities } from "./catalog.js";
import { chassisOf } from "./drives.js";
import {
  checkPath,
  matchPathSteps,
  noAction,
  sprintReason,
  sprintForm,
} from "./movement-budget.js";
import { BELT_RIDE, headings } from "./ground.js";
import { dispatchPreview } from "./objective-status.js";
import { line, workersFor, escortEnd, joinRefusal } from "./escort.js";
import { actionFacts, gearFacts, spendsAction } from "./gear-facts.js";
import {
  bank,
  ctfClose,
  measureCarries,
  newFlags,
  noCarries,
} from "./modes/ctf.js";
import { meeting, scoreZones } from "./modes/zones.js";
import { returnTiles } from "./match-return.js";
import { assignChaser, picketers, patrolRound } from "./match-patrol.js";
import {
  dropShield,
  closeArea,
  grease,
  interceptNote,
  settleSlips,
  wound,
  landing,
  worldEffects,
  expireEffects,
} from "./match-world.js";
import {
  blocker,
  copyMatch,
  courier,
  directions,
  exhausted,
  pathCost,
  rideBelt,
  routes,
  walkMatch,
} from "./match-movement.js";
import { aimRefusal, tileText } from "./match-aim.js";
import {
  actionTargets,
  interact,
  readyGear,
  shoveRefusal,
  unavailableActions,
  weaponFoes,
} from "./match-actions.js";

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
    !chassisOf(bot) ||
    !weapons.includes(weapon) ||
    !utilities.includes(utility)
  )
    throw Error("Invalid courier kit.");
  const { maxHP, maxMoves } = courierStats(bot, board);
  const { ammo: maxAmmo = 0, warmup } = kitStats[weapon];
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
    cooldowns: warmup ? { [weapon]: warmup } : {},
    gear: weapon,
    maxAmmo,
    ammo: maxAmmo,
    jetCharges: utility === "Jetpack" ? charges.Jetpack.most : 0,
    shield: 0,
    stun: 0,
    cover: 0,
    boxes: 0,
    flag: null,
    accept: false,
    parcel: false,
    carry: null,
    trail: [],
    resetReady: chassisOf(bot).special === "special",
    restarted: false,
    ...(utility === "Health Pack" && { packUses: charges[utility].most }),
    ...(isRumble(board.mode) && { redeploys, knockouts: 0, out: false }),
  };
}
// The order of the round under way, and of the one after it.
const order = (s) =>
  isRumble(s.mode)
    ? roundOrder(s)
    : turnOrder(s.mode, s.seats.length, s.opener, s.round);
const orderAfter = (s) =>
  isRumble(s.mode)
    ? nextOrder(s)
    : turnOrder(s.mode, s.seats.length, s.opener, s.round + 1);
function end(s, outcome) {
  if (!outcome) return false;
  [s.winner, s.reason] = outcome;
  s.phase = "ended";
  s.activeSeat = null;
  s.nextSeats = [];
  return true;
}
// A seat that takes no more turns.
const gone = (s, a) => (s.mode === "overtime" ? !a.hp : !!a.out);
// A returning robot picks nothing up and does not burn where it is placed. Only
// grease can catch it there.
function activate(s, roll) {
  const n = s.seats.length;
  const next = order(s).slice(((s.turnIndex - 1) % n) + 1);
  if (s.round < s.roundCap) next.push(...orderAfter(s));
  s.nextSeats = next.filter((id) => !gone(s, courier(s, id))).slice(0, n - 1);
  const a = courier(s);
  let respawn = false;
  if (!a.hp) {
    if (s.mode === "escort" || gone(s, a)) return;
    const pads = returnTiles(s, a.team);
    // In a rumble it comes back on ground that is still open next round.
    const within =
      isRumble(s.mode) && ((p) => insideArea(s.board, s.round + 1, p));
    const pos = landing(s, [pads[Number(a.id[1]) - 1], ...pads], {
      home: true,
      ...(within && { within }),
    });
    if (!pos) return;
    a.pos = pos;
    a.hp = a.maxHP;
    if (a.redeploys) a.redeploys--;
    respawn = true;
    // Whoever came back before it on this step is down again.
    if (s.lastEvent.respawn)
      (s.lastEvent.returned ??= []).push(s.lastEvent.respawn);
    s.lastEvent.respawn = a.id;
  }
  for (const key of Object.keys(a.cooldowns))
    if (readyNextTurn(a, key)) delete a.cooldowns[key];
    else a.cooldowns[key]--;
  if (a.shield && !--a.shield) dropShield(a);
  if (a.guard) a.guard--;
  a.movesLeft = a.stun
    ? 0
    : (respawn ? returnWalk(a, s.board) : a.maxMoves) -
      Number(s.mode === "drill" && a.parcel) +
      (a.boost ?? 0);
  // Moves from a teammate wait out a turn spent in slime.
  if (a.boost && !a.stun) a.boost = 0;
  a.actionsLeft = respawn ? 0 : 1;
  if (respawn || a.respawned) a.respawned = respawn;
  a.sprintLeft = 0;
  if (s.mode === "ctf") bank(s, a);
  if (respawn && grease(s, a, roll)) settleSlips(s, roll);
}

export function createMatch(board, seats, opener = "A", { flightPlan } = {}) {
  const { mode, roundCap } = board;
  const escort = mode === "escort";
  const teams = sidesOf(mode, seats.length);
  if (
    (!["ctf", "dom", "hill", "escort"].includes(mode) && !isScenario(mode)) ||
    !teams.includes(opener)
  )
    throw Error("Invalid mode or opener.");
  if (
    !(escort
      ? seats.length === 2
      : isSquad(mode)
        ? squadSizes.includes(seats.length)
        : isRumble(mode)
          ? !formatProblem(board, seats.length)
          : mode === "flights"
            ? [4, 6].includes(seats.length)
            : [2, 4, 6].includes(seats.length))
  )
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
    score: Object.fromEntries(teams.map((t) => [t, 0])),
    winner: null,
    reason: null,
    lastEvent: null,
    zoneIndex: null,
    nextZoneIndex: null,
    owners: board.zones.map(() => null),
    flags: mode === "ctf" ? newFlags(board) : {},
    tiedCaptures: 0,
    ...(mode === "ctf" && { bestCarry: noCarries() }),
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
  const first = turnOrder(mode, seats.length, opener, 1);
  for (const id of first)
    if (courier(s, id)?.team !== id[0])
      throw Error("Wrong team or missing seat.");
  if (escort) assignChaser(s);
  if (isScenario(mode)) beginOperation(s, flightPlan);
  if (mode === "hill") meeting(s);
  s.activeSeat = first[0];
  activate(s);
  return s;
}

function finishRound(s, onPatrol, roll) {
  worldEffects(s, roll);
  if (isRumble(s.mode)) closeArea(s, roll);
  if (s.mode === "escort") patrolRound(s, onPatrol?.(s), roll);
  if (isSquad(s.mode)) {
    s.patrolReport = "";
    patrolRound(s, undefined, roll);
  }
  expireEffects(s);
  const outcome = isScenario(s.mode)
    ? operationClose(s)
    : s.mode === "escort"
      ? escortEnd(s, true)
      : s.mode === "ctf"
        ? ctfClose(s)
        : scoreZones(s);
  if (end(s, outcome)) return;
  [s.activeSeat] = orderAfter(s);
  s.round++;
  if (isScenario(s.mode)) beginRound(s);
  if (s.mode === "hill") meeting(s);
}
// What ends a co-op match or a rumble before the round closes.
function earlyOutcome(s) {
  if (isRumble(s.mode)) return rumbleOutcome(s);
  if (isSquad(s.mode)) return immediateOutcome(s);
  if (s.mode === "escort") return escortEnd(s, false);
}
// Returns the frames a belt adds once the next seat is active. A timeout
// passes through here too, so nobody skips a ride by running out the clock.
function advanceTurn(s, onPatrol, roll) {
  const a = courier(s);
  if (end(s, earlyOutcome(s))) return [];
  if (s.lastEvent.action !== "wait" && !exhausted(a)) return [];
  a.movesLeft = a.sprintLeft = a.actionsLeft = 0;
  if (a.stun) a.stun--;
  if (s.mode === "ctf") measureCarries(s);
  do {
    const slot = s.turnIndex % s.seats.length;
    if (slot) s.activeSeat = order(s)[slot];
    else finishRound(s, onPatrol, roll);
    if (s.phase === "ended") return [];
    s.turnIndex++;
    activate(s, roll);
    // A robot can come back onto grease and be out again at once.
    if (s.lastEvent.respawn === s.activeSeat && !courier(s).hp)
      if (end(s, earlyOutcome(s))) return [];
  } while (!courier(s).hp); // Seats that are down or out consume no clock.
  return ride(s, onPatrol, roll);
}
// A disabled rider passes its turn, and the next seat may be on a belt too.
function ride(s, onPatrol, roll) {
  const frames = [];
  while (frames.length < BELT_RIDE) {
    const next = copyMatch(frames.at(-1) ?? s);
    if (!rideBelt(next, roll)) break;
    frames.push(next);
    if (next.lastEvent.stop === "fall") break;
  }
  if (frames.length) frames.push(...advanceTurn(frames.at(-1), onPatrol, roll));
  return frames;
}

// Each open direction of directed gear and the tiles it covers. Its target is
// the first of them.
function openLines(s, a) {
  const lines = cardinal.map((d, i) => [
    headings[i],
    directedTiles(s, a.gear, a.pos, d),
  ]);
  return Object.fromEntries(lines.filter(([, tiles]) => tiles.length));
}

// canSwap is false once the turn's gear changes are used up.
export function matchOptions(s, id = s.activeSeat, { canSwap = true } = {}) {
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
  if (!canSwap) delete targets.swap;
  const unavailable = active ? unavailableActions(s, a, targets) : {};
  if (s.phase === "playing" && a && s.mode === "ctf" && a.hp)
    targets.accept = [a.pos];
  const armed = canSwap || a?.gear === a?.weapon;
  const endFacts = (next, end) => {
    const foes = armed && !earlyOutcome(next) ? weaponFoes(next, end) : [];
    return foes.length ? { foes } : {};
  };
  const result = {
    routes: active ? routes(s, endFacts) : [],
    targets,
    ...(Object.keys(unavailable).length && { unavailable }),
    ...(targets.use && isRadial(a.gear) && { area: areaTiles(s, a) }),
    sprintReason: reason,
    canSprint: active && (!reason || a.sprintLeft > 0),
  };
  if (targets.use && kitStats[a.gear].splash)
    result.area = { use: targetArea(s.round, markOf(a.gear)) };
  if (targets.use && isDirected(a.gear)) result.area = openLines(s, a);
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
    if (targets.dispatch) result.dispatch = dispatchPreview(s);
  }
  return result;
}

// A specific reason for a refused action and target, when one is known.
function refusal(s, a, action, target, choices) {
  if (
    !a.actionsLeft &&
    Object.hasOwn(actionFacts, action) &&
    spendsAction(action)
  )
    return noAction(a) + ".";
  if (action === "sprint") return sprintForm;
  const named = Array.isArray(target);
  const at = named && `No ${action} target at ${tileText(target)}`;
  if (!choices.length) {
    const reasons = unavailableActions(s, a, {});
    if (Object.hasOwn(reasons, action))
      return `No ${action} target. ${reasons[action]}.`;
  }
  const other = choices.find(
    (p) =>
      p[0] === target?.[0] &&
      p[1] === target[1] &&
      floorOf(p) !== floorOf(target),
  );
  if (other)
    return `${at} on L${floorOf(target)}. ${tileText(other)} is on L${floorOf(other)}.`;
  const spelled = choices.find((p) => same(p, target));
  if (spelled)
    return `${at}. Ground tiles are written [x,y], here ${tileText(spelled)}.`;
  if (action === "shove" && (named || (target == null && !choices.length)))
    return shoveRefusal(s, a, target);
  if (target == null && choices.length)
    return `Name one tile as target. options.targets.${action} lists them.`;
  if (!named) return;
  if (action === "use" && isDirected(a.gear) && choices.length)
    return `${a.gear} is aimed by direction. Name the tile beside you: ${choices.map(tileText).join(", ")}. options.area lists each ${gearFacts[a.gear].shape}.`;
  const join = s.mode === "escort" && joinRefusal(s, a, action, target);
  if (join) return join;
  if (!choices.length) return;
  const gear = readyGear(s, a, action);
  const reason =
    (gear && aimRefusal(s, a, gear, target)) ??
    `options.targets.${action} lists the legal tiles`;
  return `${at}. ${reason}.`;
}

// One immutable event per accepted tile or interaction. A command can never
// continue into a new activation, even when disabled teammates are skipped.
// Only the room has a roller to pass (dice.js).
export function playMatch(state, cmd, onPatrol, zap = false, roll = noDice) {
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
      matchPathSteps(state.board),
    );
    const frames = [];
    for (const step of steps) {
      const next = copyMatch(frames.at(-1) ?? state);
      const blocked = walkMatch(next, step, allowSprint, roll);
      if (blocked) {
        if (!frames.length)
          throw Error(
            blocked === "blocked"
              ? `Blocked tile or connector. ${blocker(state, a, step)}.`
              : "Tail blocked at connector.",
          );
        frames.at(-1).lastEvent.stop = blocked;
        break;
      }
      frames.push(next, ...advanceTurn(next, onPatrol, roll));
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
    const error = Error(
      refusal(s, actor, action, target, choices) ??
        "Choose an available action and highlighted target.",
    );
    if (s.mode === "escort" && (target == null || inside(s.board, target)))
      error.interaction = action;
    throw error;
  }
  s.lastEvent = { seat, action, sprint: false, target: at, message: "" };
  s.lastEvent.message = a.name + " · " + interact(s, actor, action, at, roll);
  s.lastEvent.message += interceptNote(s);
  if (action === "wait" && zap) {
    wound(s, actor, 1, roll);
    s.lastEvent.spawnZap = 1;
  }
  settleSlips(s, roll);
  // A walk stops on grease too. Nobody can plan on from where a slip ends.
  if (s.lastEvent.slips?.some((slip) => slip.id === seat))
    s.lastEvent.stop = "damage";
  return [s, ...advanceTurn(s, onPatrol, roll)];
}
