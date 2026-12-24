import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { floorOf } from "./board.js";
import { inPicture, joltSeconds } from "./camera-lens.js";
import { moments } from "./fixtures/moments.js";
import { landing } from "./landing.js";
import { matchStep } from "./match-pace.js";
import { matchFrames, normalizeMatchTape } from "./match-tape.js";
import { createReplayCamera, rules } from "./replay-camera.js";
import {
  castOf,
  frameShot,
  mark,
  playMarks,
  swing,
  teamAxis,
} from "./shot-framing.js";

const level = (p) => floorOf(p) * 2.7;
const desk = {
  aspect: 1022 / 620,
  height: 620,
  safe: { left: 0.02, right: 0.02, top: 0.07, bottom: 0.33 },
};
const phone = {
  aspect: 390 / 445,
  height: 445,
  safe: { left: 0.02, right: 0.02, top: 0.26, bottom: 0.42 },
};
const recordings = [];
function find(x) {
  if (!x || typeof x !== "object") return;
  if (x.initial?.board && x.events)
    return recordings.push(Array.from(matchFrames(normalizeMatchTape(x))));
  Object.values(x).forEach(find);
}
for (const name of ["pre-3v3", "pre-mortar-blast"]) {
  const file = new URL(`fixtures/${name}.json.gz`, import.meta.url);
  find(JSON.parse(gunzipSync(readFileSync(file))));
}

// A plain plan: follow whoever moves, and go close whenever somebody else is
// in it, from two frames before.
function planOf(frames) {
  const hits = frames.map(
    (s, i) => i > 0 && castOf(frames[i - 1], s).others.length > 0,
  );
  return frames.map((s, i) => {
    const play = [i, i + 1, i + 2].find((k) => hits[k]);
    const length = i ? matchStep(frames[i - 1], s).length : 3000;
    return {
      ms: hits[i] ? Math.max(1500, length + 500) : length + 20,
      rate: 1,
      size: hits[i] ? 2 : 0,
      shot: i
        ? { kind: play ? "close" : "follow", play: play ?? i }
        : { kind: "wide", play: 0 },
    };
  });
}
// Fly one recording and hand every moment of it to `see`.
function fly(frames, sight, see, options = {}, rate = 30) {
  const camera = createReplayCamera(frames, { level, ...options });
  const plan = planOf(frames);
  let time = 0;
  plan.forEach((entry, i) => {
    camera.direct(i, entry, { sight, time, jump: !i });
    if (!i) camera.roll(entry.ms);
    const ticks = Math.ceil((entry.ms / 1000) * rate);
    for (let t = 0; t < ticks; t++) {
      time += entry.ms / ticks;
      const lens = camera.tick(entry.ms / ticks, { time, sight });
      see({ i, entry, lens, time, ...camera.shot, cut: camera.shot.cut && !t });
    }
  });
}

test("the picture never cuts twice in a hurry, and slides no faster than its limit", () => {
  assert.ok(recordings.length);
  for (const frames of recordings)
    for (const sight of [desk, phone]) {
      const cuts = [];
      let was;
      fly(frames, sight, ({ i, lens, cut, time }) => {
        if (cut) cuts.push(time);
        else if (was) {
          const [x, y] = inPicture(
            [was.lens[0], was.lens[1], was.lens[5]],
            lens,
            sight.aspect,
          );
          const speed =
            Math.hypot(x - 0.5, y - 0.5) / ((time - was.time) / 1000);
          assert.ok(
            speed < rules.slide * 1.02,
            `frame ${i} slides ${speed} pictures a second`,
          );
        }
        was = { lens, time };
      });
      const shots = cuts.slice(1).map((t, k) => t - cuts[k]);
      for (const ms of shots) assert.ok(ms >= rules.now, `a ${ms} ms shot`);
    }
});

test("team A stays on the left and team B on the right", () => {
  for (const frames of recordings) {
    const axis = teamAxis(frames[0]);
    if (frames[0].seats.every((a) => a.team === "A")) continue;
    fly(frames, desk, ({ lens }) => {
      assert.ok(Math.abs(lens[2] - axis.level) <= swing + 1e-6);
    });
    const middle = (team, lens) => {
      const at = frames[0].seats.filter((a) => a.team === team);
      const xs = at.map((a) => inPicture(a.pos, lens, desk.aspect)[0]);
      return xs.reduce((n, x) => n + x, 0) / xs.length;
    };
    for (const yaw of [axis.level - swing, axis.home, axis.level + swing]) {
      const lens = [10, 10, yaw, 0.7, 20, 0];
      assert.ok(middle("A", lens) < middle("B", lens));
    }
  }
});

test("whoever acts and whoever is hit are both in the picture when it lands", () => {
  let plays = 0;
  for (const frames of recordings)
    for (const sight of [desk, phone]) {
      const last = new Map();
      fly(frames, sight, ({ i, entry, lens }) => {
        if (entry.size) last.set(i, lens);
      });
      for (const [i, lens] of last) {
        plays++;
        const marks = playMarks(frames[i - 1], frames[i], level);
        for (const { spot, tile } of marks.filter((m) => m.spot)) {
          const [x, y] = inPicture(spot, lens, sight.aspect);
          assert.ok(
            x > 0 && x < 1 && y > 0 && y < 1,
            `frame ${i}: ${tile} is out of the picture`,
          );
        }
      }
    }
  assert.ok(plays > 4);
});

test("the letters of a play stay in the picture, next to any edge", () => {
  const [[frame]] = recordings;
  const { width, height } = frame.board;
  const seat = (id, pos, hp = 5) => ({
    ...frame.seats.find((a) => a.id === id),
    pos,
    hp,
  });
  const edges = [
    [1, height >> 1],
    [width - 2, height >> 1],
    [width >> 1, 1],
    [width >> 1, height - 2],
  ];
  let words = 0;
  for (const [x, y] of edges)
    // Whoever shoots stands in front of the edge or along it.
    for (const [dx, dy] of [
      [Math.sign(width / 2 - x), Math.sign(height / 2 - y)],
      [Math.sign(height / 2 - y), Math.sign(width / 2 - x)],
    ]) {
      const from = [x + dx, y + dy];
      const before = {
        ...frame,
        patrol: [],
        seats: [seat("A1", from), seat("B1", [x, y], 1)],
      };
      const after = {
        ...before,
        seq: before.seq + 1,
        seats: [seat("A1", from), seat("B1", null, 0)],
        lastEvent: {
          seat: "A1",
          action: "use",
          target: [x, y],
          disabled: ["B1"],
        },
      };
      const marks = playMarks(before, after, level);
      for (const sight of [desk, phone]) {
        const { lens } = frameShot("close", marks, {
          axis: teamAxis(frame),
          frame: after,
          level,
          view: sight,
          most: sight.height / rules.tile,
        });
        const { left, right, top } = sight.safe;
        for (const { at } of marks.filter((m) => m.at)) {
          words++;
          const span = lens[4];
          const [px, py, z, [wide, tall]] = at(span, sight.height);
          const [u, v] = inPicture([px, py, z], lens, sight.aspect);
          const side = wide / span / sight.aspect;
          assert.ok(u - side >= left && u + side <= 1 - right, `${x},${y}`);
          // Floats meet the edge to the last digits.
          assert.ok(v - tall / span > top - 1e-6, `${x},${y} is too high`);
          assert.ok(v + tall / span <= 1);
        }
      }
    }
  assert.equal(words, 16);
});

test("a ten-tile shot fits in the free part of the picture on both floors", () => {
  const [frames] = recordings;
  for (const sight of [desk, phone])
    for (const floor of [[], [1]]) {
      const marks = [
        mark([3, 5, ...floor], level),
        mark([13, 5, ...floor], level),
      ];
      const { lens } = frameShot("two", marks, {
        axis: teamAxis(frames[0]),
        frame: frames[0],
        level,
        view: sight,
        most: sight.height / rules.tile,
      });
      for (const { spot } of marks) {
        const [x, y] = inPicture(spot, lens, sight.aspect);
        const { left, right, top, bottom } = sight.safe;
        assert.ok(x > left && x < 1 - right && y > top && y < 1 - bottom);
      }
    }
});

test("the camera turns for a much tighter shot, not for a slightly tighter one", () => {
  const home = Math.PI / 4;
  const turned = (to, now) => {
    const marks = [mark([10, 10], () => 0), mark(to, () => 0)];
    const { yaw } = frameShot("close", marks, {
      axis: { home, level: null },
      now: now && [0, 0, now],
      frame: { board: { walls: [], voids: [], floors: 1 }, crates: [] },
      level: () => 0,
      view: phone,
      most: phone.height / rules.tile,
    });
    return yaw - home;
  };
  // Two robots in line with the camera, in an upright picture. Half a turn
  // step brings them 5 to 10 per cent closer.
  assert.equal(turned([12, 12]), 0);
  assert.equal(turned([12.6, 11.5]), 0);
  // Side by side they are 30 per cent larger from the best angle.
  assert.ok(Math.abs(turned([13, 10])) > 0.2);
  // An angle that is good enough is kept, wherever the camera has got to.
  assert.ok(Math.abs(turned([12, 12], home + 0.28) - 0.28) < 1e-9);
});

test("the same moment looks the same at any frame rate", () => {
  const ends = [24, 144].map((rate) => {
    const lenses = new Map();
    fly(
      recordings[0],
      desk,
      ({ i, lens }) => lenses.set(i, lens),
      { calm: false },
      rate,
    );
    return lenses;
  });
  for (const [i, lens] of ends[0])
    lens.forEach((v, k) =>
      assert.ok(
        Math.abs(v - ends[1].get(i)[k]) < 0.12,
        `frame ${i}, ${k}: ${v} or ${ends[1].get(i)[k]}`,
      ),
    );
});

test("reduced motion gets still pictures", () => {
  for (const frames of recordings) {
    let was;
    fly(
      frames,
      desk,
      ({ i, lens, cut }) => {
        if (was && !cut) assert.deepEqual(lens, was, `frame ${i} moves`);
        was = lens;
      },
      { calm: true },
    );
  }
});

test("a match opens on the whole floor, even with a play right behind it", () => {
  const [frames] = recordings;
  const camera = createReplayCamera(frames, { level });
  const entry = {
    ms: 4500,
    rate: 1,
    size: 0,
    shot: { kind: "close", play: 2 },
  };
  camera.direct(0, entry, { sight: phone, time: 0, jump: true });
  assert.equal(camera.shot.kind, "open");
});

test("a second look comes from another side, holds the play and ends in a cut", () => {
  let looks = 0;
  for (const frames of recordings)
    for (const sight of [desk, phone]) {
      const axis = teamAxis(frames[0]);
      for (const [i, entry] of planOf(frames).entries()) {
        if (!entry.size) continue;
        looks++;
        const camera = createReplayCamera(frames, { level });
        camera.direct(i, entry, { sight, time: 0, jump: true });
        const first = camera.shot.goal;
        // Named: whoever acts, and whoever it is done to.
        assert.equal(camera.named[0], frames[i].lastEvent.seat);
        assert.ok(camera.named.length <= 2);
        camera.direct(i, entry, { sight, time: 3000, again: true });
        const { goal, cut } = camera.shot;
        assert.ok(cut);
        assert.ok(Math.abs(goal[2] - first[2]) >= 0.54, "another angle");
        assert.ok(Math.abs(goal[2] - axis.level) <= swing + 1e-6);
        // A bar that comes up over the picture never swings it back.
        const safe = { ...sight.safe, top: sight.safe.top + 0.05 };
        camera.tick(16, { time: 3016, sight: { ...sight, safe } });
        assert.ok(Math.abs(camera.shot.goal[2] - first[2]) >= 0.54);
        for (const { spot } of playMarks(frames[i - 1], frames[i], level)) {
          if (!spot) continue;
          const [x, y] = inPicture(spot, goal, sight.aspect);
          assert.ok(x > 0 && x < 1 && y > 0 && y < 1);
        }
        if (!frames[i + 1]) continue;
        camera.direct(i + 1, planOf(frames)[i + 1], { sight, time: 6000 });
        assert.ok(camera.shot.cut);
      }
      const camera = createReplayCamera(frames, { level });
      camera.direct(0, planOf(frames)[0], { sight, time: 0, jump: true });
      assert.deepEqual(camera.named, [], "nobody by name in a wide picture");
    }
  assert.ok(looks > 4);
});

test("a line that comes up over the players moves the shot, not the angle", () => {
  const frames = recordings.at(-1);
  const at = frames.findIndex(
    (s, i) => i && castOf(frames[i - 1], s).others.length,
  );
  const camera = createReplayCamera(frames, { level });
  const entry = planOf(frames)[at];
  const bare = { ...phone, safe: { ...phone.safe, bottom: 0.1 } };
  camera.direct(at, entry, { sight: bare, time: 0, jump: true });
  camera.direct(at, entry, { sight: phone, time: 900 });
  const marks = playMarks(frames[at - 1], frames[at], level);
  for (const { spot } of marks.filter((m) => m.spot)) {
    const [, y] = inPicture(spot, camera.shot.goal, phone.aspect);
    assert.ok(y < 1 - phone.safe.bottom);
  }
  assert.equal(camera.shot.cut, false);
});

test("a frame stamped before the last one doesn't lose the picture", () => {
  const [frames] = recordings;
  const camera = createReplayCamera(frames, { level });
  const at = { time: 0, sight: phone };
  camera.direct(0, planOf(frames)[0], { ...at, jump: true });
  // Long enough for the picture to come to a complete rest.
  for (let i = 0; i < 2000; i++) camera.tick(33, at);
  // A browser may date a frame a few milliseconds before the play it draws.
  camera.tick(-4, at);
  const lens = camera.tick(16, at);
  assert.ok(lens.every(Number.isFinite), `the lens is ${lens}`);
});

test("whoever is knocked out on their own turn has the picture, also at the end", () => {
  // The bus leaves without A1, who runs into the patrol on the last step.
  const lost = recordings.find((frames) => {
    const { lastEvent: e, phase } = frames.at(-1);
    return phase === "ended" && e.disabled?.includes(e.seat);
  });
  const ends = [lost.slice(-2), moments["knocked out by the clock"]];
  for (const frames of ends)
    for (const sight of [desk, phone]) {
      const [before, after] = frames;
      const { seat, disabled } = after.lastEvent;
      assert.deepEqual(castOf(before, after).others, []);
      assert.ok(disabled.includes(seat));
      const camera = createReplayCamera(frames, { level });
      const entry = { size: 2, at: 0, shot: { kind: "close", play: 1 } };
      camera.direct(0, { ...entry, size: 0 }, { sight, time: 0, jump: true });
      camera.direct(1, entry, { sight, time: 5000, jump: true });
      const { goal, key } = camera.shot;
      assert.equal(key, "play:1");
      // The free part of the picture is a few tiles high, not the whole floor.
      const { top, bottom } = sight.safe;
      const tiles = goal[4] * (1 - top - bottom);
      assert.ok(tiles < 8, `${tiles} tiles`);
      const { pos } = before.seats.find((a) => a.id === seat);
      const [x, y] = inPicture(mark(pos, level).spot, goal, sight.aspect);
      assert.ok(x > 0 && x < 1 && y > sight.safe.top && y < 1);
    }
});

// The lens for the last step of `frames`, when the director goes close on it or
// has the entry that `change` makes of that.
function closeOn(frames, sight, change) {
  const camera = createReplayCamera(frames, { level });
  const entry = { size: 2, at: 0, shot: { kind: "close", play: 1 } };
  camera.direct(1, { ...entry, ...change }, { sight, time: 0, jump: true });
  return camera.shot;
}
const small = { size: 1, shot: { kind: "follow", play: 1 } };
const holds = (tiles, { goal }, sight) =>
  tiles.every((p) => {
    const [x, y] = inPicture(mark(p, level, 0, 0.2).spot, goal, sight.aspect);
    const { left, right, top, bottom } = sight.safe;
    return x > left && x < 1 - right && y > top && y < 1 - bottom;
  });

test("a Domination payout shows the branch that changed hands, or all that paid", () => {
  const [before, after] = moments["only score"];
  assert.equal(after.mode, "dom");
  // Three branches in a line, as on Duty Free.
  const zones = [
    [5, 5],
    [12, 8],
    [18, 11],
  ].map((p, i) => ({ name: "Branch " + i, tiles: [p] }));
  const board = { ...after.board, zones };
  const { A, B } = before.score;
  const paid = { score: { A: A + 1, B: B + 2 }, owners: ["A", "B", "B"] };
  const at = (owners, change) =>
    closeOn(
      [
        { ...before, board, owners },
        { ...after, board, ...paid },
      ],
      desk,
      change,
    );
  // How high the picture has to be for all three from the usual side.
  const { need } = frameShot(
    "wide",
    zones.map((z) => mark(z.tiles[0], level, 0.6, 0.2)),
    {
      ...{ axis: teamAxis(before), frame: after, level, view: desk },
      most: Infinity,
    },
  );
  for (const [i, owners] of [
    ["B", "B", "B"],
    ["A", "A", "B"],
    ["A", "B", null],
  ].entries()) {
    const shot = at(owners);
    assert.equal(shot.key, "score:1");
    const seen = zones.filter((z) => holds(z.tiles, shot, desk));
    assert.ok(seen.includes(zones[i]), zones[i].name);
    assert.ok(seen.length < 3, "not the whole floor");
    // It is no smaller news on a small play.
    assert.deepEqual(at(owners, small).goal, shot.goal);
  }
  // Nothing changed hands: everything that pays, side by side.
  const all = at(paid.owners);
  assert.ok(zones.every((z) => holds(z.tiles, all, desk)));
  assert.ok(all.goal[4] < need * 0.7, `${all.goal[4]} of ${need} tiles`);
  // On a small play the picture stays with whoever is on the move.
  const seat = after.lastEvent.seat;
  assert.equal(at(paid.owners, small).key, "follow:" + seat);
});

test("a round that pays out on somebody else's quiet step shows the ground it pays for", () => {
  let paid = 0;
  for (const frames of recordings) {
    if (frames[0].mode !== "hill") continue;
    for (const [i, after] of frames.entries()) {
      const before = frames[i - 1];
      if (!i || after.phase === "ended") continue;
      const { A, B } = before.score;
      if (after.score.A === A && after.score.B === B) continue;
      if (landing(before, after).size > 1) continue;
      if (castOf(before, after).others.length) continue;
      const { tiles } = before.board.zones[before.zoneIndex];
      const shot = closeOn([before, after], desk, small);
      assert.equal(shot.key, "score:1");
      assert.ok(holds(tiles, shot, desk), `step ${i}`);
      paid++;
    }
  }
  assert.ok(paid);
});

test("a shot from quite another side is a cut, not a spin", () => {
  const [before, paid] = moments["only score"];
  const zones = [
    [5, 5],
    [12, 8],
    [18, 11],
  ].map((p, i) => ({ name: "Branch " + i, tiles: [p] }));
  // Somebody at the middle branch waits, and then all three pay.
  const seats = before.seats.map((a, i) => ({ ...a, pos: [12 + (i % 2), 9] }));
  const board = { ...before.board, zones };
  const owners = ["A", "B", "B"];
  const still = { ...before, board, seats, owners };
  const { A, B } = before.score;
  const last = {
    ...{ ...paid, board, seats, owners },
    score: { A: A + 1, B: B + 2 },
  };
  const frames = [still, still, last];
  const camera = createReplayCamera(frames, { level });
  const walk = { size: 0, at: 0, shot: { kind: "follow", play: 1 } };
  const pay = { size: 2, at: 0, shot: { kind: "close", play: 2 } };
  const at = { sight: desk, time: 0 };
  camera.direct(1, walk, { ...at, jump: true });
  const [, , from] = camera.tick(16, { ...at, time: 16 });
  camera.direct(2, pay, { ...at, time: 5000 });
  const { cut, goal, key } = camera.shot;
  assert.equal(key, "score:2");
  assert.ok(Math.abs(goal[2] - from) > rules.turn);
  assert.ok(cut);
});

test("a Capture that ends on somebody's quiet turn ends on the winners", () => {
  const ctf = recordings.find((frames) => frames[0].mode === "ctf");
  const [before, last] = ctf.slice(-2);
  assert.equal(last.phase, "ended");
  assert.deepEqual(last.score, before.score);
  for (const winner of ["A", "B"])
    for (const sight of [desk, phone]) {
      const after = { ...last, winner };
      const shot = closeOn([before, after], sight);
      assert.equal(shot.key, "end");
      const [first] = after.seats.filter((a) => a.team === winner && a.pos);
      assert.ok(holds([first.pos], shot, sight), winner);
    }
  // The parcel in the chute is the picture when that is what ends it.
  const { score } = last;
  const banked = { ...last, score: { ...score, A: score.A + 1 } };
  assert.equal(closeOn([before, banked], desk).key, "play:1");
});

test("the picture shakes when the play lands, not when the shove starts", () => {
  const frames = moments["shoved off a ledge"];
  const { at, size } = landing(...frames);
  assert.ok(at > 600 && size > 1);
  const entry = { size, at, shot: { kind: "close", play: 1 } };
  const path = (size) => {
    const camera = createReplayCamera(frames, { level });
    camera.direct(1, { ...entry, size }, { sight: desk, time: 0, jump: true });
    return Array.from({ length: 150 }, (_, n) =>
      camera.tick(10, { sight: desk, time: n * 10, clock: n * 10 }),
    );
  };
  // The same flight without the play is what is left when nothing shakes.
  const [shaken, plain] = [path(size), path(1)];
  const off = shaken.map((lens, n) =>
    Math.hypot(lens[0] - plain[n][0], lens[1] - plain[n][1]),
  );
  const during = off.filter(
    (_, n) => n * 10 > at && n * 10 < at + joltSeconds * 1000,
  );
  assert.ok(Math.max(...off.filter((_, n) => n * 10 <= at)) < 1e-9);
  assert.ok(Math.max(...during) > 0.05);
});
