// The real replay player, director and radio on a clock of their own. Only the
// edges of the browser are stood in for: the page, the sound card and the
// drawing, which here costs as much time as a test wants it to.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { gunzipSync } from "node:zlib";

const lab = (globalThis.lab = {
  now: 0,
  timers: new Map(),
  audible: false,
  voice: 2,
  calm: false,
  said: [],
  draw() {},
});
const edges = {
  "ui.js": `export const $ = () => null, icon = () => "", show = () => {}, toast = () => {},
    safe = (x) => String(x ?? ""), modal = { open: false, close() {} };`,
  "mixer.js": `const node = () => ({ connect: (x) => x, pan: {}, gain: {} });
    export const audio = {
      get currentTime() { return lab.now / 1000; },
      createStereoPanner: node, createGain: node,
      decodeAudioData: async (data) => data,
      createBufferSource: () => ({
        playbackRate: {},
        connect: (x) => x,
        start() {
          const ms = (this.buffer.duration * 1000) / this.playbackRate.value;
          this.timer = setTimeout(() => this.onended(), ms);
        },
        stop() { clearTimeout(this.timer); },
      }),
    };
    export const bus = {}, audible = () => lab.audible, duck = () => {}, music = () => {},
      prepareAudio = () => {}, onSilence = () => () => {}, onAudible = () => () => {};`,
  // Every voice here takes `lab.voice` seconds.
  "voice-data.js": `export const prepareVoices = () => {};
    export async function voiceData(text, { rate }) {
      lab.said.push(text);
      return { duration: lab.voice * rate };
    }`,
  "lip-sync.js": `export const loudness = () => () => 0;`,
  "sharing.js": `export const share = () => {}, openLinks = () => {};`,
  "match-screen.js": `export const closeMatch = () => {}, renderMatch = (s, api) => lab.draw(s, api);`,
};
registerHooks({
  load(url, context, next) {
    const name = url.split("/").at(-1);
    const source = url.endsWith(".css") ? "" : edges[name];
    return source === undefined || url.includes("node_modules")
      ? next(url, context)
      : { format: "module", source, shortCircuit: true };
  },
});
let timer = 0;
globalThis.setTimeout = (fn, ms = 0) => {
  lab.timers.set(++timer, { at: lab.now + Math.max(0, ms), fn });
  return timer;
};
globalThis.clearTimeout = (id) => lab.timers.delete(id);
performance.now = () => lab.now;
globalThis.matchMedia = () => ({ matches: lab.calm });
globalThis.document = {
  querySelector: () => page,
  createElement: () => ({
    classList: { toggle() {} },
    setAttribute() {},
    button: { hidden: false },
    querySelector() {
      return this.innerHTML ? this.button : null;
    },
  }),
};
const page = {
  focus() {
    document.activeElement = this;
  },
  append(...parts) {
    this.parts = parts;
  },
};
const settle = () => new Promise((done) => setImmediate(done));
// Go to the next timer that is due by `until`.
async function tick(until = Infinity) {
  await settle();
  const [id, due] =
    [...lab.timers].sort(([, a], [, b]) => a.at - b.at)[0] ?? [];
  if (!due || due.at > until) return false;
  lab.timers.delete(id);
  lab.now = Math.max(lab.now, due.at);
  due.fn();
  await settle();
  return true;
}
async function pass(ms) {
  const until = lab.now + ms;
  while (await tick(until));
  lab.now = Math.max(lab.now, until);
}

const { watchMatch } = await import("./match-replay.js");
const { normalizeMatchTape } = await import("./match-tape.js");
const { matchRadio } = await import("./match-radio.js");
const { replayCards } = await import("./replay-cards.js");
const { roster, syncPlayback, titleBar } = await import("./match-hud.js");
const { opener } = await import("./broadcast.js");
const { lobbyState, seatRequest, seatView } = await import("./match-room.js");
const { readySeat } = await import("./any-kit.js");
const { profile } = await import("./ladder.js");
const { matchModes } = await import("./arenas.js");
const { landing } = await import("./landing.js");
const { rankedPlays } = await import("./highlight-picks.js");
const { directReplay } = await import("./replay-plan.js");
const { readMs } = await import("./speech-time.js");
const { recorded } = await import("./test-carry.js");

const tapes = [];
(function find(x) {
  if (!x || typeof x !== "object") return;
  if (x.initial?.board && x.events && x.deltas)
    return tapes.push(normalizeMatchTape(x));
  Object.values(x).forEach(find);
})(
  ["pre-3v3", "pre-mortar-blast"].map((name) =>
    JSON.parse(
      gunzipSync(
        readFileSync(new URL(`fixtures/${name}.json.gz`, import.meta.url)),
      ),
    ),
  ),
);

// Open a recording on a machine that needs `lost` ms for every drawing.
function open(tape, lost = 0, options = {}) {
  lab.timers.clear();
  lab.now = 0;
  const drawn = [];
  let api;
  lab.draw = (s, controls) => {
    api = controls;
    drawn.push({
      seq: s.seq,
      at: lab.now,
      frames: controls.frames?.map((f) => f.seq) ?? [s.seq],
      again: controls.replay.again,
      playing: controls.replay.playing,
      finished: controls.replay.finished,
      slow: controls.replay.slow,
    });
    lab.now += lost;
  };
  watchMatch(tape, () => {}, { view: "broadcast", ...options });
  drawn.length = 0;
  return { api, drawn, replay: api.replay };
}

test("a practice recording can be saved but not shared, in its clips too", () => {
  const [tape] = tapes;
  assert.ok(open(tape).api.share);
  const { api } = open(tape, 0, { shareable: false });
  assert.ok(api.download && !api.share);
  let clip;
  lab.draw = (s, controls) => (clip = controls);
  api.highlights();
  assert.ok(clip.replay.clip && !clip.share);
  clip.full();
  assert.ok(!clip.replay.clip && !clip.share);
});

test("the result card gets the carry that won a tie, and else the best play", () => {
  const tie = open(normalizeMatchTape(recorded().end())).api.best;
  assert.equal(tie.title, "A1 gets the parcel to 4 steps from the chute");
  for (const tape of tapes)
    assert.deepEqual(open(tape).api.best, rankedPlays(tape)[0]);
});

test("a machine that loses 200 ms on every drawing still ends on time", async () => {
  for (const tape of tapes)
    for (const speed of [1, 2]) {
      const { drawn, replay } = open(tape, 200, { speed });
      const { frames } = replay;
      const { log } = replay;
      const plan = directReplay(frames, {
        plays: rankedPlays(tape),
        log,
        speed,
      });
      const total = plan.total / speed;
      replay.toggle();
      while (!replay.finished && (await tick()));
      // Without the drawing of the board at rest, under the result.
      const took = lab.now - 200;
      assert.ok(replay.finished);
      assert.ok(
        Math.abs(took - total) < Math.max(0.1 * total, 1000),
        `${took} ms for a plan of ${total} at ${speed}×`,
      );
      // Every frame has been on the board, in order, and a play by itself.
      const shown = drawn.slice(1).flatMap((d) => d.frames);
      assert.deepEqual(
        [...new Set([0, ...shown])],
        frames.map((_, i) => i),
      );
      for (let i = 1; i < frames.length; i++)
        if (landing(frames[i - 1], frames[i]).size)
          assert.ok(
            drawn.some((d) => d.seq === i && d.frames.length === 1),
            "play " + i,
          );
    }
});

test("the best play runs once more on the board, and the result waits for it", async () => {
  let last = 0;
  // One of them ends on its best play.
  const [ctf] = tapes.filter((t) => t.initial.board.mode === "ctf");
  const { end } = rankedPlays(ctf)[0];
  const cut = {
    ...ctf,
    events: ctf.events.slice(0, end + 1),
    deltas: ctf.deltas.slice(0, end + 1),
  };
  for (const tape of [...tapes, cut]) {
    const { drawn, replay } = open(tape);
    const { entries } = directReplay(replay.frames, {
      plays: rankedPlays(tape),
    });
    const best = entries.findIndex((e) => e.replay);
    replay.toggle();
    while (await tick());
    const looks = drawn.filter((d) => d.again);
    assert.equal(looks.length, best < 0 ? 0 : 1);
    // Whatever happens, the board is left still under the result.
    const end = drawn.at(-1);
    assert.ok(end.finished && !end.again && !end.playing);
    assert.equal(drawn.filter((d) => d.finished).length, 1);
    assert.deepEqual(end.frames, [replay.total]);
    if (best < 0) continue;
    const [look] = looks;
    const { ms, ...window } = entries[best].replay;
    assert.equal(look.seq, best);
    assert.deepEqual(look.frames, [best - 1, best]);
    assert.deepEqual({ ...look.slow, ms }, { ...window, ms });
    const first = drawn.find((d) => d.seq === best);
    assert.ok(look.at - first.at >= entries[best].ms - 1);
    const next = drawn[drawn.indexOf(look) + 1];
    assert.ok(next.at - look.at >= ms - 1, "seen to its end");
    if (best === replay.total) {
      last++;
      assert.ok(look.playing && !look.finished, "no result on top of it");
    }
    // Nobody who goes looking for a frame is held up by it.
    for (const speed of [1, 2]) {
      const other = open(tape, 0, { speed });
      if (speed === 1) {
        other.replay.seek(best);
        other.replay.step(-1);
        other.replay.step(1);
      } else other.replay.toggle();
      while (await tick());
      assert.ok(!other.drawn.some((d) => d.again));
    }
  }
  assert.equal(last, 1);
});

test("the last play can be paused, and goes on from there", async () => {
  for (const tape of tapes) {
    const { api, drawn, replay } = open(tape);
    replay.seek(replay.total - 1);
    replay.toggle();
    while (replay.index < replay.total) await tick();
    await pass(300);
    assert.ok(replay.playing && !replay.finished, "still on");
    replay.toggle();
    drawn.length = 0;
    await pass(20000);
    assert.ok(!replay.playing && !replay.finished, "held");
    assert.equal(replay.index, replay.total);
    // Play shows the last step from its start, and then the result.
    replay.toggle();
    assert.deepEqual(drawn[0].frames, [replay.total - 1, replay.total]);
    while (await tick());
    assert.ok(replay.finished && !replay.playing);
    assert.ok(drawn.every((d) => d.seq === replay.total));
    // From there the match starts again.
    api.start();
    assert.ok(replay.playing);
    assert.equal(replay.index, 0);
    // Going to the end by hand is no pause.
    replay.seek(replay.total);
    replay.toggle();
    assert.equal(replay.index, 0);
    replay.toggle();
  }
});

test("a pause is not time to catch up on", async () => {
  const [tape] = tapes;
  const run = async (pause) => {
    const { drawn, replay } = open(tape);
    replay.toggle();
    while (replay.index < 12) await tick();
    if (pause) {
      replay.toggle();
      const { index, progress } = replay;
      // Shorter than what counts as a tab that was asleep.
      await pass(2000);
      assert.equal(replay.index, index);
      assert.equal(replay.progress, progress, "the time stands still");
      replay.toggle();
    }
    const from = drawn.length;
    while (!replay.finished && (await tick()));
    return drawn.slice(from).map((d) => d.frames);
  };
  assert.deepEqual(await run(true), await run(false));
});

test("the time runs on while a frame is up", async () => {
  const { replay } = open(tapes[0]);
  const { gate } = replay.cue;
  assert.ok(!gate);
  assert.match(replay.progress, /^0:00/);
  replay.toggle();
  await pass(2100);
  assert.equal(replay.index, 0);
  assert.match(replay.progress, /^0:02/);
});

test("the recorded turn clock is for studying every turn, not for a broadcast", () => {
  const { replay } = open(tapes[0]);
  const s = replay.frames[1];
  assert.doesNotMatch(titleBar(s, replay), /frame-time/);
  replay.watchAs("every");
  assert.match(titleBar(s, replay), /frame-time/);
});

test("the bubble of an earlier play is gone when a big play starts", async () => {
  const line = {
    id: 1,
    seq: 1,
    channel: "Booth",
    host: "anchor",
    text: "The parcel is up for grabs.",
  };
  const quiet = { say: [], captions: [], size: 0 };
  // Voices off, only read. Voices on, with Hal done or still in the middle.
  for (const [audible, wait, during] of [
    [false, 300, []],
    [true, 2500, []],
    [true, 300, [line]],
  ]) {
    lab.timers.clear();
    lab.audible = audible;
    let up = [];
    const radio = matchRadio(
      () => {},
      (lines) => (up = lines),
    );
    const at = (seq, cue) =>
      radio.update(
        [line],
        { playing: true, speed: 1, hears() {}, cue },
        new Set(),
        seq,
        [],
      );
    at(0, quiet);
    at(1, { ...quiet, size: 1, [audible ? "say" : "captions"]: [line] });
    await pass(wait);
    assert.deepEqual(up, [line], "the call is up");
    // The new play has no line of its own.
    at(2, { ...quiet, size: 2 });
    assert.deepEqual(up, during);
    await pass(2500);
    assert.deepEqual(up, [], "nothing lingers over the big play");
    radio.destroy();
  }
  lab.audible = false;
});

// A radio by itself, with what is on screen at any moment.
function tune(lines, speed = 1, replay = {}) {
  lab.timers.clear();
  lab.said.length = 0;
  const on = { hosts: [], caption: null, turns: [] };
  const radio = matchRadio(
    (line) => (on.caption = line),
    (hosts, talking) => {
      on.hosts = hosts;
      on.turns.push([talking, hosts.length]);
    },
  );
  const at = (seq, cue) =>
    radio.update(
      lines,
      {
        playing: true,
        speed,
        hears() {},
        ...replay,
        cue: { ...quiet, ...cue },
      },
      new Set(),
      seq,
      [],
    );
  return { on, at, radio };
}
const quiet = { say: [], captions: [], size: 0 };
const hal = (seq, text) => ({
  ...{ seq, text, id: seq, channel: "Booth", host: "anchor" },
});

test("the call on a big play is up at the hit, whoever is still talking", async () => {
  lab.audible = true;
  const older = { ...hal(1, "That one was close."), host: "color" };
  const waiting = { ...hal(1, "And another thing."), host: "color", id: 9 };
  const call = hal(2, "Down goes B1!");
  // The voice on air has 1.7 s to go when the play starts.
  for (const [at, spoken] of [
    [300, false],
    [900, true],
  ]) {
    const { on, at: show, radio } = tune([older, waiting, call]);
    show(1, { say: [older, waiting] });
    await pass(300);
    assert.deepEqual(on.hosts.includes(older), true);
    show(2, { size: 2, at, say: [call] });
    assert.deepEqual(on.hosts, [call], "in place of the older bubble");
    await pass(1900);
    // Too late by then to be said, but there to be read.
    assert.equal(lab.said.includes(call.text), spoken);
    assert.ok(!lab.said.includes(waiting.text), "nobody goes back to it");
    assert.deepEqual(on.hosts, [call]);
    await pass(9000);
    assert.deepEqual(on.hosts, []);
    radio.destroy();
  }
  // A call the plan had no air for is read as well.
  const { on, at: show, radio } = tune([older, call]);
  show(1, { say: [older] });
  await pass(300);
  show(2, { size: 2, at: 300, captions: [call] });
  assert.deepEqual(on.hosts, [call]);
  radio.destroy();
  lab.audible = false;
});

test("a reply nobody says comes up only if there is time to read it", async () => {
  lab.audible = true;
  const call = hal(1, "Down goes B1!");
  const reply = { ...hal(1, "Never in doubt."), host: "color", id: 9 };
  for (const [untilNext, there] of [
    [600, false],
    [2500, true],
    [Infinity, true],
  ]) {
    const { on, at: show, radio } = tune([call, reply], 1, { untilNext });
    show(1, { size: 2, at: 0, say: [call] });
    await pass(1500);
    assert.deepEqual(on.hosts, [call], "while Hal talks");
    await pass(2000);
    assert.deepEqual(on.hosts, there ? [call, reply] : [call]);
    radio.destroy();
  }
  // A reply that is said comes up with Pip's own voice, not before.
  const { on, at: show, radio } = tune([call, reply]);
  show(1, { size: 2, at: 0, say: [call, reply] });
  await pass(3500);
  assert.deepEqual(on.hosts, [call, reply]);
  const [first] = on.turns.filter(([, bubbles]) => bubbles > 1);
  assert.equal(first[0], "color");
  radio.destroy();
  lab.audible = false;
});

test("the player knows how long the words of the hosts can stay", async () => {
  const [tape] = tapes;
  const booth = tape.events
    .filter((e) => e.seq % 25 === 0)
    .map(({ seq, round }) => ({ ...hal(seq, "Here we are."), round }));
  const { drawn, replay } = open({ ...tape, booth });
  const { draw } = lab;
  const guesses = [];
  lab.draw = (s, controls) => {
    const known = drawn.at(-1)?.seq;
    draw(s, controls);
    if (s.seq !== known && replay.playing)
      guesses.push({
        ...{ seq: s.seq, at: lab.now, left: replay.untilNext },
        big: replay.cue.size > 1,
        words: [...replay.cue.say, ...replay.cue.captions].some((c) => c.host),
      });
  };
  replay.toggle();
  while (!replay.finished && (await tick()));
  const reasons = new Set();
  for (const [i, { seq, at, left }] of guesses.entries()) {
    const next = guesses.slice(i + 1).find((g) => g.big || g.words);
    if (next) reasons.add(next.big ? "a big play" : "words");
    const off = next ? Math.abs(next.at - at - left) : left;
    assert.ok(next ? off < 60 : off === Infinity, `${seq} is ${off} ms off`);
  }
  assert.equal(reasons.size, 2);
  assert.equal(replay.untilNext, Infinity);
});

test("what is read under the opening card goes away with it", async () => {
  const line = {
    seq: 0,
    id: 1,
    channel: "All",
    seat: "A1",
    text: "Good luck!",
  };
  const open = async (replay, audible, cue) => {
    lab.audible = audible;
    const { on, at: show, radio } = tune([line], 1, replay);
    show(0, cue);
    await pass(100);
    assert.equal(on.caption, line);
    show(1, {});
    const left = on.caption;
    radio.destroy();
    lab.audible = false;
    return left;
  };
  assert.equal(await open({}, false, { captions: [line] }), null);
  // A clip has no such card, and a voice is heard out.
  assert.equal(await open({ clip: {} }, false, { captions: [line] }), line);
  assert.equal(await open({}, true, { say: [line] }), line);
});

test("a caption stays long enough to read, however fast the next ones come", async () => {
  const lines = Array.from({ length: 12 }, (_, i) => ({
    ...{ seq: i + 1, id: i, channel: "All", seat: "A1" },
    text: "This is message number " + i + " and it takes a while to read.",
  }));
  const { on, at: show, radio } = tune(lines);
  const seen = [];
  let since = 0,
    was;
  const look = () => {
    if (on.caption === was) return;
    if (was) seen.push([was, lab.now - since]);
    since = lab.now;
    was = on.caption;
  };
  for (const line of lines) {
    show(line.seq, { captions: [line] });
    look();
    for (let n = 0; n < 5; n++) (await pass(80), look());
  }
  for (let n = 0; n < 200; n++) (await pass(80), look());
  assert.equal(on.caption, null);
  assert.ok(seen.length > 2);
  for (const [line, ms] of seen)
    assert.ok(ms >= Math.max(1000, readMs(line) / 2) - 80, `up for ${ms} ms`);
  assert.equal(seen.at(-1)[0], lines.at(-1), "the latest line gets its turn");
  radio.destroy();
});

test("the tag says when a play is shown again and when the last round is on", () => {
  const cards = replayCards(page);
  const [, tag, news] = page.parts;
  const s = {
    ...{ mode: "hill", phase: "playing", round: 16, roundCap: 17 },
    ...{ score: { A: 4, B: 4 }, seats: [], board: { title: "Any" } },
  };
  const at = (round, more, cue = { rate: 2, hurry: 2 }) => {
    cards.update({ ...s, round }, cue, {
      ...{ index: 40, playing: true, speed: 1 },
      ...more,
    });
    return tag.hidden ? "" : tag.innerHTML;
  };
  assert.match(at(16), /Round 16\/17$/);
  assert.equal(news.textContent, undefined, "a new round is no news");
  assert.equal(at(16, { again: true }), "Replay");
  assert.equal(news.textContent, "Replay");
  assert.doesNotMatch(at(16, {}, { rate: 1 }), /Replay/);
  assert.match(at(17), /Last round$/);
  assert.equal(news.textContent, "Last round");
  // A level Capture has somebody ahead all the same.
  const tie = (score, bestCarry) => ({
    ...{ mode: "ctf", score, bestCarry, round: 17 },
  });
  const level = { A: 0, B: 0 };
  for (const [capture, said] of [
    [tie(level, { A: 9, B: 2 }), "Last round · Team B closest"],
    [tie(level, { A: 4, B: null }), "Last round · Team A closest"],
    [tie(level, { A: 4, B: 4 }), "Last round"],
    [tie({ A: 1, B: 0 }, { A: 9, B: 2 }), "Last round"],
    [tie(level), "Last round"],
  ]) {
    Object.assign(s, capture);
    at(16);
    assert.ok(at(17).endsWith(said), said);
    assert.equal(news.textContent, said);
  }
  // At the end of a match the replay is over, but this still has to be said.
  assert.equal(at(17, { again: true, playing: false }), "Replay");
  assert.equal(at(17, { playing: false }), "");
});

test("the match-up has a line for every mode and calls models by name", () => {
  const cards = replayCards(page);
  const [card] = page.parts;
  const seat = (id, more) => ({ id, team: id[0], name: id, ...more });
  assert.equal(Object.keys(matchModes).length, 8);
  for (const mode of Object.keys(matchModes)) {
    const s = {
      mode,
      round: 1,
      board: { title: "Any" },
      seats: [
        seat("A1", {
          model: { family: "openrouter:tencent/hy4-flash", tier: "small" },
        }),
        seat("B1"),
      ],
    };
    cards.update(s, {}, { index: 0, playing: false });
    assert.equal(card.hidden, false);
    const [, line] = card.innerHTML.match(/<p>(.*)<\/p>/);
    assert.ok(line.length > 10, mode);
    assert.equal(line, opener(s)[0]);
    assert.match(card.innerHTML, /Tencent HY 4 Flash/);
    assert.doesNotMatch(card.innerHTML, /openrouter/);
  }
});

test("the seat cards of a live match call a model what the opening card calls it", () => {
  const controls = { A1: "Agent", B1: "Agent" };
  const room = lobbyState({ duel: true, hostSeat: null, controls });
  for (const { id } of room.state.seats) readySeat(room, id, true);
  const { revision } = room;
  seatRequest(room, "host", false, "launch", { revision });
  const slug = "openrouter:tencent/hy4-flash";
  for (const seat of room.state.seats)
    seat.model = profile({ slug, tier: "small" });
  for (const who of ["A1", "watch"]) {
    const html = roster(seatView(room, who));
    assert.equal(html.match(/Tencent HY 4 Flash/g).length, 2, who);
    assert.doesNotMatch(html, /openrouter/);
  }
});

test("Play on the opening card hands the keyboard over to Pause", () => {
  const cards = replayCards(page);
  const [card] = page.parts;
  const s = {
    ...{ mode: "hill", phase: "playing", round: 1, roundCap: 17 },
    ...{ score: { A: 0, B: 0 }, seats: [], board: { title: "Any" } },
  };
  cards.update(s, { rate: 1 }, { index: 0, playing: false, speed: 1 });
  const { button } = card;
  assert.equal(button.hidden, false);
  document.activeElement = button;
  // The page draws the same frame again all the time. The button stays put.
  Object.defineProperty(card, "innerHTML", {
    get: () => "card",
    set: () => assert.fail("the button was replaced under the keyboard"),
  });
  cards.update(s, { rate: 1 }, { index: 0, playing: false, speed: 1 });
  assert.equal(document.activeElement, button);
  cards.update(s, { rate: 1 }, { index: 0, playing: true, speed: 1 });
  assert.equal(button.hidden, true);
  assert.equal(document.activeElement, page);
  // Somebody busy elsewhere on the page keeps their place.
  const other = (document.activeElement = {});
  cards.update({ ...s, round: 2 }, { rate: 1 }, { index: 9, playing: true });
  assert.equal(document.activeElement, other);
});

test("the match starts when the opener has been heard out", async () => {
  // Spoken for longer than anybody could have planned.
  const start = async (voice) => {
    Object.assign(lab, { audible: true, voice });
    const { replay } = open(tapes[0]);
    const radio = matchRadio(
      () => {},
      () => {},
    );
    const { draw } = lab;
    lab.draw = (s, controls) => {
      draw(s, controls);
      radio.update(replay.log, replay, new Set(), s.seq, s.seats);
    };
    replay.toggle();
    while (replay.index < 1 && (await tick()));
    radio.destroy();
    Object.assign(lab, { audible: false, voice: 2 });
    return lab.now;
  };
  const [short, long] = [await start(2), await start(5.4)];
  assert.ok(short < 4000, short + " ms");
  assert.ok(long >= 5400 && long < 6500, long + " ms");
});

test("the result waits until the hosts have had their last word", async () => {
  const [tape] = tapes;
  const line = { channel: "Booth", seq: tape.events.length, round: 1 };
  const booth = [
    { ...line, id: 1, host: "anchor", text: "That is the match." },
    { ...line, id: 2, host: "color", text: "What a finish." },
  ];
  const end = async (voice, audible = true) => {
    Object.assign(lab, { audible, voice });
    const { replay } = open({ ...tape, booth });
    let result, talking;
    const radio = matchRadio(
      () => {},
      (_, host) => (talking = host),
    );
    const { draw } = lab;
    lab.draw = (s, controls) => {
      draw(s, controls);
      if (replay.finished) result ??= { talking, at: lab.now };
      radio.update(replay.log, replay, new Set(), s.seq, s.seats);
    };
    replay.seek(replay.total - 1);
    lab.now = 0;
    replay.toggle();
    while (!replay.finished && (await tick()));
    radio.destroy();
    Object.assign(lab, { audible: false, voice: 2 });
    return result;
  };
  const [short, long] = [await end(2), await end(7)];
  assert.ok(!short.talking && !long.talking, "nobody is still talking");
  assert.ok(long.at >= 14000 && long.at < 20000, long.at + " ms");
  assert.ok(short.at < long.at);
  // Nobody waits for a voice they can't hear.
  const silent = await end(7, false);
  const { replay } = open({ ...tape, booth });
  replay.seek(replay.total - 1);
  lab.now = 0;
  replay.toggle();
  while (!replay.finished && (await tick()));
  assert.equal(silent.at, lab.now);
});

test("the list beside a broadcast keeps the score until the result was seen", async () => {
  const tape = tapes.find((t) => t.initial.board.mode === "ctf");
  const { replay } = open(tape);
  const labels = () => replay.moments.map((m) => m.label);
  const scores = () => labels().filter((l) => /\d+ – \d+/.test(l));
  assert.deepEqual(scores(), []);
  assert.equal(labels().filter((l) => l === "Score").length, 3);
  // The list on the page follows, without being built again.
  const none = { children: [] };
  const area = {
    querySelector: (what) => (what === ".match-moments" ? none : null),
  };
  syncPlayback(area, replay);
  assert.match(area.innerHTML, /<\/small>Score</);
  assert.doesNotMatch(area.innerHTML, /\d – \d/);
  // The list has a window of its own that starts 100 px down the page.
  const at = (top) => ({ getBoundingClientRect: () => ({ top }) });
  const part = () => ({ dataset: {}, setAttribute() {} });
  const buttons = replay.moments.map(({ index, label }, i) => ({
    ...at(100 + 30 * i),
    dataset: { seek: String(index) },
    lastChild: { data: label },
  }));
  const list = { ...at(100), scrollTop: 0, children: buttons };
  area.querySelector = (what) => (what === ".match-moments" ? list : part());
  area.querySelectorAll = (what) => (what === "[data-seek]" ? buttons : []);
  const listed = () => {
    syncPlayback(area, replay);
    return buttons.map((b) => b.lastChild.data);
  };
  replay.watchAs("every");
  assert.deepEqual(scores(), ["0 – 1", "1 – 1", "2 – 1"]);
  assert.deepEqual(listed(), labels());
  replay.watchAs("broadcast");
  assert.deepEqual(scores(), []);
  assert.deepEqual(listed(), labels());
  // The chapter that is playing stays marked and in view until the next one.
  const [, , third, fourth] = replay.moments;
  for (const seq of [third.index, fourth.index - 1]) {
    replay.seek(seq);
    list.scrollTop = 0;
    for (const b of buttons) b.ariaCurrent = "false";
    syncPlayback(area, replay);
    assert.deepEqual(
      buttons.filter((b) => b.ariaCurrent === "true"),
      [buttons[2]],
    );
    assert.equal(list.scrollTop, 60);
  }
  // Going to the end by hand is a look, not the end of the broadcast.
  replay.seek(replay.total);
  assert.deepEqual(scores(), []);
  replay.seek(replay.total - 1);
  replay.toggle();
  while (!replay.finished && (await tick()));
  assert.equal(scores().length, 3);
  replay.toggle();
  assert.equal(scores().length, 3, "there is nothing left to give away");
  replay.toggle();
});

test("the list names a point or a worker aboard, whoever ran out of time", () => {
  const labels = (tape) => open(tape).replay.moments.map((m) => m.label);
  const count = (list, what) => list.filter((l) => l === what).length;
  const ctf = structuredClone(
    tapes.find((t) => t.initial.board.mode === "ctf"),
  );
  ctf.events.forEach((e, i) => {
    if (ctf.deltas[i + 1].score) e.timeout = true;
  });
  assert.equal(count(labels(ctf), "Score"), 3);
  const bus = structuredClone(
    tapes.find((t) => t.initial.board.mode === "escort"),
  );
  bus.deltas[10].aboard = 1;
  const { replay } = open(bus);
  const list = replay.moments.map((m) => m.label);
  assert.ok(count(list, "Aboard"));
  assert.ok(!list.some((l) => /\d\/4/.test(l)), "it gives nothing away");
  replay.watchAs("every");
  assert.ok(replay.moments.some((m) => /^\d\/4 aboard$/.test(m.label)));
  replay.watchAs("broadcast");
});

test("with reduced motion nothing slows down and nothing runs twice", () => {
  const seen = (calm) => {
    lab.calm = calm;
    const { replay } = open(tapes.find((t) => t.initial.board.mode === "ctf"));
    const cues = replay.frames.map((_, i) => {
      replay.seek(i);
      return replay.cue;
    });
    lab.calm = false;
    return cues.filter((cue) => cue.slow || cue.replay).length;
  };
  assert.ok(seen(false) > 0);
  assert.equal(seen(true), 0);
});
