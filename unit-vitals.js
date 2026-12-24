// Draws the states match-vitals.js finds for one unit, each built once and
// shown in its turn. `show(clock)` poses them for any moment of a play.
import { distress, distressLevel } from "./distress.js";
import { bubbleShell } from "./gadget-models.js";
import { group } from "./models.js";
import { healthBar } from "./pieces.js";
import { stateAt } from "./match-vitals.js";

const condition = [0x2fd673, 0xffb52e, 0xff4530];
// How long the health a hit took stays white before it goes dark.
const flashMs = 320;

// Resting on one state is the usual case, on every frame that is not a play.
const turns = (parts) => (clock) => {
  const now = stateAt(parts, clock);
  for (const { node } of parts) if (node) node.visible = node === now.node;
  return now;
};

// Fill a unit's health bar with one row of pips per state. `bar` is what the
// viewport turns to the camera, so it holds them all.
export function barStates(bar, states, max, color) {
  const parts = [];
  let last = 0;
  for (const { at, hp } of states) {
    if (parts.length && hp === last) continue;
    const row = (from, lost = 0) =>
      parts.push({
        at: from,
        node: hp || lost ? healthBar(bar, 0, hp, max, color(hp), lost) : null,
      });
    if (hp < last) row(at, last - hp);
    row(hp < last ? at + flashMs : at);
    last = hp;
  }
  return turns(parts);
}

// A courier wears its trouble as smoke, a coloured bar and a shield.
export function courierVitals(rig, a, states, height) {
  const level = (hp) => distressLevel({ hp, maxHP: a.maxHP });
  const bar = group(rig, 0, height, 0),
    bubble = group(rig);
  const showBar = barStates(bar, states, a.maxHP, (hp) => condition[level(hp)]);
  // Keep the pips in front of any smoke.
  for (const row of bar.children)
    for (const pip of row.children) pip.position.z += 0.7;
  const plumes = states.map(({ at, hp }) => {
    if (!level(hp)) return { at, node: null };
    const node = group(rig);
    return { at, node, pose: distress(node, level(hp)) };
  });
  const showPlume = turns(plumes);
  const showShield = turns(
    states.map(({ at, shield, shieldHP }) => ({
      at,
      node: shield ? bubbleShell(bubble, shieldHP ?? undefined) : null,
    })),
  );
  let plume;
  function show(clock) {
    showBar(clock);
    showShield(clock);
    plume = showPlume(clock);
  }
  show(Infinity);
  return { bar, bubble, show, fume: (ms) => plume.pose?.(ms) };
}
