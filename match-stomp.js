import { isCoop } from "./modes/scenarios.js";
import { offset } from "./board.js";
import { cardinal } from "./units.js";
import { chassisOf } from "./drives.js";
import { stompDamage } from "./match-kit.js";
import { damage, displace, open } from "./match-world.js";

// Occupied landings share one rule across adjacent Trample, Jetpack and
// ledge drops. A survivor needs a free tile before the attacker can commit.
// A shield stops all three, so a shielded unit is never a landing.
export function stompPlan(s, actor, victim, path = []) {
  if (
    chassisOf(actor.bot)?.special !== "trample" ||
    !victim?.hp ||
    victim.shield ||
    victim.id === actor.id ||
    (isCoop(s.mode) && victim.team)
  )
    return;
  const loss = victim.kind === "courier" ? stompDamage(victim.bot) : victim.hp;
  if (loss >= victim.hp) return { victim, loss: victim.hp };

  // A flight can bend or end vertically. Continue its last horizontal leg,
  // then consider the two sides in a consistent order. Never push through a
  // wall, into a stack, off a ledge or back along the approach.
  const [x, y] = victim.pos;
  const from = path.findLast((p) => p[0] !== x || p[1] !== y) ?? actor.pos;
  const dx = x - from[0],
    dy = y - from[1];
  const candidates =
    dx || dy
      ? [
          [dx, dy],
          [-dy, dx],
          [dy, -dx],
        ]
      : cardinal;
  for (const dir of candidates) {
    const to = offset(victim.pos, dir);
    if (open(s, to)) return { victim, loss, to };
  }
}

export function stomp(s, { victim, loss, to }, roll) {
  damage(s, victim, loss, roll);
  // Trample overcomes anchoring. Preserve normal displacement
  // effects (cargo drops, fire, pickups) before the attacker lands.
  if (to) displace(s, { u: victim, to, fall: false }, roll);
  return ` ${victim.id} lost ${loss} HP${to ? " and was knocked to " + to : " and was disabled"}.`;
}
