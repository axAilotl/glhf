// The broadcast camera on the match screen: gives it the board for as long as
// the viewer leaves it alone, tells it which part of the picture is free, and
// offers the way back after the viewer has taken over.
import { Video } from "lucide";
import { openClearance } from "./decks.js";
import { floorOf } from "./board.js";
import { createReplayCamera } from "./replay-camera.js";
import { icon } from "./ui.js";
import "./match-camera.css";

const calm = matchMedia("(prefers-reduced-motion: reduce)");
const level = (p) => floorOf(p) * openClearance;
// Never give up more than this much of the picture to what lies on top of it.
const most = 0.42;
// How often to look at what lies on top, in milliseconds. A line shows up only
// after the frame it belongs to is drawn.
const lookMs = 250;
// A badge keeps its size in pixels however far away its robot is.
const badge = 26;

export function matchCamera(viewport, main) {
  const area = main.querySelector("#mp-board");
  const back = document.createElement("button");
  back.id = "mp-on-air";
  back.hidden = true;
  main.querySelector(".mp-camera").prepend(back);
  let operator = null,
    source = null,
    held = false,
    shown,
    size,
    safe,
    looked = -Infinity;

  // Captions come and go. Keep clear of the space they have taken before, or
  // the picture would bob with every line.
  function measure(width, height, time) {
    looked = time;
    if (size !== width + "x" + height) {
      size = width + "x" + height;
      safe = { left: 0.02, right: 0.02, top: 0.04, bottom: 0.04 };
    }
    const board = area.getBoundingClientRect();
    for (const el of main.querySelectorAll(
      ".mp-camera, #mp-floors, #mp-caption, .booth-host, .replay-pace",
    )) {
      const box = el.getBoundingClientRect();
      if (!box.width) continue;
      const top = (box.bottom - board.top) / height,
        bottom = (board.bottom - box.top) / height;
      const side = top < bottom ? "top" : "bottom";
      const part = Math.min(
        most,
        side === "top" ? top + badge / height : bottom,
      );
      if (part > safe[side] + 0.01) safe = { ...safe, [side]: part };
    }
  }
  const sight = ({ width, height }) => ({
    aspect: width / height,
    height,
    safe,
  });
  const pilot = {
    tick(ms, { width, height, clock }) {
      const time = performance.now();
      if (time - looked > lookMs) measure(width, height, time);
      return operator.tick(ms, {
        time,
        clock,
        sight: sight({ width, height }),
      });
    },
    get free() {
      return safe;
    },
    get moving() {
      return operator.moving;
    },
    get cast() {
      return operator.cast;
    },
    get named() {
      return operator.named;
    },
    // How many tiles high the picture is going to be.
    get span() {
      return operator.shot.goal[4];
    },
  };
  function label() {
    back.hidden = !operator;
    back.title = held ? "Back to broadcast" : "Take over the camera";
    back.innerHTML = icon(Video) + (held ? back.title : "");
    back.setAttribute("aria-label", back.title);
    main.classList.toggle("has-pilot", !!operator);
    main.classList.toggle("on-air", !!operator && !held);
  }
  function show(replay, jump) {
    const width = area.clientWidth,
      height = area.clientHeight;
    if (!width || !height) return;
    const time = performance.now();
    measure(width, height, time);
    const { cue, again } = replay;
    operator.direct(replay.index, again ? { ...cue, slow: cue.replay } : cue, {
      time,
      jump,
      again,
      sight: sight({ width, height }),
    });
    if (replay.playing && !replay.index)
      operator.roll(replay.cue.ms / replay.speed);
    shown = replay.index;
  }
  // The next frame of a replay is up. Without a plan nobody flies the camera.
  function direct(replay) {
    source = replay;
    if (!replay?.cue) {
      if (operator) {
        operator = null;
        held = false;
        viewport.setPilot(null);
        label();
      }
      return;
    }
    if (!operator) {
      operator = createReplayCamera(replay.frames, {
        level,
        calm: calm.matches,
      });
      label();
    }
    if (held) return;
    show(
      replay,
      shown === undefined || (!replay.animated && replay.index !== shown),
    );
    viewport.setPilot(pilot);
  }
  function release() {
    if (!operator || held) return;
    held = true;
    viewport.setPilot(null);
    label();
  }
  back.onclick = () => {
    if (!held) return release();
    held = false;
    show(source, true);
    viewport.setPilot(pilot);
    label();
  };
  return { direct, release };
}
