import { distance, floorOf, same, has, connectorAt } from "./board.js";

export const adjacent = (a, b) =>
  !!a && !!b && floorOf(a) === floorOf(b) && distance(a, b) === 1;

// Workers advance into the preceding link's footprint, including through
// paired landings. A bus tile at the head of a queue is a sink, not a gap.
export function advanceTail(from, to, tail, bus, board) {
  if (has(tail, to)) return null;
  let prior = from;
  const result = [];
  for (const pos of tail) {
    if (distance(prior, pos) !== 1) return null;
    if (board && floorOf(prior) !== floorOf(pos) && !connectorAt(board, pos))
      return null;
    if (!has(bus, prior)) result.push(prior);
    prior = pos;
  }
  return result;
}

export function workersFor(board) {
  return board.workers.map((pos, i) => ({
    kind: "worker",
    id: "W" + (i + 1),
    name: ["Mo", "Jo", "Flo", "Bo"][i],
    hp: 2,
    pos,
    leader: null,
    group: null,
    order: 0,
    aboard: false,
  }));
}
export const line = (s, a) =>
  s.workers.filter((w) => w.leader === a.id).sort((w, v) => w.order - v.order);

export function park(s, workers) {
  for (const [i, w] of workers.entries()) {
    w.leader = null;
    w.group = workers[0].id;
    w.order = i;
    delete w.queue;
  }
}
export function disconnect(s, w) {
  if (w.leader || w.group) {
    const suffix = s.workers
      .filter(
        (v) =>
          v.order > w.order &&
          (w.leader ? w.leader === v.leader : w.group === v.group),
      )
      .sort((a, b) => a.order - b.order);
    park(s, suffix);
  }
  w.leader = w.group = null;
  w.order = 0;
  delete w.queue;
}

export function boardBus(s, w) {
  if (!w.hp || w.aboard || !has(s.board.bus, w.pos)) return false;
  disconnect(s, w);
  w.aboard = true;
  w.pos = null;
  s.aboard++;
  if (s.dispatched && s.aboard === 4) s.departure = s.round;
  s.lastEvent.announcement = w.name + " boarded the bus.";
  return true;
}

export function planConvoy(s, a, to) {
  const convoy = line(s, a);
  const tail = convoy.map((w) => w.pos);
  const queue = convoy[0]?.queue;
  if (
    queue &&
    [...s.seats, ...s.workers, ...s.patrol, ...s.doubles].some(
      (u) => u !== a && same(u.pos, queue),
    )
  )
    return null;
  const from = queue ?? a.pos;
  if (!advanceTail(from, to, tail, s.board.bus, s.board)) return null;
  let prior = from;
  return convoy.map((w) => {
    const at = prior;
    prior = w.pos;
    return { w, at };
  });
}

export function followStep(s, plan, burn) {
  let hit = false;
  for (const { w, at } of plan) w.pos = at;
  for (const [i, { w, at }] of plan.entries()) {
    if (burn(s, w)) hit = true;
    if (!w.hp || !has(s.board.bus, at)) continue;
    const next = plan[i + 1]?.w;
    if (next && next.leader && next.leader === w.leader) next.queue = at;
    w.leader = null;
    boardBus(s, w);
  }
  return hit;
}

// help and follow reach a worker beside the end of your line, or beside you
// if you lead nobody.
const joinsAt = (s, a) => line(s, a).at(-1)?.pos ?? a.pos;
const tile = (p) => JSON.stringify(p);
export const lineEndText = (end) =>
  "the end of your line: " + end.name + " at " + tile(end.pos);

// Why help or follow cannot take this worker, when the reason is where it
// stands. Other refusals return nothing.
export function joinRefusal(s, a, action, target) {
  if (action !== "help" && action !== "follow") return;
  const w = s.workers.find((v) => v.hp && same(v.pos, target));
  const kind = action === "help" ? !w?.group : w?.group === w?.id;
  if (!w || w.leader || !kind || adjacent(w.pos, joinsAt(s, a))) return;
  const end = line(s, a).at(-1);
  return end
    ? `${action} reaches a worker beside ${lineEndText(end)}. ${w.name} at ${tile(w.pos)} is not beside it.`
    : `${action} reaches a worker beside you. ${w.name} at ${tile(w.pos)} is not.`;
}

export function escortOptions(s, a, add) {
  const tail = joinsAt(s, a);
  for (const w of s.workers) {
    if (w.leader === a.id) add("stay", w.pos);
    if (w.leader || !adjacent(w.pos, tail)) continue;
    if (!w.group) add("help", w.pos);
    if (w.group === w.id) add("follow", w.pos);
  }
  if (a.parcel && same(a.pos, s.dock)) add("dispatch", a.pos);
  for (const partner of s.seats)
    if (!partner.hp && !partner.restarted && adjacent(a.pos, partner.pos))
      add("restart", partner.pos);
}

// A full bus leaves at this round's close. Otherwise the driver waits up
// to two more rounds, even if a missing worker has already been lost.
export const departureIfDispatched = (s) =>
  s.aboard === 4 ? s.round : Math.min(s.roundCap, s.round + 2);
// Living workers still off the bus. At departure they are left behind.
export const offTheBus = (s) => s.workers.filter((w) => w.hp > 0 && !w.aboard);

export function escortAction(s, a, action, target) {
  if (action === "dispatch") {
    a.parcel = false;
    s.dispatched = s.round;
    s.departure = departureIfDispatched(s);
    return "Parcel dispatched. Bus leaves after R" + s.departure + ".";
  }
  if (action === "restart") {
    const partner = s.seats.find((v) => same(v.pos, target));
    partner.hp = 1;
    partner.restarted = true;
    return partner.name + " restarted at 1 HP.";
  }
  const w = s.workers.find((v) => same(v.pos, target));
  const convoy = line(s, a);
  if (action === "stay") {
    park(s, convoy.slice(convoy.indexOf(w)));
    return w.name + " parked the line.";
  }
  const group =
    action === "follow"
      ? s.workers
          .filter((v) => v.group === w.id)
          .sort((u, v) => u.order - v.order)
      : [w];
  let order = convoy.at(-1)?.order ?? 0;
  for (const link of group) {
    link.leader = a.id;
    link.group = null;
    link.order = ++order;
  }
  return w.name + " joined " + a.name + ".";
}

export function escortEnd(s, roundClosed) {
  if (s.seats.every((p) => !p.hp)) return ["loss", "Both couriers disabled."];
  if (s.workers.filter((w) => w.hp > 0).length < 2)
    return ["loss", "Fewer than two workers can still board."];
  if (
    !roundClosed ||
    (s.round < s.departure && !(s.dispatched && s.aboard === 4))
  )
    return;
  if (!s.dispatched) return ["loss", "The parcel missed dispatch."];
  if (s.aboard < 2)
    return ["loss", "The bus left with fewer than two workers."];
  const left = offTheBus(s).length;
  return [
    "A",
    "Dispatched R" +
      s.dispatched +
      " · " +
      s.aboard +
      "/4 aboard" +
      (s.aboard === 4
        ? " · Everyone made the bus."
        : left
          ? " · " + left + " left behind."
          : "."),
  ];
}
