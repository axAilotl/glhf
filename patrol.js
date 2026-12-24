import { inside as onBoard, tileIndex } from "./board-size.js";
import { resistsPush } from "./catalog.js";
import { loosePositions, fall, surface, openTile } from "./units.js";
import { drive } from "./ground.js";
import {
  offset as add,
  tileId as key,
  floorOf,
  connectorAt,
  atFloor,
  inBounds as inside,
  path,
  same as equal,
  distance as gap,
  terrain,
  has as contains,
} from "./board.js";

export const tiers = {
  1: { name: "Rookie", hp: 2, range: 4, cone: false },
  2: { name: "Lookout", hp: 3, range: 6, cone: false },
  3: { name: "Marshal", hp: 5, range: 3, cone: true },
};

const directions = [
  [0, 1],
  [-1, 0],
  [0, -1],
  [1, 0],
];

const facing = (from, to) =>
  directions.findIndex((d) => equal(add(from, d), to));

// Visit every cell touched by a centre-to-centre ray. Exact corner crossings
// touch both side cells. A target itself can be solid (e.g. a breakable crate).
export function clearLine(a, b, obstacles = [], board) {
  const valid = board ? (p) => onBoard(board, p) : inside;
  const id = board ? (p) => tileIndex(board, p) : key;
  if (!valid(a) || !valid(b) || floorOf(a) !== floorOf(b)) return false;
  const solid =
    obstacles instanceof Set ? obstacles : new Set(obstacles.map(id));
  let [x, y] = a;
  const dx = Math.abs(b[0] - x),
    dy = Math.abs(b[1] - y);
  const sx = Math.sign(b[0] - x),
    sy = Math.sign(b[1] - y);
  let ix = 0,
    iy = 0;
  while (ix < dx || iy < dy) {
    const order = (2 * ix + 1) * dy - (2 * iy + 1) * dx;
    if (
      order === 0 &&
      (solid.has(id(atFloor([x + sx, y], floorOf(a)))) ||
        solid.has(id(atFloor([x, y + sy], floorOf(a)))))
    )
      return false;
    if (order <= 0) {
      x += sx;
      ix++;
    }
    if (order >= 0) {
      y += sy;
      iy++;
    }
    if ((ix < dx || iy < dy) && solid.has(id(atFloor([x, y], floorOf(a)))))
      return false;
  }
  return true;
}

function field(pos, unit, solid) {
  if (unit.stun > 0) return [];
  const { range, cone } = tiers[unit.tier];
  const [dx, dy] = directions[unit.face];
  const tiles = [];
  for (let depth = 1; depth <= range; depth++) {
    const span = cone ? depth - 1 : 0;
    for (let side = -span; side <= span; side++) {
      const p = atFloor(
        [pos[0] + dx * depth - dy * side, pos[1] + dy * depth + dx * side],
        floorOf(pos),
      );
      if (inside(p) && !solid.has(key(p)) && clearLine(pos, p, solid))
        tiles.push(p);
    }
  }
  return tiles;
}

// Each observer can see a departure from its own field, never the subsequent
// steps behind cover. Watching a climb reveals the paired landing, but does
// not reveal the courier's subsequent route on the other floor.
export function remember(s, previousPos) {
  if (s.patrolVersion !== 2) return;
  const solid = new Set(terrain(s).map(key));
  const walked = !s.jump && gap(previousPos, s.pos) === 1;
  s.patrol.forEach((unit, i) => {
    if (unit.tier === 1 || unit.stun > 0) {
      delete unit.memory;
      return;
    }
    const sight = s.cover ? [] : field(s.visitors[i], unit, solid);
    const visible = contains(sight, s.pos);
    const sawDeparture = contains(sight, previousPos);
    const sawClimb =
      s.turnRules === 2 && s.jump?.kind === "climb" && sawDeparture;
    if (sawClimb) {
      s.lastSeen = [...s.pos];
      s.alert = Math.max(s.alert, 3);
    }
    if (visible || sawClimb || (walked && sawDeparture)) {
      unit.memory = {
        target: [...s.pos],
        remaining: unit.tier - 1,
        direction: visible || sawClimb ? null : facing(previousPos, s.pos),
        visible,
      };
    } else if (unit.memory?.visible) {
      unit.memory = { ...unit.memory, visible: false };
    }
  });
}

export function vision(s) {
  const solid = new Set(terrain(s).map(key));
  const visible = new Map();
  s.visitors.forEach((pos, i) => {
    for (const p of field(pos, s.patrol[i], solid)) visible.set(key(p), p);
  });
  return [...visible.values()];
}

const mixes = {
  Easy: [1, 1, 2, 1, 1, 2, 1, 3],
  Normal: [1, 2, 3],
  Hard: [3, 2, 3, 1, 3, 2, 3, 2],
};
export function tierFor(i, difficulty) {
  const list = mixes[difficulty] ?? mixes.Normal;
  return list[(i + (list.length === 8 ? Math.floor(i / 8) : 0)) % list.length];
}
const beside = (a, b) => floorOf(a) === floorOf(b) && gap(a, b) === 1;
export function seed(s) {
  const solid = new Set(terrain(s).map(key));
  s.patrol = s.visitors.map((pos, id) => {
    const tier = tierFor(id, s.difficulty);
    const maxHP = tiers[tier].hp;
    const unit = {
      id,
      tier,
      hp: maxHP,
      maxHP,
      face: id % 4,
      stride: 0,
      stun: 0,
      pressure: 0,
      mode: "patrol",
    };
    // The first choice of heading must not put the entrance under observation.
    for (let i = 0; i < 4; i++) {
      const cells = field(pos, unit, solid);
      if (cells.length && !cells.some((p) => gap(p, s.pos) <= 2)) break;
      unit.face = (unit.face + 1) % 4;
    }
    if (field(pos, unit, solid).some((p) => gap(p, s.pos) <= 2)) {
      unit.face = directions.findIndex(
        (d) => gap(add(pos, d), s.pos) > gap(pos, s.pos),
      );
    }
    return unit;
  });
  s.threat = null;
  s.alert = 0;
  s.workerEvents = [];
  return refresh(s);
}

function nearest(s, target) {
  if (!target) return -1;
  return s.visitors.reduce((best, p, i) => {
    if (s.patrol[i].stun > 0) return best;
    return best < 0 || gap(p, target) < gap(s.visitors[best], target)
      ? i
      : best;
  }, -1);
}

function pace(s, unit, p, blocked) {
  // Let ordinary patrols take a connector as part of their route. After a
  // crossing, leave the landing before considering this connector again.
  if (
    s.turnRules === 2 &&
    !unit.crossed &&
    s.floors === 2 &&
    connectorAt(s, p)
  ) {
    const landing = atFloor(p, 1 - floorOf(p));
    if (!contains(blocked, landing)) return landing;
  }
  // Different patrol lengths and turn directions create crossing windows.
  if (unit.stride >= unit.tier + 1) {
    unit.face = (unit.face + 2) % 4;
    unit.stride = 0;
  }
  const q = add(p, directions[unit.face]);
  if (!inside(q) || contains(blocked, q)) {
    unit.face = (unit.face + (unit.id % 2 ? 1 : 3)) % 4;
    unit.stride = 0;
    return;
  }
  unit.stride++;
  return q;
}

function approach(s, unit, p, target, blocked) {
  let next = path(
    p,
    target,
    blocked.filter((q) => !equal(q, target)),
    s,
    "Picketer",
  )[0];
  // At a busy stairwell the far end may be ringed by moving pieces.
  // Plan past the queue but keep the next step strictly unoccupied.
  if (!next && s.floors === 2) {
    const immediate = blocked.filter(
      (q) => gap(q, p) === 1 && !equal(q, target),
    );
    next = path(p, target, [...terrain(s), ...immediate], s, "Picketer")[0];
  }
  if (!next) {
    unit.face = (unit.face + 1) % 4;
    return;
  }
  if (floorOf(p) === floorOf(next)) unit.face = facing(p, next);
  if (!contains(blocked, next)) return next;
}

function investigate(s, unit, pos, blocked, robot) {
  const { target, direction, visible } = unit.memory;
  unit.mode = visible ? "pursue" : "search";
  unit.stride = 0;
  // Sidestep first to look down the lane the robot just entered. If a wall
  // blocks that step, walk around it toward the remembered exit instead.
  const side = direction == null ? null : add(pos, directions[direction]);
  const obstacles = blocked.filter((p) => !equal(p, robot));
  let next;
  if (
    side &&
    gap(side, target) < gap(pos, target) &&
    !contains(obstacles, side)
  ) {
    unit.face = direction;
    next = side;
  } else if (!equal(pos, target)) {
    next = approach(s, unit, pos, target, obstacles);
  }
  if (next && contains(blocked, next)) return;
  const at = next || pos;
  if (floorOf(at) !== floorOf(target)) return next;
  if (equal(at, target)) {
    if (direction != null) unit.face = direction;
  } else if (at[0] === target[0] || at[1] === target[1]) {
    unit.face = directions.findIndex(
      (d) => gap(add(at, d), target) < gap(at, target),
    );
  }
  return next;
}

function harass(s, unit, worker) {
  unit.pressure++;
  if (unit.pressure < 2) return;
  unit.pressure = 0;
  const hp = --s.workerHP[0];
  s.workerEvents.push({ id: unit.id, at: worker, hp, lost: hp === 0 });
  if (!hp) {
    s.workers.shift();
    s.workerHP.shift();
    s.workersLost++;
  }
}

function assignment(s, order) {
  if (s.patrolVersion !== 2) return;
  if (order === "guard") return { mode: "guard", target: s.dock };
  if (order === "cutoff")
    return { mode: "intercept", target: s.parcel || s.dock };
  if (order === "sweep" && s.lastSeen)
    return { mode: "pursue", target: s.lastSeen };
}

// A phase visits each picketer once. Occupancy changes immediately, so later
// units can follow into vacated tiles but cannot stack or cross one another.
function move(s, directive) {
  const objective = assignment(s, directive?.order);
  const lead = nearest(s, s.lastSeen);
  const worker = s.workers[0];
  const aggressor = nearest(s, worker);
  const immediate = s.turnRules === 2;
  const solid = new Set(terrain(s).map(key));
  const obstacles = [...terrain(s), s.pos, s.dock, ...loosePositions(s)];
  if (immediate && s.double?.remaining === 0) obstacles.push(s.double.pos);
  if (s.parcel) obstacles.push(s.parcel);
  s.visitors.forEach((pos, i) => {
    const unit = s.patrol[i];
    const blocked = [
      ...obstacles,
      ...s.workers,
      ...s.visitors.filter((_, j) => j !== i),
    ];
    const tracking = s.patrolVersion === 2 && unit.memory;
    const harassing =
      !tracking &&
      !objective &&
      !s.alert &&
      i === aggressor &&
      !unit.stun &&
      beside(pos, worker);
    if (!harassing) unit.pressure = 0;
    if (unit.stun > 0) {
      unit.mode = "stunned";
      if (tracking) delete unit.memory;
      return;
    }
    let next;
    const contact = immediate && !s.cover && beside(pos, s.pos);
    if (
      s.double &&
      (!contact || beside(pos, s.double.pos)) &&
      floorOf(pos) === floorOf(s.double.pos) &&
      gap(pos, s.double.pos) <= tiers[unit.tier].range &&
      clearLine(pos, s.double.pos, solid)
    ) {
      unit.mode = "pursue";
      unit.stride = 0;
      delete unit.memory;
      next = approach(s, unit, pos, s.double.pos, blocked);
    } else if (contact) {
      unit.mode = "pursue";
      unit.face = facing(pos, s.pos);
      unit.stride = 0;
      delete unit.memory;
    } else if (tracking) {
      next = investigate(s, unit, pos, blocked, s.pos);
      // Replace rather than mutate memory so a forecast cannot age live clues.
      const remaining = tracking.remaining - (tracking.visible ? 0 : 1);
      if (remaining > 0)
        unit.memory = { ...tracking, visible: false, remaining };
      else delete unit.memory;
    } else if (
      immediate &&
      !s.cover &&
      gap(pos, s.pos) === 2 &&
      contains(field(pos, unit, solid), s.pos)
    ) {
      // Local contact takes priority over a distant objective or team order.
      unit.mode = "pursue";
      next = approach(s, unit, pos, s.pos, blocked);
    } else if (objective || s.alert) {
      const chase =
        !objective &&
        (i === lead || unit.id % 2 === 0 || gap(pos, s.lastSeen) <= 2);
      unit.mode = objective?.mode ?? (chase ? "pursue" : "intercept");
      if (s.alert && !s.cover && beside(pos, s.pos)) {
        unit.face = facing(pos, s.pos);
        return;
      }
      const target =
        objective?.target ?? (chase ? s.lastSeen : s.parcel || s.dock);
      next = approach(s, unit, pos, target, blocked);
    } else if (i === aggressor) {
      unit.mode = "harass";
      if (harassing) {
        unit.face = facing(pos, worker);
        if (!immediate) harass(s, unit, worker);
        return;
      }
      next = approach(s, unit, pos, worker, blocked);
    } else {
      unit.mode = "patrol";
      next = pace(s, unit, pos, blocked);
    }
    if (next) {
      if (immediate) {
        if (floorOf(next) !== floorOf(pos)) unit.crossed = true;
        else delete unit.crossed;
      }
      s.visitors[i] = next;
    }
  });
}

function recover(s) {
  for (const unit of s.patrol) {
    if (unit.stun > 0 && --unit.stun === 0) unit.mode = "patrol";
  }
}

// Forecast only the patrol phase. A newly exposed player or new noise can
// redirect the team. Copy the mutable fields, never the entire action history.
export function refresh(s) {
  s.sight = vision(s);
  if (
    s.threat &&
    (!equal(s.pos, s.threat.tile) ||
      s.shield ||
      s.cover ||
      !s.patrol.some((unit) => unit.id === s.threat.id && !unit.stun))
  )
    s.threat = null;
  const preview = {
    ...s,
    visitors: [...s.visitors],
    patrol: s.patrol.map((u) => ({ ...u })),
    workers: [...s.workers],
    workerHP: [...s.workerHP],
    workerEvents: [],
    falls: [],
    impacts: [],
  };
  move(preview);
  if (s.turnRules === 2) act(preview);
  recover(preview);
  s.nextSight = vision(preview);
  s.nextVisitors = preview.visitors;
  return s;
}

export function resolveShove(s) {
  const threat = s.threat;
  s.threat = null;
  s.impact = null;
  if (!threat || s.shield || s.cover || !equal(s.pos, threat.tile)) return;
  const i = s.patrol.findIndex((u) => u.id === threat.id);
  if (i < 0 || s.patrol[i].stun || !beside(s.visitors[i], s.pos)) return;
  return pushCourier(s, i);
}

function pushCourier(s, i) {
  const from = s.pos,
    source = s.visitors[i];
  const away = [from[0] - source[0], from[1] - source[1]];
  // Mass changes displacement only. A resisted hit still deals damage.
  const held = s.turnRules === 2 && resistsPush(s.bot, s.patrol[i].tier);
  const step = (at, d) => surface(s, add(at, d));
  const d = held
    ? null
    : [away, ...directions].find((d) => openTile(s, step(from, d)));
  const landing = d && step(from, d);
  const dropped = !s.parcel && !!landing;
  if (dropped) s.parcel = from;
  // A hover drive keeps sliding the same way, as in a match, until a tile is
  // taken or it has dropped to the floor below.
  const slide = [];
  for (let n = drive(s.bot).slide ?? 1, at = from; d && n > 0; n--) {
    const to = step(at, d);
    if (!openTile(s, to)) break;
    s.pos = to;
    slide.push(to);
    if (floorOf(at) !== floorOf(to)) {
      fall(s, at, to);
      break;
    }
    at = to;
  }
  s.integrity = Math.max(0, s.integrity - 1);
  s.impact = {
    id: s.patrol[i].id,
    from,
    source,
    dropped,
    ...(held ? { held: true } : {}),
    ...(slide.length > 1 ? { slide } : {}),
  };
  return dropped
    ? "Shoved! Recover the dropped parcel."
    : landing
      ? "Shoved back! Integrity −1."
      : "Pinned! Integrity −1.";
}

// Resolve contact *after* movement and before recovering from stun. Resolve
// against the current board after each push. A second picketer has to be
// adjacent to the new location and no picketer gets a second action.
function act(s) {
  const hp = s.integrity;
  let moved = false;
  for (const [i, pos] of s.visitors.entries()) {
    if (!s.integrity) break;
    const unit = s.patrol[i];
    if (unit.stun) continue;
    if (s.double && beside(pos, s.double.pos)) {
      unit.face = facing(pos, s.double.pos);
      unit.pressure = 0;
      continue;
    }
    if (!s.cover && beside(pos, s.pos)) {
      unit.face = facing(pos, s.pos);
      unit.mode = "pursue";
      unit.pressure = 0;
      delete unit.memory;
      s.alert = Math.max(s.alert, 3);
      if (!s.shield) {
        pushCourier(s, i);
        s.impacts.push(s.impact);
        moved ||= !equal(s.pos, s.impact.from);
      }
      s.lastSeen = s.pos;
    } else if (
      unit.mode === "harass" &&
      s.workers[0] &&
      beside(pos, s.workers[0])
    ) {
      harass(s, unit, s.workers[0]);
    }
  }
  if (!s.impacts.length) return;
  const kind = moved
    ? "Shoved"
    : s.impacts.every((hit) => hit.held)
      ? "Held position"
      : "Pinned";
  const count = s.impacts.length === 1 ? "" : " ×" + s.impacts.length;
  const dropped = s.impacts.some((hit) => hit.dropped);
  return (
    kind +
    count +
    "! Integrity −" +
    (hp - s.integrity) +
    "." +
    (dropped ? " Recover the dropped parcel." : "")
  );
}

export function respond(s, alarm, directive) {
  s.threat = null;
  s.workerEvents = [];
  if (alarm || s.suspicion) {
    s.lastSeen ??= s.pos;
    s.alert = Math.max(s.alert, alarm ? 6 : 3);
  }
  move(s, directive);
  let message;
  if (s.turnRules === 2) {
    s.impacts = [];
    s.impact = null;
    if (s.phase === "playing") message = act(s);
  } else if (s.phase === "playing" && !s.cover && !s.shield) {
    const i = s.visitors.findIndex((p, j) => {
      const unit = s.patrol[j];
      return !unit.stun && facing(p, s.pos) === unit.face;
    });
    if (i >= 0) {
      s.threat = { id: s.patrol[i].id, source: s.visitors[i], tile: s.pos };
      s.lastSeen = s.pos;
      s.alert = Math.max(s.alert, 3);
    }
  }
  recover(s);
  s.alert = Math.max(0, s.alert - 1);
  refresh(s);
  return message;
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
  s.bark = null;
  const say = (clip, at) => {
    s.bark = { clip, at, tick: s.tick, turn: s.turn };
  };
  if (s.impact) return say(14, s.impact.source);
  if (s.threat && s.alarms === old.alarms)
    return say(!s.parcel ? 12 : s.turn % 2 ? 11 : 13, s.threat.source);
  if (s.asked > old.asked) {
    const index = s.patrol.findIndex(
      (u, i) => u.stun && beside(s.visitors[i], s.pos),
    );
    if (index >= 0) return say(7, s.visitors[index]);
  }
  const gone = old.patrol.findIndex(
    (u) => !s.patrol.some((v) => v.id === u.id),
  );
  if (gone >= 0) return say(8, old.visitors[gone]);
  const i = nearest(s, s.pos);
  if (i < 0) return;
  const p = s.visitors[i];
  if (s.alarms > old.alarms) return say(4 + (s.turn % 2), p);
  if (s.turn === old.turn) return;
  if (s.suspicion) return say(s.bot === "Dusty" ? 3 : 10, p);
  if (s.alert === 2 && s.visitors.length > 1) return say(6, p);
  if (s.cover && gap(p, s.pos) <= 2 && s.turn % 3 === 0) return say(2, p);
  if (s.turn % 6 === 0) return say([0, 1, 9][(s.turn / 6) % 3], p);
}
