import test from "node:test";
import assert from "node:assert/strict";
import { boothEye, cues, reactionTo } from "./booth-reactions.js";
import { landsAt } from "./effect-timing.js";
import { hostModel } from "./host-models.js";
import { performer, poseOf, reactions, roles } from "./host-moves.js";
import { loudness } from "./lip-sync.js";
import { expireTurn, lobbyState, seatRequest } from "./match-room.js";

// A real room on an empty floor, with every frame a viewer would see.
function match(mode, kit, stage) {
  const room = lobbyState({ hostSeat: null, generate: { mode }, opener: "A" });
  for (const { id } of room.state.seats) {
    if (id === "A1" && kit)
      seatRequest(room, id, false, "loadout", {
        revision: room.revision,
        bot: "Otto",
        weapon: "Glock",
        utility: "Bubble",
        ...kit,
      });
    seatRequest(room, id, false, "ready", { revision: room.revision });
  }
  seatRequest(room, "host", false, "launch", { revision: room.revision });
  const s = room.state;
  s.board = { ...s.board, walls: [], voids: [], crates: [], props: [] };
  Object.assign(s, {
    crates: [],
    crateHP: [],
    pickups: [],
    repairs: [],
    boosts: [],
    ammoPacks: [],
  });
  for (const u of s.patrol) u.pos = null;
  stage(s, Object.fromEntries(s.seats.map((a) => [a.id, a])));
  const frame = () => ({
    ...room.state,
    runId: room.runId,
    seq: room.state.lastEvent?.seq ?? 0,
  });
  const m = { room, last: frame() };
  const after = (change) => {
    const before = m.last;
    change();
    m.last = frame();
    return [before, m.last];
  };
  m.play = (action, target) =>
    after(() =>
      seatRequest(room, room.state.activeSeat, false, "play", {
        action,
        target,
        revision: room.revision,
      }),
    );
  m.expire = () => after(() => expireTurn(room, room.deadline));
  return m;
}
const put = (seats, where) => {
  for (const [id, pos] of Object.entries(where)) seats[id].pos = pos;
};
const apart = { A1: [5, 5], B1: [8, 5], A2: [1, 1], B2: [1, 10] };

test("a knock-out gets a big reaction, as the blow connects", () => {
  const m = match("hill", { weapon: "Boomer" }, (s, seats) => {
    put(seats, apart);
    seats.B1.hp = 1;
  });
  const found = reactionTo(...m.play("use", [8, 5]));
  assert.equal(found.play, "Tag out");
  assert.equal(found.size, 2);
  assert.ok(found.at >= landsAt("Boomer"));
});

test("a scratch gets a glance and a plain step gets nothing", () => {
  const m = match("hill", null, (s, seats) => put(seats, apart));
  const found = reactionTo(...m.play("use", [8, 5]));
  assert.deepEqual([found.play, found.size], ["Hit", 1]);
  assert.equal(reactionTo(...m.play("wait")), undefined);
  // The same frame again, or a jump, is not a play.
  assert.equal(reactionTo(m.last, m.last), undefined);
});

test("mortar shells are judged by what they hit, when they land", () => {
  for (const [beside, play] of [
    [[12, 12], "Dud"],
    [[8, 5], "Blast"],
  ]) {
    const m = match("hill", { weapon: "Mortar" }, (s, seats) => {
      put(seats, apart);
      seats.B1.hp = 9;
    });
    m.play("use", [8, 5]);
    m.room.state.seats.find((a) => a.id === "B1").pos = beside;
    const found = [];
    while (m.room.state.marks.length) found.push(reactionTo(...m.play("wait")));
    assert.ok(found.slice(0, -1).every((f) => !f));
    assert.equal(found.at(-1).play, play);
  }
});

test("running out of time is no play, and two dull rounds bore them", () => {
  const m = match("hill", null, (s, seats) => put(seats, apart));
  const eye = boothEye();
  const seen = [eye.step(...m.expire())?.play];
  assert.equal(seen[0], "Timeout");
  while (m.room.state.round < 3) seen.push(eye.step(...m.play("wait"))?.play);
  assert.equal(seen.at(-1), "Quiet");
  assert.equal(seen.filter((p) => p === "Quiet").length, 1);
});

test("every play names a reaction both hosts have, and none goes unused", () => {
  const used = { anchor: new Set(), color: new Set() };
  for (const [play, [size, anchor, color]] of Object.entries(cues)) {
    assert.ok([1, 2, 3].includes(size), play);
    used.anchor.add(anchor);
    used.color.add(color);
  }
  for (const role of roles)
    assert.deepEqual(
      [...used[role]].sort(),
      Object.keys(reactions[role]).sort(),
    );
});

test("every reaction keeps the whole rig finite and ends on its feet", () => {
  for (const role of roles) {
    const model = hostModel(role);
    for (const [name, { ms, size }] of Object.entries(reactions[role])) {
      assert.ok(ms > 500 && ms < 4500 && size >= 1 && size <= 3, name);
      const host = performer(model);
      host.react(name, 0);
      for (let t = 0; t <= ms + 400; t += 33) {
        host.pose(t);
        model.root.updateMatrixWorld(true);
        model.root.traverse((o) =>
          assert.ok(o.matrixWorld.elements.every(Number.isFinite), name),
        );
      }
      assert.ok(!host.busy(ms + 400));
      // A spin comes all the way round.
      const turns = model.chair.rotation.y / (Math.PI * 2);
      assert.ok(Math.abs(turns - Math.round(turns)) < 0.02, name);
    }
  }
});

test("reduced motion holds a still pose, mouth and all, with the right mood", () => {
  for (const role of roles)
    for (const talking of [false, true]) {
      const at = (s, level) =>
        poseOf(role, { s, level, talking, calm: true, mood: "pained" });
      assert.deepEqual(at(1, 0), at(7.3, 1));
      assert.equal(at(1).shut, 1);
    }
});

test("a smaller reaction never interrupts a bigger one", () => {
  const model = hostModel("color");
  const host = performer(model);
  host.react("spin", 0);
  host.react("perk", 200);
  assert.ok(host.busy(reactions.color.spin.ms - 50));
  host.settle();
  host.react("perk", 200);
  host.react("spin", 300);
  assert.ok(host.busy(reactions.color.spin.ms));
});

test("mouths open with the voice and close in the gaps", () => {
  const sampleRate = 8000;
  const samples = new Float32Array(sampleRate * 2);
  // Half a second each of silence, talk, silence and quieter talk.
  for (let i = 0; i < samples.length; i++) {
    const part = Math.floor((i / sampleRate) * 2);
    samples[i] = [0, 0.4, 0, 0.2][part] * Math.sin(i * 0.4);
  }
  const open = loudness({ sampleRate, getChannelData: () => samples });
  assert.equal(open(0.25), 0);
  assert.ok(open(0.75) > 0.85);
  assert.equal(open(1.25), 0);
  assert.ok(open(1.75) > 0.3 && open(1.75) < open(0.75));
  assert.equal(open(-1), 0);
  assert.equal(open(9), 0);
  const silence = { sampleRate, getChannelData: () => new Float32Array(900) };
  assert.equal(loudness(silence)(0.05), 0);
});
