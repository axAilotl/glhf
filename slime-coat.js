// Work out who is covered in slime, and nothing else that merely stuns.
//
// A multiplayer courier is only ever rooted by Slime, so its stun says it all.
// A picketer's stun also comes from Ask, and in solo from being put down. The
// recordings hold no cause. Walk the frames instead and keep the number of
// patrol phases that belong to the slime, as `frame.coat`. Presentation only:
// it is never sent to a server or written to a tape.
import { distance, same } from "./board.js";
import { kitStats as arena } from "./match-kit.js";

const soloStun = 2,
  askStun = 2;

export const slimed = (s, unit) =>
  !!unit?.stun && (!!unit.team || (s.coat?.[unit.id] ?? 0) > 0);

// `units` pairs each stun before and after the step. Whatever was lost since
// the step's own peak has worn off the coat as well.
function wear(coat, units, hit, asked, power) {
  const next = {};
  for (const { id, was, stun } of units) {
    const peak = Math.max(
      was,
      id === hit ? power : 0,
      id === asked ? askStun : 0,
    );
    const left =
      Math.max(coat[id] ?? 0, id === hit ? power : 0) -
      Math.max(0, peak - stun);
    if (stun > 0 && left > 0) next[id] = left;
  }
  return next;
}

const at = (list, p) => list.find((u) => u.pos && same(u.pos, p));
const slimeShot = (s, e) =>
  e?.action === "use" && s.seats.find((a) => a.id === e.seat)?.gear === "Slime";

function matchCoat(before, after) {
  const e = after.lastEvent;
  // Joining halfway leaves one certain clue, the latest shot. Anything older
  // is unknown and stays clean rather than sliming a distracted picketer.
  if (!before) {
    const unit = slimeShot(after, e) && at(after.patrol, e.target);
    return unit?.stun ? { [unit.id]: arena.Slime.stun } : {};
  }
  const target = at(before.patrol, e.target)?.id;
  return wear(
    before.coat ?? {},
    after.patrol.map((u) => ({
      id: u.id,
      was: before.patrol.find((v) => v.id === u.id)?.stun ?? 0,
      stun: u.stun ?? 0,
    })),
    slimeShot(before, e) ? target : null,
    e.action === "ask" ? target : null,
    arena.Slime.stun,
  );
}

// Solo's keyboard can fire without naming a tile. The game then picks the
// nearest eligible picketer, preferring the one about to hit the courier.
export function soloVictim(old, s, range, test) {
  const e = s.lastEvent;
  const rows = old.patrol
    .map((u, i) => ({
      unit: u,
      pos: old.visitors[i],
      next: s.patrol.find((v) => v.id === u.id),
    }))
    .filter(({ pos, unit, next }) =>
      e?.target
        ? same(pos, e.target)
        : distance(pos, s.pos) <= range && test(unit, next),
    );
  const threat = ({ pos }) => Number(same(pos, old.threat?.source));
  return rows.sort(
    (a, b) =>
      threat(b) - threat(a) || distance(a.pos, s.pos) - distance(b.pos, s.pos),
  )[0];
}
function soloCoat(old, s) {
  if (!old) return {};
  const coat = old.coat ?? {};
  const e = s.lastEvent;
  const closed = s.turn > old.turn;
  const stunned = (next) => next?.stun === 2 - Number(closed);
  const hit =
    e?.action === "use" &&
    s.gear === "Slime" &&
    soloVictim(old, s, 3, (u, next) => stunned(next) && next.hp < u.hp);
  const asked =
    e?.action === "ask" && soloVictim(old, s, 1, (_, next) => stunned(next));
  const next = wear(
    coat,
    s.patrol.map((u) => ({
      id: u.id,
      stun: u.stun,
      // A passenger's stun is not recorded while it rides on the forks.
      was:
        old.patrol.find((v) => v.id === u.id)?.stun ?? u.stun + Number(closed),
    })),
    hit ? hit.unit.id : null,
    asked ? asked.unit.id : null,
    soloStun,
  );
  const rider = s.carry?.kind === "picketer" && s.carry.unit.id;
  if (coat[rider]) next[rider] = coat[rider];
  return next;
}

const trace = (step) => (before, after) => {
  if (!after?.patrol || !after.runId) return after;
  const linked = before?.runId === after.runId ? before : null;
  const coat =
    linked && linked.seq === after.seq
      ? (linked.coat ?? {})
      : step(linked?.seq + 1 === after.seq ? linked : null, after);
  return { ...after, coat };
};
export const coatMatch = trace(matchCoat);
export const coatSolo = trace(soloCoat);

// A recording is coated once from the start, so any frame can be drawn alone.
export function coatFrames(frames, step) {
  const out = [];
  for (const frame of frames) out.push(step(out.at(-1), frame));
  return out;
}
