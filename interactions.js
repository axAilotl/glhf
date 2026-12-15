import { kitStats } from "./catalog.js";
import { clearLine } from "./patrol.js";
import { inBounds, same, has, terrain, distance } from "./board.js";
export const walkable = (s, tile) =>
  inBounds(tile) &&
  !has(terrain(s), tile) &&
  !has(s.visitors, tile) &&
  !has(s.workers, tile);
export function portalExits(s) {
  const exits = [];
  for (const [dx, dy] of [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ]) {
    const [x, y] = s.pos,
      landing = [x + 2 * dx, y + 2 * dy];
    if (has(s.walls, [x + dx, y + dy]) && walkable(s, landing))
      exits.push(landing);
  }
  return exits;
}
function visible(s, p, limit) {
  return !!p && distance(s.pos, p) <= limit && clearLine(s.pos, p, terrain(s));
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
  const ids = hits.map(({ i }) => i).sort((a, b) => b - a);
  let cleared = 0;
  for (const i of ids) {
    const unit = s.patrol[i];
    unit.hp -= gear.damage;
    if (unit.hp <= 0) {
      s.patrol.splice(i, 1);
      s.visitors.splice(i, 1);
      s.cleared++;
      cleared++;
    } else if (s.gear === "Slime") unit.stun = 2;
  }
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
export function interact(s, action, target) {
  const gear = kitStats[s.gear];
  if (action === "help") return rescue(s, target, 1);
  if (action === "ask") {
    const {
      chosen: { i },
    } = selectTarget(s, s.visitors, 1, target);
    s.patrol[i].stun = 2;
    s.asked++;
    return "Distracted for two patrol phases.";
  }
  if (s.cooldown) throw Error("Arm still recharging.");
  if (gear.ammo) {
    if (!s.ammo) throw Error("Out of ammo. Find an ammo pack.");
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
  if (s.gear === "Portal") {
    const exits = portalExits(s);
    const to = target
      ? exits.find((p) => same(p, target))
      : exits.length === 1
        ? exits[0]
        : null;
    if (!to)
      throw Error(
        exits.length
          ? "Choose a highlighted portal exit."
          : "Stand beside a single wall with clear floor beyond it.",
      );
    s.jump = { from: s.pos, to };
    s.pos = to;
    return "Portal · crossed one wall.";
  }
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
  const { chosen, available } = selectTarget(s, s.visitors, gear.range, target);
  return damage(
    s,
    ["Chainsword", "Bass"].includes(s.gear) ? available : [chosen],
    gear,
  );
}
