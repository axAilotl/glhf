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
import { inside } from "./board-size.js";
import { noAction } from "./movement-budget.js";
import { throwDamage } from "./catalog.js";
import { cardinal } from "./units.js";
import { airRoutes } from "./air-paths.js";
import { clearLine } from "./patrol.js";
import { isRadial, areaHits, areaTiles, punchLine } from "./match-area.js";
import { headings } from "./ground.js";
import {
  jump as hop,
  kitStats,
  shieldLocks,
  shieldUp,
  stopsAtShield,
  trampleCooldown,
} from "./match-kit.js";
import { shell } from "./blast.js";
import { cargoNames } from "./modes/scenarios.js";
import { noBreak, noTarget, noGearTarget } from "./gear-facts.js";
import { coverNote } from "./match-aim.js";
import {
  hitAt,
  burn,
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
  if (a.bot === hop.bot && !a.cooldowns.jump)
    for (const p of airLandings(s, a, hop.path)) add("jump", p);
  if (a.bot === "Faxwell")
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
  if (gear === "Jetpack" && !a.jetCharges) return "No charges";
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
    ...(a.bot === "Reboot" && { special: () => noTarget.special }),
    ...(a.bot === "Faxwell" && { grapple: () => noGearTarget("Grapple") }),
    ...(a.bot === "Stampede" && {
      trample: () => cooldown(a, "trample") ?? noTarget.trample,
    }),
    ...(a.bot === hop.bot && {
      jump: () => cooldown(a, "jump") ?? noGearTarget(hop.path),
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
// A shell lands a round later, so a Mortar names nobody.
export function weaponFoes(s, a) {
  const gear = a.weapon;
  if (!a.actionsLeft || kitStats[gear].splash) return [];
  const uses = [];
  gearTargets(s, a, gear, (key, p) => key === "use" && uses.push(p));
  if (!uses.length) return [];
  let tiles = uses;
  if (isRadial(gear)) tiles = areaTiles(s, { gear, pos: a.pos });
  if (gear === "Boinger")
    tiles = cardinal.flatMap((d) => punchLine(s, a.pos, d));
  return foesOf(s, a)
    .filter((u) => has(tiles, u.pos))
    .map((u) => u.id);
}

function gearTargets(s, a, gear, add) {
  if (gearBlock(s, a, gear)) return;
  const kit = kitStats[gear];
  if (kit.breakage)
    for (const p of s.crates) if (adjacent(a.pos, p)) add("break", p);
  if (gear === "Bubble" || isRadial(gear)) add("use", a.pos);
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
function airLandings(s, a, gear) {
  return airRoutes({ ...s.board, pos: a.pos }, gear)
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
  const b = s.board,
    obstacles = [...b.walls, ...b.voids, ...s.crates];
  const visible = (p) =>
    p && distance(p, a.pos) <= range && clearLine(a.pos, p, obstacles, b);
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
      clearLine(a.pos, p, [...obstacles, ...units], b)
    )
      add("use", p);
    return;
  }
  // One target per direction: the tile beside you, whoever stands there.
  if (gear === "Boinger") {
    for (const d of cardinal) {
      const [p] = punchLine(s, a.pos, d);
      if (p) add("use", p);
    }
    return;
  }
  if (gear === "Hotfix") {
    for (const u of s.seats)
      if (
        u !== a &&
        u.team === a.team &&
        u.hp &&
        u.hp < u.maxHP &&
        visible(u.pos)
      )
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
  if (gear === "Double" || gear === "Mortar") {
    for (let x = -range; x <= range; x++)
      for (let y = -range; y <= range; y++) {
        if ((!x && !y) || Math.abs(x) + Math.abs(y) > range) continue;
        const p = offset(a.pos, [x, y]);
        if (
          gear === "Double"
            ? open(s, p) && visible(p)
            : inside(b, p) && !has(b.walls, p) && !has(b.voids, p)
        )
          add("use", p);
      }
    return;
  }
  for (const u of occupied(s)) {
    if (!u.hp || u === a || !visible(u.pos)) continue;
    if (gear === "Transpose") {
      if (u.bot !== "Stampede") add("use", u.pos);
    } else if (isFoe(a, u)) add("use", u.pos);
  }
}
export function interact(s, a, action, p) {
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
        unload(s, a, p, throwDamage);
      }
      push(s, moves);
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
      if (action === "jump") a.cooldowns.jump = hop.cooldown;
      return action + " to " + p + "." + jump(s, a, p, action);
  }
  const gear = action === "use_utility" ? a.utility : a.gear,
    kit = kitStats[gear];
  const strike = stopsAtShield(gear) ? damage : wound;
  if (kit.ammo) a.ammo--;
  if (kit.cooldown) a.cooldowns[gear] = kit.cooldown;
  if (action === "break") {
    hitAt(s, p, kit.breakage);
    return has(s.crates, p) ? "Crate cracked." : "Shortcut opened.";
  }
  if (gearFlights.includes(gear)) {
    if (gear === "Jetpack") a.jetCharges--;
    return gear + " at " + p + "." + jump(s, a, p, gear);
  } else if (gear === "Bubble") Object.assign(a, shieldUp);
  else if (gear === "Hotfix") {
    const healed = Math.min(kit.heal, target.maxHP - target.hp);
    target.hp += healed;
    return `Hotfix restored ${healed} HP to ${target.name}.`;
  } else if (gear === "Magnet") return cargoAt(s, a, p) + ".";
  else if (gear === "Forklift") {
    if (a.carry) unload(s, a, p);
    else load(s, a, target);
  } else if (gear === "Transpose") {
    sever(s, a);
    sever(s, target);
    [a.pos, target.pos] = [target.pos, a.pos];
    contact(s, target);
    contact(s, a);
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
    contact(s, s.doubles.at(-1));
  } else if (gear === "Mortar") s.marks.push(shell(p));
  else if (gear === "Flamer") {
    const d = [Math.sign(p[0] - a.pos[0]), Math.sign(p[1] - a.pos[1])];
    for (let at = a.pos; !same(at, p);) {
      at = offset(at, d);
      s.fires = s.fires.filter((f) => !same(f.at, at));
      s.fires.push({ at, remaining: 3, burned: s.round });
      const u = unitAt(s, at);
      // A stationary hit must not collect cargo dropped under the target.
      if (u) burn(s, u);
      else hitAt(s, at, 1);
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
      if (strike(s, v, kit.damage) && cargo) {
        if (v.hp) dropCargo(s, v);
        drops.push(v.id + " dropped the " + cargo + ".");
      }
    }
    if (drops.length) return "Arc at " + p + ". " + drops.join(" ");
  } else if (gear === "Boinger") return punch(s, a, p, kit.damage, strike);
  else if (isRadial(gear)) {
    const hits = areaHits(s, a, occupied(s));
    for (const u of hits) strike(s, u, kit.damage);
    return (
      gear + " · " + (hits.length === 1 ? "1 hit." : hits.length + " hits.")
    );
  } else {
    if (strike(s, target, kit.damage) && kit.stun && target.hp)
      target.stun = Math.max(target.stun ?? 0, kit.stun);
  }
  return gear + " at " + p + ".";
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
function punch(s, a, p, n, strike) {
  const d = [Math.sign(p[0] - a.pos[0]), Math.sign(p[1] - a.pos[1])];
  const struck = punchLine(s, a.pos, d).flatMap((at) => {
    const u = unitAt(s, at);
    return u?.hp ? [{ u, from: at, hp: u.hp }] : [];
  });
  for (const { u } of struck) strike(s, u, n);
  for (const hit of [...struck].reverse()) {
    const plan = hit.u.hp && pushPlan(s, hit.u.pos, d);
    if (plan?.length !== 1) continue;
    push(s, plan);
    hit.fatalFall = plan[0].fatalFall;
  }
  // The loss counts the fall and anything on the landing tile too.
  const hits = struck.map(
    ({ u, from, hp, fatalFall }) =>
      `${u.id} lost ${hp - u.hp} HP and ` + landed(u, from, fatalFall),
  );
  const dir = headings[cardinal.findIndex((c) => same(c, d))];
  return `Boinger ${dir} · ${hits.join(" ") || "Nobody there."}`;
}
function jump(s, a, p, kind) {
  const victim = unitAt(s, p);
  const path =
    victim && kind === "Jetpack"
      ? airRoutes({ ...s.board, pos: a.pos }, kind).find((r) => same(r.to, p))
          .path
      : undefined;
  park(s, line(s, a));
  const impact = victim ? stomp(s, stompPlan(s, a, victim, path)) : "";
  a.pos = p;
  const effect = contact(s, a);
  return impact + (effect ? " " + effect + "." : "");
}
