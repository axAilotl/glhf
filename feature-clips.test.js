import { metadata, selectedLink } from "./share-page.js";
import { cardDetails } from "./card-layout.js";
import test from "node:test";
import assert from "node:assert/strict";
import { chooseMoment } from "./highlight-editor.js";
import { clipLink, clipKey } from "./clip-link.js";
import { replayTrack } from "./broadcast.js";
import { featureClips, featureIndex, linkedClip } from "./feature-clips.js";
import { dailyReel } from "./daily-reel.js";

// One room with separate player, team and spectator tracks.
function broadcast() {
  const seats = {
    0: { id: "A1", team: "A", name: "Runner", bot: "Dusty" },
    1: { id: "B1", team: "B", name: "Other", bot: "Tread" },
  };
  const line = { seat: "A1", seq: 3, round: 1 };
  return {
    id: "a".repeat(32),
    initial: { board: { mode: "hill", zones: [] }, brief: "keep brief local" },
    deltas: [
      { seats, phase: "playing", score: { A: 0, B: 0 } },
      ...Array.from({ length: 10 }, () => ({})),
    ],
    events: Array.from({ length: 10 }, (_, i) => ({
      turnIndex: i < 5 ? 1 : 2,
      seat: "A1",
      action: "move",
      seq: i + 1,
      round: 1,
      note: "keep plans local",
    })),
    public: [
      { ...line, channel: "Team", text: "keep call local" },
      {
        ...line,
        channel: "All",
        text: "keep templated local",
        messageSource: "templated",
      },
      { ...line, channel: "All", text: "Does the warranty cover gravity?" },
    ],
    booth: [
      {
        ...line,
        channel: "Booth",
        seq: 8,
        host: "anchor",
        text: "The parcel is airborne.",
      },
      {
        ...line,
        channel: "Booth",
        seq: 8,
        host: "color",
        text: "So is the shipping charge.",
      },
    ],
  };
}

test("the optional editor only selects existing public lines and can pass", async () => {
  const tape = broadcast();
  const before = structuredClone(tape);
  for (const [choice, expected] of [
    ["play1", { channel: "All", index: 2 }],
    ["play2", { channel: "Booth", index: 1 }],
    ["pass", undefined],
    ["play100", undefined],
    ["toString", undefined],
  ]) {
    const ref = await chooseMoment(tape, async (input) => {
      const prompt = JSON.stringify(input);
      assert.match(prompt, /warranty cover gravity/);
      assert.match(prompt, /shipping charge/);
      assert.doesNotMatch(prompt, /keep .*local|Other|Runner/);
      return { answers: { highlight: { choice } } };
    });
    assert.deepEqual(ref, expected);
  }
  assert.equal(await chooseMoment(tape, async () => null), undefined);
  assert.deepEqual(tape, before);
  tape.public = [];
  tape.booth = [];
  assert.equal(
    await chooseMoment(tape, () => assert.fail("no eligible speech")),
    undefined,
  );
});

test("clip links round-trip and the daily show uses the saved selection", async () => {
  const tape = broadcast(),
    mic = { channel: "All", index: 2 };
  assert.deepEqual(featureIndex(tape), []);
  const [item] = featureIndex(tape, mic);
  const [clip] = featureClips(tape, mic);
  assert.equal(item.bot, "Dusty");
  assert.equal(clip.quote, tape.public[2].text);
  assert.doesNotMatch(JSON.stringify(item), /gravity|shipping|local/);
  const link = new URL(
    clipLink("/replay/" + tape.id + "?at=1", item),
    "https://example.org",
  );
  assert.deepEqual(linkedClip(tape, link.searchParams.get("clip")), clip);
  assert.equal(link.searchParams.has("at"), false);
  const show = await dailyReel(
    [{ id: tape.id, picks: [item] }],
    async () => tape,
  );
  assert.deepEqual(show.reel[0].clip, clip);
  for (const key of [
    "-1-1",
    "-1",
    "0-0",
    "5-3",
    "5-92",
    "3-5-Team-0",
    "NaN-10",
    "1-3-BOOTH-0",
  ])
    assert.equal(linkedClip(tape, key), undefined);
  tape.events[3].action = "handoff";
  const picks = featureIndex(tape, mic);
  assert.equal(picks.length, 1);
  assert.equal(picks[0].category, "Relay");
  assert.equal(linkedClip(tape, clipKey(picks[0])).quote, clip.quote);
});

test("a silent clip keeps the next turn’s booth exchange over the last shot only", async () => {
  const tape = broadcast();
  tape.events[3].action = "handoff";
  tape.public.push({ seq: 6, channel: "All", seat: "A1", text: "Next play" });
  for (const line of tape.booth) line.round = 2;
  for (const e of tape.events.slice(5)) e.round = 2;
  const original = structuredClone(tape);
  const picks = featureIndex(tape);
  const shared = linkedClip(tape, clipKey(picks[0]));
  const { reel } = await dailyReel([{ id: tape.id, picks }], async () => tape);
  for (const clip of [shared, reel[0].clip]) {
    assert.equal(clip.end, 4);
    const track = replayTrack(tape, [], clip);
    assert.deepEqual(
      track.booth,
      tape.booth.map((line) => ({ ...line, seq: 4 })),
    );
    assert.deepEqual(track.public, tape.public.slice(0, -1));
    assert.equal(track.events.at(-1).seq, 4);
  }
  assert.deepEqual(tape, original);
});

test("keep in-cut calls, stop at the first follow-up and skip distant or missing hosts", () => {
  const tape = broadcast();
  const clip = { start: 2, end: 4 };
  const pair = tape.booth;
  const earlier = pair.map((line) => ({ ...line, seq: 3, text: "In cut" }));
  tape.booth = [...earlier, ...pair];
  assert.deepEqual(replayTrack(tape, [], clip).booth, earlier);
  tape.booth = [...earlier.map((line) => ({ ...line, seq: 5 })), ...pair];
  assert.deepEqual(
    replayTrack(tape, [], clip).booth,
    earlier.map((line) => ({ ...line, seq: 4 })),
  );
  tape.booth = pair;
  tape.events[7].turnIndex = 3;
  assert.deepEqual(replayTrack(tape, [], clip).booth, []);
  assert.deepEqual(replayTrack(tape, [], { start: 9, end: 10 }).booth, []);
  tape.booth = [];
  assert.deepEqual(replayTrack(tape, [], clip).booth, []);
  delete tape.booth;
  assert.deepEqual(replayTrack(tape, [], clip).booth, []);
});

test("shared highlights show the actual clip without including the mic, notes or private parameters", () => {
  const data = broadcast();
  data.version = 4;
  data.initial.board.title = "Dispatch";
  const title = "Robots & couriers";
  const record = { kind: "replay", title, data };
  const [highlight] = featureIndex(data, { channel: "All", index: 2 });
  const path = "https://example.org/replay/" + data.id;
  const link = clipLink(path, highlight);
  const selected = selectedLink(link + "&at=2&extra=hidden#private", record);
  const details = cardDetails(record, selected);
  assert.equal(selected.url.href, link);
  assert.equal(details.bot, "Dusty");
  assert.equal(details.headline, highlight.title);
  assert.match(details.kicker, /Round 1.*Hot mic/);
  const tags = metadata(
    "replay",
    { title, arena: true, description: "A match" },
    selected,
  );
  assert.ok(tags.includes('property="og:url" content="' + link + '"'));
  assert.ok(
    tags.includes(
      'name="twitter:image" content="' +
        clipLink(path + "/card.png", highlight) +
        '"',
    ),
  );
  assert.match(tags, /Robots &amp; couriers/);
  assert.doesNotMatch(
    tags + JSON.stringify(details),
    /gravity|shipping|local|hidden|private/,
  );
  assert.equal(selectedLink(path + "?clip=3-34&at=320", record).url.href, path);
  assert.equal(
    selectedLink(path + "/card.png?at=8", record).url.href,
    path + "?at=8",
  );
});

test("cards preserve manual titles and show the outcome from the recorded scoreboard", () => {
  const data = broadcast();
  data.deltas[8].score = { A: 3, B: 7 };
  Object.assign(data.deltas[10], { phase: "ended", winner: "B" });
  const title = "Friendly · B wins 3–7";
  const manual = { kind: "replay", title, data };
  const details = cardDetails(manual, {});
  assert.equal(details.headline, title);
  assert.equal(details.result, "B wins 3–7");
  assert.equal(cardDetails({ ...manual, auto: true }, {}).headline, "Friendly");
  assert.equal(cardDetails(manual, { step: 2 }).result, "Action 2");
  data.initial.board.mode = "escort";
  Object.assign(data.deltas[10], { winner: "A", aboard: 3 });
  assert.equal(cardDetails(manual, {}).result, "Made the bus · 3/4");
});
