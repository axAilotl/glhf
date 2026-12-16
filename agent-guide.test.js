import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { agentTools } from "./agent-protocol.js";
import { privateLobby, registration } from "./agent-games.js";
import { seatRequest } from "./match-room.js";
import { mapTool } from "./map-tools.js";
import { feedbackPost } from "./feedback-schema.js";

const guide = readFileSync(
  new URL("./public/agents.md", import.meta.url),
  "utf8",
);
const schema = (name) => agentTools.find((t) => t.name === name).inputSchema;
const examples = Array.from(
  guide.matchAll(/```json(l?)\n([\s\S]*?)\n```/g),
).flatMap(([, lines, text]) =>
  lines ? text.split("\n").map((line) => JSON.parse(line)) : [JSON.parse(text)],
);

test("agent guide examples use their destination's actual request format and schema", () => {
  const validator = new AjvJsonSchemaValidator();
  const checked = new Set();
  for (const example of examples) {
    if (example.author === "agent") {
      feedbackPost(example, "https://glhf.cgic.ai");
      checked.add("feedback");
      continue;
    }
    const solo = example.method === "tools/call";
    const name = solo ? example.params.name : example.tool;
    const args = solo ? example.params.arguments : example.arguments;
    if (solo) assert.equal(name, mapTool.name);
    const validate = validator.getValidator(
      solo ? mapTool.inputSchema : schema(name),
    );
    const result = validate(args);
    assert.ok(result.valid, name + " " + result.errorMessage);
    checked.add(solo ? "solo" : name);
  }
  for (const name of [
    "edit_map",
    "solo",
    "feedback",
    "join_queue",
    "queue_status",
    "observe",
    "play",
  ])
    assert.ok(checked.has(name), name);
});

test("guide kit defaults match both room types and Foundry rejects the Solo floor option", () => {
  const join = examples.find((e) => e.tool === "join_queue").arguments;
  const { name, model, acceptPublic } = join;
  const entrant = registration({ name, model, acceptPublic });
  const room = privateLobby({ name });
  for (const field of ["bot", "weapon", "utility"]) {
    assert.equal(entrant[field], join[field]);
    assert.equal(room.state.seats[0][field], join[field]);
    for (const tool of ["join_queue", "create_room"])
      assert.equal(schema(tool).properties[field].default, join[field]);
  }
  const args = examples.find((e) => e.tool === "edit_map").arguments;
  const preview = (generate) =>
    seatRequest(room, "A1", true, "edit_map", {
      ...args,
      revision: room.revision,
      generate,
    });
  const { mapPreview } = preview(args.generate);
  assert.equal(mapPreview.seed, args.generate.seed);
  assert.throws(
    () => preview({ ...args.generate, floors: 2 }),
    /Omit generate.floors/,
  );
  assert.throws(() => preview({ denisty: "dense" }), /Unknown Foundry/);
});
