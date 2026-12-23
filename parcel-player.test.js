// The real player, running order and broadcast audio on a clock of their own.
// Only the edges of the browser are stood in for: the page, the sound card and
// the 3D drawing. A voice here takes as long as a test wants it to.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { gunzipSync } from "node:zlib";
import { featureIndex } from "./feature-clips.js";
import { landing } from "./landing.js";
import { matchFacts } from "./match-facts.js";
import { normalizeMatchTape } from "./match-tape.js";
import { draftDecider, draftSegment } from "./parcel-segment.js";
import { composeShow } from "./parcel-show.js";
import { lineMs } from "./speech-time.js";

const lab = (globalThis.lab = {
  ...{ now: 0, boards: [], shots: [], voices: [], length: 1 },
  ...{ texts: [], words: [] },
});
const edges = {
  "parcel-desk.js": `export const createStudioDesk = () => ({ render() {}, destroy() {} });`,
  "match-viewport.js": `export function createViewport(element, board, on, options) {
      const it = { venue: options.watching ?? options.broadcast };
      lab.boards.push(it);
      const shoot = (before, after, ms, floor, now, lens) =>
        lab.shots.push({ before, after, ms, at: lab.now, x: lens[0] });
      return { shoot, seatPoint: () => [960, 600], tilePoint: () => [0, 0],
        get words() { return lab.words; },
        hideVenue() { it.venue = false; }, destroy() {} };
    }`,
  "mixer.js": `const node = () => ({ connect: (x) => x, pan: {}, gain: {} });
    export const audio = {
      get currentTime() { return lab.now / 1000; },
      createStereoPanner: node, createGain: node,
      decodeAudioData: async (data) => data,
      createBufferSource() {
        const voice = { from: 0, stopped: null };
        return {
          playbackRate: {},
          connect: (x) => x,
          start() {
            if (this.loop) return;
            voice.from = lab.now;
            voice.to = lab.now + (this.buffer.duration * 1000) / this.playbackRate.value;
            lab.voices.push(voice);
          },
          stop() { voice.stopped ??= lab.now; },
        };
      },
    };
    export const bus = {}, audible = (kind) => kind === "voices", duck = () => {},
      prepareAudio = () => {}, onSilence = () => () => {}, onAudible = () => () => {},
      sound = () => {};`,
  "match-sound.js": `export const matchEffects = () => {};`,
  "lip-sync.js": `export const loudness = () => () => 0;`,
  "voice-data.js": `export const prepareVoices = () => {};
    export async function voiceData(text, voice) {
      const wav = { duration: (lab.length * voice.rate * lab.ms(text)) / 1000, slice: () => wav };
      return wav;
    }`,
};
registerHooks({
  load(url, context, next) {
    const source = url.endsWith(".css") ? "" : edges[url.split("/").at(-1)];
    return source === undefined || url.includes("node_modules")
      ? next(url, context)
      : { format: "module", source, shortCircuit: true };
  },
});

// Drawing on this canvas does nothing but remember the words.
const paint = new Proxy(() => {}, {
  get: (_, key) =>
    key === "width"
      ? 100
      : key === "fillText"
        ? (text) => lab.texts.push(text)
        : paint,
  set: () => true,
  apply: () => paint,
});
let frame;
globalThis.matchMedia = () => ({ matches: false });
globalThis.Image = class {};
globalThis.document = { createElement: () => ({ getContext: () => paint }) };
globalThis.requestAnimationFrame = (fn) => ((frame = fn), 1);
globalThis.cancelAnimationFrame = () => {};
performance.now = () => lab.now;

const { createParcelPlayer } = await import("./parcel-player.js");
const { sideName } = await import("./story-lines.js");
const { scoreBox, scoreBug, sparkSpot, statCard, tagSpot } =
  await import("./parcel-graphics.js");

const at = Date.parse("2026-12-18T12:00:00Z");
const fixtures = JSON.parse(
  gunzipSync(
    readFileSync(new URL("fixtures/pre-3v3.json.gz", import.meta.url)),
  ),
);
const tapes = ["hill", "duel", "ctf", "escort"].map((name) =>
  normalizeMatchTape(fixtures[name].tape),
);
const facts = tapes.map((tape, i) => matchFacts(tape, at + i));
const cuts = tapes.map((tape, i) => draftDecider(tape, facts[i], at + i));
const segments = tapes
  .map((tape, i) => draftSegment(tape, featureIndex(tape), at + i))
  .filter(Boolean);
const day = "2026-12-18";
const show = composeShow({ day, facts, history: [], segments, cuts });

// Play the whole day with a drawing every 40 ms, or every 200 from `slowAt` on.
async function watch({
  slowAt = Infinity,
  speed = 1,
  length = 1,
  small = false,
  words = [],
} = {}) {
  Object.assign(lab, { now: 0, boards: [], shots: [], voices: [], length });
  Object.assign(lab, { texts: [], said: [], words, matches: new Set() });
  let state;
  const player = createParcelPlayer(
    { getContext: () => paint },
    {
      loadTape: async (id) => tapes.find((t) => t.id === id),
      onState(next) {
        state = next;
        if (next.match)
          lab.matches.add(next.match.mode + " · Round " + next.match.round);
        lab.said.push(next.said.text);
      },
    },
  );
  player.setCaptions(true, small);
  player.setSpeed(speed);
  player.loadShow(day, show.beats, {
    autoplay: true,
    segmentOf: (beat) =>
      (beat.cut === "decider" ? cuts : segments).find(
        (s) => s.matchId === beat.matchId,
      ),
    factsOf: (id) => show.facts[id],
  });
  for (let i = 0; i < 20000 && !state.ended; i++) {
    await new Promise((done) => setImmediate(done));
    lab.now += lab.now < slowAt ? 40 : 200;
    frame(lab.now);
  }
  assert.ok(state.ended, "the show reaches its end");
  return lab;
}
// Estimated by the same clock as the running order.
const said = new Map();
for (const beat of show.beats)
  for (const line of Object.values(beat.lines)) said.set(line.text, line);
for (const s of [...segments, ...cuts])
  for (const line of [s.lines.replay, ...s.comms, ...Object.values(s.lines)])
    if (line.text) said.set(line.text, line);
lab.ms = (text) => lineMs(said.get(text), said.get(text).bot);

test("nobody is cut off, even when a voice runs long or the show runs fast", async () => {
  for (const speed of [0.75, 1, 1.25])
    for (const length of [0.8, 1, 1.4]) {
      const { voices } = await watch({ speed, length });
      assert.ok(voices.length > 12);
      for (const [i, voice] of voices.entries())
        assert.ok(
          (voice.stopped ?? Infinity) >= voice.to - 40,
          `line ${i} lost ${voice.to - voice.stopped} ms at ${speed}×`,
        );
    }
});

test("the stadium goes once the player's own frames run slow, for good", async () => {
  const fast = await watch();
  assert.ok(fast.boards.length > 1);
  assert.ok(fast.boards.every((b) => b.venue));
  // The first play is on air when it happens.
  const slow = await watch({ slowAt: 4000 });
  assert.ok(slow.boards.length > 1);
  assert.ok(slow.boards.every((b) => !b.venue));
});

test("the picture shakes as the key play lands", async () => {
  const { shots } = await watch();
  const segment = show.beats
    .map((b) =>
      (b.cut === "decider" ? cuts : segments).find(
        (s) => s.matchId === b.matchId,
      ),
    )
    .find((s) => s?.camera.shake);
  const { keySeq } = segment.clip;
  const key = shots.filter(
    (s) => s.after.seq === keySeq && s.after.runId === segment.matchId,
  );
  const { at } = landing(key[0].before, key[0].after);
  // A camera that glides hardly bends its path. One that shakes does.
  const bends = key
    .slice(1, -1)
    .map((s, i) => [s.ms, Math.abs(key[i].x + key[i + 2].x - 2 * s.x)]);
  const most = (when) =>
    Math.max(...bends.filter(([ms]) => when(ms)).map(([, bend]) => bend));
  assert.ok(most((ms) => ms < at - 80) < 0.02);
  assert.ok(most((ms) => ms > at && ms < at + 400) > 0.05);
});

test("a small screen gets the words from the page, not in tiny print", async () => {
  const lines = show.beats.flatMap((b) => Object.values(b.lines));
  const host = lines.filter((l) => l?.host && l.text).map((l) => l.text);
  const drawn = (of) => host.filter((text) => of.includes(text)).length;
  const { texts: wide, said } = await watch();
  assert.ok(drawn(wide) > 5);
  assert.equal(drawn(wide), drawn(said));
  const small = await watch({ small: true });
  assert.equal(drawn(small.texts), 0);
  assert.equal(drawn(small.said), drawn(said));
  // So does the line with the mode and the round, which the picture has too.
  assert.equal(
    new Set([...small.matches].map((m) => m.split(" · ")[0])).size,
    2,
  );
  for (const label of small.matches) {
    const round = label.match(/^[A-Z][a-z' ]+.* · Round (\d+)$/)[1];
    const strip = new RegExp(`  /  (ROUND |R)${round}$`);
    assert.ok(
      small.texts.some((t) => strip.test(t)),
      label,
    );
  }
});

test("a robot's name makes room for the letters of its play", async () => {
  const names = async (words) =>
    (await watch({ words })).texts.filter((t) => /^[AB]\d$/.test(t)).length;
  // What is left belongs to the cards at the desk.
  assert.ok((await names([])) - (await names([{}])) > 50);
});

test("the scoreboard keeps the round a point was paid in", () => {
  const segment = segments.find((s) => s.mode === "hill") ?? segments[0];
  const frame = { score: { A: 3, B: 4 }, round: 11, lastEvent: { round: 10 } };
  const shown = (frame) => {
    lab.texts = [];
    scoreBug(paint, segment, frame);
    return lab.texts.find((t) => /ROUND/.test(t));
  };
  assert.match(shown(frame), /ROUND 10$/);
  assert.match(shown({ ...frame, lastEvent: null }), /ROUND 11$/);
});

test("the show names the teams as the hosts do, not by their colours", async () => {
  const cut = cuts.find((s) => s.mode === "hill");
  const { winner, teams, graphics } = cut;
  const { rows, stamp } = graphics.card;
  assert.match(rows[0][0], /^TEAM A · /);
  assert.match(rows[1][0], /^TEAM B · /);
  assert.equal(
    stamp.text,
    `TEAM ${winner} WINS ${teams.A.final}–${teams.B.final}`,
  );
  assert.match(cut.lines.replay.text, /Team A \d+, Team B \d+/);
  const { texts, said } = await watch();
  assert.ok(texts.includes("TEAM A") && texts.includes("TEAM B"));
  for (const text of [...texts, ...said])
    assert.doesNotMatch(text ?? "", /\b(?:BLUE|RED|Blue \d|Red \d)\b/);
  // Three on a side, with nothing else to tell them apart.
  const three = ["A", "B"].flatMap((team) =>
    [1, 2, 3].map((n) => ({ team, name: team + n })),
  );
  assert.equal(sideName({ seats: three }, "A"), "Team A");
  assert.equal(sideName({ seats: three }, "B"), "Team B");
});

test("a name tag never covers the score and never names an empty edge", () => {
  const wide = 400;
  for (let x = -200; x <= 2100; x += 25)
    for (let y = -200; y <= 1300; y += 25) {
      const spot = tagSpot([x, y], wide);
      if (x < 0 || x > 1920 || y < 0 || y > 1080) assert.equal(spot, null);
      if (!spot) continue;
      const [left, top] = spot;
      assert.ok(left >= 0 && left + wide <= 1920 && top >= 0);
      assert.ok(top + 60 < y, "it lies on the robot");
      assert.ok(
        left >= scoreBox.right * 1920 || top >= scoreBox.bottom * 1080,
        `the tag for ${x},${y} covers the score`,
      );
    }
  assert.deepEqual(tagSpot([960, 600], wide), [857, 446]);
});

test("the letters of a play go beside its robot, in the picture and off the score", () => {
  for (const wide of [300, 480, 720])
    for (let x = 0; x <= 1920; x += 20)
      for (let y = 0; y <= 1080; y += 20) {
        const [across, down] = sparkSpot([x, y], wide);
        const [left, right] = [across - wide / 2, across + wide / 2];
        const at = `${wide} wide for ${x},${y}`;
        assert.ok(left >= 0 && right <= 1920, at);
        assert.ok(down >= 100 && down <= 980, at);
        assert.ok(left > x + 120 || right < x - 120, "over the robot: " + at);
        assert.ok(
          left >= scoreBox.right * 1920 || down - 64 >= scoreBox.bottom * 1080,
          "over the score: " + at,
        );
      }
  assert.deepEqual(sparkSpot([960, 520], 400), [1310, 550]);
});

test("a team name on the result card gets the room its number leaves", () => {
  // Ten wide for every letter.
  const rooms = {};
  const c = new Proxy(
    {
      measureText: (words) => ({ width: words.length * 10 }),
      fillText: (words, x, y, max) => (rooms[words] = max),
    },
    { get: (o, key) => o[key] ?? (() => {}), set: () => true },
  );
  const rows = [
    ["TEAM A", "7"],
    ["TEAM B", "20"],
    ["STAR", "A name that takes all of the room it can get"],
  ];
  statCard(c, 1, 0, { title: "", subtitle: "", rows });
  assert.equal(rooms["TEAM A"], 423);
  assert.equal(rooms["TEAM B"], 413);
  // 229 left of the middle to 224 right of it, 20 in between.
  assert.equal(rooms.STAR + rooms[rows[2][1]], 433);
});
