export const defaults = {
  bot: "Dusty",
  gear: "Glock",
  count: 3,
  goal: "Delivery",
  layout: "Dock 01",
  walls: [
    [2, 1],
    [2, 2],
    [2, 4],
    [2, 5],
    [6, 1],
    [6, 2],
    [6, 4],
    [6, 5],
    [4, 3],
  ],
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
  const seen = new Map([["0,0", 0]]);
  for (const [key, d] of seen) {
    const [x, y] = key.split(",").map(Number);
    for (const [dx, dy] of Object.values(dirs)) {
      const p = [x + dx, y + dy];
      if (
        p[0] >= 0 &&
        p[0] < 9 &&
        p[1] >= 0 &&
        p[1] < 7 &&
        !seen.has(String(p)) &&
        !walls.some((q) => same(p, q))
      )
        seen.set(String(p), d + 1);
    }
  }
  return seen.get("0,6") + seen.get("8,0");
}
export function setup(config = {}) {
  let c = { ...defaults };
  for (const [key, values] of Object.entries({
    gear: ["Chainsword", "Glock", "Boinger"],
    bot: ["Dusty", "Biscuit"],
    goal: ["Delivery", "Pacifist", "Ghost", "Rush"],
    count: [0, 1, 2, 3, 4, 5, 6],
    layout: ["Dock 01", "Custom", "Overflow"],
  })) {
    if (values.includes(config[key])) c[key] = config[key];
  }
  if (valid(config.walls)) c.walls = config.walls;
  return { ...c, phase: "setup", turn: 0, log: [] };
}
export function vision(s, turn = s.turn) {
  const tiles = [];
  for (const [x, y] of s.visitors) {
    const [a, b] = [dirs.south, dirs.west, dirs.north, dirs.east][
      (Math.floor(turn / 2) + x * 2 + y + 1) % 4
    ];
    for (let i = 1; i <= 4; i++) {
      const p = [x + a * i, y + b * i];
      if (
        p[0] < 0 ||
        p[0] > 8 ||
        p[1] < 0 ||
        p[1] > 6 ||
        s.walls.some((q) => same(q, p))
      )
        break;
      if (!tiles.some((q) => same(q, p))) tiles.push(p);
    }
  }
  return tiles;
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
        (p) => ![...s.walls, [0, 6], [0, 0], [8, 0]].some((q) => same(q, p)),
      )
      .slice(0, s.count),
    cover: 0,
    suspicion: 0,
    alarms: 0,
    used: 0,
    asked: 0,
    log: ["Find the yellow parcel. HR is watching."],
  };
  return { ...game, sight: vision(game), nextSight: vision(game, 1) };
}
export function step(state, action) {
  if (state.phase !== "playing" || !actions.includes(action))
    throw Error("Invalid turn");
  const s = structuredClone(state);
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
      msg = "Moved " + action;
    }
  } else if (action === "box") {
    s.cover = 4;
    msg = "Just a box. Definitely no robot.";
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
      .sort((a, b) => distance(a, s.pos) - distance(b, s.pos));
    if (action === "use") s.used++;
    if (!near.length) msg = "Nobody in range.";
    else {
      if (action === "ask") s.asked++;
      const gone =
        action === "use" && s.gear === "Chainsword" ? near : [near[0]];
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
  s.sight = vision(s);
  s.nextSight = vision(s, s.turn + 1);
  if (s.parcel && same(s.pos, s.parcel)) {
    s.parcel = null;
    msg = "Parcel secured. Head to the green dock.";
  }
  if (!s.parcel && same(s.pos, s.dock)) {
    s.phase = "won";
    msg = "Delivered. Capitalism survives.";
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
  s.log = [msg, ...s.log].slice(0, 6);
  return s;
}
