// A computer-run robot. It reads what a player in its seat may see, asks the
// engine what its legal choices are and what each would do, and names one play.
// It holds no dice, so it knows no more about a roll than anybody else.
import { distance, floorOf, has, offset, same } from "./board.js";
import { inside, tileIndex } from "./board-size.js";
import { actionEffects } from "./action-effects.js";
import { blastTiles, greaseTiles, inArea, markOf } from "./blast.js";
import { isProjectile } from "./catalog.js";
import { customBots } from "./drives.js";
import {
  customFree,
  freeChassis,
  freeUtilities,
  freeWeapons,
} from "./crew-rules.js";
import { adjacent, line } from "./escort.js";
import { BELT_RIDE, beltAt, heading } from "./ground.js";
import { approach, seatSight } from "./field-guide.js";
import { gearFacts, isTeammateOnly } from "./gear-facts.js";
import { alliesOf, foesOf, porter, weighGoals } from "./house-goals.js";
import { dispatchPreview } from "./objective-status.js";
import { chargesLeft, kitStats, weaponReadyNextTurn } from "./match-kit.js";
import { matchOptions } from "./match.js";
import { courier } from "./match-movement.js";
import { occupied, unitAt } from "./match-world.js";
import { closing, insideArea, openZones } from "./modes/rumble.js";
import { isCoop, isRumble } from "./modes/scenarios.js";
import { clearLine } from "./patrol.js";
import { random } from "./seed.js";
import { cardinal } from "./units.js";

// A legal kit beside the teammates that already have one. `rng` is any source of
// numbers from 0 to 1. Gear that can never have a target here is left out.
export function houseKit(mode, mates, { rng, alone = false, limit = null }) {
  const pick = (list) => list[Math.floor(rng() * list.length)];
  const custom = customFree(mates, limit) && rng() < 0.3;
  const weapon = pick(freeWeapons(mates));
  const useful = freeUtilities(mode).filter((name) => {
    const { modes } = gearFacts[name];
    if (modes && !modes.includes(mode)) return false;
    if (name === "Nanoassembler" && !kitStats[weapon].ammo) return false;
    return !(alone && isTeammateOnly(name));
  });
  return {
    bot: pick(custom ? customBots : freeChassis(mates, limit)),
    weapon,
    utility: pick(useful),
  };
}

export const standStill = () => ({ action: "wait" });

const STEP = 0.7; // what one step nearer a goal is worth
const FAR = 60;

// The walk to a set of tiles from anywhere. Other robots are in the way unless
// that leaves no way at all. Then crates and the gate are ignored too, since
// they can be opened, and last of all everything but the distance.
function pathfinder(s, me) {
  const b = s.board;
  const others = occupied(s).filter((u) => u !== me && u.leader !== me.id);
  const ways = [
    { units: others },
    { units: [] },
    { units: [], ground: { crates: [], gateOpen: true } },
  ];
  const searches = [];
  const from = tileIndex(b, me.pos);
  return (tiles) => {
    for (const [level, way] of ways.entries()) {
      const { dist, adjacent: near } = (searches[level] ??= approach(
        s,
        me,
        way,
      ))(tiles);
      if (dist[from] < 0) continue;
      const at = (p) => dist[tileIndex(b, p)];
      const walk = (p) => {
        if (at(p) >= 0) return at(p) + Number(near);
        if (has(tiles, p)) return 0;
        // Somebody is in the way there now. A swap or a stomp can still land.
        const next = cardinal
          .map((d) => offset(p, d))
          .filter((q) => inside(b, q) && at(q) >= 0)
          .map(at);
        return next.length ? Math.min(...next) + 1 + Number(near) : FAR;
      };
      return { level, walk };
    }
    const walk = (p) =>
      Math.min(
        ...tiles.map(
          (q) => distance(p, q) + (floorOf(p) === floorOf(q) ? 0 : 10),
        ),
      );
    return { level: ways.length, walk };
  };
}

const worn = (me) => me.shieldHP > 0;
// The HP a foe could take from a robot on a tile before it plays again. A guess
// from range and sight alone. `ahead` counts foes that can walk into range.
function danger(s, foes, solid) {
  const ready = foes
    .filter((u) => (u.kind === "picketer" ? !u.stun : weaponReadyNextTurn(u)))
    .map((u) =>
      u.kind === "picketer"
        ? { u, n: 1, far: 3 }
        : {
            u,
            n: Math.min(3, kitStats[u.weapon].damage),
            far: kitStats[u.weapon].range,
            shot: isProjectile(u.weapon),
          },
    );
  return (p, { ahead = 0, shots = false } = {}) =>
    ready
      .filter(
        ({ u, far, shot }) =>
          (shot || !shots) &&
          distance(p, u.pos) <= far + ahead &&
          floorOf(p) === floorOf(u.pos) &&
          (ahead || clearLine(u.pos, p, solid, s.board)),
      )
      .reduce((sum, { n }) => sum + n, 0);
}

// How far the ground that is about to close reaches, as a price for a tile.
function closingPrice(s, me, reach) {
  if (!isRumble(s.mode)) return () => 0;
  const b = s.board,
    next = closing(s);
  let home;
  if (next) {
    const [left, top, right, bottom] = next.keep;
    const open = [];
    for (let x = left; x <= right; x++)
      for (let y = top; y <= bottom; y++) open.push([x, y], [x, y, 1]);
    home = reach(open.filter((p) => !has(b.walls, p) && !has(b.voids, p)));
  }
  const pace = Math.max(2, me.maxMoves);
  // The edge of the map is no danger.
  const safe = (p) => !inside(b, p) || insideArea(b, s.round, p);
  return (p) => {
    let v = insideArea(b, s.round, p) ? 0 : 80;
    // One shove from the edge is a knock-out.
    if (!v && !cardinal.every((d) => safe(offset(p, d)))) v = 2;
    if (!home) return v;
    // The turns I still get before that ground shuts, without this one.
    const turns = next.start - s.round,
      walk = home.walk(p),
      late = walk - turns * pace;
    if (late > 0) v += 25 + 3 * late;
    else if (walk > 0 && turns <= 1) v += 3;
    return v;
  };
}

// The tiles worth keeping a foe off, or a friend on.
function payingTiles(s) {
  const { zones, customs, gates } = s.board;
  if (s.mode === "flights")
    return [...customs, ...gates.flatMap((g) => g.tiles)];
  if (["hill", "dom", "rumble"].includes(s.mode))
    return openZones(s).flatMap((i) => zones[i].tiles);
  return [];
}

// Everything about the ground and the goals that every choice is held against.
function survey(s, me, routes, bold) {
  const b = s.board;
  const foes = foesOf(s, me),
    allies = alliesOf(s, me);
  const reach = pathfinder(s, me);
  const low = me.hp <= me.maxHP / 2;
  const cargo = !!(me.flag || me.parcel);
  const wants = weighGoals(s, me, { foes, allies, reach, routes });
  if (!cargo) {
    if (low && s.repairs.length)
      wants.push({
        tiles: s.repairs,
        value: 9 + 2 * (me.maxHP - me.hp > 3),
        hold: 3,
      });
    if (me.maxAmmo && !me.ammo && s.ammoPacks.length)
      wants.push({ tiles: s.ammoPacks, value: 11, hold: 3 });
    // Somebody to fight, for a robot with nothing better near.
    const near = [...foes].sort(
      (p, q) => distance(me.pos, p.pos) - distance(me.pos, q.pos),
    );
    for (const u of near.slice(0, 2))
      wants.push({
        tiles: [u.pos],
        value: isCoop(s.mode) ? 4 : 5 * bold,
        hold: 0,
        beside: 1,
      });
  }
  // A way through crates or another robot is a poor one.
  const goals = wants.map((g) => {
    const { level, walk } = reach(g.tiles);
    return { ...g, level, walk, value: g.value - 2 * level };
  });
  const solid = new Set(
    [...b.walls, ...b.voids, ...s.crates].map((p) => tileIndex(b, p)),
  );
  const threat = danger(s, foes, solid);
  const slick = greaseTiles(s);
  const shells = s.marks.flatMap((mark) =>
    blastTiles(b, mark).map((t) => ({ ...t, soon: mark.remaining <= 1 })),
  );
  const closes = closingPrice(s, me, reach);
  // The way of a teammate with cargo, which nobody else should stand on.
  const hauler = allies.find((u) => u.flag || u.parcel);
  const end =
    hauler &&
    (s.mode === "ctf" ? b.chutes[me.team] : s.mode !== "flights" && s.dock);
  const lane = end && reach([end]).walk;
  const inLane = (p) =>
    lane && distance(p, hauler.pos) <= 3 && lane(p) < lane(hauler.pos);
  // How much a hit matters: more when hurt or with cargo, less in a shield.
  const care =
    (low ? 0.8 : 0.35) *
    (!cargo ? 1 : isCoop(s.mode) ? 0.5 : 1.6) *
    (worn(me) ? 0.3 : 1);
  const place = (p) => {
    let v = goals.length ? -Infinity : 0;
    for (const g of goals) {
      // Off that tile and back onto it.
      const underfoot = g.enter && same(p, me.pos) && has(g.tiles, p);
      const far = underfoot ? 2 : Math.max(0, g.walk(p) - (g.beside ?? 0));
      v = Math.max(
        v,
        g.value - STEP * (g.pull ?? 1) * far + (far ? 0 : g.hold),
      );
    }
    v -= Math.min(4, threat(p), me.hp + 1) * care;
    if (s.fires.some((f) => same(f.at, p))) v -= 1.5;
    if (has(slick, p)) v -= 1.5;
    if (inLane(p)) v -= 1.5;
    for (const m of shells)
      if (same(m.at, p)) v -= m.damage * (m.soon ? 1.2 : 0.4);
    return v - closes(p);
  };
  const pays = payingTiles(s);
  const post = (p) =>
    (has(pays, p) ? 3 : 0) -
    (isRumble(s.mode) && !insideArea(b, s.round, p) ? 6 : 0);
  return {
    foes,
    allies,
    goals,
    place,
    threat,
    post,
    low,
    cargo,
    // Another robot shuts the only way to where I must go.
    stuck: goals.some((g) => g.level === 1 && g.value > 15),
    crated: goals.some((g) => g.level === 2),
  };
}

// The worth of what a play does to everybody, from one row of actionEffects.
function outcome(s, me, w, row) {
  const units = new Map(
    [...s.seats, ...s.patrol, ...s.workers, ...s.doubles].map((u) => [u.id, u]),
  );
  const side = (u) => {
    if (u.kind === "worker") return 1.5;
    if (u.kind === "double") return u.owner?.[0] === me.team ? 0.3 : -0.3;
    if (u.kind === "picketer") return s.mode === "escort" ? -1.4 : -0.9;
    return u === me ? 1 : u.team === me.team ? 2 : -1;
  };
  const hurt = { ...row.hp };
  for (const [id, [least, most]] of Object.entries(row.rolls ?? {}))
    hurt[id] = -Math.min((least + most) / 2, units.get(id).hp);
  let v = 0;
  for (const [id, n] of Object.entries(hurt)) {
    const u = units.get(id);
    let worth = n;
    if (u.hp + n <= 0) {
      worth -= 3;
      if (u.flag || u.parcel) worth -= 5;
      if (u.kind === "worker") worth -= 5;
      if (u.redeploys === 0) worth -= 4;
      if (u === me) worth -= 6;
    }
    v += worth * side(u);
  }
  for (const [id, n] of Object.entries(row.shield ?? {}))
    if (id !== me.id) v += 0.6 * n * side(units.get(id));
  for (const [id, to] of Object.entries(row.moved ?? {})) {
    const u = units.get(id);
    if (u === me || u.kind === "worker" || !u.pos) continue;
    if (w.stuck && distance(u.pos, me.pos) === 1) v += 3;
    v += side(u) * (w.post(to) - w.post(u.pos)) + (side(u) < 0 ? 0.3 : -0.3);
  }
  for (const id of Object.keys(row.rooted ?? {}))
    v -= 1.6 * side(units.get(id));
  for (const id of Object.keys(row.drops ?? {})) v -= 5 * side(units.get(id));
  for (const id of row.slips ?? [])
    v -= (0.6 + 0.3 * w.post(units.get(id).pos)) * side(units.get(id));
  for (const id of Object.keys(row.movesWaiting ?? {})) {
    const u = units.get(id);
    v += u.parcel || u.flag ? 4 : 1.1;
  }
  for (const [team, at] of Object.entries(row.flags ?? {})) {
    if (typeof at !== "string")
      v += team === me.team && same(at, s.board.flags[team]) ? 7 : 0;
    else if (courier(s, at).team === me.team) v += at === me.id ? 9 : 3;
    else v -= 8;
  }
  if (row.scores) v += row.scores === me.team ? 30 : -30;
  return v;
}

const isFlight = (action, gear) =>
  ["jump", "grapple"].includes(action) ||
  ["Jetpack", "Portal", "Grapple"].includes(gear);
const gearOf = (me, action) =>
  ({ use: me.gear, use_utility: me.utility })[action];
// Whether p is on the straight line from one tile to another.
const onLine = (from, to, p) =>
  [0, 1].some(
    (i) =>
      from[i] === to[i] &&
      p[i] === from[i] &&
      !same(from, p) &&
      (p[1 - i] - from[1 - i]) * (p[1 - i] - to[1 - i]) <= 0,
  );
const nearest = (list, p) =>
  list.reduce((a, q) => (a && distance(a, p) <= distance(q, p) ? a : q), null);

// Only the targets worth a look, so a phone never previews sixty rocket tiles.
function shortlist(me, w, targets) {
  const looks = {
    break: (list) => (w.crated ? list.slice(0, 2) : []),
    splash: (list) => {
      const caught = (units, p) => units.filter((u) => inArea(p, u.pos)).length;
      const worth = (p) =>
        caught(w.foes, p) +
        0.6 * w.foes.some((u) => same(u.pos, p)) -
        1.2 * caught([...w.allies, me], p);
      return list
        .map((p) => ({ p, n: worth(p) }))
        .filter(({ n }) => n > 0)
        .sort((a, z) => z.n - a.n)
        .slice(0, 3)
        .map(({ p }) => p);
    },
    // Every tile of a line of fire is a target. The last one has them all.
    line: (list) => {
      const last = new Map();
      for (const p of list)
        last.set([0, 1].map((i) => Math.sign(p[i] - me.pos[i])).join(), p);
      return [...last.values()].filter((p) =>
        w.foes.some(
          (u) => floorOf(u.pos) === floorOf(p) && onLine(me.pos, p, u.pos),
        ),
      );
    },
    decoy: (list) => {
      const foe = nearest(
        w.foes.map((u) => u.pos),
        me.pos,
      );
      return foe && distance(foe, me.pos) <= 7 ? [nearest(list, foe)] : [];
    },
    flight: (list) =>
      [...list].sort((a, z) => w.place(z) - w.place(a)).slice(0, 3),
  };
  const kind = (action, gear) => {
    if (action === "break") return "break";
    if (gear && kitStats[gear].splash) return "splash";
    if (gear === "Flamer") return "line";
    if (gear === "Double") return "decoy";
    if (isFlight(action, gear)) return "flight";
  };
  const out = {};
  for (const [action, list] of Object.entries(targets)) {
    if (["wait", "swap", "accept"].includes(action)) continue;
    // The same gear listed twice.
    if (action === "use" && me.gear === me.utility) continue;
    const look = looks[kind(action, gearOf(me, action))];
    const keep = look ? look(list) : list;
    if (keep.length) out[action] = keep;
  }
  return out;
}

// A picketer that can reach this robot or a worker scatters the line again.
function joinWorth(s, me, w, at) {
  const near = w.foes.some(
    (u) => !u.stun && (adjacent(u.pos, me.pos) || adjacent(u.pos, at)),
  );
  return near ? 3 : 14;
}
// What a play is worth besides what actionEffects can see.
const actionWorth = {
  special: (s, me, w) => (me.maxHP - me.hp >= 3 ? 2.5 + 2 * w.low : -9),
  help: joinWorth,
  follow: joinWorth,
  // Dispatch fixes the departure, so it waits for workers on their way.
  dispatch(s, me) {
    const { departure, waiting } = dispatchPreview(s);
    if (departure >= s.roundCap) return 25;
    if (s.aboard < 2) return -20;
    const coming = s.workers.some((u) => u.leader && u.leader !== me.id);
    return waiting.length && coming ? -20 : 25;
  },
  restart: () => 20,
  scan: () => 9,
  handoff(s, me, w, at) {
    const [goal] = w.goals;
    return goal && goal.walk(me.pos) - goal.walk(at) > 4 ? 4 : -9;
  },
  stay: () => -9,
  drop: () => -9,
  // It keeps a picketer from its next two bumps.
  ask: (s, me, w, at) =>
    unitAt(s, at).stun ? 0.2 : s.mode === "escort" ? 4 : 1.6,
  box: (s, me, w) =>
    me.parcel || w.threat(me.pos, { ahead: 2 }) >= 2 ? 1.5 : 0.1,
  break: () => 1.4,
};
const gearWorth = {
  Bubble(s, me, w) {
    if (worn(me)) return -9;
    const near = w.threat(me.pos, { ahead: 2 });
    if (!near) return -1;
    const silenced = weaponReadyNextTurn(me) && !w.cargo ? 0.7 : 0;
    return Math.min(near, 3) * 0.8 - silenced;
  },
  "Point Defense"(s, me, w) {
    const shots = w.threat(me.pos, { ahead: 3, shots: true });
    return shots ? 0.5 + Math.min(shots, 4) * 0.7 : -1;
  },
  Nanoassembler(s, me, w) {
    // It takes the whole turn, and some weapons have nothing to load.
    if (w.cargo || !me.maxAmmo) return -9;
    if (!me.ammo) return 4;
    const quiet = !w.threat(me.pos, { ahead: 2 });
    return me.ammo * 2 < me.maxAmmo && quiet ? 0.8 : -9;
  },
  "Hyper Capacitor"(s, me, w, at) {
    if (!same(at, me.pos)) return 0;
    const far = Math.min(...w.goals.map((g) => g.walk(me.pos)));
    return Math.max(0, Math.min(3, far - me.movesLeft)) * STEP + 0.1;
  },
  Double: (s, me, w) =>
    isCoop(s.mode) && w.threat(me.pos, { ahead: 2 }) ? 1.8 : 0.7,
  Magnet: (s, me, w) => (w.cargo || s.mode === "ctf" ? 0 : 6),
  Mortar(s, me, w, at) {
    // It lands a round later, so most robots have walked on by then.
    const hits = blastTiles(s.board, markOf("Mortar", at)).flatMap(
      ({ at: p, damage }) =>
        [...w.foes, ...w.allies, me]
          .filter((u) => same(u.pos, p))
          .map((u) =>
            w.foes.includes(u)
              ? damage * (0.35 + 0.1 * w.post(p))
              : damage * -0.8,
          ),
    );
    return hits.reduce((sum, n) => sum + n, 0);
  },
  Forklift: (s, me, w) => (me.carry || w.cargo ? 0.2 : 2),
};

// Where a belt has carried this robot by the time it plays again.
function carried(s, me, p) {
  for (let i = 0; i < BELT_RIDE; i++) {
    const dir = beltAt(s.board, p);
    if (!dir) break;
    const next = offset(p, heading(dir));
    if (!inside(s.board, next) || unitAt(s, next)) break;
    p = next;
  }
  return p;
}

function walks(s, me, w, routes, bold) {
  const glass = s.mode === "drill" && s.parcel;
  // Whoever walks onto the records has to carry them.
  const mine = glass && porter([me, ...w.allies], glass, s.board.dock) === me;
  const shot = Math.min(3, kitStats[me.weapon].damage || 0);
  const strikes = (ids) =>
    Math.max(
      ...ids.map((id) => {
        const u = [...s.seats, ...s.patrol].find((x) => x.id === id);
        if (!u) return 0;
        return (
          3 * (u.hp <= shot) + 4 * !!(u.flag || u.parcel) + 0.3 * w.post(u.pos)
        );
      }),
    );
  return routes
    .filter(
      (r) =>
        !r.wouldDisable &&
        !(r.fallDamage && me.hp <= 2 && !r.stomp) &&
        !(glass && !mine && has(r.path, glass)),
    )
    .map((r) => {
      let plain = w.place(r.to);
      if (r.belt) plain = (plain + w.place(carried(s, me, r.to))) / 2;
      if (r.fallDamage) plain -= 1.2;
      if (r.slip) plain -= 2;
      if (r.stop === "damage") plain -= 1;
      if (r.stomp) {
        const friend = courier(s, r.stomp.id)?.team === me.team;
        plain += friend ? -4 : 1.5 + r.stomp.damage;
      }
      // What the weapon could do from there counts for most of its worth.
      let v = plain;
      if (r.actionsLeft && r.foes)
        v += 0.75 * bold * (shot + 0.6 + strikes(r.foes));
      // Coming next to a worker with the action in hand.
      const end = r.tail.at(-1) ?? r.to;
      if (
        r.actionsLeft &&
        w.goals.some((g) => g.act && adjacent(end, g.tiles[0]))
      )
        v += 9;
      return { r, v, plain, spent: !!me.actionsLeft && !r.actionsLeft };
    });
}

// Last Bus: with a line at the stripe, one more step pulls the next one aboard.
function boardStep(s, me, routes) {
  const queue = line(s, me);
  if (!queue.length || !(has(s.board.bus, me.pos) || queue[0].queue)) return;
  return routes.find(
    (r) => r.cost === 1 && !r.fallDamage && r.tail.length < queue.length,
  );
}

// Last Bus: in a dead end your own line stands in the way out. Pushing the first
// worker back opens it, or else breaking a crate does.
function unblock(s, me, w, { shove = [], break: crates = [] }) {
  if (!line(s, me).length) return;
  if (w.goals.some((g) => g.walk(me.pos) <= (g.beside ?? 0))) return;
  const own = shove.find((p) => unitAt(s, p).leader === me.id);
  if (own) return { action: "shove", target: own };
  if (crates.length) return { action: "break", target: crates[0] };
}

const walkAlong = ({ steps, allowSprint }) => ({
  action: "move_path",
  steps,
  allowSprint,
});

// One play for the robot whose turn it is. Call it again until the turn is over.
// Every walk it names ends somewhere better, and it never swaps gear, so a turn
// takes a handful of plays. `salt` tells apart matches on the same map.
export function housePlay(
  view,
  { options = matchOptions(view), salt = 0 } = {},
) {
  const s = seatSight(view, courier(view).team);
  const me = courier(s);
  const { targets, routes } = options;
  if (targets.accept && !me.accept && s.seats.length > 2)
    return { action: "accept", accept: true };
  const seat = me.id.charCodeAt(0) * 31 + Number(me.id.slice(1));
  const rng = random(
    Math.imul(s.board.seed + 1, 7919) ^
      Math.imul(s.turnIndex, 104729) ^
      Math.imul(salt + 1, 15485863) ^
      seat,
  );
  const noise = (most) => (rng() - 0.5) * most;
  // Some robots pick more fights than others.
  const bold = 0.7 + 0.7 * random(seat * 97 + salt)();
  const w = survey(s, me, routes, bold);
  const aboard = s.mode === "escort" && boardStep(s, me, routes);
  if (aboard) return walkAlong(aboard);
  const here = w.place(me.pos);
  const ways = walks(s, me, w, routes, bold);
  // The best walk that leaves the action unspent.
  const onward = Math.max(
    here,
    ...ways.filter((x) => !x.spent).map((x) => x.plain),
  );
  const plays = ways.map(({ r, v }) => ({
    v: v + noise(0.25) - 0.02 * r.cost,
    floor: here + 0.15,
    play: walkAlong(r),
  }));
  if (me.actionsLeft) {
    const list = shortlist(me, w, targets);
    const effects = actionEffects(s, me, list);
    for (const [action, choices] of Object.entries(list)) {
      const gear = gearOf(me, action);
      const worth = gear ? gearWorth[gear] : actionWorth[action];
      for (const at of choices) {
        const row = effects[action].results?.find((x) => same(x.at, at)) ?? {};
        let v = outcome(s, me, w, row) + (worth?.(s, me, w, at) ?? 0);
        if (
          isFlight(action, gear) ||
          action === "trample" ||
          gear === "Transpose"
        ) {
          const far = Math.min(FAR, ...w.goals.map((g) => g.walk(at)));
          v += w.place(at) + STEP * Math.min(me.movesLeft, far);
          if (chargesLeft(me, gear) !== undefined) v -= 1;
          const swapped = gear === "Transpose" && unitAt(s, at);
          if (swapped?.team === me.team || swapped?.kind === "worker") v -= 4;
        } else v += gear === "Nanoassembler" ? here : onward;
        // A round of ammo is worth a little.
        if (gear && kitStats[gear].ammo) v -= 0.15;
        plays.push({
          v: v + noise(0.5),
          floor: onward + 0.25,
          play: { action, target: at },
        });
      }
    }
  }
  // A play has to beat what it gives up: standing here, or the walk it delays.
  const best = plays
    .filter((x) => x.v > x.floor)
    .reduce((a, x) => (a && a.v >= x.v ? a : x), null);
  return best?.play ?? unblock(s, me, w, targets) ?? standStill();
}
