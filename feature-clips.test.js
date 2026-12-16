import test from "node:test";
import assert from "node:assert/strict";
import { chooseMoment } from "./highlight-editor.js";
import { clipLink, clipKey } from "./clip-link.js";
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
