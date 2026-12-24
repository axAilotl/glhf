import { metadata, selectedLink } from "./share-page.js";
import { cardDetails } from "./card-layout.js";
import test from "node:test";
import assert from "node:assert/strict";
import { chooseMoment } from "./highlight-editor.js";
import { clipLink, clipKey } from "./clip-link.js";
import { replayTrack } from "./broadcast.js";
import { featureClips, featureIndex, linkedClip } from "./feature-clips.js";
import { dailyReel } from "./daily-reel.js";
import { overview, recordedResult } from "./publication.js";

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

test("the tab of a whole match keeps the result to itself, a clip names its play", () => {
  const data = broadcast();
  data.version = 4;
  const title = "Friendly · B wins 3–7";
  const record = { kind: "replay", title, data };
  const path = "https://example.org/replay/" + data.id;
  const [highlight] = featureIndex(data, { channel: "All", index: 2 });
  const page = (kind, link, arena = true) =>
    metadata(
      kind,
      { title, arena, description: "A match" },
      selectedLink(link, record),
    );
  const tab = (tags) => tags.match(/<title>(.*)<\/title>/)[1];
  for (const link of [path, path + "?at=8"]) {
    const tags = page("replay", link);
    assert.equal(tab(tags), "Match replay · GLHF");
    // A shared link still says which match it is.
    assert.ok(tags.includes(`"og:title" content="${title} · GLHF replay"`));
  }
  const clip = page("replay", clipLink(path, highlight));
  assert.equal(tab(clip), highlight.title + " · GLHF highlight");
  // A map or a solo run has no result to give away.
  assert.equal(tab(page("map", path)), title + " · GLHF map");
  assert.equal(tab(page("replay", path, false)), title + " · GLHF replay");
});

test("a link to a finished match keeps the winner to itself", () => {
  const data = broadcast();
  data.version = 4;
  data.deltas[8].score = { A: 3, B: 7 };
  Object.assign(data.deltas[10], { phase: "ended", winner: "B" });
  const path = "https://example.org/replay/" + data.id;
  const [highlight] = featureIndex(data, { channel: "All", index: 2 });
  const told = (record, link = path) => {
    const selected = selectedLink(link, record);
    const card = cardDetails(record, selected);
    return {
      card,
      all: metadata("replay", overview(record), selected) + cardText(card),
    };
  };
  const cardText = ({ headline, kicker, result }) =>
    [headline, kicker, result].join(" / ");
  const title = "Quill vs Raven · B wins 3–7";
  const auto = { kind: "replay", title, data, auto: true };
  // The last one is no highlight, as after a change of the rankings.
  const older = path + "?clip=2-7";
  assert.equal(selectedLink(older, auto).clip.title, "Match clip");
  for (const link of [
    ...[path, path + "?at=2"],
    ...[clipLink(path, highlight), older],
  ]) {
    const { all } = told(auto, link);
    assert.match(all, /Quill vs Raven/);
    assert.doesNotMatch(all, /B wins|3–7/);
  }
  // Two kinds of highlight are about the ending, and say so without a name. A
  // delivery can be the whole score.
  for (const [category, label, ending] of [
    ["Capture", "Raven banks the parcel", "Raven banks the parcel · 3–7"],
    ["Photo finish", "Photo finish", "Team B takes it · 3–7"],
    ["Upset", "Lower tier wins", "Team B wins with a lower model tier"],
  ]) {
    const selected = selectedLink(clipLink(path, highlight), auto);
    selected.clip = { ...selected.clip, category, title: ending };
    const card = cardDetails(auto, selected);
    const tags = metadata("replay", overview(auto), selected);
    assert.equal(card.headline, label);
    assert.ok(tags.includes(`<title>${label} · GLHF highlight</title>`));
    assert.doesNotMatch(tags + cardText(card), /Team B|3–7/);
  }
  assert.equal(told(auto).card.headline, "Quill vs Raven");
  assert.equal(told(auto).card.result, "Who wins?");
  assert.equal(cardDetails(auto, { step: 2 }).result, "Action 2");
  // Somebody's own words stay as they typed them.
  const manual = { ...auto, auto: false, title: "Our final · B wins 3–7" };
  assert.equal(told(manual).card.headline, manual.title);
  assert.equal(told(manual, older).card.headline, manual.title);
  assert.equal(told(manual).card.result, "Who wins?");
  assert.equal(overview(manual).title, manual.title);

  // Co-op has no rival to ask about.
  const count = data.events.length + " actions";
  for (const [mode, end, result] of [
    ["escort", { winner: "A", aboard: 3 }, "Made the bus · 3/4"],
    ["drill", { winner: "loss", round: 9 }, "Extraction failed · R9"],
    ["overtime", { winner: "A", round: 24 }, "Overtime survived · R24"],
  ]) {
    data.initial.board.mode = mode;
    Object.assign(data.deltas[10], end);
    assert.equal(recordedResult(data), result);
    const squad = told({ ...auto, title: "The crew · " + result });
    assert.equal(squad.card.headline, "The crew");
    assert.equal(squad.card.result, count);
    assert.doesNotMatch(squad.all, new RegExp(result.split(" · ")[0]));
  }

  // A recording that stops early has nothing to hide.
  data.initial.board.mode = "hill";
  delete data.deltas[10].phase;
  assert.equal(recordedResult(data), null);
  assert.equal(told(auto).card.result, count);
});
