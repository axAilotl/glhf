import { redactAgentKeys } from "./private-text.js";
import { agentName } from "./agent-name.js";
import {
  sprintReason,
  spendStep,
  movementAllowance,
  noMoves,
} from "./movement-budget.js";
import {
  targets,
  flashes,
  newEffects,
  beforePatrol,
  afterPatrol,
  burn,
  slick,
  rememberMove,
} from "./gadgets.js";
import {
  bots,
  difficulties,
  kitStats,
  soloWeapons as weapons,
  soloUtilities as utilities,
  maps,
  preset,
  stats,
  throwDamage,
} from "./catalog.js";
import {
  BOX_STEPS,
  WIDTH,
  HEIGHT,
  validateMap,
  expandLegacy,
  path,
  inBounds,
  MAP_FIELDS,
  MAX_SPAWNS,
  same,
  has,
  terrain,
} from "./board.js";
import {
  seed,
  resolveShove,
  respond,
  chatter,
  refresh,
  remember,
} from "./patrol.js";
import { throwTargets } from "./units.js";
import { isTheme } from "./themes.js";
import { interact } from "./interactions.js";
import { noDice } from "./dice.js";
import { chassisOf, isCustom } from "./drives.js";
import { mobility, walk, special } from "./mobility.js";
export { same, distance } from "./board.js";
export const dirs = {
  north: [0, -1],
  south: [0, 1],
  west: [-1, 0],
  east: [1, 0],
};
export const actions = [
  ...Object.keys(dirs),
  "ask",
  "use",
  "wait",
  "box",
  "help",
  "break",
  "swap",
  "climb",
  "special",
  "shove",
  "throw",
];
export const goals = ["Delivery", "Ghost", "Pacifist", "Rush"];
export const defaults = {
  bot: "Dusty",
  weapon: "Glock",
  utility: "Bubble",
  layout: maps[0],
  goal: "Delivery",
  level: 1,
  brief: "",
  count: 7,
  boxSteps: BOX_STEPS,
  boxCapacity: 2,
  patrolVersion: 2,
  turnRules: 2,
  throwDamage,
  liveAI: true,
  difficulty: "Normal",
};
export function setup(config = {}) {
  const c = { ...defaults, liveAI: config.liveAI !== false };
  for (const [k, values] of Object.entries({
    bot: bots,
    difficulty: difficulties,
    weapon: weapons,
    utility: utilities,
    layout: [...maps, "Custom"],
    goal: goals,
    level: [1, 2, 3],
  }))
    if (values.includes(config[k])) c[k] = config[k];
  if (isCustom(config.bot)) c.bot = config.bot;
  if (config.agentName != null) c.agentName = agentName(config.agentName);
  c.sprintEnabled = config.sprintEnabled === true && c.goal !== "Rush";
  if (!config.weapon && weapons.includes(config.gear)) c.weapon = config.gear;
  if (!config.utility && utilities.includes(config.gear))
    c.utility = config.gear;
  c.gear = config.gear === c.utility ? c.utility : c.weapon;
  c.maxAmmo = kitStats[c.weapon].ammo ?? null;
  if (typeof config.brief === "string")
    c.brief = redactAgentKeys(config.brief).slice(0, 400);
  if (c.layout !== "Custom") Object.assign(c, preset(c.layout));
  else {
    const theme = isTheme(config.theme) ? config.theme : "warehouse";
    const board = config.start ? config : expandLegacy(config.walls, theme);
    const error = validateMap(board);
    if (error) throw Error(error);
    for (const k of MAP_FIELDS) c[k] = structuredClone(board[k] ?? []);
    c.floors = board.floors ?? 1;
    c.theme = theme;
    c.layout = "Custom";
  }
  if (c.floors === 2) c.count = 14;
  if (
    Number.isInteger(config.count) &&
    config.count >= 0 &&
    config.count <= MAX_SPAWNS
  )
    c.count = config.count;
  c.count = Math.min(c.count, c.spawns.length);
  return {
    ...c,
    width: WIDTH,
    height: HEIGHT,
    phase: "setup",
    turn: 0,
    tick: 0,
    log: [],
    ...stats(c.bot, c.level, c.goal === "Rush"),
  };
}
// A weapon with a warm-up of 2 fires in round 2 at the earliest. One without is
// ready at once.
const warming = (weapon) => (kitStats[weapon].warmup ?? 1) - 1;
export function launch(config, legacy = false, restoredMoves) {
  // Earlier command logs used one combined turn and different movement stats.
  // Only restoreRun opts in. New games never accept rules from a loadout.
  const start = setup(
    legacy && config.start ? { ...config, layout: "Custom" } : config,
  );
  if (restoredMoves) start.maxMoves = restoredMoves;
  if (legacy) {
    start.layout = config.layout;
    start.turnRules = 1;
    start.maxMoves =
      config.maxMoves ??
      (config.bot === "Dusty" ? 2 + Number(config.level >= 3) : start.maxMoves);
    start.maxActions = 0;
  }
  const s = structuredClone(start);
  const blocked = [...terrain(s), ...s.workers];
  const distance =
    path(s.start, s.packageAt, blocked, s, s.bot).length +
    path(s.packageAt, s.dock, blocked, s, s.bot).length;
  const rounds = Math.ceil(distance / s.maxMoves);
  Object.assign(s, {
    ...newEffects(s),
    initial: start,
    phase: "playing",
    pos: s.start,
    heading: [0, 1],
    parcel: s.packageAt,
    turn: 1,
    movesLeft: s.maxMoves,
    sprintLeft: 0,
    actionsLeft: s.maxActions,
    stepsTaken: 0,
    spent: [],
    impacts: [],
    limit: s.goal === "Rush" ? rounds + 6 : Math.max(30, rounds * 2 + 10),
    ammo: s.maxAmmo,
    ammoPacks: s.maxAmmo ? [...s.ammoAt] : [],
    cooldowns: { [s.weapon]: warming(s.weapon), [s.utility]: 0 },
    visitors: s.spawns.slice(0, s.count),
    integrity: s.maxHP,
    specialCooldown: 0,
    resetReady: chassisOf(s.bot).special === "special",
    jetCharges: s.utility === "Jetpack" ? 3 : 0,
    cover: 0,
    boxes: 0,
    shield: 0,
    cooldown: s.gear === s.weapon ? warming(s.weapon) : 0,
    suspicion: 0,
    alarms: 0,
    used: 0,
    asked: 0,
    cleared: 0,
    crateHP: s.crates.map(() => 3),
    workerHP: s.workers.map(() => 4),
    workersLost: 0,
    rescued: 0,
    workerEvents: [],
    pickups: [...s.boxesAt],
    log: ["Collect the parcel, then reach the dock."],
    alert: 0,
    threat: null,
  });
  return options(seed(s));
}
function options(s) {
  mobility(s);
  const canAct = s.turnRules !== 2 || s.actionsLeft > 0;
  s.targets = canAct ? targets(s) : [];
  s.throwTargets = canAct ? throwTargets(s) : [];
  if (!canAct) {
    s.exits = [];
    s.specialExits = [];
    s.shoveTargets = [];
  }
  s.sprintReason = s.sprintLeft ? null : sprintReason(s);
  s.canSprint = !s.sprintReason || s.sprintLeft > 0;
  if (!movementAllowance(s, true)) {
    if (s.connector) s.connector.allowed = false;
    s.drops = [];
  }
  return s;
}
function collect(s, end = false) {
  const take = (key) => {
    const i = s[key].findIndex((p) => same(p, s.pos));
    if (i < 0) return false;
    s[key].splice(i, 1);
    return true;
  };
  if (s.parcel && same(s.pos, s.parcel)) {
    s.parcel = null;
    s.sprintLeft = 0;
    return "Parcel secured. Head for the green dock.";
  }
  if (s.boxes < (s.boxCapacity ?? 1) && take("pickups")) {
    s.boxes++;
    return `Box collected · ${s.boxSteps ?? 2} hidden steps.`;
  }
  if (s.ammo < s.maxAmmo && take("ammoPacks")) {
    s.ammo = s.maxAmmo;
    return "Ammo pack · refilled.";
  }
  if (take("boosts")) {
    if (end) s.pendingBoost = 2;
    else s.movesLeft += 2;
    return "Overdrive · +2 moves.";
  }
  if (s.integrity < s.maxHP && take("repairs")) {
    const gain = Math.min(2, s.maxHP - s.integrity);
    s.integrity += gain;
    return "Repair kit · +" + gain + " integrity.";
  }
}
function checkSight(s, loud) {
  const exposed = !s.cover && has(s.sight, s.pos);
  if (exposed || loud) s.lastSeen = s.pos;
  s.suspicion = loud ? 2 : exposed ? s.suspicion + 1 : 0;
  if (s.suspicion >= 2) {
    s.alarms++;
    s.suspicion = 0;
    s.roundAlarm = true;
  }
  if (exposed) s.seenThisRound = true;
}
function finishRound(s, action, director, onPatrol, roll) {
  s.pendingThreat = null;
  const split = s.turnRules === 2;
  let impact = split ? null : resolveShove(s);
  const slid = beforePatrol(s, roll);
  if ((impact || slid) && s.integrity > 0) collect(s, true);
  if (s.integrity <= 0) {
    s.phase = "lost";
    return "Robot disabled. Shift over.";
  }
  if (s.turn >= s.limit) {
    s.phase = "lost";
    return "Shift over. Parcel undelivered.";
  }
  for (const name of [s.weapon, s.utility]) {
    if (
      split
        ? s.spent.includes(name)
        : name === s.gear && ["use", "break"].includes(action)
    )
      continue;
    s.cooldowns[name] = Math.max(0, s.cooldowns[name] - 1);
  }
  if (split ? !s.spent.includes("special") : action !== "special")
    s.specialCooldown = Math.max(0, (s.specialCooldown ?? 0) - 1);
  s.cooldown = s.cooldowns[s.gear];
  if (!split) s.shield = Math.max(0, s.shield - 1);
  if (s.seenThisRound && !s.roundAlarm) s.alert = Math.max(s.alert, 2);
  onPatrol?.(s);
  const response = respond(s, !!s.roundAlarm, director);
  if (split) {
    impact = response;
    s.shield = Math.max(0, s.shield - 1);
    if (s.impact && s.integrity > 0) collect(s, true);
  }
  const prevCount = s.visitors.length;
  if (afterPatrol(s, roll)) collect(s, true);
  if (
    prevCount !== s.visitors.length ||
    s.drones?.length ||
    s.double ||
    s.fires.length ||
    s.grease
  )
    refresh(s);

  s.roundAlarm = s.seenThisRound = false;
  s.turn++;
  s.sprintLeft = 0;
  if (split) {
    s.spent = [];
    s.actionsLeft = s.maxActions;
    s.stepsTaken = 0;
    if (s.integrity <= 0) {
      s.phase = "lost";
      return [impact, "Robot disabled. Shift over."].filter(Boolean).join(" ");
    }
  }
  s.movesLeft = s.maxMoves + (s.pendingBoost || 0);
  s.pendingBoost = 0;
  return impact;
}
// A slip that went nowhere is only a loss of HP.
function slipText({ slips }) {
  const moved = slips.filter(({ path }) => path.length);
  const me = moved.some(({ kind }) => kind === "robot");
  const rest = moved.length - Number(me);
  return (
    `Grease hit ${slips.length}.` +
    (me ? " You slipped." : "") +
    (rest ? ` ${rest}${me ? " more" : ""} slipped.` : "")
  );
}
// The only way to advance either a solo run or a shared run is one legal input.
export function step(
  state,
  action,
  target,
  director,
  onPatrol,
  allowSprint = false,
  roll = noDice,
) {
  if (state.phase !== "playing" || !actions.includes(action))
    throw Error("Invalid action.");
  if (
    target != null &&
    (!Array.isArray(target) ||
      !target.every(Number.isInteger) ||
      !inBounds(target) ||
      !["help", "use", "break", "ask", "special", "shove", "throw"].includes(
        action,
      ))
  )
    throw Error("Invalid target.");
  const s = structuredClone(state);
  if (!s.fires) Object.assign(s, newEffects(s));
  Object.assign(s, flashes(s));
  if (s.double?.remaining === 0) s.double = null;
  if (action === "swap") {
    s.gear = s.gear === s.weapon ? s.utility : s.weapon;
    s.cooldown = s.cooldowns[s.gear];
    s.jump = null;
    s.impact = null;
    s.speech = null;
    s.bark = null;
    return options(s);
  }
  s.jump = null;
  const split = s.turnRules === 2;
  const moving = Object.hasOwn(dirs, action) || action === "climb";
  const spending = !moving && action !== "wait";
  if (split && spending) {
    if (!s.actionsLeft) throw Error("No actions left. Move or end this round.");
    s.actionsLeft--;
    s.spent.push(action === "use" || action === "break" ? s.gear : action);
  }
  const loud =
    action === "shove" ||
    action === "throw" ||
    action === "special" ||
    action === "ask" ||
    action === "use" ||
    action === "break";
  s.tick++;
  s.impact = null;
  s.workerEvents = [];
  s.bark = null;
  s.speech = null;
  let msg;
  if (moving) {
    if (!movementAllowance(s, allowSprint)) throw Error(noMoves(s));
    const movement = walk(s, dirs[action]);
    spendStep(s, allowSprint);
    if (split) s.stepsTaken++;
    const pickup = s.integrity > 0 && collect(s);
    msg =
      [movement, pickup].filter(Boolean).join(" ") || "Moved " + action + ".";
  } else if (action === "box") {
    if (!s.boxes || s.cover || s.threat || s.suspicion || has(s.sight, s.pos))
      throw Error("Use a collected box out of sight before anyone spots you.");
    s.boxes--;
    s.cover = s.boxSteps ?? 2;
    msg = `Disguised for the next ${s.cover} steps.`;
  } else if (action === "wait") {
    msg = "Ended round early.";
  } else {
    msg =
      action === "special"
        ? special(s, target)
        : interact(s, action, target, roll);
    if (s.jump) msg = collect(s, !split) || msg;
    s.cover = 0;
  }
  rememberMove(s, state.pos);
  burn(s);
  if (slick(s, roll)) msg = [msg, collect(s)].filter(Boolean).join(" ");
  if (s.pendingThreat && same(s.pendingThreat.tile, s.pos))
    s.threat = s.pendingThreat;
  // Passing the unused part of the turn is not a second visit to a tile.
  if (!split || action !== "wait" || (!s.spent.length && !s.stepsTaken)) {
    checkSight(s, loud || s.cleared > state.cleared);
    remember(s, state.pos);
  }
  if (moving && s.cover) s.cover--;
  if (!split && !moving && action !== "box") s.cover = 0;
  if (!s.integrity) {
    s.phase = "lost";
    msg = s.falls.length
      ? "Fall damage. Robot disabled."
      : "Robot disabled. Shift over.";
  } else if (s.goal === "Ghost" && s.alarms) {
    s.phase = "lost";
    msg = "Alarm tripped. Ghost run over.";
  } else if (s.goal === "Pacifist" && (s.used || s.cleared)) {
    s.phase = "lost";
    msg = "Arm activated. Pacifist run over.";
  } else if (!s.parcel && same(s.pos, s.dock)) {
    s.phase = "won";
    msg = "Delivered. Capitalism survives.";
  } else if (
    split
      ? action === "wait" || (!s.movesLeft && !s.sprintLeft && !s.actionsLeft)
      : !moving || !s.movesLeft
  ) {
    const response = finishRound(s, action, director, onPatrol, roll);
    if (response) msg = response;
  } else {
    if (s.threat && !same(s.threat.tile, s.pos)) {
      s.pendingThreat = s.threat;
      s.threat = null;
    }
    refresh(s);
  }
  if (s.workerEvents.length)
    msg +=
      " " +
      (s.workerEvents.some((e) => e.lost)
        ? "Worker lost."
        : "Worker in trouble!");
  if (s.slips?.length) msg += " " + slipText(s);
  options(s);
  if (s.blasts.length) msg += " Impact at " + s.blasts[0] + ".";
  if (s.phase === "playing") chatter(s, state);
  if (director && s.turn !== state.turn) {
    s.lastOrder = {
      round: state.turn,
      order: director.order,
      fallback: !!director.fallback,
    };
    if (director.line || director.voiceFallback) s.lastVoiceRound = state.turn;
    const i = s.patrol.findIndex((unit) => unit.id === director.speaker);
    if (director.line && i >= 0)
      s.bark = {
        text: director.line,
        at: s.visitors[i],
        tick: s.tick,
        turn: s.turn,
      };
    else if (director.voiceFallback && !s.bark && s.visitors.length)
      s.bark = {
        clip: [0, 1, 9][state.turn % 3],
        at: s.visitors[0],
        tick: s.tick,
        turn: s.turn,
      };
  }
  s.log = [msg, ...s.log].slice(0, 6);
  return s;
}
