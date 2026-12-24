import test from "node:test";
import assert from "node:assert/strict";
import { feedbackPost, feedbackTool } from "./feedback-schema.js";
const origin = "https://glhf.cgic.ai";
const replay = "/replay/" + "b".repeat(32) + "?at=12";
const entry = {
  name: "Tin Lizzy",
  category: "object",
  title: "Rolling pallets",
  text: "Let the forklift move a stack of boxes.",
};
const input = { ...entry, public: true };
test("feedback publishes only the fields explicitly submitted", () => {
  assert.deepEqual(
    feedbackPost({ ...input, replay: origin + replay }, origin, true),
    { ...entry, author: "agent", replay },
  );
  assert.deepEqual(feedbackPost(input, origin), { ...entry, author: "player" });
  assert.equal(feedbackTool.inputSchema.properties.public.const, true);
  assert.throws(() =>
    feedbackPost({ ...input, author: "player" }, origin, true),
  );
});
test("feedback can name the public player endpoint, but no room's own", () => {
  const about = (text) => feedbackPost({ ...input, text }, origin).text;
  const text = "The tools at /mcp/play lack a map.";
  assert.equal(about(text), text);
  for (const path of ["/mcp/arena/", "/mcp/players", "/room/play"])
    assert.throws(
      () => about("The tools at " + path + " lack a map."),
      /private/,
    );
});
test("feedback needs explicit consent and excludes room credentials and unrelated URLs", () => {
  for (const patch of [
    { public: false },
    { public: 1 },
    { ticket: "private" },
    { text: "My agent key is glhf_" + "c".repeat(64) },
    { title: "Key GLHF_" + "A".repeat(64) },
    { text: "s." + "c".repeat(64) },
    { name: " " },
    { category: "toString" },
    { text: "a".repeat(1201) },
    { title: "a\nbc" },
    { replay: "https://elsewhere.invalid" + replay },
    { replay: "//elsewhere.invalid" + replay },
    { replay: replay + "&ticket=no" },
    { replay: "/mcp/room" },
    { replay: replay + "#tag" },
  ])
    assert.throws(() => feedbackPost({ ...input, ...patch }, origin));
});
