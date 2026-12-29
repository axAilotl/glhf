// What each legal action would cost and do right now, read off the engine by
// playing it on a copy. Nothing here is ranked, and nothing is rolled forward
// to the round close. Without a roller, an outcome left to chance stays out.
import { same } from "./board.js";
import { pieces } from "./frame-facts.js";
import { isFullTurn, isShell } from "./catalog.js";
import { interact } from "./match-actions.js";
import { charges, kitStats } from "./match-kit.js";
import { copyMatch, courier } from "./match-movement.js";

const supplyKeys = ["repairs", "boosts", "ammoPacks", "pickups"];
const filled = (rows) => Object.keys(rows).length > 0;

function price(a, b, gear) {
  const spent = { action: a.actionsLeft - b.actionsLeft };
  if (b.ammo < a.ammo) spent.ammo = a.ammo - b.ammo;
  for (const { field } of Object.values(charges))
    if (b[field] < a[field]) spent.charge = a[field] - b[field];
  if (isFullTurn(gear)) spent.moves = a.movesLeft - b.movesLeft;
  if (b.boxes < a.boxes) spent.box = a.boxes - b.boxes;
  if (a.resetReady && !b.resetReady) spent.oncePerMatch = true;
  for (const [key, n] of Object.entries(b.cooldowns))
    if (n !== a.cooldowns[key]) spent.cooldown = n;
  return spent;
}

// Only differences the target tile does not already say. A flight that lands
// on a plain tile has none.
function outcome(s, next, id, target, gear) {
  const hp = {},
    shield = {},
    moved = {},
    rooted = {},
    drops = {},
    waiting = {},
    out = [];
  for (const before of pieces(s)) {
    const after = pieces(next).find((u) => u.id === before.id);
    if (!after) continue;
    if (after.hp !== before.hp) hp[before.id] = after.hp - before.hp;
    const cover = (after.shieldHP ?? 0) - (before.shieldHP ?? 0);
    if (cover) shield[before.id] = cover;
    if (after.boost > (before.boost ?? 0)) waiting[before.id] = after.boost;
    if (before.hp && !after.hp) out.push(before.id);
    if (before.flag && !after.flag && next.flags[before.flag].dropRound != null)
      drops[before.id] = next.flags[before.flag].at;
    if (before.parcel && !after.parcel) {
      const at =
        next.mode === "flights" ? next.mission.cases[before.team] : next.parcel;
      if (at) drops[before.id] = at;
    }
    if (after.hp && after.pos && before.pos && !same(after.pos, before.pos))
      if (before.id !== id || !same(after.pos, target))
        moved[before.id] = after.pos;
    if (after.stun > (before.stun ?? 0)) rooted[before.id] = after.stun;
  }
  const crates = s.crates.flatMap((at, i) => {
    const j = next.crates.findIndex((p) => same(p, at));
    const left = j < 0 ? 0 : next.crateHP[j];
    return left === s.crateHP[i] ? [] : [{ at, hp: left }];
  });
  const flags = Object.entries(next.flags).flatMap(
    ([team, { at, carrier }]) => {
      const old = s.flags[team];
      if (old.carrier === carrier && (same(old.at, at) || old.at === at))
        return [];
      return [[team, carrier ?? at]];
    },
  );
  const supplies = supplyKeys.filter((k) => next[k].length < s[k].length);
  const score = Object.keys(next.score).filter(
    (team) => next.score[team] > s.score[team],
  );
  const { rolls, slips, intercepts } = next.lastEvent;
  const [me, mine] = [s, next].map((state) => courier(state, id));
  return {
    ...(filled(hp) && { hp }),
    ...(filled(shield) && { shield }),
    ...(out.length && { out }),
    ...(filled(moved) && { moved }),
    ...(gear === "Hyper Capacitor" &&
      mine.movesLeft > me.movesLeft && {
        moves: { [id]: mine.movesLeft - me.movesLeft },
      }),
    ...(filled(waiting) && { movesWaiting: waiting }),
    ...(isFullTurn(gear) && { ammo: mine.ammo - me.ammo }),
    ...(gear === "Point Defense" && { pointDefense: mine.guard }),
    ...(filled(rooted) && { rooted }),
    ...(filled(drops) && { drops }),
    ...(crates.length && { crates }),
    ...(flags.length && { flags: Object.fromEntries(flags) }),
    ...(supplies.length && { supplies }),
    ...(score.length && { scores: score[0] }),
    // The damage each of these will take is rolled, from the first number to
    // the second.
    ...(rolls && {
      rolls: Object.fromEntries(
        rolls.map(({ id }) => [id, [1, kitStats[gear].damage]]),
      ),
    }),
    // Point Defense stops it for each of these.
    ...(intercepts && { intercepted: intercepts.map(({ id }) => id) }),
    // These will slip off the tile named here, in a direction still unknown.
    ...(slips && { slips: slips.map(({ id }) => id) }),
  };
}

const names = {
  use: (a) => a.gear,
  use_utility: (a) => a.utility,
  break: (a) => a.gear,
};
export function actionEffects(s, me, targets) {
  const result = {};
  for (const [action, choices] of Object.entries(targets)) {
    if (["wait", "swap", "accept"].includes(action)) continue;
    const gear = names[action]?.(me);
    const row = (result[action] = { ...(gear && { gear }) });
    const results = [];
    for (const at of choices) {
      const next = copyMatch(s);
      next.lastEvent = { seat: me.id, action, target: at };
      const actor = courier(next, me.id);
      interact(next, actor, action, at);
      row.spends ??= price(me, actor, gear);
      // A shell does nothing until it lands. options.area has its pattern.
      if (isShell(gear) && action !== "break") break;
      const changes = outcome(s, next, me.id, at, gear);
      if (filled(changes)) results.push({ at, ...changes });
    }
    if (results.length) row.results = results;
  }
  return result;
}
