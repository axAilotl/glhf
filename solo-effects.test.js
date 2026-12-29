import test from "node:test";
import assert from "node:assert/strict";
import { soloUtilities, soloWeapons as weapons } from "./catalog.js";
import { LAYERS } from "./board.js";
import { seed } from "./patrol.js";
import { startRun, makeEvent, playEvent } from "./run.js";
import { appendCapture, frames, newCapture, normalizeTape } from "./tape.js";
import { coatFrames, coatSolo, slimed } from "./slime-coat.js";
import { soloGear } from "./solo-effects.js";

function run(visitor, config, plays) {
  let s = startRun({
    ...Object.fromEntries(LAYERS.map((k) => [k, []])),
    theme: "warehouse",
    layout: "Custom",
    floors: 2,
    ramps: [[10, 9]],
    liveAI: false,
    start: [3, 5],
    packageAt: [0, 0],
    dock: [14, 0],
    bot: "Tread",
    weapon: "Slime",
    utility: "Forklift",
    ...config,
  });
  s.visitors = [visitor];
  s = seed(s);
  const tape = newCapture(s),
    live = [s];
  for (const [action, target] of plays) {
    const args = { action, ...(target ? { target } : {}) };
    const top = (sides) => sides;
    s = playEvent(s, makeEvent(s, "play", args, "Human"), undefined, top);
    assert.equal(s.error ?? null, null);
    appendCapture(tape, s);
    live.push(s);
  }
  const taped = normalizeTape(JSON.parse(JSON.stringify(tape)));
  const see = (list) => {
    const coated = coatFrames(list, coatSolo);
    return coated.map((f, i) => ({
      coat: f.coat,
      effects: i ? soloGear(coated[i - 1], f) : [],
      goo: f.patrol.map((u) => slimed(f, u)),
    }));
  };
  const seen = see(live);
  // The saved capture must explain itself as well as the live run did.
  assert.deepEqual(see([...frames(taped)]), seen);
  return seen;
}
const kinds = (f) => f.effects.map((e) => e.kind);

test("solo slime covers its picketer until it wears off, live and in a capture", () => {
  const seen = run([6, 5], { gear: "Slime" }, [
    ["use", [6, 5]],
    ["wait"],
    ["wait"],
    ["wait"],
  ]);
  const shot = seen.findIndex((f) => kinds(f).includes("Slime"));
  assert.equal(shot, 1);
  assert.deepEqual(seen[shot].goo, [true]);
  const end = seen.findIndex((f) => kinds(f).includes("dissolve"));
  assert.ok(end > shot);
  seen.forEach((f, i) =>
    assert.deepEqual(f.goo, [i >= shot && i < end], "frame " + i),
  );
  assert.equal(seen.filter((f) => kinds(f).includes("dissolve")).length, 1);
});

test("a solo picketer distracted by a question or a shove is never slimed", () => {
  for (const action of ["ask", "shove"]) {
    const seen = run([4, 5], { gear: "Slime" }, [
      [action, [4, 5]],
      ["wait"],
      ["wait"],
    ]);
    assert.ok(kinds(seen[1]).includes(action), action);
    assert.ok(seen.every((f) => !f.goo[0] && !kinds(f).includes("dissolve")));
  }
});

test("every solo weapon and utility gives its own effect", () => {
  const aims = {
    Bubble: [3, 5],
    Portal: [3, 7],
    Jetpack: [3, 7],
    Grapple: [3, 3, 1],
    Double: [3, 6],
    Magnet: [3, 7],
    "Hyper Capacitor": [3, 5],
    Nanoassembler: [3, 5],
  };
  const first = {
    Double: [["north"]],
    // The picketer has to stay put until round 2.
    Gauss: [["ask", [4, 5]], ["wait"]],
    // There has to be something to refill.
    Nanoassembler: [["swap"], ["use", [4, 5]], ["wait"], ["swap"]],
  };
  for (const gear of [...weapons, ...soloUtilities]) {
    const kit = weapons.includes(gear) ? { weapon: gear } : { utility: gear };
    const seen = run(
      [4, 5],
      {
        ...kit,
        gear,
        ...(gear === "Magnet" ? { packageAt: [3, 7] } : {}),
        ...(gear === "Grapple" ? { voids: [[3, 4, 1]] } : {}),
      },
      [...(first[gear] ?? []), ["use", aims[gear] ?? [4, 5]]],
    );
    const effect = seen.at(-1).effects.find((e) => e.kind === gear);
    assert.ok(effect, gear + " " + kinds(seen.at(-1)));
    if (weapons.includes(gear) && gear !== "Mortar")
      assert.equal(effect.hits[0]?.id, "P0", gear);
  }
});
