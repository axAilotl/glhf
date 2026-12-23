// One small WebGL picture shared by both hosts, copied to a canvas in each
// corner. It outlives the match screen, because a highlight show opens a new
// screen for every clip and browsers allow only a few contexts at a time.
import { hostStage } from "./host-stage.js";
import { createRenderer, finished } from "./look.js";

const still = matchMedia("(prefers-reduced-motion: reduce)");
// Milliseconds per picture, while someone is performing and otherwise.
const lively = 1000 / 30,
  resting = 1000 / 12;
const largest = 320;

let shared;
function open(roles) {
  if (shared) return shared;
  const renderer = createRenderer({ shadows: false });
  const own = {
    renderer,
    stages: roles.map((role) => {
      const stage = hostStage(role);
      // Up this close the name strap stands in for the desk.
      const { root } = stage.cast[0].model;
      for (const name of ["desk", "base", "legL", "legR"])
        root.getObjectByName(name).visible = false;
      return stage;
    }),
    lost: null,
  };
  renderer.setScissorTest(true);
  renderer.domElement.addEventListener("webglcontextlost", () => {
    // The event can come twice, or late, when another picture is already up.
    if (shared !== own) return;
    shared = null;
    own.lost?.();
  });
  return (shared = own);
}

// `views` pairs each role with the canvas it appears on. `unavailable` is told
// when there is no WebGL to draw with, now or later.
export function boothRenderer(views, unavailable) {
  let set;
  try {
    set = open(views.map((v) => v.role));
  } catch {
    unavailable();
    return;
  }
  const { renderer, stages } = set;
  const cast = stages.map((stage, i) => ({
    stage,
    host: stage.cast[0],
    canvas: views[i].canvas,
    paper: views[i].canvas.getContext("2d"),
  }));
  let shown = false,
    onScreen = false,
    hold = false,
    frame,
    later,
    drawn = 0,
    last = 0,
    strained = 0,
    slow = false,
    side = 0;
  const calm = () => still.matches || slow;

  function draw(now = performance.now()) {
    if (!side) return;
    drawn = now;
    if (renderer.domElement.width !== side * 2)
      renderer.setSize(side * 2, side, false);
    for (const [i, { stage, host }] of cast.entries()) {
      host.pose(now, { calm: calm(), hold });
      stage.frame("corner", 1);
      renderer.setViewport(i * side, 0, side, side);
      renderer.setScissor(i * side, 0, side, side);
      renderer.render(stage.scene, stage.cam);
    }
    const picture = finished(renderer);
    for (const [i, { canvas, paper }] of cast.entries()) {
      if (canvas.width !== side) canvas.width = canvas.height = side;
      paper.clearRect(0, 0, side, side);
      paper.drawImage(picture, i * side, 0, side, side, 0, 0, side, side);
    }
  }
  function loop(now) {
    frame = requestAnimationFrame(loop);
    // The board sets the pace. Where it struggles, the hosts sit still.
    const gap = now - last;
    last = now;
    strained = gap > 120 && gap < 1000 ? strained + 1 : 0;
    if (strained > 5) {
      slow = true;
      return sync();
    }
    const busy = cast.some(({ host }) => host.busy(now));
    if (now - drawn >= (busy ? lively : resting) - 4) draw(now);
  }
  // Run only while there is something to see.
  function sync() {
    cancelAnimationFrame(frame);
    clearTimeout(later);
    if (!shown || !onScreen) return;
    draw();
    if (!calm()) {
      last = performance.now();
      frame = requestAnimationFrame(loop);
      // Expressions wear off without a clock running.
    } else if (!hold) later = setTimeout(draw, 9000);
  }
  const cued = () => {
    if (calm()) sync();
  };
  const sight = new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    sync();
  });
  sight.observe(views[0].canvas);
  const size = new ResizeObserver(() => {
    const css = views[0].canvas.clientWidth;
    side = Math.min(largest, Math.round(css * Math.min(devicePixelRatio, 2)));
    sync();
  });
  size.observe(views[0].canvas);
  still.addEventListener("change", sync);
  const lost = () => {
    destroy();
    unavailable();
  };
  set.lost = lost;
  function destroy() {
    shown = false;
    sync();
    sight.disconnect();
    size.disconnect();
    still.removeEventListener("change", sync);
    // The next screen may have taken the picture over already.
    if (set.lost === lost) set.lost = null;
  }
  const each = (fn) => {
    for (const { host } of cast) fn(host);
  };
  each((host) => {
    host.settle();
    host.speak();
    host.listen(false);
  });
  return {
    show(on) {
      if (shown === on) return;
      shown = on;
      sync();
    },
    // A paused frame keeps its expressions.
    hold(on) {
      if (hold === on) return;
      hold = on;
      cued();
    },
    react(cue, rate) {
      const now = performance.now();
      each((host) => host.react(cue[host.role], now, rate));
      cued();
    },
    settle(cue) {
      each((host) => host.settle(cue?.[host.role], performance.now()));
      if (shown) sync();
    },
    speak(role, level) {
      each((host) => {
        host.speak(host.role === role ? level : null);
        host.listen(!!role && host.role !== role);
      });
      cued();
    },
    destroy,
  };
}
