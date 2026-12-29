import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import {
  armors,
  buildProblem,
  chassisOf,
  chassisSizes,
  customBots,
  motions,
} from "./drives.js";

registerHooks({
  load: (url, context, next) =>
    url.endsWith(".css")
      ? { format: "module", source: "", shortCircuit: true }
      : next(url, context),
});
const { buildText, motionTraits, partOptions } =
  await import("./bot-builder.js");

test("each option of a legal build says whether it can join the rest", () => {
  const parts = { motion: motions, size: chassisSizes, armor: armors };
  for (const bot of customBots) {
    const { motion, size, armor } = chassisOf(bot);
    const build = { motion, size, armor };
    for (const [part, ids] of Object.entries(parts)) {
      const options = partOptions(build, part);
      assert.deepEqual(
        options.map((o) => o.id),
        Object.keys(ids),
      );
      const chosen = options.filter((o) => o.chosen);
      assert.equal(chosen.length, 1);
      assert.equal(chosen[0].id, build[part]);
      assert.equal(chosen[0].problem, null);
      for (const { id, problem } of options)
        assert.equal(problem, buildProblem({ ...build, [part]: id }));
    }
  }
});

test("a refused build names its reason beside the part that causes it", () => {
  const build = { motion: "spider", size: "medium", armor: "heavy" };
  const at = (part, id) =>
    partOptions(build, part).find((option) => option.id === id).problem;
  assert.match(at("motion", "spider"), /cannot take heavy armor/);
  assert.equal(at("motion", "wheels"), null);
  assert.equal(at("armor", "none"), null);
});

test("a build reads as its parts, and a stock chassis as its name", () => {
  assert.equal(
    buildText("Custom:heavy-biped:medium:none"),
    "Heavy biped, medium, no armor",
  );
  assert.equal(buildText("Dusty"), "Dusty");
});

test("traits follow what the motion does", () => {
  for (const [id, motion] of Object.entries(motions)) {
    const traits = motionTraits(motion).join(". ");
    assert.equal(/Leaps/.test(traits), motion.special === "leap", id);
    assert.equal(/Ignores belts/.test(traits), !motion.travel.belts, id);
    for (const climb of motion.travel.climbs) assert.ok(traits.includes(climb));
  }
});
