// A camera position as plain numbers, shared by Parcel Center and the match
// replay. A lens is [x, y, yaw, elevation, span, height]: the board point it
// looks at, how the camera stands around it, how many tiles fit from top to
// bottom, and how high above the ground the point is. No DOM and no three.js.
const mix = (a, b, u) => a + (b - a) * u;
const smooth = (x) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};

export const mixLens = (a, b, u) => a.map((v, i) => mix(v, b[i], u));

// Where a camera that travels along recorded waypoints should look during a
// step, given how far that step has played.
export function waypointTarget(waypoints, seq, progress, fallback) {
  if (!waypoints?.length) return fallback;
  const i = waypoints.findIndex((w) => w.seq >= seq);
  const at = ({ x, y, z }) => [x, y, z];
  if (i < 0) return at(waypoints.at(-1));
  const cur = waypoints[i],
    prev = waypoints[Math.max(0, i - 1)];
  if (cur.seq === prev.seq) return at(cur);
  return mixLens(at(prev), at(cur), smooth(progress));
}

// A blow shakes the picture sideways and dies out within a quarter second.
// `since` is in seconds from the impact.
export const joltSeconds = 0.28;
export const jolt = (since) =>
  since > 0 && since < joltSeconds
    ? Math.sin(since * 52) * 0.14 * (1 - smooth(since / joltSeconds))
    : 0;

// The two placements of an orthographic camera in the world, whose origin is
// the middle of the board.
export function lensView([x, y, yaw, el, size, height], center) {
  const at = [x - center[0], height, y - center[1]];
  const far = 51;
  return {
    at,
    from: [
      at[0] + far * Math.sin(yaw) * Math.cos(el),
      at[1] + far * Math.sin(el),
      at[2] + far * Math.cos(yaw) * Math.cos(el),
    ],
    size,
  };
}

export function pointCamera(cam, { at, from, size }, aspect) {
  cam.position.set(...from);
  cam.lookAt(...at);
  cam.left = -(cam.right = (size * aspect) / 2);
  cam.bottom = -(cam.top = size / 2);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
}

// Board point to picture plane: tiles to the right and tiles up.
export const onPlane = ([x, y, z = 0], yaw, el) => [
  x * Math.cos(yaw) - y * Math.sin(yaw),
  z * Math.cos(el) - (x * Math.sin(yaw) + y * Math.cos(yaw)) * Math.sin(el),
];
// And back, to the point at a given height.
export function offPlane([right, up], yaw, el, height) {
  const near = (height * Math.cos(el) - up) / Math.sin(el);
  return [
    right * Math.cos(yaw) + near * Math.sin(yaw),
    near * Math.cos(yaw) - right * Math.sin(yaw),
  ];
}

// The lens that puts every point inside the free part of the picture. `safe`
// is what overlays take from each side, as a share of the picture. Points are
// [x, y, height, room], with `room` the space to leave around each of them, or
// one number for its sides and one for above and below.
export function fitLens(points, { yaw, el, least, most = Infinity }, view) {
  const { aspect, safe } = view;
  const plane = points.map((p) => [onPlane(p, yaw, el), p[3] ?? 0.7]);
  const edge = (axis, sign) =>
    sign *
    Math.max(
      ...plane.map(([p, room]) => sign * p[axis] + (room[axis] ?? room)),
    );
  const [left, right] = [edge(0, -1), edge(0, 1)],
    [bottom, top] = [edge(1, -1), edge(1, 1)];
  const wide = 1 - safe.left - safe.right,
    tall = 1 - safe.top - safe.bottom;
  const need = Math.max(
    least,
    (right - left) / (aspect * wide),
    (top - bottom) / tall,
  );
  const span = Math.min(need, most);
  // Too much to fit. Then the first point, the one that matters, goes first.
  const lean = (low, high, half, wanted) =>
    high - low <= 2 * half
      ? (low + high) / 2
      : Math.max(low + half, Math.min(high - half, wanted));
  const [firstX, firstY] = plane[0][0];
  const midX = lean(left, right, (span * aspect * wide) / 2, firstX),
    midY = lean(bottom, top, (span * tall) / 2, firstY);
  const height = points[0][2] ?? 0;
  const [x, y] = offPlane(
    [
      midX - ((safe.left - safe.right) / 2) * span * aspect,
      midY - ((safe.bottom - safe.top) / 2) * span,
    ],
    yaw,
    el,
    height,
  );
  return { lens: [x, y, yaw, el, span, height], need };
}

// Where a point lands in the picture, from 0 to 1 across and down.
export function inPicture(point, lens, aspect) {
  const [, , yaw, el, span] = lens;
  const [x, y] = onPlane([lens[0], lens[1], lens[5]], yaw, el);
  const [px, py] = onPlane(point, yaw, el);
  return [0.5 + (px - x) / (span * aspect), 0.5 - (py - y) / span];
}

// A value pulled to its target like a damped spring: it starts and stops
// softly, never overshoots, and looks the same at any frame rate.
export function pull(state, target, firmness, ms) {
  const t = ms / 1000,
    fade = Math.exp(-firmness * t);
  const off = state.at - target,
    drive = (state.speed + firmness * off) * t;
  state.at = target + (off + drive) * fade;
  state.speed = (state.speed - firmness * drive) * fade;
  return state.at;
}
