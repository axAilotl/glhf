import { atFloor, distance, floorOf, offset } from "../board.js";
import { arenaGraph, flood, inside, tileIndex } from "../board-size.js";
import { extraMoves } from "../movement-budget.js";
import { clockFor } from "../route-budget.js";
import { ridgePlan } from "./ridge.js";
import { middleOf, recipes, square } from "./recipes.js";
import { twin } from "./symmetry.js";

// Distances in tiles. Columns count out from the centre line and rows from the
// middle of the map. `reach` is how far a landing sits from its objective.
const spans = {
  compact: {
    branch: [5, 8],
    row: [3, 5],
    home: [6, 10],
    flag: [6, 9],
    chute: [2, 6],
    meeting: [5, 6],
    reach: [4, 9],
    near: 6,
  },
  large: {
    branch: [6, 9],
    row: [3, 7],
    home: [7, 12],
    flag: [7, 11],
    chute: [2, 7],
    meeting: [5, 8],
    reach: [5, 10],
    near: 7,
  },
  grand: {
    branch: [6, 9],
    row: [3, 7],
    home: [9, 13],
    flag: [8, 11],
    chute: [2, 6],
    meeting: [5, 7],
    reach: [4, 9],
    near: 8,
  },
};
// Nobody walks onto a first objective before the other team has had a turn.
export const opening = (b) => 9 + extraMoves(b);

const crowded = (a, c, gap) =>
  floorOf(a) === floorOf(c) &&
  Math.abs(a[0] - c[0]) < gap &&
  Math.abs(a[1] - c[1]) < gap;
export const stand = ([x, y, z], step = 1) =>
  [0, step, -step].map((d) => atFloor([x, y + d], z));

// Draw plans until one leaves room for everything inside the round cap. Only
// distances are known at this point, so a miss costs next to nothing.
export function placeMission(plan) {
  const { b } = plan;
  const draw = b.recipe === "ridge" ? ridgeMission : drawMission;
  const blank = structuredClone(b);
  let last;
  for (let i = 0; i < 150; i++) {
    try {
      return draw(plan);
    } catch (e) {
      last = e;
      delete b.teamRamps;
      Object.assign(b, structuredClone(blank));
    }
  }
  throw last;
}

function drawMission(plan) {
  const { b, n, sign } = plan;
  const x = b.width / 2,
    y = Math.floor(b.height / 2);
  const taken = [];
  const site = {
    ...plan,
    d: spans[b.size],
    at: (dx, dy, z) => atFloor([x + dx, y + sign * dy], z),
    keep(p) {
      taken.push(p, twin(b, p));
      return p;
    },
    // Tiles from everything placed so far, on either floor.
    clearance: (p) =>
      Math.min(
        ...taken.map((q) =>
          Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])),
        ),
      ),
    // Draw tiles until one passes. Columns left of the centre are team A's.
    sample(what, [near, far], rows, test, z) {
      for (let i = 0; i < 80; i++) {
        const row = n(...rows) * (n(0, 1) ? 1 : -1);
        const p = site.at(-n(near, far), row, z);
        const roomy =
          inside(b, p) && p[1] > 1 && p[1] < b.height - 2 && p[0] > 0;
        if (roomy && p[0] < b.width - 1 && test(p)) return p;
      }
      throw Error("No room for " + what + ".");
    },
  };
  const { home, stops } = { ctf: raid, dom: branches, hill: meetings }[b.mode](
    site,
  );
  if (b.mode !== "ctf") {
    const names = [...recipes[b.recipe].rooms];
    if (b.mode === "hill" && n(0, 1)) names.reverse();
    b.zones = stops.map(([i, j, z], k) =>
      square(names[k], i, j, floorOf([i, j, z])),
    );
  }
  if (b.mode === "dom") levelCentre(b);
  if (home) settle(b, home, b.mode === "hill" ? [lean(b), 0] : undefined);
  const decks = placeLandings(site, home, stops);
  affordable(b, decks, home, stops);
  mark(b);
  return decks;
}

const flat = (p) => atFloor(p, 0);
function raid({ b, d, sample, keep, clearance }) {
  const flag = keep(sample("a parcel", d.flag, [0, d.row[1]], () => true, 1));
  b.flags = { A: flag, B: twin(b, flag) };
  const home = keep(
    sample(
      "home",
      d.home,
      [0, d.row[1]],
      (p) => clearance(p) > 2 && distance(flat(flag), p) < 10,
    ),
  );
  const chute = keep(
    sample(
      "a chute",
      d.chute,
      [0, d.row[1] + 1],
      (p) =>
        clearance(p) > 2 &&
        distance(p, home) < 12 &&
        distance(p, flat(b.flags.B)) > 8,
    ),
  );
  b.chutes = { A: chute, B: twin(b, chute) };
  return { home, stops: [flag, b.flags.B] };
}
function centre({ b, n, at, style }, dx = -n(0, 1)) {
  const dy = b.symmetry ? -(b.height % 2 ? 0 : n(0, 1)) : n(-2, 2);
  const [i] = at(dx, 0);
  return atFloor([i, Math.floor(b.height / 2) + dy], +!style.loft);
}
function branches(site) {
  const { b, d, style, sample, keep, clearance } = site;
  const own = keep(
    sample("a branch", d.branch, d.row, () => true, +style.loft),
  );
  const middle = keep(centre(site));
  const home = keep(
    sample(
      "home",
      d.home,
      [0, d.row[1]],
      (p) =>
        clearance(p) > 3 &&
        distance(p, flat(middle)) >= opening(b) + 2 &&
        distance(p, flat(own)) < 12,
    ),
  );
  return { home, stops: [own, middle, twin(b, own)] };
}
// Meetings walk across the map, and turned boards take a diagonal. Mirrored
// meetings lean to either side of the centre line in turn, which evens out.
function meetings(site) {
  const { b, n, d, at, style, sample, keep, clearance } = site;
  const drift = b.symmetry ? n(-4, 4) : n(0, 1);
  const first = keep(at(-drift, -n(...d.meeting), +style.loft));
  const middle = keep(centre(site, b.symmetry ? undefined : drift - 1));
  const last = keep(
    b.symmetry ? twin(b, first) : at(-drift, n(...d.meeting), +style.loft),
  );
  const stops = [first, middle, last];
  // A turned board swaps the first and last meeting between the teams, so its
  // homes wait until the walls are up and go where both walks match.
  if (b.symmetry) return { stops };
  const home = keep(
    sample(
      "home",
      d.home,
      [0, d.row[1]],
      (p) => clearance(p) > 3 && distance(flat(first), p) >= opening(b) + 2,
    ),
  );
  return { home, stops };
}

// Scatter the ways up. A lift is drawn until the climb costs something over the
// straight line, and a team ramp until it is close to the rivals' home. Every
// deck gets two that any courier can take, for each team.
function placeLandings(site, home, stops) {
  const { b, d, n, style, sample, keep, clearance } = site;
  const x = b.width / 2,
    rows = [0, Math.floor(b.height / 2) - 2];
  const uppers = stops.filter((p) => p[2]);
  const split = style.split && uppers.length > 1;
  const decks = split
    ? uppers.map((p) => ({ sites: [p], links: [] }))
    : [{ sites: uppers, links: [] }];
  const twins = split && String(twin(b, uppers[0])) === String(uppers[1]);
  const ramps = { A: [], B: [] },
    shared = [];
  const draw = (what, deck, test) => {
    const goal = flat(deck.sites[0]);
    const columns = twins ? [1, x - 2] : [2 - x, x - 2];
    return keep(
      sample(what, columns, rows, (p) => {
        const far = distance(p, goal);
        return (
          far >= d.reach[0] &&
          far <= d.reach[1] &&
          clearance(p) > 2 &&
          distance(p, twin(b, p)) > 2 &&
          test(p)
        );
      }),
    );
  };
  // Give a landing and its twin to the decks they belong to.
  const join = (deck, p) => {
    deck.links.push(p);
    (twins ? decks[1] : deck).links.push(twin(b, p));
  };
  const share = (deck, test) => {
    const p = draw("a lift", deck, test);
    shared.push(p, twin(b, p));
    join(deck, p);
  };
  const [deck] = decks;
  const goal = deck.sites[0];
  const detour = (p) => {
    if (!home || b.mode === "ctf") return true;
    const [there, back] = [p, twin(b, p)].map(
      (l) => distance(home, l) + distance(l, flat(goal)),
    );
    const over = Math.min(there, back) + 1 - distance(home, flat(goal));
    return over > 2 && over < 12;
  };
  const anywhere = () => true;
  const byHome = (p) => !home || distance(p, home) <= d.near;
  const rival = (theirs, test) => {
    const p = draw("a team ramp", deck, test);
    ramps[theirs].push(p);
    ramps[theirs === "A" ? "B" : "A"].push(twin(b, p));
    join(deck, p);
  };
  const hostile = style.rival && style.hostile && !split;
  if (!hostile) share(deck, detour);
  if (split && !twins)
    for (const other of decks.slice(1)) share(other, anywhere);
  if (split && (twins ? !style.rival : true)) share(deck, anywhere);
  if (style.rival) {
    rival("B", byHome);
    if (hostile) rival("B", byHome);
    else if (twins) rival("A", anywhere);
    b.teamRamps = ramps;
  }
  const kinds = n(0, 1) ? ["elevators", "ramps"] : ["ramps", "elevators"];
  shared.forEach((p, i) => b[kinds[Math.floor(i / 2) % 2]].push(p));
  return decks;
}

// Reject a plan no round cap could hold before building anything. The slowest
// couriers cover four tiles a round, and two while they carry a flag. This
// limits how long a map can be, so it leaves out a board's extra moves: they
// are there to shorten the match, not to make room for longer walks.
function affordable(b, decks, home, stops) {
  const deckOf = (p) =>
    decks.find(({ sites }) => sites.some((s) => String(s) === String(p)));
  const open = (team) => (l) =>
    !b.teamRamps ||
    ![...b.teamRamps.A, ...b.teamRamps.B].includes(l) ||
    b.teamRamps[team].includes(l);
  const walk = (a, c, team) => {
    const [from, to] = [a, c].map((p) => (p[2] ? deckOf(p) : null));
    if (from === to) return distance(a, c);
    const doors = (deck) => (deck ? deck.links.filter(open(team)) : []);
    const down = from ? doors(from) : [null],
      up = to ? doors(to) : [null];
    return Math.min(
      ...down.flatMap((p) =>
        up.map((q) => {
          const path = [a, p, q, c].filter(Boolean).map(flat);
          return path.reduce(
            (sum, at, i) => sum + (i ? distance(path[i - 1], at) : 0),
            Number(!!p) + Number(!!q),
          );
        }),
      ),
    );
  };
  const longest = (a, c) => Math.max(walk(a, c, "A"), walk(a, c, "B"));
  const rounds = (a, c, speed = 4) => Math.ceil(longest(a, c) / speed);
  if (b.mode === "ctf")
    clockFor("ctf", [
      rounds(home, b.flags.B) + rounds(b.flags.B, b.chutes.A, 2) + 1,
    ]);
  else if (b.mode === "hill") {
    const first = home ? rounds(home, stops[0]) : 4;
    clockFor("hill", [
      first,
      rounds(stops[0], stops[1]),
      rounds(stops[1], stops[2]),
    ]);
  } else
    clockFor("dom", [
      rounds(home, stops[1]),
      Math.max(
        rounds(stops[0], stops[1]),
        rounds(stops[1], stops[2]),
        rounds(stops[0], stops[2]),
      ),
    ]);
}

function settle(b, home, [dx, dy] = [0, 0]) {
  b.pads.A = stand(home);
  b.pads.B = b.pads.A.map((p) => {
    const [x, y, z] = twin(b, p);
    return atFloor([x + dx, y + dy], z);
  });
}
// The map is an even number of tiles wide, so nothing three wide can sit on its
// centre line. A shared meeting leans one way, and team B's home leans with it.
const lean = (b) => 2 * middleOf(b.zones[0])[0] - (b.width - 1);
// A Domination centre is two wide instead and belongs to both halves alike.
export function levelled(b, [, y, z]) {
  const rows = b.symmetry && b.height % 2 === 0 ? [0, 1] : [-1, 0, 1];
  const top = b.symmetry ? Math.floor((b.height - 1) / 2) : y;
  return [b.width / 2 - 1, b.width / 2].flatMap((i) =>
    rows.map((dy) => atFloor([i, top + dy], z)),
  );
}
function levelCentre(b) {
  b.zones[1].tiles = levelled(b, middleOf(b.zones[1]));
}
function mark(b) {
  const [first, middle, last] = recipes[b.recipe].rooms;
  if (b.mode !== "ctf")
    for (const z of b.zones)
      b.landmarks.push({ name: z.name, at: middleOf(z) });
  else {
    b.landmarks.push({ name: first, at: b.flags.A });
    b.landmarks.push({ name: last, at: b.flags.B });
    b.landmarks.push({
      name: middle,
      at: [b.width / 2, Math.floor(b.height / 2)],
    });
  }
}

// Company Retreat keeps its mountains. A rival seed gives the steps up the
// summit to the teams, each on the far side from its own home.
function ridgeMission({ b, n, sign, style }) {
  const rooms = recipes.ridge.rooms;
  ridgePlan(b, {
    n,
    sign,
    rooms,
    mark: (name, at) => b.landmarks.push({ name, at }),
  });
  if (b.mode === "dom") levelCentre(b);
  if (b.mode === "hill") {
    const x = b.width / 2 - n(0, 1);
    const [, summit] = b.zones.map(middleOf).find((p) => p[2]);
    // A grand map is too tall to walk from the summit to the far edge in time.
    const pull = b.size === "grand" ? 0.8 : 1;
    b.zones = b.zones.map((z, i) => {
      const [, row, floor] = middleOf(z);
      const j = summit + Math.round((row - summit) * pull);
      return square(
        z.name,
        i === 1 ? b.width - 1 - x : x,
        j,
        floorOf([0, 0, floor]),
      );
    });
    settle(b, b.pads.A[0], [lean(b), 0]);
  }
  if (b.mode !== "ctf")
    for (const z of b.zones)
      b.landmarks.find((m) => m.name === z.name).at = middleOf(z);
  const first = b.flags.B ?? middleOf(b.zones[b.mode === "dom" ? 1 : 0]);
  if (distance(b.pads.A[0], first) < opening(b) + 2)
    throw Error("The first objective is too close to home.");
  if (style.rival) {
    const [west, east] = b.stairs;
    b.teamRamps = { A: [east], B: [west] };
    b.stairs = [];
  }
  // A walk to either flank or the summit takes the nearest way up.
  const links = [
    ...b.elevators,
    ...b.ramps,
    ...Object.values(b.teamRamps ?? {}).flat(),
  ];
  const stops =
    b.mode === "ctf" ? [b.flags.A, b.flags.B] : b.zones.map(middleOf);
  const decks = stops
    .filter((p) => p[2])
    .map((site) => ({ sites: [site], links }));
  affordable(b, decks, b.pads.A[0], stops);
}

// Couriers who share connectors and rubble prices share a walk. The first has
// no name, so it only takes what every chassis can.
export const walkers = [undefined, "Dusty", "Biscuit", "Otto"];
export function walkTo(b, tiles) {
  const goals = tiles.map((p) => tileIndex(b, p));
  const field = (team) =>
    walkers.map(
      (bot) => flood(arenaGraph(b, bot, [], team), goals, undefined, true).dist,
    );
  const A = field("A");
  return { A, B: b.teamRamps ? field("B") : A };
}
// Both teams walk the same distance to a shared first objective, seat by seat
// and chassis by chassis. One step of slack is the size of a centre tile.
export function evenStart(b, field, pads = b.pads) {
  return pads.A.every((p, i) =>
    walkers.every((_, k) => {
      const a = field.A[k][tileIndex(b, p)],
        c = field.B[k][tileIndex(b, pads.B[i])];
      return a >= 0 && c >= 0 && Math.abs(a - c) <= 1 && sameRound(b, a, c);
    }),
  );
}
// Couriers cover four to eight tiles a round with Sprint, and more where the
// board gives everyone extra moves.
export const sameRound = (b, a, c) =>
  [4, 5, 6, 8]
    .map((n) => n + extraMoves(b))
    .every((n) => Math.ceil(a / n) === Math.ceil(c / n));
const nudges = [
  [0, 0],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

export function placeHomes({ b, n, clear }) {
  const field = walkTo(b, b.zones[0].tiles);
  const x = b.width / 2;
  const graph = arenaGraph(b, "Dusty", [], "A");
  const exits = (p) => graph.edges[tileIndex(b, p)].length;
  const spots = [];
  for (let i = 1; i < x - 2; i++)
    for (let j = 2; j < b.height - 2; j++) {
      const A = stand([i, j]);
      if (!A.every((p) => clear(p) && exits(p) > 1)) continue;
      if (b.zones.some((z) => crowded([i, j], middleOf(z), 4))) continue;
      const far = field.A[1][tileIndex(b, A[0])];
      if (far < opening(b) || far > 20) continue;
      for (const shift of nudges) {
        // Both columns of seats run the same way. Turned over, the seat nearer
        // the meeting for one team would be the farther one for the other.
        const B = stand(offset(twin(b, A[0]), shift));
        if (!B.every((p) => inside(b, p) && clear(p) && exits(p) > 1)) continue;
        if (!evenStart(b, field, { A, B })) continue;
        // Level walks first, then a longer opening.
        const gap = walkers.reduce(
          (sum, _, k) =>
            sum +
            Math.abs(
              field.A[k][tileIndex(b, A[0])] - field.B[k][tileIndex(b, B[0])],
            ),
          0,
        );
        const moved = Math.abs(shift[0]) + Math.abs(shift[1]);
        spots.push({
          pads: { A, B },
          rank: gap * 4 + moved * 2 + Math.abs(far - 13),
        });
      }
    }
  if (!spots.length)
    throw Error("No home is as far from the first meeting for both teams.");
  spots.sort((a, c) => a.rank - c.rank);
  b.pads = spots[Math.min(spots.length - 1, n(0, 3))].pads;
}
