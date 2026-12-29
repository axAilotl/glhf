import { Vector3 } from "three";
import { floorOf } from "./board.js";
import { level, onDeck } from "./deck-fade.js";

export function floorKey(event) {
  if (!["0", "1", "2"].includes(event.key)) return false;
  const button = document.querySelector(
    `[data-floor-view][aria-keyshortcuts="${event.key}"], [data-deck][aria-keyshortcuts="${event.key}"]`,
  );
  if (!button) return false;
  event.preventDefault();
  button.click();
  return true;
}

// Screen-space labels keep the grid readable as the camera rotates. Use
// the two near edges, and thin the ticks when a large board is zoomed out.
export function boardGuide(element, width, height) {
  const root = document.createElement("div");
  root.className = "board-guide";
  root.setAttribute("aria-hidden", "true");
  element.append(root);
  const midX = (width - 1) / 2,
    midY = (height - 1) / 2;
  const axes = [width, height].map((n, axis) =>
    Array.from({ length: n }, (_, i) => {
      const tick = document.createElement("span");
      tick.textContent = (axis ? "Y" : "X") + i;
      root.append(tick);
      return tick;
    }),
  );
  const vec = new Vector3();
  let marks = [],
    last,
    hover,
    shown = [];
  function targets(points) {
    for (const { node } of marks) node.remove();
    marks = points.map((p) => {
      const node = document.createElement("i");
      node.dataset.boardTarget = String(p);
      root.append(node);
      return { node, p };
    });
    last = null;
  }
  function highlight(p) {
    for (const [axis, ticks] of axes.entries()) {
      ticks[hover?.[axis]]?.classList.remove("lit");
      ticks[p?.[axis]]?.classList.add("lit");
    }
    hover = p;
  }
  function draw(cam, w, h, deck, home) {
    const z = typeof deck === "number" ? deck : floorOf(home);
    const key = [w, h, z, deck, cam.top, ...cam.matrixWorld.elements].join(",");
    if (key === last) return;
    last = key;
    const point = (x, y, rise) => {
      vec.set(x - midX, rise, y - midY).project(cam);
      return [((vec.x + 1) * w) / 2, ((1 - vec.y) * h) / 2];
    };
    const place = (node, [left, top]) => {
      node.style.transform = `translate(${Math.round(left)}px,${Math.round(top)}px) translate(-50%,-50%)`;
    };
    shown = [];
    cam.getWorldDirection(vec);
    const edgeX = vec.x > 0 ? -1.13 : width + 0.13;
    const edgeY = vec.z > 0 ? -1.13 : height + 0.13;
    for (const [axis, ticks] of axes.entries()) {
      const project = (i) =>
        point(axis ? edgeX : i, axis ? i : edgeY, level([0, 0, z]) - 0.15);
      const [x, y] = project(0),
        [u, v] = project(1);
      const every = Math.ceil(
        1 / Math.max(Math.abs(u - x) / 27, Math.abs(v - y) / 16),
      );
      for (const [i, tick] of ticks.entries()) {
        const [left, top] = project(i);
        tick.hidden =
          i % every !== 0 ||
          left < 12 ||
          top < 8 ||
          left > w - 12 ||
          top > h - 8;
        if (tick.hidden) continue;
        place(tick, [left, top]);
        shown.push({
          ...{ left: left - 12, right: left + 12 },
          ...{ top: top - 7, bottom: top + 7 },
        });
      }
    }
    for (const mark of marks) {
      const { node, p } = mark;
      node.hidden = !onDeck(deck, p);
      if (node.hidden) continue;
      mark.xy = point(p[0], p[1], level(p) + 0.04);
      place(node, mark.xy);
    }
  }
  // A nearby model can overlap the marker on the next square. Tapping
  // the dot itself always picks that target, even through a gap on L1.
  function pick(event) {
    let nearest,
      distance = 8;
    for (const { node, p, xy } of marks) {
      if (node.hidden || !xy) continue;
      const d = Math.hypot(xy[0] - event.offsetX, xy[1] - event.offsetY);
      if (d < distance) {
        distance = d;
        nearest = p;
      }
    }
    return nearest;
  }
  // Where the numbers are, for labels that go around them.
  const ticks = () => shown;
  return { root, draw, targets, highlight, pick, ticks };
}
