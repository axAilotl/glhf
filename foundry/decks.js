import { atFloor, CONNECTORS, distance, has, offset } from "../board.js";
import { twin } from "./symmetry.js";

const sides = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];
// Grow the upper floor out from its objectives. Every landing gets a walkway of
// its own and the rest stays open sky, so getting up takes a walk and getting
// down, or across, takes a jump. One side of each upper objective is a ledge.
export function growDecks(plan, decks) {
  const { b, n, rng, style } = plan;
  const w = b.width,
    h = b.height;
  const open = new Set();
  const add = (i, j) => {
    if (i < 0 || j < 0 || i >= w || j >= h) return;
    open.add(String([i, j]));
    open.add(String(twin(b, [i, j])));
  };
  const rect = (left, top, right, bottom) => {
    for (let j = top; j <= bottom; j++)
      for (let i = left; i <= right; i++) add(i, j);
  };
  // An elbow, two or three wide. It always meets the objective from the same
  // axis, which leaves the other two sides to the sky.
  const across = n(0, 1);
  const lane = ([i, j], [u, v]) => {
    const wide = rng() < style.wide ? 1 : 0;
    const spare = n(0, 1) ? [wide, 1] : [1, wide];
    const bar = (a, c, line) => [Math.min(a, c), Math.max(a, c), line];
    const across1 = ([lo, hi, row]) =>
      rect(lo - spare[0], row - spare[0], hi + spare[1], row + spare[1]);
    const down1 = ([lo, hi, col]) =>
      rect(col - spare[0], lo - spare[0], col + spare[1], hi + spare[1]);
    if (across) {
      down1(bar(j, v, i));
      across1(bar(i, u, v));
    } else {
      across1(bar(i, u, j));
      down1(bar(j, v, u));
    }
  };
  const sites = decks.flatMap((deck) => deck.sites),
    links = decks.flatMap((deck) => deck.links);
  for (const [i, j] of [...sites, ...links]) rect(i - 1, j - 1, i + 1, j + 1);
  for (const deck of decks) {
    for (const link of deck.links) {
      const [goal] = [...deck.sites].sort(
        (a, c) => distance(a, link) - distance(c, link),
      );
      lane(link, goal);
    }
    for (const [i, site] of deck.sites.entries())
      if (i) lane(deck.sites[i - 1], site);
  }
  const feet = sites.flatMap((site) => cutLedge(b, site, open, links));
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++)
      if (!open.has(String([i, j]))) b.voids.push([i, j, 1]);
  return feet;
}

// Open the emptiest side of an upper site and return the floor below it.
function cutLedge(b, site, open, links) {
  const zone = b.zones.find((z) => has(z.tiles, site))?.tiles ?? [site];
  const keep = [...b.zones.flatMap((z) => z.tiles), ...Object.values(b.flags)]
    .filter((p) => p[2])
    .map((p) => atFloor(p, 0));
  const strips = sides.map((out) => {
    const edge = zone.filter((p) => !has(zone, offset(p, out)));
    const row = (k) => edge.map(([x, y]) => [x + out[0] * k, y + out[1] * k]);
    const near = row(1),
      tiles = [...near, ...row(2)];
    const both = [...tiles, ...tiles.map((p) => twin(b, p))];
    const fits =
      near.every(
        ([i, j]) => i > 0 && j > 0 && i < b.width - 1 && j < b.height - 1,
      ) && !both.some((p) => has(links, p) || has(keep, p));
    return {
      near,
      tiles,
      score: fits ? both.filter((p) => open.has(String(p))).length : Infinity,
    };
  });
  const best = strips.sort((a, c) => a.score - c.score)[0];
  if (best.score === Infinity) throw Error("No ledge beside the objective.");
  for (const p of best.near)
    for (const q of [p, twin(b, p)]) open.delete(String(q));
  return best.tiles.flatMap((p) => [p, twin(b, p)]);
}

// Stairs and ladders climb to a deck that is already there, away from the
// other ways up, for the couriers who can use them.
export function placeClimbs({ b, pick, style, clear }) {
  const links = () => [
    ...CONNECTORS.flatMap((k) => b[k]),
    ...Object.values(b.teamRamps ?? {}).flat(),
  ];
  for (const kind of ["stairs", "ladders"]) {
    if (!style[kind]) continue;
    const spots = [];
    for (let j = 1; j < b.height - 1; j++)
      for (let i = 1; i < b.width / 2; i++) {
        const p = [i, j],
          q = twin(b, p);
        if (distance(p, q) < 4) continue;
        if (![p, q, atFloor(p, 1), atFloor(q, 1)].every(clear)) continue;
        if (links().some((l) => distance(l, p) < 4)) continue;
        spots.push(p);
      }
    if (!spots.length) continue;
    const p = pick(spots);
    b[kind] = [p, twin(b, p)];
  }
}
