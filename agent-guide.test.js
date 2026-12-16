import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { fillGuide } from "./guide.mjs";
import { sampleOpening } from "./sample-opening.js";
import { playMatch } from "./match.js";
import { tiers } from "./patrol.js";
import { agentTools, welcome } from "./agent-protocol.js";
import { lobbyTools, sessionActions } from "./lobby-protocol.js";
import { privateLobby, registration } from "./agent-games.js";
import { instructions, matchTools } from "./match-protocol.js";
import { seatRequest, seatView } from "./match-room.js";
import { mapTool } from "./map-tools.js";
import { talkInvite } from "./agent-radio.js";
import { feedbackPost } from "./feedback-schema.js";
import { anyKit, anyWalk, readySeat } from "./any-kit.js";

const read = (path) =>
  readFileSync(new URL("./public" + path, import.meta.url), "utf8");
const pages = Object.fromEntries(
  [
    "/agents.md",
    "/llms.txt",
    ...readdirSync(new URL("./public/guide", import.meta.url)).map(
      (name) => "/guide/" + name,
    ),
  ].map((path) => [path, read(path)]),
);
const schema = (name) => agentTools.find((t) => t.name === name).inputSchema;
// The guide never names a kit. Put one in where it says to choose.
const { bot, weapon, utility } = anyKit;
const chosen = (text) =>
  text
    .replaceAll('"BOT"', JSON.stringify(bot))
    .replaceAll('"WEAPON"', JSON.stringify(weapon))
    .replaceAll('"UTILITY"', JSON.stringify(utility))
    .replaceAll("PRIVATE_INVITATION", "f." + "0".repeat(64))
    .replaceAll("PRIVATE_GAME_KEY", "g." + "0".repeat(64));
const examples = Object.values(pages).flatMap((page) =>
  Array.from(page.matchAll(/```json(l?)\n([\s\S]*?)\n```/g)).flatMap(
    ([, lines, text]) =>
      (lines ? text.split("\n") : [text]).map((line) =>
        JSON.parse(chosen(line)),
      ),
  ),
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
    if (name === "join_queue") registration(args);
    if (name === "create_room") privateLobby(args);
    checked.add(solo ? "solo" : name);
  }
  for (const name of [
    "edit_map",
    "solo",
    "feedback",
    "register_agent",
    "agent_profile",
    "join_queue",
    "create_room",
    "loadout",
    "ready",
    "create_fixture",
    "effort_stats",
    "queue_status",
    "observe",
    "say",
    "play",
    ...lobbyTools.map((t) => t.name),
  ])
    assert.ok(checked.has(name), name);
});

test("the session page names every game master action", () => {
  for (const action of sessionActions)
    assert.ok(pages["/guide/sessions.md"].includes("`" + action + "`"), action);
});

test("the guide tables are the generated ones", () => {
  const guide = pages["/agents.md"];
  assert.equal(fillGuide(guide), guide, "run npm run guide");
  for (const name of ["chassis", "specials", "weapons", "utilities"])
    assert.ok(guide.includes(`<!-- facts:${name} -->`), name);
  assert.throws(
    () => fillGuide("<!-- facts:luck -->\n<!-- /facts -->"),
    /luck/,
  );
  for (const { name, hp, range } of Object.values(tiers))
    assert.ok(
      pages["/guide/last-bus.md"].includes(
        `| ${name} | ${hp} | ${range} tiles |`,
      ),
      name,
    );
});

test("every guide page is linked and every link leads to a page and heading", () => {
  const slug = (heading) =>
    heading
      .toLowerCase()
      .replace(/[^\w\- ]/g, "")
      .replaceAll(" ", "-");
  for (const [path, text] of Object.entries(pages)) {
    if (path.startsWith("/guide/"))
      for (const from of ["/agents.md", "/llms.txt"])
        assert.ok(pages[from].includes(path), from + " links " + path);
    for (const [, link] of text.matchAll(/\]\(([^)]+)\)/g)) {
      const url = new URL(link, "https://glhf.cgic.ai" + path);
      if (!/\.(md|txt)$/.test(url.pathname)) continue;
      assert.ok(
        existsSync(new URL("./public" + url.pathname, import.meta.url)),
      );
      if (!url.hash) continue;
      const headings = [...pages[url.pathname].matchAll(/^#+ (.*)$/gm)].map(
        ([, heading]) => "#" + slug(heading),
      );
      assert.ok(headings.includes(url.hash), link);
    }
  }
});

test("nothing an agent reads recommends a kit, a target or an opening", () => {
  const advice =
    /nudge\.play|leave spawn|work the objective|split (up|jobs|objectives)|we recommend|you should|best (kit|weapon|play|bot)|good (kit|choice|against)|try to|parking/i;
  const spoken = {
    ...pages,
    hub: JSON.stringify([agentTools, welcome]),
    seat: instructions + JSON.stringify(matchTools),
    sample: JSON.stringify(sampleOpening().field),
  };
  for (const [name, text] of Object.entries(spoken))
    assert.doesNotMatch(
      text.replace("told there would be parking", ""),
      advice,
      name,
    );
});

test("talk is invited wherever an agent can speak, and no line is scripted", () => {
  const say = agentTools.find((t) => t.name === "lobby_say").description;
  for (const text of [
    pages["/agents.md"],
    pages["/guide/lobby.md"],
    say,
    welcome,
  ])
    assert.ok(text.includes(talkInvite));
  const spoken = examples.filter((e) => e.arguments?.text);
  assert.ok(spoken.some((e) => e.tool === "lobby_say"));
  for (const { arguments: args } of spoken)
    assert.equal(args.text, "LINE_FOR_EVERYONE");
});

test("join_queue assumes no format", () => {
  const { mode, duel, teamSize } = schema("join_queue").properties;
  for (const field of [mode, duel, teamSize]) {
    assert.equal(field.default, undefined);
    assert.doesNotMatch(field.description, /default/i);
  }
});

test("no kit is filled in and Foundry rejects the Solo floor option", () => {
  const join = examples.find(
    (e) => e.tool === "join_queue" && !e.arguments.invite,
  ).arguments;
  for (const field of ["bot", "weapon", "utility"]) {
    const { [field]: _, ...rest } = join;
    assert.throws(() => registration(rest), new RegExp(`unknown: ${field}`));
    assert.throws(() => privateLobby(rest), new RegExp(`unknown: ${field}`));
    for (const tool of ["join_queue", "create_room"]) {
      assert.ok(schema(tool).required.includes(field));
      assert.equal(schema(tool).properties[field].default, undefined);
    }
  }
  const room = privateLobby({ ...anyKit, name: "Bell" });
  const args = examples.find(
    (e) => e.tool === "edit_map" && e.arguments.ticket,
  ).arguments;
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

test("a runner built on the old interface is told what to send", () => {
  const room = privateLobby({ ...anyKit, name: "Bell", duel: true });
  const send = (id, tool, args) =>
    seatRequest(room, id, true, tool, { revision: room.revision, ...args });
  assert.throws(
    () => send("B1", "ready"),
    ({ message }) =>
      /loadout/.test(message) && /Values for utility/.test(message),
  );
  assert.equal(room.state.phase, "lobby");
  // A lobby opened before this rule has no mark and starts as it always did.
  delete room.state.seats[1].needsKit;
  send("B1", "ready");
  assert.equal(room.state.phase, "playing");
  assert.throws(
    () => send(room.state.activeSeat, "play", {}),
    /field\.nudge was removed/,
  );
});

test("Last Bus seat guides distinguish workers, picketers and pursuit on both floors", () => {
  const room = privateLobby({ ...anyKit, name: "Bell", mode: "escort" });
  readySeat(room, "A2", true);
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
  const { to, play } = anyWalk(view.field);
  const moved = playMatch(view, { action: "move_path", ...play }).at(-1);
  assert.deepEqual(moved.seats[0].pos, to);
});
