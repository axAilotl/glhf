// Where a computer-run robot wants to be. Every objective comes from the shared
// list that players and agents read. This file only says what each is worth.
//
// A goal is { tiles, value, hold } with `value` for being on the way and `hold`
// on top for standing there. It can also have
//   pull    how steeply it fades with the walk left, 1 if left out
//   beside  how near counts as there
//   act     it takes an action from beside it
//   enter   only walking onto it counts, as with cargo that fell underfoot
import { distance, floorOf, has } from "./board.js";
import { adjacent, line } from "./escort.js";
import { goals } from "./field-guide.js";
import { waveInfo } from "./modes/operations.js";
import { isCoop } from "./modes/scenarios.js";

export const foesOf = (s, me) =>
  (isCoop(s.mode) ? s.patrol : s.seats).filter(
    (u) => u.hp && u.pos && u.team !== me.team,
  );
export const alliesOf = (s, me) =>
  s.seats.filter((u) => u !== me && u.team === me.team && u.hp && u.pos);

const standing = (list, tiles) => list.filter((u) => has(tiles, u.pos)).length;
// A walk nobody has searched for: straight there, and a detour for the stairs.
const guess = (p, q) => distance(p, q) + (floorOf(p) === floorOf(q) ? 0 : 5);
const guessAny = (u, tiles) => Math.min(...tiles.map((p) => guess(u.pos, p)));
// Whether a teammate should have this one. Ties go to the first seat.
const nearer = (allies, me, tiles) => {
  const mine = guessAny(me, tiles);
  return allies.some((u) => {
    const far = guessAny(u, tiles);
    return far < mine || (far === mine && u.id < me.id);
  });
};
const least = (list, cost) =>
  list
    .map((u) => ({ u, n: cost(u) }))
    .sort((a, z) => a.n - z.n || (a.u.id < z.u.id ? -1 : 1))[0]?.u;

// Who should carry the records. Carrying costs a move a turn, so a slow
// chassis is a bad choice.
export function porter(crew, at, dock) {
  return least(
    crew,
    (u) =>
      guess(u.pos, at) / Math.max(1, u.maxMoves) +
      guess(at, dock) / Math.max(1, u.maxMoves - 1),
  );
}

const weigh = {
  hill(s, me, { list, allies, foes }) {
    const [active] = list.filter((g) => g.kind === "active");
    const next = list.find((g) => g.kind === "next");
    const zone = ({ tiles }, value, hold) => ({
      tiles,
      value,
      hold: standing(allies, tiles) > standing(foes, tiles) ? hold * 0.4 : hold,
    });
    const goals = active ? [zone(active, 10, 6)] : [];
    if (next) {
      const last = active?.end === s.round;
      if (active && standing(allies, active.tiles))
        goals.push(zone(next, last ? 13 : 11, 4));
      else if (last) goals.push(zone(next, 8, 0));
    }
    return goals;
  },
  dom(s, me, { list, allies, foes }) {
    return list.map(({ tiles, owner }) => {
      const mates = standing(allies, tiles);
      const rivals = standing(foes, tiles);
      const near = foes.some((u) => tiles.some((p) => distance(p, u.pos) <= 6));
      if (owner !== me.team)
        return mates > rivals
          ? { tiles, value: 4, hold: 0 }
          : { tiles, value: nearer(allies, me, tiles) ? 9 : 12, hold: 6 };
      if (rivals && !mates) return { tiles, value: 12, hold: 5 };
      return { tiles, value: near && !mates ? 7 : 3, hold: near ? 3 : 0 };
    });
  },
  ctf(s, me, { list, allies, foes }) {
    const parcel = (own) =>
      list.find((g) => g.kind === "flag" && (g.team === me.team) === own);
    const chute = list.find((g) => g.kind === "chute" && g.team === me.team);
    if (me.flag) return [{ tiles: chute.tiles, value: 60, hold: 10, pull: 2 }];
    const ours = parcel(true),
      theirs = parcel(false);
    const goals = [];
    if (theirs && !theirs.carrier)
      goals.push({ tiles: theirs.tiles, value: 14, hold: 6, enter: true });
    if (ours?.carrier) goals.push({ tiles: ours.tiles, value: 18, hold: 0 });
    else if (ours?.returnRound)
      goals.push({ tiles: ours.tiles, value: 15, hold: 6, enter: true });
    else if (ours) {
      const threatened = foes.some((u) => guessAny(u, ours.tiles) <= 8);
      // The last of three stays by its own parcel.
      if (me.id[1] === "3" && threatened)
        goals.push({ tiles: ours.tiles, value: 16, hold: 0, beside: 2 });
      else if (!goals.length)
        goals.push({ tiles: ours.tiles, value: 6, hold: 0 });
    }
    return goals;
  },
  rumble(s, me, { list, foes }) {
    return list.map(({ tiles, paysThroughRound }) => {
      const rivals = standing(foes, tiles);
      const lasts = Math.min(3, paysThroughRound - s.round);
      return {
        tiles,
        value: 9 + lasts - 1.5 * rivals,
        hold: rivals > 1 ? 1 : 5,
      };
    });
  },
  overtime(s, me, { list, allies }) {
    const active = list.filter((g) => g.kind === "meeting");
    const up = active.length ? active : list;
    const need = waveInfo(s).holdAt - s.round <= 1 ? 2 : 1;
    return up.map(({ tiles }) => {
      const mates = standing(allies, tiles);
      return {
        tiles,
        value: 12 - (up.length > 1 ? 3 * mates : 0),
        hold: mates < need ? 7 : 3,
      };
    });
  },
  drill(s, me, { list, allies, foes }) {
    const of = (kind) => list.find((g) => g.kind === kind);
    const dock = of("dock"),
      glass = of("parcel"),
      key = of("key");
    if (me.parcel)
      return [{ tiles: dock.tiles, value: 90, hold: 20, pull: 2.5 }];
    const fight = foes.map((u) => ({
      tiles: [u.pos],
      value: 9,
      hold: 0,
      beside: 1,
    }));
    if (glass) {
      const { tiles, carrier } = glass;
      if (!carrier && porter([me, ...allies], tiles[0], dock.tiles[0]) === me)
        return [{ tiles, value: 40, hold: 8, pull: 2, enter: true }];
      // Walk with whoever carries it.
      return [{ tiles, value: 8, hold: 0, beside: carrier ? 3 : 4 }, ...fight];
    }
    if (key && !nearer(allies, me, key.tiles))
      return [{ tiles: key.tiles, value: 25, hold: 5 }];
    // The quickest robot waits for the records. The two nearest of the others
    // take a plate each.
    const plates = list.filter((g) => g.kind === "plate");
    const terminal = of("terminal");
    const runner = porter([me, ...allies], terminal.tiles[0], dock.tiles[0]);
    let spare =
      allies.length < 2
        ? [me, ...allies]
        : [me, ...allies].filter((u) => u !== runner);
    for (const { tiles } of [...plates].reverse()) {
      const u = least(spare, (v) => guessAny(v, tiles) + v.maxMoves);
      if (u === me) return [{ tiles, value: 22, hold: 12 }];
      spare = spare.filter((v) => v !== u);
    }
    return [
      runner === me
        ? { tiles: terminal.tiles, value: 14, hold: 3 }
        : { tiles: terminal.tiles, value: 8, hold: 0, beside: 3 },
      ...plates
        .filter((g) => !g.holder)
        .map(({ tiles }) => ({ tiles, value: 13, hold: 4 })),
    ];
  },
  flights(s, me, { list, allies }) {
    const of = (kind) => list.filter((g) => g.kind === kind);
    const gates = of("gate");
    const known = gates.find((g) => g.confirmed);
    if (me.parcel) {
      if (known) return [{ tiles: known.tiles, value: 60, pull: 2, hold: 12 }];
      const posted = gates.filter((g) => g.candidate);
      return (posted.length ? posted : gates).map(({ tiles }) => ({
        tiles,
        value: 14,
        hold: 0,
      }));
    }
    const goals = [];
    const left = s.departure - s.round;
    const box = of("parcel").find((g) => g.team === me.team);
    if (!box.carrier)
      goals.push({
        tiles: box.tiles,
        value: nearer(allies, me, box.tiles) ? 10 : 22,
        hold: 5,
        enter: true,
      });
    const posted = gates.some((g) => g.candidate);
    if (!known && !s.mission.read.includes(me.team) && (posted || left <= 5))
      goals.push({
        tiles: of("display")[0].tiles,
        value: box.carrier ? 14 : 8,
        hold: 3,
      });
    const [{ tiles }] = of("customs");
    goals.push({
      tiles,
      value: left <= 3 ? 14 : 8,
      hold: standing(allies, tiles) ? 0 : 4,
    });
    return goals;
  },
  escort(s, me, { list, allies, reach, routes }) {
    const of = (kind) => list.filter((g) => g.kind === kind);
    const partner = s.seats.find((u) => u !== me);
    const [bus] = of("bus"),
      [dispatch] = of("dispatch"),
      [parcel] = of("parcel");
    const queue = line(s, me);
    // A worker joins at the end of the line, which cannot always get there. One
    // that is near and out of reach stays for the next trip.
    const joins = (at) =>
      [queue.at(-1), ...routes.map((r) => ({ pos: r.tail.at(-1) }))].some((u) =>
        adjacent(u.pos, at),
      );
    const toBus = reach(bus.tiles).walk(me.pos);
    const free = of("worker").filter(({ interact, tiles }) => {
      if (!interact || !queue.length) return interact;
      const far = reach(tiles).walk(me.pos);
      return joins(tiles[0]) || (far > me.maxMoves + 2 && far < toBus);
    });
    if (!partner.hp && !partner.restarted && partner.pos && !queue.length)
      return [{ tiles: [partner.pos], value: 30, hold: 0, beside: 1 }];
    if (me.carry?.kind === "worker")
      return [{ tiles: bus.tiles, value: 30, hold: 5 }];
    // The rounds it takes from here to dispatch the parcel, with one to spare
    // for whoever gets in the way, against those that are left.
    let trip = 0;
    if (dispatch) {
      const dock = reach(dispatch.tiles).walk;
      const at = parcel?.tiles[0] ?? me.pos;
      const fetch = parcel ? reach(parcel.tiles).walk(me.pos) : 0;
      trip = (fetch + dock(at)) / me.maxMoves;
    }
    const pressed = s.roundCap - s.round <= trip * 1.5 + 2;
    const carrier = !allies.length || me.id === "A1";
    if (me.parcel && pressed)
      return [{ tiles: dispatch.tiles, value: 28, hold: 6 }];
    const enough = s.aboard + queue.length >= 2;
    if (queue.length && (queue.length >= 2 || !free.length || enough))
      // On the stripe already, housePlay steps the line aboard.
      return [{ tiles: bus.tiles, value: 30, hold: 0 }];
    if (me.parcel && !free.length)
      return [{ tiles: dispatch.tiles, value: 28, hold: 6 }];
    if (carrier && parcel && (pressed || s.aboard >= 1 || !free.length))
      return [{ tiles: parcel.tiles, value: 26, hold: 4, enter: true }];
    if (free.length)
      return free.map(({ tiles }) => ({
        tiles,
        value: 20,
        hold: 0,
        beside: 1,
        act: true,
      }));
    if (parcel)
      return [{ tiles: parcel.tiles, value: 16, hold: 4, enter: true }];
    return [{ tiles: [partner.pos ?? s.dock], value: 6, hold: 0 }];
  },
};

export const weighGoals = (s, me, sides) =>
  weigh[s.mode](s, me, { ...sides, list: goals(s, me) });
