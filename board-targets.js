import { floorOf, has, offset, same } from "./board.js";
import { isDirected } from "./match-area.js";

// Only called for a legal push. The first unit moves one square in the
// direction of the throw, which can send it through the upper deck.
export function pushLabel(board, from, hit) {
  if (floorOf(hit)) {
    const d = [Math.sign(hit[0] - from[0]), Math.sign(hit[1] - from[1])];
    if (has(board.voids, offset(hit, d))) return "Push over edge to L0";
  }
  return "Push";
}

// A marker identifies both the square the player can click and the exact
// command it sends. Some weapons aim through a unit or fire from the courier.
export function boardTargets(actor, { targets, area }, units, aim) {
  const choices = [];
  const add = (action, at, target = at) => {
    if (!choices.some((choice) => same(choice.at, at)))
      choices.push({ action, at, target });
  };
  if (aim && aim !== "gear" && aim !== "use") {
    for (const p of targets[aim] ?? []) add(aim, p);
    return choices;
  }

  const atUnit = (p) => units.some((u) => same(u.pos, p));
  // With the forklift selected, a safe set-down wins on an adjacent empty
  // square. Throw explicitly to toss a passenger to that square instead.
  const use = targets.use ?? [];
  for (const p of use)
    if (!same(p, actor.pos) && (aim || atUnit(p))) add("use", p);
  if (isDirected(actor.gear) && area) {
    for (const line of Object.values(area))
      if (has(use, line[0]))
        for (const p of line) if (atUnit(p)) add("use", p, line[0]);
  } else if (Array.isArray(area) && has(use, actor.pos)) {
    for (const u of units)
      if (
        u.hp &&
        u.team !== actor.team &&
        u.kind !== "worker" &&
        has(area, u.pos)
      )
        add("use", u.pos, actor.pos);
  }
  if (aim === "use") return choices;
  if (actor.gear === "Forklift")
    for (const p of targets.throw ?? []) if (aim || atUnit(p)) add("throw", p);
  for (const p of targets.break ?? []) add("break", p);
  if (!aim)
    for (const action of ["help", "follow", "restart"])
      for (const p of targets[action] ?? []) add(action, p);
  return choices;
}
