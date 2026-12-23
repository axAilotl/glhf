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
import { throwDamage } from "./catalog.js";
import { cardinal } from "./units.js";
import { airRoutes } from "./air-paths.js";
import { clearLine } from "./patrol.js";
import { isRadial, areaHits, punchLine } from "./match-area.js";
import { headings } from "./ground.js";
import { jump as hop, kitStats, trampleCooldown } from "./match-kit.js";
import { shell } from "./blast.js";
import { cargoNames } from "./modes/scenarios.js";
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
  pushPlan,
  push,
  load,
  unload,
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

function gearTargets(s, a, gear, add) {
  const kit = kitStats[gear];
  if (a.cooldowns[gear] || (kit.ammo && !a.ammo)) return;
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
  if (gear === "Jetpack" && !a.jetCharges) return [];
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
    if (
      gear === "Double" &&
      (!a.trail.length || s.doubles.some((d) => d.owner === a.id && d.pos))
    )
      return;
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
    } else if (u.team !== a.team && u.kind !== "worker") add("use", u.pos);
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
      a.shield = 2;
      a.resetReady = false;
      return "Factory reset.";
    case "shove":
    case "throw": {
      const d = [Math.sign(p[0] - a.pos[0]), Math.sign(p[1] - a.pos[1])];
      const moves = pushPlan(s, surface(s, p), d);
      let message = "Moved the line.";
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
      const slid = s.lastEvent.slides?.map(
        ({ id, path }) =>
          ` ${s.seats.find((u) => u.id === id).name} slid ${path.length} tiles.`,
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
  if (kit.ammo) a.ammo--;
  if (kit.cooldown) a.cooldowns[gear] = kit.cooldown;
  if (action === "break") {
    hitAt(s, p, kit.breakage);
    return has(s.crates, p) ? "Crate cracked." : "Shortcut opened.";
  }
  if (gearFlights.includes(gear)) {
    if (gear === "Jetpack") a.jetCharges--;
    return gear + " at " + p + "." + jump(s, a, p, gear);
  } else if (gear === "Bubble") a.shield = 2;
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
      const hp = v.hp;
      const cargo = (v.flag || v.parcel) && cargoNames[s.mode];
      damage(s, v, kit.damage);
      // Knockouts already drop cargo before the unit leaves its tile.
      if (cargo && v.hp < hp) {
        if (v.hp) dropCargo(s, v);
        drops.push(v.id + " dropped the " + cargo + ".");
      }
    }
    if (drops.length) return "Arc at " + p + ". " + drops.join(" ");
  } else if (gear === "Boinger") return punch(s, a, p, kit.damage);
  else if (isRadial(gear)) {
    const hits = areaHits(s, a, occupied(s));
    for (const u of hits) damage(s, u, kit.damage);
    return (
      gear + " · " + (hits.length === 1 ? "1 hit." : hits.length + " hits.")
    );
  } else {
    damage(s, target, kit.damage);
    if (kit.stun && target.hp)
      target.stun = Math.max(target.stun ?? 0, kit.stun);
  }
  return gear + " at " + p + ".";
}
// Every unit on the line takes the hit. Then each survivor is pushed one tile
// on, the far one first so the near one has room. Each push is a shove of that
// unit alone: a shield, Stampede or anything behind it holds it in place, and
// a ledge drops it with its fall damage.
function punch(s, a, p, n) {
  const d = [Math.sign(p[0] - a.pos[0]), Math.sign(p[1] - a.pos[1])];
  const struck = punchLine(s, a.pos, d).flatMap((at) => {
    const u = unitAt(s, at);
    return u?.hp ? [{ u, from: at, hp: u.hp }] : [];
  });
  for (const { u } of struck) damage(s, u, n);
  for (const hit of [...struck].reverse()) {
    const plan = hit.u.hp && pushPlan(s, hit.u.pos, d);
    if (plan?.length !== 1) continue;
    hit.fall = plan[0].fall;
    push(s, plan);
  }
  // The loss counts the fall and anything on the landing tile too.
  const hits = struck.map(
    ({ u, from, hp, fall }) =>
      `${u.id} lost ${hp - u.hp} HP and ` +
      (!u.hp
        ? fall
          ? "was knocked out by the fall."
          : "was knocked out."
        : same(u.pos, from)
          ? "held its ground."
          : floorOf(u.pos) !== floorOf(from)
            ? `fell to ${u.pos}.`
            : `was pushed to ${u.pos}.`),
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
  contact(s, a);
  return impact;
}
