import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const lab = (globalThis.lab = { made: [] });
const edges = {
  "look.js": `export const finished = () => null;
    export function createRenderer() {
      const on = [];
      const it = {
        domElement: { addEventListener: (_, fn) => on.push(fn) },
        setScissorTest() {},
        lose: () => on.forEach((fn) => fn()),
      };
      lab.made.push(it);
      return it;
    }`,
  "host-stage.js": `export const hostStage = (role) => ({
      cast: [{
        role,
        model: { root: { getObjectByName: () => ({}) } },
        settle() {}, speak() {}, listen() {},
      }],
    });`,
};
registerHooks({
  load(url, context, next) {
    const source = edges[url.split("/").at(-1)];
    return source === undefined
      ? next(url, context)
      : { format: "module", source, shortCircuit: true };
  },
});
class Observer {
  observe() {}
  disconnect() {}
}
globalThis.IntersectionObserver = globalThis.ResizeObserver = Observer;
globalThis.cancelAnimationFrame = () => {};
globalThis.matchMedia = () => ({
  addEventListener() {},
  removeEventListener() {},
});
const { boothRenderer } = await import("./booth-renderer.js");

test("a WebGL context that is lost twice, or late, leaves the next picture alone", () => {
  let gone = 0;
  const open = () =>
    boothRenderer(
      [{ role: "anchor", canvas: { getContext() {} } }],
      () => gone++,
    );
  open();
  const [first] = lab.made;
  first.lose();
  assert.equal(gone, 1);
  first.lose();
  assert.equal(gone, 1, "once is enough");
  // Another screen gets another picture. The old one has no say over it.
  open();
  assert.equal(lab.made.length, 2);
  first.lose();
  assert.equal(gone, 1);
  open();
  assert.equal(lab.made.length, 2, "it is still the shared one");
  lab.made[1].lose();
  assert.equal(gone, 2);
});
