import { atFloor, CONNECTORS, LAYERS } from "../board.js";
import { arenaGraph } from "../board-size.js";
import { groundTiles } from "../ground.js";
import { geometry } from "../route-budget.js";
import { random } from "../seed.js";
import { growDecks, placeClimbs } from "./decks.js";
import { fitDistricts } from "./districts.js";
import { fitRooms, keepRooms, placeMascot, placeSupplies } from "./layout.js";
import {
  levelled,
  opening,
  placeHomes,
  placeMission,
  sameRound,
  walkers,
} from "./missions.js";
import { generator, lockAt, middleOf, recipes, skeleton } from "./recipes.js";
import { fitRidge, ridgeDeck, sealPockets } from "./ridge.js";
import {
  coverDeck,
  cutFlyway,
  digTrench,
  layBelts,
  layRubble,
} from "./shortcuts.js";
import { surveyor, trips } from "./survey.js";
import { pairOn } from "./symmetry.js";

// Every version since 3. A seed first picks what its map is about, a few
// features out of many, and the rest of the plan follows from them.
function styleFor(b, attempt) {
  const { leans, salt } = recipes[b.recipe];
  const rng = random(b.seed ^ Math.imul(salt, 0x5a9d31));
  const roll = (chance) => rng() < chance;
  const style = {
    turn: roll(leans.turn),
    rival: roll(leans.rival),
    hostile: roll(0.45),
    loft: roll(0.42),
    split: roll(0.5),
    rubble: roll(leans.rubble),
    belts: roll(leans.belts),
    trench: roll(leans.trench),
    stairs: roll(0.6),
    ladders: roll(0.55),
    wide: 0.3 + 0.5 * rng(),
    theme: rng(),
  };
  // The two meetings a turned board swaps can't both be fair to ramps that only
  // one team may climb, so such a seed keeps one of the two ideas.
  if (b.mode === "hill" && style.turn && style.rival)
    style[style.theme < 0.5 ? "turn" : "rival"] = false;
  // Nothing special about this seed would be a waste of a seed.
  if (!style.rival && !style.rubble && !style.belts && !style.trench)
    style.rubble = true;
  // A plan that keeps failing gives up its rarest demands first.
  if (attempt > 7) style.hostile = false;
  if (attempt > 11) style.rival = style.split = false;
  // Meetings on the ground of a turned map fit almost any round cap.
  if (attempt > 11 && b.mode === "hill" && leans.turn) {
    style.turn = true;
    style.loft = false;
  }
  return style;
}

const missionKeys = [
  "pads",
  "zones",
  "flags",
  "chutes",
  "start",
  "landmarks",
  ...CONNECTORS,
];

export function draft(options, attempt = 0, version = generator) {
  const { base } = options;
  const b = skeleton(options);
  b.generatorVersion = version;
  b.attempt = attempt;
  const style = styleFor(b, attempt);
  const { salt, themes } = recipes[b.recipe];
  if (!options.theme) {
    const list = themes[Number(!style.belts)];
    b.theme = list[Math.floor(style.theme * list.length)];
  }
  const rng = random(b.seed ^ salt ^ Math.imul(attempt + 1, 0x2c1b3c6d));
  const n = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
  if (base ? base.symmetry : style.turn) b.symmetry = "turn";
  const occupied = new Set(),
    doors = new Set();
  const locked = base ? lockAt(b) : () => false;
  const clear = (p) => !occupied.has(String(p)) && !locked(p);
  const claim = (points) => points.forEach((p) => occupied.add(String(p)));
  const pair = pairOn(b);
  const plan = {
    b,
    style,
    rng,
    n,
    pick: (list) => list[Math.floor(rng() * list.length)],
    sign: n(0, 1) ? 1 : -1,
    x: b.width / 2,
    y: Math.floor(b.height / 2),
    versus: true,
    density: { light: 0.5, normal: 0.75, dense: 0.95 }[b.density],
    pair,
    clear,
    claim,
    doors,
    put(layer, points) {
      if (!points.every(clear)) return false;
      b[layer].push(...points);
      claim(points);
      return true;
    },
  };
  const guard = (points) => {
    for (const p of points)
      for (const [dx, dy] of [
        [0, 1],
        [0, -1],
        [1, 0],
        [-1, 0],
      ])
        doors.add(String(atFloor([p[0] + dx, p[1] + dy], p[2])));
  };

  if (base) {
    // Keep the mission, the ways up and the shape of the upper floor. Refit
    // the rooms and the ground around them.
    for (const k of missionKeys) b[k] = structuredClone(base[k]);
    b.voids = base.voids.filter((p) => p[2]);
    keepRooms(b, base, locked, true, pair);
  } else {
    const decks = placeMission(plan);
    if (b.recipe === "ridge") {
      const nodes = [
        ...links(b),
        ...b.zones.flatMap((z) => z.tiles).filter((p) => p[2]),
        ...Object.values(b.flags),
      ];
      ridgeDeck(b, nodes, rng);
    } else
      for (const p of growDecks(plan, decks)) {
        doors.add(String(p));
        doors.add(String(atFloor(p, 0)));
      }
  }
  b.packageAt = b.flags.B ?? middleOf(b.zones[0]);
  b.dock = b.chutes.A ?? middleOf(b.zones[2]);
  const settle = () => {
    claim([
      ...b.pads.A,
      ...b.pads.B,
      ...b.zones.flatMap((z) => z.tiles),
      ...Object.values(b.flags),
      ...Object.values(b.chutes),
      ...b.landmarks.map((m) => m.at),
      ...LAYERS.flatMap((k) => b[k]),
      ...groundTiles(b),
      ...CONNECTORS.flatMap((k) => b[k].map((p) => atFloor(p, 1))),
    ]);
    guard([...b.pads.A, ...b.pads.B, ...links(b)]);
    guard(links(b).map((p) => atFloor(p, 1)));
  };
  settle();
  // Nothing else on a turned board is fair to both teams as a Domination
  // centre, so leave the turning point open for a change of mode.
  if (b.symmetry && b.mode === "ctf")
    claim(levelled(b, [0, 0, 0]).map((p) => atFloor(p, 0)));
  if (!base && b.recipe !== "ridge") {
    placeClimbs(plan);
    settle();
  }
  if (b.recipe === "ridge") fitRidge(plan);
  if (!base) placeMascot(plan);
  fitNests(plan);
  (b.size === "grand" ? fitDistricts : fitRooms)(plan);
  if (!b.pads.A.length) {
    placeHomes(plan);
    faceRamps(b);
    settle();
  }
  b.start = b.pads.A[0];
  if (!base) sealPockets(plan);
  if (b.recipe !== "ridge") coverDeck(plan);
  if (style.trench) digTrench(plan);
  if (version >= 4) cutFlyway(plan);
  if (style.rubble) layRubble(plan);
  if (style.belts) layBelts(plan);
  if (!base) placeSupplies(plan);
  for (const at of b.crates)
    if (!locked(at) && rng() < 0.35) b.props.push({ name: "Freight", at });
  judge(b);
  return b;
}
const links = (b) => [
  ...CONNECTORS.flatMap((k) => b[k]),
  ...Object.values(b.teamRamps ?? {}).flat(),
];

// Homes placed last can land beside their own ramp. Swap the colours so each
// team's ramps are the ones nearer the rivals.
function faceRamps(b) {
  if (!b.teamRamps) return;
  const far = (p, home) => Math.abs(p[0] - home[0]) + Math.abs(p[1] - home[1]);
  const { A, B } = b.teamRamps;
  const lead = A.reduce(
    (sum, p) => sum + far(p, b.pads.A[0]) - far(p, b.pads.B[0]),
    0,
  );
  if (lead < 0) b.teamRamps = { A: B, B: A };
}

// Loose cover in a ring around each objective on the ground. Every pattern
// leaves at least three ways in, and each is narrow enough for a Mortar or a
// line of hot sauce to matter. Offsets are from the middle of the zone.
const nests = [
  // Pinwheel
  ["#1-3", "#2-3", "+3+1", "#3+2", "#-1+3", "#-2+3", "+-3-1", "#-3-2"],
  // Corners
  ["#3-3", "#2-3", "#-3+3", "#-2+3", "+-3-3", "+-3-2", "+3+3", "+3+2"],
  // Two counters
  ["#-1-3", "+0-3", "#1-3", "#-1+3", "+0+3", "#1+3"],
  // Pillars
  ["#-3-3", "#3-3", "#-3+3", "#3+3", "+0-3", "+0+3"],
].map((marks) =>
  marks.map((mark) => {
    const [, kind, dx, dy] = mark.match(/^(.)([+-]?\d)([+-]\d)$/);
    return [kind === "#" ? "walls" : "crates", Number(dx), Number(dy)];
  }),
);
function fitNests({ b, pick, n, pair, put, doors }) {
  const sites = [
    // Team B's branch gets the twin of team A's.
    ...b.zones.slice(0, b.mode === "dom" ? 2 : 3).map(middleOf),
    b.chutes.A,
  ].filter((p) => p && !p[2]);
  for (const site of sites) {
    const nest = pick(nests);
    const flip = n(0, 1);
    for (const [layer, u, v] of nest) {
      const p = [site[0] + (flip ? v : u), site[1] + (flip ? u : v)];
      if (p[0] < 0 || p[1] < 0 || p[0] >= b.width || p[1] >= b.height) continue;
      const group = pair(p);
      if (!group.some((q) => doors.has(String(q)))) put(layer, group);
    }
  }
}

// What a validated board may still get wrong. The fastest courier must not
// reach the first objective before the other team has had a turn, and the last
// tile of slack in a fair walk must not cost either team a round. Price the
// routes once with no chassis in mind too, so a seed's layout doesn't depend on
// which ones the catalog has.
function judge(b) {
  const open = (team) => arenaGraph(b, undefined, [], team);
  geometry(b, undefined, { A: open("A"), B: open("B") });
  const first = { hill: "meeting 1", dom: "centre", ctf: "steal" }[b.mode];
  const all = trips(b);
  const pairs = all
    .filter((t) => t.team === "A")
    .map((t) => [t, all.find((o) => o.team === "B" && o.name === t.name)]);
  for (const bot of walkers) {
    const [A, B] = ["A", "B"].map((team) =>
      surveyor(b, { bot, speed: 2, team }),
    );
    let lead = 0;
    for (const [ours, theirs] of pairs) {
      const a = A.steps(ours),
        c = B.steps(theirs);
      lead += a - c;
      if (Math.abs(a - c) > 1) throw Error("One team has the longer walk.");
      if (ours.name !== first) continue;
      if (Math.min(a, c) < opening(b))
        throw Error("The first objective is too close to home.");
      if (!sameRound(b, a, c)) throw Error("One team opens a round ahead.");
    }
    if (Math.abs(lead) > 1) throw Error("One team has the longer walk.");
  }
}
