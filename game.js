import { bots, tools, maps, stages, preset } from "./catalog.js";
import {
  seed,
  resolveShove,
  respond,
  chatter,
  pickups,
  path,
} from "./patrol.js";
export const defaults = {
  bot: "Dusty",
  gear: "Glock",
  count: 3,
  goal: "Delivery",
  ...preset("Dock 01"),
};
export const dirs = {
  north: [0, -1],
  south: [0, 1],
  west: [-1, 0],
  east: [1, 0],
};
export const actions = [...Object.keys(dirs), "ask", "use", "wait", "box"];
export const same = (a, b) => String(a) === String(b);
export const distance = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
export function valid(walls) {
  if (
    !Array.isArray(walls) ||
    walls.length > 24 ||
    walls.some(
      (p) =>
        !Array.isArray(p) ||
        p.length !== 2 ||
        p.some((v, i) => !Number.isInteger(v) || v < 0 || v > 8 - 2 * i) ||
        [
          [0, 6],
          [8, 0],
          [0, 0],
        ].some((q) => same(p, q)),
    )
  )
    return false;
  return Number.isFinite(routeLength(walls));
}
export function routeLength(walls) {
  const a = path([0, 6], [0, 0], walls),
    b = path([0, 0], [8, 0], walls);
  return a.length && b.length ? a.length + b.length : Infinity;
}
export function setup(config = {}) {
  let c = { ...defaults };
  for (const [key, values] of Object.entries({
    gear: tools,
    bot: bots,
    goal: ["Delivery", "Pacifist", "Ghost", "Rush"],
    count: [0, 1, 2, 3, 4, 5, 6],
    layout: [...maps, "Custom"],
    theme: Object.values(stages).map((m) => m.theme),
  })) {
    if (values.includes(config[key])) c[key] = config[key];
  }
  if (c.layout !== "Custom") Object.assign(c, preset(c.layout));
  else if (valid(config.walls)) c.walls = config.walls;
  return { ...c, phase: "setup", turn: 0, log: [] };
}
export function launch(s) {
  const spots = [
    [0, 3],
    [3, 0],
    [7, 0],
    [4, 1],
    [1, 5],
    [5, 3],
  ];
  for (let y = 0; y < 7; y++)
    for (let x = 0; x < 9; x++)
      if (!spots.some((p) => same(p, [x, y]))) spots.push([x, y]);
  const length = routeLength(s.walls);
  const items = pickups(s.walls);
  const game = {
    ...setup(s),
    phase: "playing",
    pos: [0, 6],
    parcel: [0, 0],
    dock: [8, 0],
    limit:
      s.goal === "Rush" ? length + 6 : Math.max(36, Math.ceil(length * 1.5)),
    visitors: spots
      .filter(
        (p) =>
          ![...s.walls, ...items, [0, 6], [0, 0], [8, 0]].some((q) =>
            same(q, p),
          ),
      )
      .slice(0, s.count),
    cover: 0,
    shield: 0,
    cooldown: 0,
    suspicion: 0,
    alarms: 0,
    used: 0,
    asked: 0,
    log: ["Find the yellow parcel. HR is watching."],
  };
  return seed(game);
}
export function step(state, action) {
  if (state.phase !== "playing" || !actions.includes(action))
    throw Error("Invalid turn");
  const s = structuredClone(state);
  if (!s.patrol) seed(s);
  s.integrity ??= 3;
  if (action === "box" && !s.boxes) throw Error("Pick up a blue box first.");
  if (action === "use" && s.cooldown) throw Error("Arm still recharging.");
  s.cooldown = Math.max(0, (s.cooldown || 0) - 1);
  s.shield = Math.max(0, (s.shield || 0) - 1);
  let msg = "";
  s.turn++;
  if (dirs[action]) {
    let p = s.pos.map((v, i) => v + dirs[action][i]);
    if (
      p[0] < 0 ||
      p[1] < 0 ||
      p[0] > 8 ||
      p[1] > 6 ||
      s.walls.some((q) => same(q, p))
    )
      msg = "Bonk. Solid object.";
    else if (!s.cover && s.visitors.some((q) => same(q, p)))
      msg = "Picket line! Ask them to move.";
    else {
      s.pos = p;
      s.heading = dirs[action];
      msg = "Moved " + action;
    }
  } else if (action === "box") {
    s.cover = 6;
    s.boxes--;
    msg = "Just a box. Definitely no robot.";
  } else if (
    action === "use" &&
    ["Magnet", "Portal", "Bubble"].includes(s.gear)
  ) {
    s.used++;
    if (s.gear === "Magnet") {
      if (!s.parcel) msg = "Already carrying the parcel.";
      else if (distance(s.pos, s.parcel) > 4)
        msg = "Parcel outside magnetic range.";
      else {
        s.parcel = null;
        msg = "Magnetic pickup! Get to the dock.";
      }
    } else if (s.gear === "Portal") {
      const route = path(s.pos, s.parcel || s.dock, s.walls).slice(0, 3);
      const landing = route
        .reverse()
        .find((p) => !s.visitors.some((v) => same(p, v)));
      if (landing) {
        s.pos = landing;
        s.cooldown = 3;
        msg = "Express delivery. Mind the gap.";
      } else msg = "Portal exit blocked.";
    } else {
      s.shield = 3;
      s.cooldown = 3;
      msg = "Bubble up! Shove protection active.";
    }
  } else if (action === "wait") msg = "Taking a union break.";
  else {
    const reach =
      action === "ask"
        ? 1
        : s.gear === "Glock"
          ? 3
          : s.gear === "Boinger"
            ? 2
            : 1;
    let near = s.visitors
      .filter((p) => distance(p, s.pos) <= reach)
      .sort(
        (a, b) =>
          Number(same(b, s.threat?.source)) -
            Number(same(a, s.threat?.source)) ||
          distance(a, s.pos) - distance(b, s.pos),
      );
    if (action === "use") s.used++;
    if (!near.length) msg = "Nobody in range.";
    else {
      if (action === "ask") s.asked++;
      const gone =
        action === "use" && s.gear === "Chainsword" ? near : [near[0]];
      s.patrol = s.patrol.filter((_, i) => !gone.includes(s.visitors[i]));
      s.visitors = s.visitors.filter((p) => !gone.includes(p));
      msg =
        action === "ask"
          ? "“Fair enough.” They head for lunch."
          : s.gear === "Glock"
            ? "Foam pop! Sent to the break room."
            : s.gear === "Boinger"
              ? "BOING! Off to lunch."
              : "Brrrr! Picket line dispersed.";
    }
  }
  const loud = action === "use" || action === "ask";
  if (loud) s.cover = 0;
  const impact = resolveShove(s);
  const exposed =
    !s.cover &&
    (s.sight.some((p) => same(p, s.pos)) ||
      s.visitors.some((p) => same(p, s.pos)));
  s.suspicion = loud ? 2 : exposed ? s.suspicion + 1 : 0;
  if (s.suspicion >= 2) {
    s.alarms++;
    s.suspicion = 0;
    if (!loud) msg = "Spotted! Someone called management.";
  } else if (s.suspicion) msg = "Suspicious… get out of sight or hide!";
  s.cover = Math.max(0, s.cover - 1);
  if (s.pickups.some((p) => same(p, s.pos))) {
    s.pickups = s.pickups.filter((p) => !same(p, s.pos));
    s.boxes++;
    msg = "Disguise collected. Press B to hide.";
  }
  if (s.parcel && same(s.pos, s.parcel)) {
    s.parcel = null;
    msg = "Parcel secured. Head to the green dock.";
  }
  if (!s.parcel && same(s.pos, s.dock)) {
    s.phase = "won";
    msg = "Delivered. Capitalism survives.";
  }
  if (impact) msg = impact;
  if (s.integrity <= 0) {
    s.phase = "lost";
    msg = "Robot disabled. Three hits ended your shift.";
  }
  if (s.goal === "Ghost" && s.alarms) {
    s.phase = "lost";
    msg = "Alarm tripped. So much for stealth.";
  }
  if (s.goal === "Pacifist" && s.used) {
    s.phase = "lost";
    msg = "Pacifist clause violated.";
  }
  if (s.turn >= s.limit && s.phase === "playing") {
    s.phase = "lost";
    msg = "Shift over. Parcel undelivered.";
  }
  respond(s, s.alarms > state.alarms);
  chatter(s, state.patrol ? state : s);
  s.log = [msg, ...s.log].slice(0, 6);
  return s;
}
