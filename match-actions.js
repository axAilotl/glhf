import { canScan, scan } from "./modes/operations.js";
import { stomp, stompPlan } from "./match-stomp.js";
import { escortOptions, escortAction, adjacent, line, park } from "./escort.js";
import {
  handoff,
  handoffTargets,
  cargoAt,
  dropCargo,
  other,
} from "./modes/ctf.js";
import { has, same, distance, floorOf, offset, atFloor } from "./board.js";
import { inside, tileIndex } from "./board-size.js";
import { noAction } from "./movement-budget.js";
import {
  boostMoves,
  guardTurns,
  isFullTurn,
  isShell,
  throwDamage,
} from "./catalog.js";
import { chassisOf } from "./drives.js";
import { cardinal } from "./units.js";
import { airRoutes } from "./air-paths.js";
import { clearLine } from "./patrol.js";
import {
  areaHits,
  areaTiles,
  directedTiles,
  isCone,
  isDirected,
  isPunch,
  isRadial,
} from "./match-area.js";
import { headings } from "./ground.js";
import {
  charges,
  chargesLeft,
  jump as hop,
  kitStats,
  leap,
  shieldLocks,
  shieldUp,
  stopsAtShield,
  trampleCooldown,
} from "./match-kit.js";
import { inArea, markOf } from "./blast.js";
import { cast } from "./dice.js";
import { cargoNames } from "./modes/scenarios.js";
import { noBreak, noTarget, noGearTarget } from "./gear-facts.js";
import { coverNote } from "./match-aim.js";
import {
  blast,
  hitAt,
  intercepted,
  burn,
  layGrease,
  damage,
  occupied,
  unitAt,
  surface,
  open,
  floorTile,
  contact,
  sever,
  pushLine,
  pushPlan,
  push,
  load,
  unload,
  wound,
} from "./match-world.js";

// The flights of a chassis itself, by the key they recharge under. Both are
// the jump action.
const hops = { jump: hop, leap };
const gearFlights = ["Jetpack", "Portal", "Grapple"];
export function actionTargets(s, a) {
  const t = { wait: [a.pos], swap: [a.pos] };
  if (!a.actionsLeft) return t;
  const add = (key, p) => (t[key] ??= []).push(p);
  if (canScan(s, a)) add("scan", a.pos);
  if (a.parcel || a.flag) add("drop", a.pos);
  if (a.boxes) add("box", a.pos);
  if (s.mode === "escort") escortOptions(s, a, add);
  if (s.mode === "ctf") for (const p of handoffTargets(s, a)) add("handoff", p);
  if (a.resetReady) add("special", a.pos);
  const { special } = chassisOf(a.bot);
  if (hops[special] && !a.cooldowns[special])
    for (const p of airLandings(s, a, hops[special].path, hops[special]))
      add("jump", p);
  if (special === "grapple")
    for (const p of flights(s, a, "Grapple")) add("grapple", p);
  for (const d of cardinal) {
    const p = offset(a.pos, d),
      target = unitAt(s, p);
    if (!target?.hp) continue;
    if (target.kind === "picketer") add("ask", p);
    if (!a.cooldowns.trample && stompPlan(s, a, target)) add("trample", p);
    if (pushPlan(s, p, d)) add("shove", p);
  }
  gearTargets(s, a, a.gear, add);
  // Direct use spends the same action, charges and cooldown without
  // changing slots, even if the equipped weapon has run out of ammo.
  if (a.gear === a.utility) {
    if (t.use) t.use_utility = t.use;
  } else {
    gearTargets(s, a, a.utility, (key, p) =>
      add(key === "use" ? "use_utility" : key, p),
    );
  }
  return t;
}

const cooldown = (a, key) =>
  a.cooldowns[key] &&
  `${key[0].toUpperCase() + key.slice(1)} cooldown ${a.cooldowns[key]}`;
// What keeps gear from being used wherever its owner stands, or nothing.
function gearBlock(s, a, gear) {
  if (a.cooldowns[gear]) return cooldown(a, gear);
  if (kitStats[gear].ammo && !a.ammo) return "No ammo";
  if (shieldLocks(a, gear)) return "Locked while your shield is up";
  if (chargesLeft(a, gear) === 0) return "No charges";
  if (isFullTurn(gear) && a.walked === s.round)
    return `You have already moved. ${gear} takes a whole turn`;
  if (gear === "Double") {
    if (!a.trail.length) return "No step walked or climbed yet";
    if (s.doubles.some((d) => d.owner === a.id && d.pos))
      return "Your decoy is still out";
  }
}
// The gear an action would use right now, or nothing while it is blocked.
export function readyGear(s, a, action) {
  const gear = { use: a.gear, use_utility: a.utility }[action];
  return gear && !gearBlock(s, a, gear) ? gear : undefined;
}
// Why an action of this kit has no entry in targets. Every such action is
// either there or here. gearTargets applies the same gearBlock.
export function unavailableActions(s, a, targets) {
  const gears = [a.gear, a.utility];
  const { special } = chassisOf(a.bot);
  const facts = {
    mode: s.mode,
    loaded: !!a.carry,
    alone: !s.seats.some((u) => u !== a && u.team === a.team),
  };
  const why = (gear, reason) =>
    gearBlock(s, a, gear) ?? noGearTarget(gear, facts, reason);
  const reasons = {
    use: () =>
      why(a.gear) +
      (readyGear(s, a, "use") === a.weapon
        ? coverNote(s, a, a.weapon, foesOf(s, a))
        : ""),
    use_utility: () => why(a.utility),
    break: () =>
      kitStats[a.gear].breakage
        ? (gearBlock(s, a, a.gear) ?? noTarget.break)
        : noBreak(a.gear),
    ...(gears.includes("Forklift") && {
      throw: () => why("Forklift", a.carry ? noTarget.throw : noTarget.empty),
    }),
    ...(special === "special" && { special: () => noTarget.special }),
    ...(special === "grapple" && { grapple: () => noGearTarget("Grapple") }),
    ...(special === "trample" && {
      trample: () => cooldown(a, "trample") ?? noTarget.trample,
    }),
    ...(hops[special] && {
      jump: () => cooldown(a, special) ?? noGearTarget(hops[special].path),
    }),
  };
  return Object.fromEntries(
    Object.entries(reasons)
      .filter(([action]) => !targets[action])
      .map(([action, reason]) => [
        action,
        a.actionsLeft ? reason() : noAction(a),
      ]),
  );
}
// Why the unit on a tile cannot be shoved. Without a tile, why nobody can.
export function shoveRefusal(s, a, target) {
  const blocked = cardinal.flatMap((d) => {
    const p = offset(a.pos, d);
    return unitAt(s, p) && (!target || same(p, target))
      ? [pushLine(s, p, d).blocked + "."]
      : [];
  });
  if (!target)
    return `No shove target. ${blocked.join(" ") || "No unit is beside you."}`;
  return `No shove target at ${JSON.stringify(target)}. ${blocked[0] ?? "No unit beside you stands there."}`;
}
// Everyone a one-target weapon can aim at. A decoy belongs to nobody.
const isFoe = (a, u) => u.hp && u.team !== a.team && u.kind !== "worker";
const foesOf = (s, a) => occupied(s).filter((u) => isFoe(a, u));
// The ids of those the courier's weapon could aim at or hit from its tile now.
// A shell lands in a later round, so it names nobody.
export function weaponFoes(s, a) {
  const gear = a.weapon;
  if (!a.actionsLeft || isShell(gear)) return [];
  const uses = [];
  gearTargets(s, a, gear, (key, p) => key === "use" && uses.push(p));
  if (!uses.length) return [];
  let tiles = uses;
  if (isRadial(gear)) tiles = areaTiles(s, { gear, pos: a.pos });
  if (isDirected(gear))
    tiles = cardinal.flatMap((d) => directedTiles(s, gear, a.pos, d));
  const exposed = kitStats[gear].splash
    ? (u) => uses.some((p) => inArea(p, u.pos))
    : (u) => has(tiles, u.pos);
  return foesOf(s, a)
    .filter(exposed)
    .map((u) => u.id);
}

// Used on yourself alone, wherever you stand.
const isWorn = (gear) =>
  ["Bubble", "Point Defense", "Nanoassembler"].includes(gear);
function gearTargets(s, a, gear, add) {
  if (gearBlock(s, a, gear)) return;
  const kit = kitStats[gear];
  if (kit.breakage)
    for (const p of s.crates) if (adjacent(a.pos, p)) add("break", p);
  if (isWorn(gear) || isRadial(gear)) add("use", a.pos);
  else if (gearFlights.includes(gear))
    for (const p of flights(s, a, gear)) add("use", p);
  else if (gear === "Forklift") forkliftTargets(s, a, add);
  else throughSight(s, a, gear, add);
}
function flights(s, a, gear) {
  if (gear === "Portal")
    return [
      ...cardinal.map(([x, y]) => offset(a.pos, [x * 2, y * 2])),
      atFloor(a.pos, 1 - floorOf(a.pos)),
    ].filter((p) => open(s, p));
  return airLandings(s, a, gear);
}
function airLandings(s, a, gear, limits) {
  return airRoutes({ ...s.board, pos: a.pos }, gear, limits)
    .filter(
      ({ to, path }) =>
        open(s, to) ||
        (gear === "Jetpack" && stompPlan(s, a, unitAt(s, to), path)),
    )
    .map(({ to }) => to);
}
function forkliftTargets(s, a, add) {
  for (const d of cardinal) {
    const next = offset(a.pos, d);
    if (!a.carry) {
      const target = unitAt(s, next);
      if (target?.hp && ["picketer", "worker"].includes(target.kind))
        add("use", next);
      continue;
    }
    if (open(s, surface(s, next))) add("use", next);
    let p = a.pos;
    for (let k = 0; k < 3; k++) {
      p = offset(p, d);
      if (!inside(s.board, p) || has(s.board.walls, p) || has(s.crates, p))
        break;
      const at = surface(s, p);
      if (floorTile(s, at) && pushPlan(s, at, d)) add("throw", p);
      if (same(at, p) && unitAt(s, p)) break;
    }
  }
}
function throughSight(s, a, gear, add) {
  const range = kitStats[gear].range;
  const b = s.board;
  const cover = (list) => new Set(list.map((p) => tileIndex(b, p)));
  const obstacles = [...b.walls, ...b.voids, ...s.crates],
    solid = cover(obstacles);
  const visible = (p) =>
    p && distance(p, a.pos) <= range && clearLine(a.pos, p, solid, b);
  // The pull needs the line itself clear: a unit on the way, or standing on
  // the cargo, blocks it like a wall.
  if (gear === "Magnet") {
    const p =
      s.mode === "ctf"
        ? s.flags[other(a.team)].at
        : s.mode === "flights"
          ? s.mission.cases[a.team]
          : s.parcel;
    const units = occupied(s).map((u) => u.pos);
    if (
      visible(p) &&
      !unitAt(s, p) &&
      clearLine(a.pos, p, cover([...obstacles, ...units]), b)
    )
      add("use", p);
    return;
  }
  // One target per direction: the tile beside you, whoever stands there.
  if (isDirected(gear)) {
    for (const d of cardinal) {
      const [p] = directedTiles(s, gear, a.pos, d);
      if (p) add("use", p);
    }
    return;
  }
  if (kitStats[gear].heal || gear === "Hyper Capacitor") {
    // One charge waits at a time, and nobody walks while they are rooted.
    const wants = kitStats[gear].heal
      ? (u) => u !== a && u.hp < u.maxHP
      : (u) => (u === a ? !a.stun : !u.boost);
    for (const u of s.seats)
      if (u.team === a.team && u.hp && wants(u) && visible(u.pos))
        add("use", u.pos);
    return;
  }
  if (gear === "Flamer") {
    for (const d of cardinal) {
      let p = a.pos;
      for (let i = 0; i < range; i++) {
        p = offset(p, d);
        if (!inside(b, p) || has(b.walls, p) || has(b.voids, p)) break;
        add("use", p);
        if (has(s.crates, p)) break;
      }
    }
    return;
  }
  if (gear === "Double" || kitStats[gear].splash) {
    for (let x = -range; x <= range; x++)
      for (let y = -range; y <= range; y++) {
        if ((!x && !y) || Math.abs(x) + Math.abs(y) > range) continue;
        const p = offset(a.pos, [x, y]);
        if (
          gear === "Double"
            ? open(s, p) && visible(p)
            : inside(b, p) &&
              !has(b.walls, p) &&
              !has(b.voids, p) &&
              (isShell(gear) || visible(p))
        )
          add("use", p);
      }
    return;
  }
  for (const u of occupied(s)) {
    if (!u.hp || u === a || !visible(u.pos)) continue;
    if (gear === "Transpose") {
      if (!chassisOf(u.bot)?.swapProof) add("use", u.pos);
    } else if (isFoe(a, u)) add("use", u.pos);
  }
}
export function interact(s, a, action, p, roll) {
  if (action === "wait") return "End turn.";
  if (action === "swap") {
    a.gear = a.gear === a.weapon ? a.utility : a.weapon;
    return "Equipped " + a.gear + ".";
  }
  a.actionsLeft--;
  const target = unitAt(s, p);
  switch (action) {
    case "help":
    case "stay":
    case "follow":
    case "dispatch":
    case "restart":
      return escortAction(s, a, action, p);
    case "scan":
      return scan(s, a);
    case "drop":
      // A deliberate relay via the floor has the same banking delay as a handoff.
      if (a.flag) s.flags[a.flag].handoffRound = s.round;
      dropCargo(s, a);
      return "Set down the " + cargoNames[s.mode] + " at " + p + ".";
    case "handoff":
      return handoff(s, a, p);
    case "box":
      a.boxes--;
      a.cover = 3;
      return "Undercover for three steps.";
    case "ask":
      target.stun = 2;
      return target.name + " is confused.";
    case "special":
      a.hp = Math.min(a.maxHP, a.hp + 3);
      Object.assign(a, shieldUp);
      a.resetReady = false;
      return "Factory reset.";
    case "shove":
    case "throw": {
      const d = [Math.sign(p[0] - a.pos[0]), Math.sign(p[1] - a.pos[1])];
      const moves = pushPlan(s, surface(s, p), d);
      const from = moves.map(({ u }) => u.pos);
      let message;
      if (action === "throw") {
        // The push plan keeps references to the units, farthest first. Claim
        // the landing before a disabled carrier looks for a free drop tile.
        const struck = moves.at(-1);
        message = `Air freight. ${a.carry.id} −${throwDamage} HP.`;
        if (struck) {
          struck.impact = throwDamage;
          message += ` ${struck.u.id} −${throwDamage} HP.`;
        }
        unload(s, a, p, throwDamage, roll);
      }
      push(s, moves, roll);
      if (action === "shove")
        message = moves
          .map((m, i) => m.u.id + " " + landed(m.u, from[i], m.fatalFall))
          .join(" ");
      const slid = s.lastEvent.slides?.map(
        ({ id, path }) => ` ${id} slid ${path.length} tiles.`,
      );
      return message + (slid?.join("") ?? "");
    }
    case "grapple":
    case "jump":
    case "trample":
      if (action === "trample") a.cooldowns.trample = trampleCooldown;
      if (action === "jump") {
        const { special } = chassisOf(a.bot);
        a.cooldowns[special] = hops[special].cooldown;
      }
      return action + " to " + p + "." + jump(s, a, p, action, roll);
  }
  const gear = action === "use_utility" ? a.utility : a.gear,
    kit = kitStats[gear];
  const strike = stopsAtShield(gear) ? damage : wound;
  if (kit.ammo) a.ammo--;
  if (kit.cooldown) a.cooldowns[gear] = kit.cooldown;
  if (charges[gear]) a[charges[gear].field]--;
  if (action === "break") {
    hitAt(s, p, kit.breakage, roll);
    return has(s.crates, p) ? "Crate cracked." : "Shortcut opened.";
  }
  if (gearFlights.includes(gear))
    return gear + " at " + p + "." + jump(s, a, p, gear, roll);
  else if (gear === "Bubble") Object.assign(a, shieldUp);
  else if (kit.heal) {
    const healed = Math.min(kit.heal, target.maxHP - target.hp);
    target.hp += healed;
    return `${gear} restored ${healed} HP to ${target.name}.`;
  } else if (gear === "Point Defense") a.guard = guardTurns;
  else if (gear === "Hyper Capacitor") {
    if (target === a) a.movesLeft += boostMoves;
    else target.boost = boostMoves;
    return `${gear} · ${target.name} gets ${boostMoves} more moves${target === a ? "" : " next turn"}.`;
  } else if (gear === "Nanoassembler") {
    const loaded = a.maxAmmo - a.ammo;
    a.ammo = a.maxAmmo;
    a.movesLeft = 0;
    return `${gear} loaded ${loaded} ammo.`;
  } else if (gear === "Magnet") return cargoAt(s, a, p) + ".";
  else if (gear === "Forklift") {
    if (a.carry) unload(s, a, p, 0, roll);
    else load(s, a, target);
  } else if (gear === "Transpose") {
    sever(s, a);
    sever(s, target);
    [a.pos, target.pos] = [target.pos, a.pos];
    contact(s, target, roll);
    contact(s, a, roll);
  } else if (gear === "Double") {
    s.doubles.push({
      id: "D" + a.id,
      kind: "double",
      name: a.name + " II",
      owner: a.id,
      pos: p,
      hp: 1,
      steps: [...a.trail],
      fresh: s.round,
    });
    contact(s, s.doubles.at(-1), roll);
  } else if (gear === "Grease Gun")
    return `${gear} at ${p} · ${hitCount(layGrease(s, p, roll))}`;
  else if (isShell(gear)) s.marks.push(markOf(gear, p));
  else if (kit.splash)
    return `${gear} at ${p} · ${hitCount(blast(s, markOf(gear, p), roll))}`;
  else if (isCone(gear)) return spray(s, a, gear, p, strike, roll);
  else if (gear === "Flamer") {
    const d = [Math.sign(p[0] - a.pos[0]), Math.sign(p[1] - a.pos[1])];
    for (let at = a.pos; !same(at, p);) {
      at = offset(at, d);
      s.fires = s.fires.filter((f) => !same(f.at, at));
      s.fires.push({ at, remaining: 3, burned: s.round });
      const u = unitAt(s, at);
      // A stationary hit must not collect cargo dropped under the target.
      if (u) burn(s, u, roll);
      else hitAt(s, at, 1, roll);
    }
  } else if (gear === "Arc") {
    const circuit = new Set([target]);
    const drops = [];
    for (const u of circuit)
      for (const v of occupied(s))
        if ((v.team || v.kind === "double") && adjacent(u.pos, v.pos))
          circuit.add(v);
    for (const v of circuit) {
      const cargo = (v.flag || v.parcel) && cargoNames[s.mode];
      // Knockouts already drop cargo before the unit leaves its tile. A shield
      // that took it all keeps the cargo in hand.
      if (strike(s, v, kit.damage, roll) && cargo) {
        if (v.hp) dropCargo(s, v);
        drops.push(v.id + " dropped the " + cargo + ".");
      }
    }
    if (drops.length) return "Arc at " + p + ". " + drops.join(" ");
  } else if (isPunch(gear)) return punch(s, a, gear, p, strike, roll);
  else if (isRadial(gear)) {
    const hits = areaHits(s, a, occupied(s));
    for (const u of hits) strike(s, u, kit.damage, roll);
    return gear + " · " + hitCount(hits);
  } else if (!intercepted(s, target, gear)) {
    if (strike(s, target, kit.damage, roll) && kit.stun && target.hp)
      target.stun = Math.max(target.stun ?? 0, kit.stun);
  }
  return gear + " at " + p + ".";
}
const hitCount = ({ length }) => (length === 1 ? "1 hit." : length + " hits.");
// The direction of gear aimed at the tile beside its owner.
function toward(a, p) {
  const d = [Math.sign(p[0] - a.pos[0]), Math.sign(p[1] - a.pos[1])];
  return [d, headings[cardinal.findIndex((c) => same(c, d))]];
}
// Everyone in the cone is hit once, for a damage rolled for them alone. The
// event keeps each roll. In a preview it names who would be rolled for and
// nobody is hurt.
function spray(s, a, gear, p, strike, roll) {
  const [d, dir] = toward(a, p);
  const units = directedTiles(s, gear, a.pos, d).flatMap((at) => {
    const u = unitAt(s, at);
    return u?.hp && !intercepted(s, u, gear) ? [u] : [];
  });
  const rolls = units.map((u) => {
    const damage = cast(roll, kitStats[gear].damage);
    return { id: u.id, at: u.pos, ...(damage && { damage }) };
  });
  if (rolls.length) s.lastEvent.rolls = rolls;
  for (const [i, u] of units.entries())
    if (rolls[i].damage) strike(s, u, rolls[i].damage, roll);
  const hits = rolls.map(({ id, damage }) => `${id} for ${damage}`);
  const none = s.lastEvent.intercepts ? "0 hits" : "Nobody there";
  return `${gear} ${dir} · ${hits.join(", ") || none}.`;
}
// Where a push left a unit.
const landed = (u, from, fatalFall) =>
  !u.hp
    ? fatalFall
      ? "was knocked out by the fall."
      : "was knocked out."
    : same(u.pos, from)
      ? "held its ground."
      : u.aboard
        ? "boarded the bus."
        : floorOf(u.pos) !== floorOf(from)
          ? `fell to ${u.pos}.`
          : `was pushed to ${u.pos}.`;
// Every unit on the line takes the hit. Then each survivor is pushed one tile
// on, the far one first so the near one has room. Each push is a shove of that
// unit alone: a shield, Stampede or anything behind it holds it in place, and
// a ledge drops it with its fall damage.
function punch(s, a, gear, p, strike, roll) {
  const [d, dir] = toward(a, p);
  const struck = directedTiles(s, gear, a.pos, d).flatMap((at) => {
    const u = unitAt(s, at);
    return u?.hp ? [{ u, from: at, hp: u.hp }] : [];
  });
  for (const { u } of struck) strike(s, u, kitStats[gear].damage, roll);
  for (const hit of [...struck].reverse()) {
    const plan = hit.u.hp && pushPlan(s, hit.u.pos, d);
    if (plan?.length !== 1) continue;
    push(s, plan, roll);
    hit.fatalFall = plan[0].fatalFall;
  }
  // The loss counts the fall and anything on the landing tile too.
  const hits = struck.map(
    ({ u, from, hp, fatalFall }) =>
      `${u.id} lost ${hp - u.hp} HP and ` + landed(u, from, fatalFall),
  );
  return `${gear} ${dir} · ${hits.join(" ") || "Nobody there."}`;
}
function jump(s, a, p, kind, roll) {
  const victim = unitAt(s, p);
  const path =
    victim && kind === "Jetpack"
      ? airRoutes({ ...s.board, pos: a.pos }, kind).find((r) => same(r.to, p))
          .path
      : undefined;
  park(s, line(s, a));
  const impact = victim ? stomp(s, stompPlan(s, a, victim, path), roll) : "";
  a.pos = p;
  const effect = contact(s, a, roll);
  return impact + (effect ? " " + effect + "." : "");
}
