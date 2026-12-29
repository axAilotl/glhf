import { hit, shove, toss } from "./units.js";
import { gadget, gadgetNames } from "./gadgets.js";
import { boostMoves, isFullTurn, kitStats } from "./catalog.js";
import { isRadial } from "./match-area.js";
import { clearLine } from "./patrol.js";
import { same, terrain, distance } from "./board.js";
import { fly } from "./mobility.js";
export { walkable } from "./mobility.js";
function visible(s, p, limit) {
  return !!p && distance(s.pos, p) <= limit && clearLine(s.pos, p, terrain(s));
}
// Weapons that hit one visible picketer or service bot.
const single = ["Glock", "Boomer", "Slime", "Boinger", "Gauss"];
// Why the equipped gear would do nothing now, for gear that needs no target.
export function useless(s) {
  if (!isFullTurn(s.gear)) return "";
  if (!s.maxAmmo) return s.weapon + " uses no ammo.";
  if (s.ammo === s.maxAmmo) return s.weapon + " is fully loaded.";
  if (s.stepsTaken) return s.gear + " takes a whole round. You have moved.";
  return "";
}
// Reuse the same sight and range checks as interact. The solo state already
// carries the more involved gadget, landing and forced movement choices.
export function soloTargets(s) {
  if (s.phase !== "playing" || (s.turnRules === 2 && !s.actionsLeft)) return {};
  const near = (p) => visible(s, p, 1);
  const targets = {
    help: s.workers.filter(near),
    ask: s.visitors.filter(near),
    special: s.specialExits,
    shove: s.shoveTargets,
    throw: s.throwTargets,
  };
  const gear = kitStats[s.gear];
  if (s.cooldown || (gear.ammo && !s.ammo)) return targets;
  if (gear.breakage) targets.break = s.crates.filter(near);
  if (gadgetNames.includes(s.gear)) targets.use = s.targets;
  else if (s.gear === s.weapon || s.gear === "Magnet") {
    const points =
      s.gear === "Magnet"
        ? [s.parcel]
        : [...s.visitors, ...(s.drones ?? []).map((u) => u.pos)];
    targets.use = points.filter((p) => visible(s, p, gear.range));
  } else targets.use = s.exits;
  return targets;
}
function selectTarget(s, positions, range, target) {
  const available = positions
    .map((p, i) => ({ i, p }))
    .filter(({ p }) => visible(s, p, range))
    .sort(
      (a, b) =>
        Number(same(b.p, s.threat?.source)) -
          Number(same(a.p, s.threat?.source)) ||
        distance(s.pos, a.p) - distance(s.pos, b.p),
    );
  const chosen = target
    ? available.find((obj) => same(obj.p, target))
    : available[0];
  if (!chosen) throw Error("No clear target in range.");
  return { chosen, available };
}
function rescue(s, target, range) {
  const {
    chosen: { i },
  } = selectTarget(s, s.workers, range, target);
  s.workers.splice(i, 1);
  s.workerHP.splice(i, 1);
  s.rescued++;
  return "Worker evacuated. HR owes you one.";
}
function damage(s, hits, gear) {
  const before = s.cleared;
  for (const { p } of hits) {
    hit(s, p, gear.damage);
    const i = s.visitors.findIndex((v) => same(v, p));
    if (i >= 0 && s.gear === "Slime") s.patrol[i].stun = 2;
  }
  const cleared = s.cleared - before;
  return (
    s.gear +
    " · " +
    gear.damage +
    " damage × " +
    hits.length +
    (cleared
      ? " · " + cleared + " sent to lunch."
      : s.gear === "Slime"
        ? " · Stuck!"
        : "")
  );
}
export function interact(s, action, target, roll) {
  const gear = kitStats[s.gear];
  if (action === "shove") return shove(s, target);
  if (action === "throw") return toss(s, target);
  if (action === "help") {
    if (!target && s.carry?.kind === "worker") {
      s.rescued++;
      s.carry = null;
      return "Carried worker evacuated.";
    }
    return rescue(s, target, 1);
  }
  if (action === "ask") {
    const {
      chosen: { i },
    } = selectTarget(s, s.visitors, 1, target);
    s.patrol[i].stun = 2;
    s.asked++;
    return "Distracted for two patrol phases.";
  }
  if (s.cooldown) throw Error("Arm still recharging.");
  if (gear.ammo && !s.ammo) throw Error("Out of ammo. Find an ammo pack.");
  if (action === "use" && gadgetNames.includes(s.gear)) {
    const msg = gadget(s, target, roll);
    s.used++;
    if (gear.ammo) s.ammo--;
    s.cooldown = gear.cooldown || 0;
    s.cooldowns[s.gear] = s.cooldown;
    return msg;
  }
  if (gear.ammo) {
    s.ammo--;
  }
  s.cooldown = gear.cooldown || 0;
  s.cooldowns[s.gear] = s.cooldown;
  if (action === "break") {
    if (!gear.breakage) throw Error("Swap to your weapon to open a crate.");
    const {
      chosen: { i },
    } = selectTarget(s, s.crates, 1, target);
    s.crateHP[i] -= gear.breakage;
    if (s.crateHP[i] > 0) return "Crate cracked. One more hit.";
    s.crates.splice(i, 1);
    s.crateHP.splice(i, 1);
    return "Shortcut opened!";
  }
  s.used++;
  if (s.gear === "Bubble") {
    s.shield = 2;
    return "Bubble up! Two rounds of protection.";
  }
  if (s.gear === "Hyper Capacitor") {
    s.movesLeft += boostMoves;
    return "Charged · +" + boostMoves + " moves this round.";
  }
  if (s.gear === "Nanoassembler") {
    const reason = useless(s);
    if (reason) throw Error(reason);
    const loaded = s.maxAmmo - s.ammo;
    s.ammo = s.maxAmmo;
    s.movesLeft = s.sprintLeft = 0;
    return "Assembled " + loaded + " ammo. Round over.";
  }
  if (["Portal", "Jetpack", "Grapple"].includes(s.gear)) return fly(s, target);
  if (s.gear === "Magnet") {
    if (
      !s.parcel ||
      !visible(s, s.parcel, gear.range) ||
      (target && !same(target, s.parcel))
    )
      throw Error("The parcel needs a clear path within three tiles.");
    s.parcel = null;
    return "Magnetic pickup! Head for the dock.";
  }
  // Gear without a rule here must not pass for a plain shot.
  if (!isRadial(s.gear) && !single.includes(s.gear))
    throw Error(s.gear + " does nothing in a mission.");
  const { chosen, available } = selectTarget(
    s,
    [...s.visitors, ...(s.drones ?? []).map((v) => v.pos)],
    gear.range,
    target,
  );
  return damage(s, isRadial(s.gear) ? available : [chosen], gear);
}
