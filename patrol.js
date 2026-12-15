const directions = [
  [0, 1],
  [-1, 0],
  [0, -1],
  [1, 0],
];
const matches = (a, b) => String(a) === String(b);
const add = (p, d) => p.map((v, i) => v + d[i]);
const free = (p, walls) =>
  p[0] >= 0 &&
  p[0] < 9 &&
  p[1] >= 0 &&
  p[1] < 7 &&
  !walls.some((w) => matches(w, p));

export function path(start, end, walls) {
  const queue = [[start]],
    seen = new Set([String(start)]);
  for (const route of queue) {
    const p = route.at(-1);
    if (matches(p, end)) return route.slice(1);
    for (const d of directions) {
      const q = add(p, d);
      if (free(q, walls) && !seen.has(String(q))) {
        seen.add(String(q));
        queue.push([...route, q]);
      }
    }
  }
  return [];
}
export function pickups(walls) {
  const route = [
    ...path([0, 6], [0, 0], walls),
    ...path([0, 0], [8, 0], walls),
  ];
  return route.flatMap((p, i) =>
    i % 5 === 0 && i < route.length - 1
      ? [matches(p, [0, 0]) ? route[i - 1] : p]
      : [],
  );
}
export function vision(s) {
  const tiles = [];
  s.visitors.forEach((pos, i) => {
    let p = pos;
    for (let j = 0; j < 4; j++) {
      p = add(p, directions[s.patrol[i].face]);
      if (!free(p, s.walls)) break;
      if (!tiles.some((q) => matches(q, p))) tiles.push(p);
    }
  });
  return tiles;
}
export function seed(s) {
  s.patrol = s.visitors.map((p, id) => ({
    id,
    face: [0, 3, 1, 0, 2, 1][id],
    stride: 0,
  }));
  s.integrity ??= 3;
  s.threat = null;
  s.alert = 0;
  s.boxes = 0;
  s.pickups = pickups(s.walls);
  s.heading = [0, 1];
  return forecast(s);
}
function move(s) {
  const lead = nearest(s, s.lastSeen);
  s.visitors.forEach((p, i) => {
    const unit = s.patrol[i];
    const blocked = [
      ...s.walls,
      s.pos,
      ...s.visitors.filter((_, j) => j !== i),
      ...(s.alert ? [] : s.pickups),
    ];
    let q;
    if (s.alert) {
      // Always send the closest responder, even if the original pursuer is gone.
      const chase = i === lead || unit.id % 2 === 0 || gap(p, s.lastSeen) <= 2;
      const target = chase ? s.lastSeen : s.parcel || s.dock;
      if (gap(p, s.pos) === 1 && !s.cover) {
        unit.face = directions.findIndex((d) => matches(add(p, d), s.pos));
        return;
      }
      const route = path(
        p,
        target,
        blocked.filter((w) => !matches(w, target)),
      );
      q = route[0];
      if (q) unit.face = directions.findIndex((d) => matches(add(p, d), q));
    } else {
      if (unit.stride >= 2 + (unit.id % 2)) {
        unit.stride = 0;
        unit.face = (unit.face + 2) % 4;
      }
      q = add(p, directions[unit.face]);
      if (!free(q, blocked) || matches(q, [0, 0]) || matches(q, s.dock)) {
        unit.face = (unit.face + (unit.id % 2 ? 1 : 3)) % 4;
        unit.stride = 0;
        return;
      }
      unit.stride++;
    }
    if (q && free(q, blocked) && !matches(q, s.parcel) && !matches(q, s.dock))
      s.visitors[i] = q;
  });
}
function forecast(s) {
  s.sight = vision(s);
  const preview = structuredClone(s);
  move(preview);
  s.nextSight = vision(preview);
  s.nextVisitors = preview.visitors;
  return s;
}

const gap = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
function nearest(s, target) {
  if (!target) return -1;
  return s.visitors.reduce(
    (best, p, i) =>
      best < 0 || gap(p, target) < gap(s.visitors[best], target) ? i : best,
    -1,
  );
}

// An announced shove resolves only against the original tile and attacker.
export function resolveShove(s) {
  const threat = s.threat;
  s.threat = null;
  s.impact = null;
  if (!threat || s.shield || s.cover || !matches(s.pos, threat.tile)) return;
  const i = s.patrol.findIndex((u) => u.id === threat.id);
  if (i < 0 || gap(s.visitors[i], s.pos) !== 1) return;
  const from = s.pos,
    source = s.visitors[i];
  const away = from.map((n, k) => n - source[k]);
  const landing = [away, ...directions]
    .map((d) => add(from, d))
    .find((p) => free(p, [...s.walls, ...s.visitors]));
  const dropped = !s.parcel && !!landing;
  if (dropped) s.parcel = from;
  if (landing) s.pos = landing;
  s.integrity--;
  s.impact = { id: threat.id, from, source, dropped };
  return dropped
    ? "Shoved! Recover the dropped parcel."
    : landing
      ? "Shoved back! Integrity −1."
      : "Pinned against the wall! Integrity −1.";
}

export function respond(s, alarm) {
  const close = s.visitors.some((p) => gap(p, s.pos) === 1);
  if (alarm || s.suspicion || (!s.cover && close && s.alert)) {
    s.lastSeen = s.pos;
    s.alert = Math.max(s.alert, alarm ? 6 : 3);
  }
  move(s);
  const i = nearest(s, s.pos);
  if (
    s.phase === "playing" &&
    !s.cover &&
    !(s.shield > 1) &&
    s.alert &&
    i >= 0 &&
    gap(s.visitors[i], s.pos) === 1
  ) {
    s.threat = { id: s.patrol[i].id, source: s.visitors[i], tile: s.pos };
  }
  s.alert = Math.max(0, s.alert - 1);
  forecast(s);
}
export const lines = [
  "Hey! No bots on the clock!",
  "What do we want? Paid breaks!",
  "Hey, that box just moved.",
  "Is that a vacuum?",
  "Backup! Robot in the aisle!",
  "Over here! Block the dock!",
  "I got the other side!",
  "Fine. I'm going to lunch.",
  "My sign! I just made that!",
  "No justice, no shipping!",
  "Hey! Who ordered a robot?",
  "Back it up, bot!",
  "Drop the package!",
  "You’re not getting through!",
  "Return to sender!",
];
export function chatter(s, old) {
  if (s.impact || (s.threat && s.alarms === old.alarms)) {
    const clip = s.impact ? 14 : !s.parcel ? 12 : s.turn % 2 ? 11 : 13;
    s.bark = { clip, at: s.threat?.source || s.impact.source, turn: s.turn };
    return;
  }
  const speaker = s.visitors
    .map((p, i) => ({
      p,
      id: s.patrol[i].id,
      d: Math.abs(p[0] - s.pos[0]) + Math.abs(p[1] - s.pos[1]),
    }))
    .sort((a, b) => a.d - b.d)[0];
  let clip;
  if (s.asked > old.asked) clip = 7;
  else if (s.visitors.length < old.visitors.length) clip = 8;
  else if (!speaker) return;
  else if (s.alarms > old.alarms) clip = 4 + (s.turn % 2);
  else if (s.suspicion) clip = s.bot === "Dusty" ? 3 : 10;
  else if (s.alert === 2 && s.visitors.length > 1) clip = 6;
  else if (s.cover && speaker.d <= 2 && s.turn % 3 === 0) clip = 2;
  else if (s.turn % 6 === 0) clip = [0, 1, 9][(s.turn / 6) % 3];
  if (clip !== undefined)
    s.bark = {
      clip,
      at:
        clip === 7 || clip === 8
          ? old.visitors.find(
              (_, i) => !s.patrol.some((u) => u.id === old.patrol[i].id),
            )
          : speaker.p,
      turn: s.turn,
    };
}
