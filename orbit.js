import { WIDTH, HEIGHT } from "./board.js";
import { clearance } from "./decks.js";

const initial = Math.PI / 4;
const elevation = Math.PI * 0.228;
const tau = Math.PI * 2;
const clamp = (x, bound) => Math.max(-bound, Math.min(bound, x));

// Fit the projected board rather than its longest diagonal. Centre the visible
// area on the courier as you zoom in, with a separate offset for manual pans.
export function boardOrbit(
  canvas,
  {
    refresh,
    inspect,
    active,
    spinPreview,
    // Called before a drag, pinch or wheel moves the view.
    grabbed = () => {},
    width: cols = WIDTH,
    height: rows = HEIGHT,
    maxZoom = 3.25,
  },
) {
  let yaw = initial,
    tilt = elevation,
    // A lens taken over from someone else, until the next frame fits it in.
    taken = null,
    limit = maxZoom,
    scale = 1,
    panX = 0,
    panY = 0,
    unitsPerPx = 0;
  const fingers = new Map();
  let dragged = false;

  // `above` makes room for a second floor over the first, and `playerY` says
  // how far up it to look. The lowest `below` pixels show what is around the
  // board, and the board is fitted into the rest.
  function frame(
    width,
    full,
    playerX,
    playerZ,
    { deck = 0, above = 0, playerY = above / 2, below = 0 } = {},
  ) {
    const height = full - below;
    if (taken) [, , yaw, tilt] = taken;
    const s = Math.sin(yaw),
      c = Math.cos(yaw),
      sinE = Math.sin(tilt),
      cosE = Math.cos(tilt);
    const span = cols * Math.abs(c) + rows * Math.abs(s) + 0.65;
    const depth = cols * Math.abs(s) + rows * Math.abs(c);
    // Headroom for the health bars and the underside of perimeter tiles.
    const extra = above || (deck ? clearance - 0.24 : 0);
    const center = 0.74 + (above ? extra : -extra) * 0.5;
    const rise = depth * sinE + (2.55 + extra) * cosE + 0.3;
    const whole = Math.max(rise, (span * height) / width);
    if (taken) {
      scale = Math.max(1, whole / taken[4]);
      limit = Math.max(maxZoom, scale);
    }
    const size = whole / scale;
    unitsPerPx = size / height;
    const dx = Math.max(0, (span - (size * width) / height) / 2);
    const dy = Math.max(0, (rise - size) / 2);
    const x = clamp(playerX * c - playerZ * s, dx);
    const y = clamp(
      (playerX * s + playerZ * c) * sinE - (playerY - above / 2) * cosE,
      dy,
    );
    if (taken) {
      // The same spot in the picture, at the height this view looks at.
      const slide = ((center - taken[5]) * cosE) / sinE;
      const [tx, tz] = [taken[0] + slide * s, taken[1] + slide * c];
      panX = tx * c - tz * s - x;
      panY = (tx * s + tz * c) * sinE - y;
      taken = null;
    }
    panX = clamp(x + panX, dx) - x;
    panY = clamp(y + panY, dy) - y;
    const middle = y + panY + (below / 2) * unitsPerPx;
    const cx = (x + panX) * c + (middle * s) / sinE;
    const cz = -(x + panX) * s + (middle * c) / sinE;
    return {
      size: full * unitsPerPx,
      at: [cx, center, cz],
      from: [cx + 28 * s * cosE, center + 28 * sinE, cz + 28 * c * cosE],
    };
  }

  function reset() {
    yaw = initial;
    tilt = elevation;
    limit = maxZoom;
    scale = 1;
    panX = panY = 0;
    document.documentElement.style.setProperty("--orbit", "0deg");
  }
  function rotate(angle) {
    if (!angle) reset();
    else {
      yaw = (yaw + angle) % tau;
      document.documentElement.style.setProperty(
        "--orbit",
        ((yaw - initial) * 180) / Math.PI + "deg",
      );
    }
    refresh();
  }
  function zoom(factor) {
    scale = factor ? Math.min(limit, Math.max(1, scale * factor)) : 1;
    if (scale === 1) panX = panY = 0;
    refresh();
  }
  function focus(factor = 2) {
    scale = Math.max(scale, factor);
    panX = panY = 0;
    refresh();
  }
  // Carry on from a lens, given from the middle of the board.
  function adopt([x, y, ...rest], [midX, midY]) {
    taken = [x - midX, y - midY, ...rest];
  }
  function pan(dx, dy) {
    panX -= dx * unitsPerPx;
    panY -= dy * unitsPerPx;
  }

  canvas.oncontextmenu = (e) => {
    if (active()) e.preventDefault();
  };
  canvas.onwheel = (e) => {
    if (!active() || !e.deltaY) return;
    grabbed();
    if (scale === 1 && e.deltaY > 0) return;
    e.preventDefault();
    zoom(Math.exp(-clamp(e.deltaY * (e.deltaMode === 1 ? 16 : 1), 160) / 520));
  };
  canvas.onpointerdown = (e) => {
    if (fingers.size >= 2 || ![0, 2].includes(e.button)) return;
    if (!fingers.size) dragged = false;
    if (fingers.size || e.button === 2 || e.shiftKey) dragged = true;
    fingers.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      pan: e.button === 2 || e.shiftKey,
    });
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    const p = fingers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x,
      dy = e.clientY - p.y;
    if (!dragged && Math.hypot(dx, dy) < 5) return;
    grabbed();
    dragged = true;
    if (!active()) spinPreview(dx * 0.013);
    else if (fingers.size === 2) {
      const other = [...fingers.values()].find((f) => f !== p);
      const distance = (x, y) =>
        Math.max(12, Math.hypot(x - other.x, y - other.y));
      pan(dx / 2, dy / 2);
      zoom(distance(e.clientX, e.clientY) / distance(p.x, p.y));
    } else if (p.pan || e.shiftKey) {
      pan(dx, dy);
      refresh();
    } else if (dx) rotate((-dx * tau) / Math.max(450, canvas.clientWidth));
    p.x = e.clientX;
    p.y = e.clientY;
  };
  canvas.onpointerup = (e) => {
    const p = fingers.get(e.pointerId);
    fingers.delete(e.pointerId);
    if (
      p &&
      active() &&
      !dragged &&
      Math.hypot(p.x - e.clientX, p.y - e.clientY) < 5
    )
      inspect(e);
  };
  canvas.onlostpointercapture = canvas.onpointercancel = (e) =>
    fingers.delete(e.pointerId);
  return { frame, rotate, zoom, reset, focus, adopt };
}
