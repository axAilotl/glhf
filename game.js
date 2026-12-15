import {
  bots,
  kitStats,
  weapons,
  utilities,
  maps,
  stages,
  preset,
  stats,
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
import { interact, walkable, portalExits } from "./interactions.js";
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
  liveAI: true,
};
export function setup(config = {}) {
  const c = { ...defaults, liveAI: config.liveAI !== false };
  for (const [k, values] of Object.entries({
    bot: bots,
    weapon: weapons,
    utility: utilities,
    layout: [...maps, "Custom"],
    goal: goals,
    level: [1, 2, 3],
  }))
    if (values.includes(config[k])) c[k] = config[k];
  if (!config.weapon && weapons.includes(config.gear)) c.weapon = config.gear;
  if (!config.utility && utilities.includes(config.gear))
    c.utility = config.gear;
  c.gear = config.gear === c.utility ? c.utility : c.weapon;
  c.maxAmmo = kitStats[c.weapon].ammo ?? null;
  if (typeof config.brief === "string") c.brief = config.brief.slice(0, 400);
  if (c.layout !== "Custom") Object.assign(c, preset(c.layout));
  else {
    const theme = Object.values(stages).some((t) => t.theme === config.theme)
      ? config.theme
      : "warehouse";
    const board = config.start ? config : expandLegacy(config.walls, theme);
    const error = validateMap(board);
    if (error) throw Error(error);
    for (const k of MAP_FIELDS) c[k] = structuredClone(board[k]);
    c.theme = theme;
    c.layout = "Custom";
  }
  if (Number.isInteger(config.count) && config.count >= 0 && config.count <= 12)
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
    ...stats(c.bot, c.level),
  };
}
export function launch(config) {
  const start = setup(config);
  const s = structuredClone(start);
  const blocked = [...terrain(s), ...s.workers];
  const distance =
    path(s.start, s.packageAt, blocked).length +
    path(s.packageAt, s.dock, blocked).length;
  const rounds = Math.ceil(distance / s.maxMoves);
  Object.assign(s, {
    initial: start,
    phase: "playing",
    pos: s.start,
    heading: [0, 1],
    parcel: s.packageAt,
    turn: 1,
    movesLeft: s.maxMoves,
    limit: s.goal === "Rush" ? rounds + 6 : Math.max(30, rounds * 2 + 10),
    ammo: s.maxAmmo,
    ammoPacks: s.maxAmmo ? [...s.ammoAt] : [],
    cooldowns: { [s.weapon]: 0, [s.utility]: 0 },
    visitors: s.spawns.slice(0, s.count),
    integrity: s.maxHP,
    cover: 0,
    boxes: 0,
    shield: 0,
    cooldown: 0,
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
  s.exits = portalExits(s);
  return seed(s);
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
function finishRound(s, action, director, onPatrol) {
  s.pendingThreat = null;
  const impact = resolveShove(s);
  if (impact && s.integrity > 0) collect(s, true);
  if (s.integrity <= 0) {
    s.phase = "lost";
    return "Robot disabled. Shift over.";
  }
  if (s.turn >= s.limit) {
    s.phase = "lost";
    return "Shift over. Parcel undelivered.";
  }
  for (const name of [s.weapon, s.utility]) {
    if (name === s.gear && ["use", "break"].includes(action)) continue;
    s.cooldowns[name] = Math.max(0, s.cooldowns[name] - 1);
  }
  s.cooldown = s.cooldowns[s.gear];
  s.shield = Math.max(0, s.shield - 1);
  if (s.seenThisRound && !s.roundAlarm) s.alert = Math.max(s.alert, 2);
  onPatrol?.(s);
  respond(s, !!s.roundAlarm, director);
  s.roundAlarm = s.seenThisRound = false;
  s.turn++;
  s.movesLeft = s.maxMoves + (s.pendingBoost || 0);
  s.pendingBoost = 0;
  return impact;
}
// The only way to advance either a solo run or a shared run is one legal input.
export function step(state, action, target, director, onPatrol) {
  if (state.phase !== "playing" || !actions.includes(action))
    throw Error("Invalid action.");
  if (
    target != null &&
    (!Array.isArray(target) ||
      target.length !== 2 ||
      !target.every(Number.isInteger) ||
      !inBounds(target) ||
      !["help", "use", "break", "ask"].includes(action))
  )
    throw Error("Invalid target.");
  const s = structuredClone(state);
  if (action === "swap") {
    s.gear = s.gear === s.weapon ? s.utility : s.weapon;
    s.cooldown = s.cooldowns[s.gear];
    s.jump = null;
    s.impact = null;
    s.speech = null;
    s.bark = null;
    return s;
  }
  s.jump = null;
  // Walking away and back in the same round still leaves the announced tile exposed.
  const moving = Object.hasOwn(dirs, action);
  const loud = action === "ask" || action === "use" || action === "break";
  s.tick++;
  s.impact = null;
  s.workerEvents = [];
  s.bark = null;
  s.speech = null;
  let msg;
  if (moving) {
    if (s.movesLeft < 1) throw Error("No moves left.");
    const p = s.pos.map((n, i) => n + dirs[action][i]);
    if (!walkable(s, p))
      throw Error("Blocked tile. Choose a clear neighboring tile.");
    s.pos = p;
    s.heading = dirs[action];
    s.movesLeft--;
    msg = collect(s) || "Moved " + action + ".";
  } else if (action === "box") {
    if (!s.boxes || s.cover || s.threat || s.suspicion || has(s.sight, s.pos))
      throw Error("Use a collected box out of sight before anyone spots you.");
    s.boxes--;
    s.cover = s.boxSteps ?? 2;
    msg = `Disguised for the next ${s.cover} steps.`;
  } else if (action === "wait") {
    msg = "Ended round early.";
  } else {
    msg = interact(s, action, target);
    if (s.jump) msg = collect(s, true) || msg;
    s.cover = 0;
  }
  if (s.pendingThreat && same(s.pendingThreat.tile, s.pos))
    s.threat = s.pendingThreat;
  checkSight(s, loud);
  remember(s, state.pos);
  if (moving && s.cover) s.cover--;
  if (!moving && action !== "box") s.cover = 0;
  if (s.goal === "Ghost" && s.alarms) {
    s.phase = "lost";
    msg = "Alarm tripped. Ghost run over.";
  } else if (s.goal === "Pacifist" && s.used) {
    s.phase = "lost";
    msg = "Arm activated. Pacifist run over.";
  } else if (!s.parcel && same(s.pos, s.dock)) {
    s.phase = "won";
    msg = "Delivered. Capitalism survives.";
  } else if (!moving || !s.movesLeft) {
    msg = finishRound(s, action, director, onPatrol) || msg;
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
  s.exits = portalExits(s);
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
