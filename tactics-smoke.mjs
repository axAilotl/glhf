// Run against Wrangler or the deployed Worker. No inference or published links.
// This reproduces the passenger story using a valid custom map and real patrols.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { agentCode } from "./run.js";
import { frames, newCapture, appendCapture, normalizeTape } from "./tape.js";

const root = process.argv[2] || "http://127.0.0.1:8787";
const key = randomBytes(24).toString("hex");
const client = new Client({ name: "glhf-tactics-test", version: "1" });
const host = async (body) => {
  const response = await fetch(new URL("/room/" + key, root), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  assert.ok(response.ok, "Host response " + response.status);
  return response.json();
};
let state, recording;
const config = {
  liveAI: false,
  level: 3,
  bot: "Otto",
  utility: "Forklift",
  gear: "Forklift",
};
async function call(name, args = {}) {
  const result = await client.callTool({
    name,
    arguments: { revision: state.revision, ...args },
  });
  state = JSON.parse(result.content[0].text);
  assert.ok(!result.isError, state.error || name);
  if (name === "launch")
    recording = newCapture(await host({ name: "observe" }));
  if (name === "play") appendCapture(recording, state);
}
const play = (action, target, note) => call("play", { action, target, note });
try {
  state = await host({
    name: "create",
    config,
    agentSetup: true,
    deliveries: 3,
    unlocked: true,
  });
  await client.connect(
    new StreamableHTTPClientTransport(
      new URL("/mcp/" + (await agentCode(key)), root),
    ),
  );
  const schema = (await client.listTools()).tools.find(
    (t) => t.name === "play",
  ).inputSchema;
  assert.ok(schema.properties.action.enum.includes("throw"));
  await call("edit_map", {
    base: "blank",
    theme: "office",
    floors: 2,
    elevators: [
      [3, 7],
      [2, 8],
    ],
    start: [2, 0],
    packageAt: [2, 7],
    dock: [2, 9, 1],
    spawns: [
      [0, 5],
      [5, 7],
    ],
    count: 2,
  });
  await call("launch");
  for (let i = 0; i < 2; i++) {
    for (let j = 0; j < 3; j++) await play("south");
    await play("wait");
  }
  await play("south");
  await play("use", [3, 7]);
  assert.equal(state.carry.kind, "picketer");
  assert.deepEqual(state.carry.unit.memory.target, [2, 7]);
  const passenger = state.carry;
  await play("wait");
  assert.deepEqual(state.parcel, [2, 7]);
  assert.ok(state.impact.dropped);
  assert.deepEqual(state.carry, passenger);
  for (const action of ["west", "south", "climb", "wait"]) await play(action);
  const caption = "your parcel is here. so is the guy from the elevator.";
  await play("south", undefined, caption);
  assert.equal(state.phase, "won");
  const verified = await host({ name: "observe" });
  assert.deepEqual(verified.carry, passenger);
  assert.equal(verified.phase, "won");
  const normalized = normalizeTape(JSON.parse(JSON.stringify(recording)));
  const replay = frames(normalized);
  const last = replay.at(-1);
  assert.equal(last.lastEvent.note, caption);
  assert.deepEqual(last.carry.unit.memory, passenger.unit.memory);
  assert.ok(
    replay.some((s) => s.impact?.dropped && s.carry?.kind === "picketer"),
  );
  if (process.argv[3])
    await writeFile(process.argv[3], JSON.stringify(normalized), {
      flag: "wx",
    });
  console.log(
    "MCP switched floors, recovered the parcel and delivered with the original passenger, memory [2,7] and replay caption.",
  );
  for (const layout of [
    "Parcel Heights",
    "Cubicle Farm",
    "Skywalk",
    "Dune Crossing",
  ]) {
    state = await host({ name: "setup", revision: state.revision, config });
    await call("stage", { layout });
    await call("scenario", { count: 24, difficulty: "Hard", goal: "Delivery" });
    await call("loadout", {
      bot: "Stampede",
      weapon: "Arc",
      utility: "Double",
    });
    await call("launch");
    assert.equal(state.maxMoves, 1);
    assert.equal(state.actionsLeft, 1);
    assert.equal(state.floors, 2);
    assert.equal(state.visitors.length, 24);
    assert.equal(state.patrol.filter((u) => u.tier === 3).length, 12);
    assert.equal(state.liveAI, false);
    const old = state.visitors;
    await play("wait");
    assert.notDeepEqual(state.visitors, old);
    console.log(layout, "Hard, 24 picketers, 12 Marshals, patrol moved");
  }
} finally {
  await client.close();
  await host({ name: "close" });
}
