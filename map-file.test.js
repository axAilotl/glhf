import test from "node:test";
import assert from "node:assert/strict";
import { preset, MAP_FIELDS } from "./board.js";
import { mapFile, readMapFile } from "./map-file.js";

const file = (record) =>
  new File([JSON.stringify(record)], "map.json", { type: "application/json" });

test("map downloads preserve both floors and exclude private room and library fields", async () => {
  const board = {
    ...preset("Cubicle Farm"),
    count: 8,
    brief: "Private mission",
    bot: "Faxwell",
    runId: "local",
  };
  const snapshot = mapFile("Elevator tour", board);
  const imported = await readMapFile(
    file({
      ...snapshot,
      id: "another-local-map",
      owner: "private",
      data: { ...snapshot.data, brief: "Someone else's mission" },
    }),
  );
  assert.deepEqual(imported, snapshot);
  assert.equal(imported.kind, "map");
  assert.equal(imported.title, "Elevator tour");
  assert.deepEqual(imported.data, {
    theme: "office",
    layout: "Custom",
    floors: 2,
    count: 8,
    ...Object.fromEntries(MAP_FIELDS.map((field) => [field, board[field]])),
  });
});

test("a replay, unreadable JSON, oversized file or invalid map cannot be imported", async () => {
  const record = mapFile("Dock", { ...preset("Dock 01"), count: 1 });
  await assert.rejects(
    readMapFile(file({ ...record, kind: "replay" })),
    /map file/,
  );
  await assert.rejects(readMapFile(new File(["{"], "bad.json")), /JSON/);
  await assert.rejects(
    readMapFile(new File([new Uint8Array(3000001)], "large.json")),
    /3 MB/,
  );
  await assert.rejects(readMapFile(file({ ...record, title: "" })), /title/);
  record.data.dock = record.data.start;
  await assert.rejects(readMapFile(file(record)), /occupy/);
});
