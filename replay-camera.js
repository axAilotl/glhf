// The camera operator of a replay. The director's plan says what a frame is
// about. This decides how to show it: which shot, whether to cut or to glide,
// and where the lens is right now. No DOM, no three.js and no clock of its
// own, so a whole recording can be flown and measured in a test.
import { fitLens, inPicture, jolt, joltSeconds, pull } from "./camera-lens.js";
import { scored } from "./frame-facts.js";
import {
  castOf,
  fieldMarks,
  frameShot,
  hiddenBy,
  mark,
  payoutMarks,
  playKind,
  playMarks,
  teamAxis,
} from "./shot-framing.js";

// All times are in milliseconds on the viewer's clock, whatever the speed of
// the replay, because it is the viewer who gets dizzy.
export const rules = {
  // A shot lasts at least this long before the picture may cut away. A big
  // play may come in sooner, but never twice in a row.
  shot: 3200,
  bigShot: 1500,
  // Even then a play is not missed while it happens.
  now: 700,
  // Glide when the new picture overlaps the old one: its middle is no further
  // off than this share of the picture, it is no more than this much tighter or
  // wider, and it is seen from no more than this many radians to one side.
  reach: 0.62,
  zoom: 1.9,
  turn: 0.7,
  // The fastest the picture may slide, in pictures per second.
  slide: 0.6,
  // Tiles smaller than this many pixels hide the robots. Then the shot stays
  // with whoever acts instead of holding everybody.
  tile: 15,
  // How long the picture moves in on a big play once it lands, and how far.
  hold: 1400,
  push: 0.08,
};
const smooth = (x) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};
const upcoming = 3;

// `level` gives the height of a tile's floor. `calm` is for reduced motion:
// no glides, no shake and no low angles, only still pictures that change when
// they have to.
export function createReplayCamera(frames, { level, calm = false } = {}) {
  const axis = teamAxis(frames[0]);
  const { width, height } = frames[0].board;
  const corners = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ].map((p) => mark(p, level, 0.7, 0));
  let entry, index, view, now;
  // The shot on screen: what it shows, and the lens it is heading for.
  let shot = null,
    goal = null,
    springs = null,
    firmness = 2;
  let cutAt = -Infinity,
    hurried = false,
    leaped = false,
    landed = null;

  // What the picture is about. Two frames with the same key share a shot. A
  // still board has labels where the letters would be.
  function subject() {
    const next = topic();
    return calm ? { ...next, marks: next.marks.filter((m) => !m.at) } : next;
  }
  function topic() {
    const about = entry.shot.play ?? index;
    const [before, after] = [frames[about - 1], frames[about]];
    const frame = frames[index];
    // A recording opens on the whole floor, even with a play right behind it.
    if (!before || !index)
      return { key: "open", kind: "open", marks: everyone(frame) };
    const wide = { key: "wide", kind: "wide", marks: everyone(frame) };
    if (entry.shot.kind === "wide") return wide;
    const e = after.lastEvent;
    const { others } = castOf(before, after);
    // The closing floor takes robots all over the board, on somebody's turn that
    // is not about them.
    const lost = before.seats.filter((a) => e.closed?.includes(a.id) && a.pos);
    if (lost.length && after.phase !== "ended" && !e.disabled?.length) {
      const marks = lost.map((a) => mark(a.pos, level));
      return { key: "closed:" + about, kind: "score", marks };
    }
    // A match that ends, or a round that pays out, on somebody's quiet turn is
    // not about that somebody, unless that is who goes down.
    // The chute that ends a Capture is the play itself.
    if ((!others.length || e.closed) && !e.disabled?.length) {
      const points = scored(before, after);
      if (after.phase === "ended" && !(after.mode === "ctf" && points))
        return { key: "end", kind: "score", marks: winners(after) };
      // Several branches at once take the whole floor. That is for a big play.
      const most = entry.shot.kind === "close" ? Infinity : 1;
      const paid = points && payoutMarks(before, after, level, most);
      if (paid) return { key: "score:" + about, kind: "score", marks: paid };
    }
    if (entry.shot.kind === "close") {
      const marks = playMarks(before, after, level);
      if (!marks.length) return wide;
      const kind = calm ? "follow" : playKind(marks);
      return { key: "play:" + about, kind, marks };
    }
    // Somebody walking. The recording knows where to, so lead the walk.
    const seat = e.seat;
    const path = [frames[index - 1] ?? frame];
    for (const s of frames.slice(index, index + upcoming + 1)) {
      if (path.length > 1 && s.lastEvent?.seat !== seat) break;
      path.push(s);
    }
    const marks = path
      .map((s) => s.seats.find((a) => a.id === seat)?.pos)
      .filter(Boolean)
      .toReversed()
      .map((p) => mark(p, level));
    // Include whoever a small play lands on.
    if (entry.size && others.length)
      marks.push(...playMarks(before, after, level));
    if (!marks.length) return wide;
    return { key: "follow:" + seat, kind: "follow", marks };
  }
  const winners = (frame) => {
    const up = frame.seats.filter((a) => a.pos && a.hp);
    const won = up.filter((a) => a.team === frame.winner);
    const at = (won.length ? won : up).map((a) => mark(a.pos, level));
    return at.length ? at : corners;
  };
  const everyone = (frame) => {
    const first = frame.lastEvent?.seat ?? frame.activeSeat;
    const marks = fieldMarks(frame, first, level);
    return marks.length ? marks : corners;
  };

  const aim = (next, most = Math.max(12, view.height / rules.tile)) =>
    frameShot(next.kind, next.marks, {
      axis,
      now: next.first ?? (springs && current()),
      frame: frames[index],
      level,
      view,
      most,
    });
  const current = () =>
    springs.map((s, i) => (i === 4 ? Math.exp(s.at) : s.at));

  // Whether the picture, or its free part, is another size than before.
  const resized = ({ aspect, height, safe }) =>
    !!view &&
    (aspect !== view.aspect ||
      height !== view.height ||
      ["left", "right", "top", "bottom"].some(
        (side) => safe[side] !== view.safe[side],
      ));

  // How far apart two pictures are, in pictures.
  function apart(a, b) {
    const [x, y] = inPicture([b[0], b[1], b[5]], a, view.aspect);
    return Math.hypot(x - 0.5, y - 0.5);
  }

  function leap(lens, big) {
    cutAt = now;
    hurried = big;
    leaped = true;
    // Come to rest rather than freeze: every cut settles in from a bit wider.
    const from = calm ? lens : lens.with(4, lens[4] * 1.05);
    springs = from.map((v, i) => ({ at: i === 4 ? Math.log(v) : v, speed: 0 }));
    firmness = 2.2;
  }
  function glide(lens, least = 1.5) {
    const from = current();
    const far = Math.max(
      0.12,
      apart(from, lens),
      Math.abs(Math.log(lens[4] / from[4])) * 0.8,
    );
    // A damped spring peaks at firmness × distance / e.
    firmness = Math.min(4.2, Math.max(least, (rules.slide * Math.E) / far));
  }

  // Show this frame. `jump` is a seek or a fresh start: always a cut. `again`
  // is a second look at the same play, from another side.
  function direct(at, planned, { sight, time, jump = false, again = false }) {
    index = at;
    entry = planned;
    const reframe = resized(sight);
    view = sight;
    now = time;
    leaped = false;
    landed = null;
    const next = subject();
    if (again && springs)
      return start({
        key: "again:" + at,
        kind: "again",
        marks: next.marks,
        first: current(),
      });
    if (jump || !springs || shot.kind === "again") return start(next);
    const settled = next.key === shot.key;
    if (calm) return stay(next);
    const best = aim(next);
    if (settled) {
      if (next.kind === "wide" && fits(next.marks)) return;
      shot = next;
      // Keep the angle of a shot that goes on, unless the frame has changed.
      if (reframe || ["wide", "follow"].includes(next.kind)) goal = best.lens;
      return glide(goal, next.kind === "wide" ? 0.9 : 2);
    }
    const lens = current();
    const ratio = Math.exp(Math.abs(Math.log(best.lens[4] / lens[4])));
    const turn = Math.abs(best.lens[2] - lens[2]);
    const big = entry.size > 1 || entry.shot.kind === "close";
    if (
      apart(lens, best.lens) <= rules.reach &&
      ratio <= rules.zoom &&
      turn <= rules.turn
    ) {
      shot = next;
      goal = best.lens;
      return glide(goal);
    }
    const age = now - cutAt;
    const happening = entry.size > 1 && (entry.shot.play ?? index) === index;
    const patience = happening
      ? rules.now
      : big && !hurried
        ? rules.bigShot
        : rules.shot;
    if (age >= patience) {
      shot = next;
      goal = best.lens;
      return leap(goal, big && age < rules.shot);
    }
    // Too far to glide and too soon to cut. Pull back until both are in.
    shot = {
      key: "bridge:" + next.key,
      kind: "wide",
      marks: [...next.marks, ...shot.marks.slice(0, 4)],
    };
    goal = aim(shot, Infinity).lens;
    glide(goal, 1.2);
  }
  function start(next) {
    shot = next;
    if (next.kind !== "open") {
      goal = aim(next).lens;
      return leap(goal, false);
    }
    // The whole floor first, from a little further round and higher up.
    const from = { yaw: axis.home - 0.3, el: 0.92, least: 12 };
    goal = calm
      ? aim(next).lens
      : fitLens(
          corners.map((m) => m.spot),
          from,
          view,
        ).lens;
    leap(goal, false);
  }
  // The first frame waits on the whole floor. Playing it moves in on the teams.
  function roll(ms) {
    if (shot?.kind !== "open" || calm) return;
    goal = aim(shot).lens;
    firmness = 5.2 / Math.max(1.2, ms / 1000);
  }
  const fits = (marks, slack = 0.55) => {
    const { safe, aspect } = view;
    const seen = marks.every((m) => {
      const [x, y] = inPicture(m.spot, goal, aspect);
      return (
        x > safe.left &&
        x < 1 - safe.right &&
        y > safe.top &&
        y < 1 - safe.bottom
      );
    });
    return seen && aim({ kind: "wide", marks }).lens[4] > goal[4] * slack;
  };
  // Reduced motion: hold still until somebody the shot needs is out of it.
  function stay(next) {
    const age = now - cutAt;
    if (next.kind !== "open" && fits(next.marks, 0.45)) return;
    if (age < rules.shot && next.kind !== "score" && !(entry.size > 1)) return;
    shot = next;
    goal = aim(next).lens;
    leap(goal, false);
  }

  // The lens for this moment. `clock` is how far the step on the board has come,
  // in its own time. The plan says when in it the play lands.
  function tick(ms, { time, sight, clock = -Infinity }) {
    now = time;
    const since = clock - (entry?.at ?? 0);
    if (!springs) return;
    if (resized(sight)) {
      view = sight;
      if (shot.kind !== "open") goal = aim(shot).lens;
      if (calm) leap(goal, false);
    }
    const big = entry.size > 1 && !calm;
    if (big && since >= 0) landed ??= time;
    const held = big && landed != null ? (time - landed) / rules.hold : 0;
    const to = goal.with(
      4,
      Math.log(goal[4] * (1 - rules.push * smooth(held))),
    );
    // A play in slow motion drifts round its subject.
    if (entry.slow && !calm) to[2] += axis.home >= to[2] ? 0.1 : -0.1;
    const was = current();
    for (const [i, spring] of springs.entries())
      pull(spring, to[i], i === 2 || i === 3 ? firmness * 0.7 : firmness, ms);
    // A target that keeps moving, or a picture that gets tighter on the way,
    // could still add up to a whip. Never slide faster than the limit. A
    // browser may date a frame before the last one, and then nothing slides.
    const share = (rules.slide * ms) / 1000 / apart(current(), was);
    if (ms > 0 && share < 1)
      for (const i of [0, 1, 5]) {
        springs[i].at = was[i] + (springs[i].at - was[i]) * share;
        springs[i].speed *= share;
      }
    const lens = current();
    if (big) {
      const shake = jolt(since / 1000) * Math.min(1.6, lens[4] / 8);
      lens[0] += shake * Math.cos(lens[2]);
      lens[1] -= shake * Math.sin(lens[2]);
    }
    moving =
      springs.some((s, i) => Math.abs(s.at - to[i]) > 0.004) ||
      (held > 0 && held < 1) ||
      (since >= 0 && since < joltSeconds * 1000);
    return lens;
  }
  let moving = false;
  return {
    direct,
    roll,
    tick,
    get moving() {
      return moving;
    },
    // Whoever the shot is about and stands behind something, so that the walls
    // and the floor above give way there and nowhere else.
    get cast() {
      const about = entry?.shot.play ?? index;
      const [before, after] = [frames[about - 1], frames[about]];
      if (!before) return [];
      const { actor, others } = castOf(before, after);
      const ids = shot.kind === "wide" ? [actor] : [actor, ...others];
      return ids.slice(0, 4).filter((id) => {
        const at = [frames[index], before]
          .map((s) => s.seats.find((a) => a.id === id)?.pos)
          .find(Boolean);
        return at && hiddenBy([{ tile: at }], goal[2], goal[3], after, level);
      });
    },
    // The two robots a close shot is about, for their names. A wider picture
    // has the badges, and no room for more.
    get named() {
      if (!["close", "two", "again"].includes(shot?.kind)) return [];
      const about = entry.shot.play ?? index;
      const { actor, others } = castOf(frames[about - 1], frames[about]);
      return [actor, ...others.slice(0, 1)];
    },
    get shot() {
      return { kind: shot?.kind, key: shot?.key, cut: leaped, goal, axis };
    },
  };
}
