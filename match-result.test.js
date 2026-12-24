import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  load(url, context, next) {
    const source = url.endsWith(".css")
      ? ""
      : url.endsWith("/ui.js") &&
        `export const icon = () => "", safe = (x) => String(x ?? "");`;
    return source === false || url.includes("node_modules")
      ? next(url, context)
      : { format: "module", source, shortCircuit: true };
  },
});
globalThis.document = {
  body: { append() {} },
  createElement: () => ({
    ...{ open: false, dataset: {}, setAttribute() {}, remove() {} },
    querySelector: () => ({ focus() {} }),
    showModal() {
      this.open = true;
    },
    close() {
      this.open = false;
    },
  }),
};
const { createResults } = await import("./match-result.js");

const seat = (id) => ({ id, team: id[0], name: id, bot: "Otto" });
const ended = {
  ...{ phase: "ended", mode: "hill", winner: "A", round: 17 },
  score: { A: 3, B: 1 },
  seats: [seat("A1"), seat("B1")],
};
const settle = (results, replay, s = ended) => {
  results.settled(s, { replay });
  return results.open;
};

test("the result covers the board only once the last play is over", () => {
  const results = createResults();
  assert.ok(!settle(results, undefined, { ...ended, phase: "playing" }));
  // Still on its way, stopped there by hand, and part of a highlight.
  assert.ok(!settle(results, { playing: true, finished: false }));
  assert.ok(!settle(results, { playing: false, finished: false }));
  assert.ok(!settle(results, { finished: true, clip: { start: 1, end: 9 } }));
  assert.ok(settle(results, { finished: true }));
});

test("a result that was closed stays closed until the match runs again", () => {
  const results = createResults();
  assert.ok(settle(results));
  results.destroy();
  assert.ok(!settle(results));
  assert.ok(!settle(results, undefined, { ...ended, phase: "playing" }));
  assert.ok(settle(results));
});
