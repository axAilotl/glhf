// The sounds of a play and the faces of the hosts run on the clock of the
// picture, slow motion included. Only the sound card and the drawing are stood
// in for.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { moments } from "./fixtures/moments.js";

const lab = (globalThis.lab = { sounds: [], reactions: [], now: 0 });
const edges = {
  "mixer.js": `export const sound = (...args) => lab.sounds.push(args);`,
  "booth-renderer.js": `export const boothRenderer = () => ({
    show() {}, hold() {}, settle() {}, speak() {}, destroy() {},
    react: () => lab.reactions.push(lab.now),
  });`,
};
registerHooks({
  load(url, context, next) {
    const source = url.endsWith(".css") ? "" : edges[url.split("/").at(-1)];
    return source === undefined || url.includes("node_modules")
      ? next(url, context)
      : { format: "module", source, shortCircuit: true };
  },
});
const element = () => ({
  ...{ classList: { toggle() {} }, setAttribute() {}, after() {}, append() {} },
  querySelector: element,
});
globalThis.document = { createElement: element, querySelector: element };

const { reactionTo } = await import("./booth-reactions.js");
const { landing } = await import("./landing.js");
const { matchEffects } = await import("./match-sound.js");
const { onScreen } = await import("./match-pace.js");
const { boothOverlay } = await import("./booth-overlay.js");

const [before, after] = moments["knock-out and point"];
const { at } = landing(before, after);
const slow = { from: at - 300, to: at + 200, rate: 0.35 };
const close = (a, b) => Math.abs(a - b) < 2;

test("a blow in slow motion lands together with its sound", () => {
  const heard = (tempo, slowed) => {
    lab.sounds = [];
    matchEffects(before, after, 0, tempo, slowed);
    return lab.sounds.map((s) => s.at(-1) * 1000);
  };
  const full = heard(1);
  assert.ok(
    full.some((ms) => ms > slow.from),
    "one sound comes with the blow",
  );
  for (const tempo of [1, 2]) {
    const delayed = heard(tempo, slow);
    assert.equal(delayed.length, full.length);
    for (const [i, ms] of delayed.entries())
      assert.ok(close(ms, onScreen(full[i], slow) / tempo), `sound ${i}`);
  }
});

test("the hosts react when the play lands on the screen, not before", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const react = (tempo, slowed) => {
    const booth = boothOverlay();
    lab.reactions = [];
    const replay = { tempo, slow: slowed, playing: true, animated: true };
    booth.frame(before, replay);
    booth.stepped(before, after);
    for (lab.now = 0; lab.now < 6000 && !lab.reactions.length; lab.now += 1)
      mock.timers.tick(1);
    return lab.reactions[0];
  };
  const { at: cue } = reactionTo(before, after);
  assert.ok(close(react(1), cue));
  assert.ok(close(react(1, slow), onScreen(cue, slow)));
  assert.ok(close(react(2, slow), onScreen(cue, slow) / 2));
  assert.ok(onScreen(cue, slow) > cue + 400);
  mock.timers.reset();
});
