// Who and what belongs in a shot, and the lens that shows it. Reads only the
// recorded frames, so every shot of a tape can be checked without a browser.
import { distance, floorOf, has, same } from "./board.js";
import { fitLens } from "./camera-lens.js";
import { pieces } from "./frame-facts.js";
import { hurt } from "./landing.js";
import { matchGear } from "./match-effects.js";
import { openZones } from "./modes/rumble.js";
import { isRumble } from "./modes/scenarios.js";
import { presence } from "./modes/zones.js";
import { growAt, lettersOf } from "./moment-effects.js";
import { gained } from "./side-facts.js";

// The view a match opens on, and the one "Reset camera" returns to.
const usual = Math.PI / 4;
const turnBack = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const within = (x, limit) => Math.max(-limit, Math.min(limit, x));

// Team A plays from the left and team B from the right, on every map and in
// every shot. `level` is the camera standing square to that line. The home
// angle is the usual isometric one, turned only as far as the line asks for.
// A rumble starts all around the floor and has no such line.
export function teamAxis(frame) {
  if (isRumble(frame.mode)) return { home: usual, level: null };
  const middle = (team) => {
    const at = frame.seats.filter((a) => a.team === team && a.pos);
    return [0, 1].map((k) => at.reduce((n, a) => n + a.pos[k], 0) / at.length);
  };
  const [a, b] = [middle("A"), middle("B")];
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  if (!(Math.hypot(dx, dy) > 3)) return { home: usual, level: null };
  const level = Math.atan2(-dy, dx);
  return { level, home: level + within(turnBack(usual - level), 0.62) };
}
// The furthest a shot may swing from square-on. Past a quarter turn the teams
// would change sides; this stops well short of it.
export const swing = 1.12;

const find = (s, id) => pieces(s).find((u) => u.id === id);

// Everyone a play involves: who acts, and whoever is hit, pushed or aimed at.
export function castOf(before, after) {
  const e = after.lastEvent;
  const aimed = e.target && pieces(before).find((u) => same(u.pos, e.target));
  return {
    actor: e.seat,
    others: [
      ...new Set([
        ...(e.disabled ?? []),
        ...(e.closed ?? []),
        ...hurt(before, after).filter((id) => find(before, id).pos),
        ...[...(e.slides ?? []), ...(e.slips ?? [])].map((g) => g.id),
        ...(aimed ? [aimed.id] : []),
      ]),
    ].filter((id) => id !== e.seat),
    tile: e.target ?? null,
  };
}

// Robots stand about 1.3 tiles tall with a badge on top. Frame them by the
// chest, with room for both. A mark is a tile the shot has to hold, and `spot`
// is what fitLens needs to know about it.
const chest = 0.75;
export const mark = (tile, level, room = 1.05, height = chest) => ({
  tile,
  spot: [tile[0], tile[1], level(tile) + height, room],
});

// The letters of a step, as marks above their tiles. They keep a size in pixels,
// so how much room they need depends on the shot: `at` gives the spot for a
// picture `span` tiles and `height` pixels high. The spot leaves this share of
// the picture more, for the way it moves in when a play lands.
const spare = 0.036;
// Points can be paid on the far side of the board. Only letters over the shown
// tiles themselves belong in the picture.
function letterMarks(before, after, level, shown) {
  const near = lettersOf(matchGear(before, after)).filter(({ at }) =>
    shown.some((m) => distance(m.tile, at) <= 1),
  );
  return near.map((word) => {
    const { at: tile } = word;
    const at = (span, height) => {
      const grow = growAt(height / span);
      return [
        tile[0],
        tile[1],
        level(tile) + word.height(grow),
        word.room(grow).map((n) => n + spare * span),
      ];
    };
    return { tile, at };
  });
}

// The fixed marks of a play: where each piece stands before it and where it
// ends up. A robot sent back to its pad is framed where it went down.
export function playMarks(before, after, level) {
  const { actor, others, tile } = castOf(before, after);
  const marks = [];
  const add = (p) =>
    p && !marks.some((m) => same(m.tile, p)) && marks.push(mark(p, level));
  const { to: reached, disabled = [], closed = [] } = after.lastEvent;
  const from = find(before, actor)?.pos,
    to =
      ([...disabled, ...closed].includes(actor)
        ? null
        : find(after, actor)?.pos) ?? reached;
  // The first mark is the one that stays in view if they can't all fit.
  add(to ?? from);
  add(from);
  for (const id of others) {
    const was = find(before, id)?.pos,
      now = find(after, id)?.pos;
    add(was);
    if (was && now && distance(was, now) <= 5) add(now);
  }
  add(tile);
  return [...marks, ...letterMarks(before, after, level, marks)];
}

// Everybody still standing, with the place they are playing for.
export function fieldMarks(frame, first, level) {
  const up = frame.seats.filter((a) => a.pos && a.hp);
  up.sort((a, b) => Number(b.id === first) - Number(a.id === first));
  const { zones } = frame.board;
  const zone = isRumble(frame.mode)
    ? openZones(frame).flatMap((i) => zones[i].tiles)
    : (zones?.[frame.zoneIndex]?.tiles ?? []);
  return [
    ...up.map((a) => mark(a.pos, level)),
    ...zone.map((p) => mark(p, level, 0.5)),
  ];
}

// The branches a Domination round is about: those that changed owner, or else
// every one that paid.
function paidBranches(before, after, zones) {
  const paid = ["A", "B"].filter((t) => after.score[t] > before.score[t]);
  const held = zones
    .map((zone, i) => ({ zone, was: before.owners[i], now: after.owners[i] }))
    .filter(({ now }) => paid.includes(now));
  const changed = held.filter(({ was, now }) => was !== now);
  return (changed.length ? changed : held).map(({ zone }) => zone);
}

// The spots that paid in a rumble.
const paidSpots = (before, after, zones) =>
  openZones(before)
    .map((i) => zones[i])
    .filter((zone) => gained(before, after).includes(presence(after, zone)));

// The ground a round pays out on, with whoever holds it. Nothing if that is
// more than `most` places.
export function payoutMarks(before, after, level, most = Infinity) {
  const zones = before.board.zones ?? [];
  const live =
    before.mode === "hill"
      ? [zones[before.zoneIndex]]
      : before.mode === "dom"
        ? paidBranches(before, after, zones)
        : isRumble(before.mode)
          ? paidSpots(before, after, zones)
          : [];
  const tiles = live.flatMap((z) => z?.tiles ?? []);
  if (!tiles.length || live.length > most) return null;
  const near = after.seats.filter(
    (a) => a.pos && a.hp && tiles.some((p) => distance(p, a.pos) <= 3),
  );
  const marks = [
    ...near.map((a) => mark(a.pos, level)),
    ...tiles.map((p) => mark(p, level, 0.6, 0.2)),
  ];
  return [...marks, ...letterMarks(before, after, level, marks)];
}

// How each kind of shot stands and how tight it may get, in tiles from top to
// bottom. A low camera needs nothing tall in front of its subject, so it is
// used only up close.
const kinds = {
  open: { el: [0.78], least: 13, turns: [0] },
  wide: { el: [0.72], least: 11, turns: [0] },
  // Branches lie far apart, and side by side they need the least height. So
  // this shot may go all the way round to the end of its swing.
  score: {
    el: [0.8],
    least: 10.5,
    turns: [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.6, -1.6],
  },
  follow: { el: [0.68], least: 9.2, turns: [0] },
  two: {
    el: [0.62, 0.74, 0.88],
    least: 7.4,
    turns: [0, 0.28, -0.28, 0.5, -0.5],
  },
  close: {
    el: [0.5, 0.6, 0.74],
    least: 5.6,
    turns: [0, 0.28, -0.28, 0.5, -0.5],
  },
  // The second look at a play: lower, and round to one side of the first.
  again: {
    el: [0.42, 0.52, 0.64, 0.78],
    least: 5.2,
    turns: [0.8, -0.8, 1.1, -1.1, 1.5, -1.5],
    apart: 0.55,
  },
};
// A close shot holds everybody within this many tiles of each other.
const arm = 3;

export function playKind(marks) {
  const far = Math.max(
    0,
    ...marks.flatMap((a) => marks.map((b) => distance(a.tile, b.tile))),
  );
  return far <= arm ? "close" : "two";
}

// How much of the subjects the walls, crates and upper floor would cover from
// this side, from 0 for a clear view. Follow the line to the camera over the
// few tiles where something tall enough can stand.
export function hiddenBy(marks, yaw, el, frame, level) {
  const { board } = frame;
  const step = [Math.sin(yaw), Math.cos(yaw)];
  let covered = 0;
  const solid = marks.filter((m) => !m.at);
  for (const { tile } of solid)
    for (const reach of [1, 2, 3]) {
      const p = [
        Math.round(tile[0] + step[0] * reach),
        Math.round(tile[1] + step[1] * reach),
        ...tile.slice(2),
      ];
      const rise = level(tile) + chest + reach * Math.tan(el);
      const top = level(p) + 1.15;
      if (rise < top && (has(board.walls, p) || has(frame.crates, p)))
        covered += Math.min(1, top - rise + 0.4);
      if (floorOf(tile)) continue;
      const above = [p[0], p[1], 1];
      if (
        Math.abs(rise - level(above)) < 0.6 &&
        !has(board.voids, above) &&
        board.floors > 1
      )
        covered += 0.25;
    }
  return covered / solid.length;
}

// The best angle for a shot, and the lens. Tighter is better, a clear view
// matters more, and a new angle has to be worth the turn.
export function frameShot(
  kind,
  marks,
  { axis, now, frame, level, view, most },
) {
  const spec = kinds[kind];
  let best;
  for (const el of spec.el)
    for (const turn of spec.turns) {
      let yaw = axis.home + turn;
      if (axis.level != null)
        yaw = axis.level + within(turnBack(yaw - axis.level), swing);
      if (now && Math.abs(yaw - now[2]) < spec.apart) continue;
      const fit = (span) =>
        fitLens(
          marks.map((m) => m.spot ?? m.at(span, view.height)),
          { yaw, el, least: spec.least, most },
          view,
        );
      let { lens, need } = fit(spec.least);
      // Letters need more room in a wider picture. Settle on both together.
      if (marks.some((m) => m.at))
        for (let i = 0; i < 8; i++) ({ lens, need } = fit(lens[4]));
      const cost =
        Math.log(need / spec.least) +
        1.4 * hiddenBy(marks, yaw, el, frame, level) +
        0.35 * Math.abs(yaw - (now?.[2] ?? axis.home)) +
        0.9 * (el - spec.el[0]);
      if (!best || cost < best.cost - 1e-9)
        best = { cost, lens, need, yaw, el, least: spec.least };
    }
  return best;
}
