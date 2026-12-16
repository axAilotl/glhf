import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { sampleOpening } from "./sample-opening.js";
import { botRows, itemRow, kitStats } from "./match-kit.js";
import { playMatch } from "./match.js";
import { agentTools } from "./agent-protocol.js";
import { lobbyTools, sessionActions } from "./lobby-protocol.js";
import { privateLobby, registration } from "./agent-games.js";
import { seatRequest, seatView } from "./match-room.js";
import { mapTool } from "./map-tools.js";
import { feedbackPost } from "./feedback-schema.js";

const guide = readFileSync(
  new URL("./public/agents.md", import.meta.url),
  "utf8",
);
const lobbyGuide = readFileSync(
  new URL("./public/lobby.md", import.meta.url),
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
    "register_agent",
    "agent_profile",
    "join_queue",
    "create_fixture",
    "effort_stats",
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

test("Last Bus seat guides distinguish workers, picketers and pursuit on both floors", () => {
  const room = privateLobby({ name: "Bell", mode: "escort" });
  seatRequest(room, "A2", true, "ready", { revision: room.revision });
  const first = seatView(room, "A1");
  const marker = (field, [x, y, z = 0]) => field["L" + z].split("\n")[y][x];
  const chaser = first.field.patrol.find((p) => p.chaser);
  assert.ok(first.seats.some((a) => a.id === chaser.pursuit));
  assert.equal(first.field.workers.length, first.workers.length);
  assert.equal(first.field.patrol.length, first.patrol.length);
  for (const worker of first.workers)
    assert.equal(marker(first.field, worker.pos), "W");
  for (const u of first.patrol)
    assert.equal(marker(first.field, u.pos), u.chaser ? "C" : "P");
  assert.match(first.field.L1, /P/);
  assert.match(first.field.L1, /W/);

  const pass = () => {
    seatRequest(room, room.state.activeSeat, true, "play", {
      revision: room.revision,
      action: "wait",
    });
    return seatView(room, room.state.activeSeat, {
      boardHash: first.boardHash,
    });
  };
  const second = pass();
  assert.equal(first.field.patrolAfter, second.activeSeat);
  assert.equal(second.field.patrolAfter, second.activeSeat);
  assert.deepEqual(second.field.patrol, first.field.patrol);
  let view = pass();
  assert.equal(view.board, undefined);
  const moved = view.field.patrol.find((p) => p.chaser);
  assert.notDeepEqual(moved.pos, chaser.pos);
  assert.equal(marker(view.field, moved.pos), "C");
  while (view.phase === "playing" && !view.field.patrolReport) view = pass();
  assert.match(view.field.patrolReport, /Chaser/);
  assert.equal(view.field.patrolReport, view.patrolReport);
});

test("the agent kit tables follow the live multiplayer rules", () => {
  for (const cells of [...botRows, ...Object.keys(kitStats).map(itemRow)]) {
    const line = "| " + cells.join(" | ") + " |";
    assert.ok(guide.includes(line), line);
  }
});

test("the sample is a deterministic Hill seat with a playable route and no invitation", () => {
  const view = sampleOpening();
  assert.deepEqual(view, sampleOpening());
  for (const key of ["ticket", "secret", "runId", "expiresAt"])
    assert.equal(view[key], undefined);
  assert.equal(view.sample, true);
  assert.equal(view.field.msLeft, view.deadline);
  assert.equal(
    view.field.objectives[0].remainingByRoute.length,
    view.options.routes.length,
  );
  const moved = playMatch(view, view.field.nudge.play).at(-1);
  assert.notDeepEqual(moved.seats[0].pos, view.seats[0].pos);
});

test("lobby guide examples match their tools and name every session action", () => {
  const validator = new AjvJsonSchemaValidator();
  const codes = {
    YOUR_TICKET: "q." + "0".repeat(64),
    YOUR_JOIN_CODE: "f." + "0".repeat(64),
    YOUR_GAME_KEY: "g." + "0".repeat(64),
  };
  const seen = [];
  for (const [, text] of lobbyGuide.matchAll(/```json\n([\s\S]*?)\n```/g)) {
    const { tool, arguments: args } = JSON.parse(text, (_, v) => codes[v] ?? v);
    const result = validator.getValidator(schema(tool))(args);
    assert.ok(result.valid, tool + " " + result.errorMessage);
    seen.push(tool);
  }
  assert.deepEqual(
    lobbyTools.map((t) => t.name).filter((name) => !seen.includes(name)),
    [],
  );
  for (const action of sessionActions)
    assert.ok(lobbyGuide.includes("`" + action + "`"), action);
});
