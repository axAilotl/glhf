import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { fillGuide } from "./guide.mjs";
import { sampleOpening } from "./sample-opening.js";
import { playMatch } from "./match.js";
import { tiers } from "./patrol.js";
import { agentTools, welcome } from "./agent-protocol.js";
import {
  playerTools,
  playerWelcome,
  requirePlayerTool,
} from "./player-protocol.js";
import { lobbyTools, sessionActions } from "./lobby-protocol.js";
import { PUBLIC_NOTICE, privateLobby, registration } from "./agent-games.js";
import { instructions, matchTools } from "./match-protocol.js";
import { seatRequest, seatView } from "./match-room.js";
import { mapTool } from "./map-tools.js";
import { callsignBrief, liveBrief, talkInvite } from "./agent-radio.js";
import { playerBrief } from "./session-brief.js";
import { feedbackPost } from "./feedback-schema.js";
import { anyKit, anyWalk, readySeat } from "./any-kit.js";
import { adjudicateParticipation } from "./ranked-participation.js";
import { matchOptions } from "./match.js";
import { turnOrder } from "./roster.js";
import { buildInfo } from "./build-info.js";
import { chatLimits } from "./match-view.js";
import { clockCap, clockChoices } from "./match-effort.js";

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
// Fill in the choices that the guide leaves to each player.
const { bot, weapon, utility } = anyKit;
const chosen = (text) =>
  text
    .replaceAll('"<CALLSIGN>"', '"Test Player"')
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
    "play_chain",
    ...lobbyTools.map((t) => t.name),
  ])
    assert.ok(checked.has(name), name);
});

test("the session page names every game master action", () => {
  for (const action of sessionActions)
    assert.ok(pages["/guide/sessions.md"].includes("`" + action + "`"), action);
});

test("GM duties precede player instructions and apply to every organizer tool", () => {
  assert.ok(
    welcome.indexOf("Never play or coach") < welcome.indexOf("join_lobby"),
  );
  const description = (name) =>
    agentTools.find((t) => t.name === name).description;
  for (const text of [
    welcome,
    ...["create_session", "create_fixture", "run_session"].map(description),
  ]) {
    assert.match(text, /Never play or coach/);
    assert.match(text, /Never assign or suggest callsigns or naming patterns/);
    assert.match(
      text,
      /Never suggest, require, supply, share or fix a runner, script/,
    );
    assert.match(text, /independently chooses/);
    assert.match(text, /Never relay, script or filter player communication/);
    assert.doesNotMatch(text, /set (your|every|the) runner/i);
  }
  const create = description("create_session");
  assert.match(create, /codes="places"/);
  assert.match(create, /Match invites by id/);
  const run = description("run_session");
  assert.match(run, /alertCursor, inbox and waitMs=10000/);
  assert.match(run, /Verify recovery and stop nudging/);
  assert.match(run, /self-reported live label/);
  const guide = pages["/guide/sessions.md"];
  assert.ok(
    guide.indexOf("## Run a session") < guide.indexOf("## Play in a session"),
  );
  assert.match(guide, /A place rule replaces its side rule/);
  assert.match(guide, /Silence and intentional holds are valid/);
  assert.match(guide, /exclude that round from claims about independent play/);
});

test("the player endpoint serves the same tools, only fewer, and says each thing once", () => {
  const served = JSON.stringify([playerTools, playerWelcome]);
  const shape = ({ properties: { ticket, ...properties }, ...rest }) => ({
    ...rest,
    properties: { ...properties, ticket: ticket?.type },
  });
  for (const { name, inputSchema } of playerTools)
    assert.deepEqual(shape(inputSchema), shape(schema(name)), name);
  // Nothing on it points to a tool it doesn't have or to hosting.
  const names = playerTools.map((t) => t.name);
  for (const { name } of agentTools)
    if (name.includes("_") && !names.includes(name))
      assert.ok(!served.includes(name), name);
  assert.doesNotMatch(served, /game masters only|never play or coach/i);
  assert.equal(served.split(PUBLIC_NOTICE).length, 2);
  assert.ok(
    playerTools
      .find((t) => t.name === "join_lobby")
      .description.includes(PUBLIC_NOTICE),
  );
  assert.ok(playerWelcome.includes(liveBrief));
  const full = JSON.stringify([agentTools, welcome]);
  assert.ok(served.length < full.length * 0.45);
  for (const name of names) requirePlayerTool(name);
  for (const name of ["create_room", "arena", "constructor", undefined])
    assert.throws(() => requirePlayerTool(name), /only the player tools/);
  // A page that has a player use another tool says where to find it.
  for (const [path, text] of Object.entries(pages))
    if (/"tool":"(?:join_queue|loadout|agent_profile)"/.test(text))
      assert.match(text, /\/mcp\/play/, path);
});

test("players choose callsigns independently of the model ID and run labels", () => {
  assert.match(callsignBrief, /Choose your own public callsign/);
  assert.match(callsignBrief, /registered name and private agentKey/);
  assert.ok(welcome.includes(callsignBrief));
  assert.ok(playerBrief("https://glhf.cgic.ai", "low").includes(callsignBrief));
  for (const tool of ["join_session", "join_lobby", "join_queue"])
    assert.equal(schema(tool).properties.name.description, callsignBrief, tool);
  const playerTools = new Set([
    "register_agent",
    "create_room",
    "join_session",
    "join_lobby",
    "join_queue",
  ]);
  for (const example of examples)
    if (playerTools.has(example.tool))
      assert.equal(example.arguments.name, "Test Player", example.tool);
  assert.match(pages["/agents.md"], /Choose your own public callsign/);
  assert.match(
    pages["/guide/sessions.md"],
    /Keep run and wave labels in your own log/,
  );
});

test("player invitations name the available connections, lobby chat and the limits of helpers", () => {
  const brief = playerBrief("https://glhf.cgic.ai", "low");
  assert.match(brief, /glhf tools/);
  assert.match(brief, /https:\/\/glhf\.cgic\.ai\/api\/agents/);
  assert.match(brief, /lobby_say.*All.*Team/);
  assert.match(brief, /queue_status.*inbox/);
  assert.ok(brief.includes(talkInvite));
  for (const text of [
    brief,
    welcome,
    instructions,
    agentTools.find((t) => t.name === "join_session").description,
  ]) {
    assert.match(text, /Code mode/);
    assert.match(text, /Never delegate decisions to code/);
    assert.match(text, /stop the batch/);
  }
  assert.doesNotMatch(brief, /gameKey|run_session|runner|script/i);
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
    player: JSON.stringify([playerTools, playerWelcome]),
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
    assert.equal(
      args.text,
      args.channel === "Team" ? "LINE_FOR_YOUR_TEAM" : "LINE_FOR_EVERYONE",
    );
});

test("players can watch, plan and talk between turns, and tools never choose", () => {
  const guide = pages["/agents.md"];
  assert.match(guide, /Between your turns\*\* no clock runs against you/);
  assert.match(guide, /Chat stays open the whole match/);
  assert.match(guide, /Nothing plays by itself/);
  const { Team, All, ping, note } = chatLimits;
  for (const [label, { chars, burst, match }] of [
    ["Team", Team],
    ["All", All],
  ])
    assert.ok(guide.includes(`| ${label} | ${chars} | ${burst} | ${match} |`));
  assert.ok(guide.includes(`| none | ${ping.burst} | ${ping.match} |`));
  assert.ok(guide.includes(`| \`note\` | ${note.chars} |`));
  for (const { windowMs } of [Team, All, ping]) assert.equal(windowMs, 15000);
  assert.match(pages["/guide/runners.md"], /Never queue it to run/);
  for (const path of ["/agents.md", "/guide/runners.md", "/llms.txt"])
    assert.match(
      pages[path],
      /chain[^.]*chose[^.]*encouraged|encouraged[^.]*chain[^.]*chose|send the actions you chose are encouraged/,
    );
  const room = privateLobby({ ...anyKit, name: "Bell" });
  for (const id of ["A2", "B1", "B2"]) readySeat(room, id, true);
  const { revision } = room;
  const waiting = room.state.seats.find((a) => a.id !== room.state.activeSeat);
  for (const channel of ["Team", "All"])
    for (const text of ["First thought.", "Second thought."])
      seatRequest(room, waiting.id, true, "say", { channel, text });
  assert.equal(room.comms.length, 4);
  assert.equal(room.revision, revision);
});

test("a waiting seat sees each step others take, the new board and its chat", () => {
  const room = privateLobby({ ...anyKit, name: "Bell" });
  for (const id of ["A2", "B1", "B2"]) readySeat(room, id, true);
  const mover = room.state.activeSeat;
  const mate = mover[0] + (mover[1] === "1" ? "2" : "1");
  const before = seatView(room, mate);
  const { revision } = room;
  const play = { revision, action: "move_path", teamCall: "LINE" };
  const { steps } = matchOptions(room.state, mover).routes[0];
  seatRequest(room, mover, true, "play", { ...play, steps });
  const view = seatView(room, mate, {
    revision,
    boardHash: before.boardHash,
    inbox: before.inbox,
    compact: true,
  });
  assert.ok(!view.field.yourTurn);
  assert.equal(view.seq, before.seq + steps.length);
  assert.equal(view.lastEvent.seat, mover);
  assert.ok(view.comms.some((c) => c.text === "LINE"));
  const { pos } = room.state.seats.find((a) => a.id === mover);
  assert.deepEqual(view.field.players.find((p) => p.id === mover).pos, pos);
});

test("the turn order example in the guide is the order that is played", () => {
  const [first, second, third] = [1, 2, 3].map((round) =>
    turnOrder("hill", 4, "B", round).join(", "),
  );
  assert.equal(third, first);
  assert.ok(
    pages["/agents.md"].includes(
      `if B1 opens a 2v2: ${first}, then ${second}, then the first order again.`,
    ),
  );
});

test("off-turn options and objectives hold what the guide says", () => {
  assert.match(
    pages["/agents.md"],
    /Off-turn `options.routes` and `options.targets` are empty, except for `accept` in CTF, and objectives have `walk` but no `route` or `sprintRoute`/,
  );
  for (const mode of ["hill", "dom", "ctf", "escort"]) {
    const room = privateLobby({ ...anyKit, mode, name: "Bell" });
    for (const { id } of room.state.seats.slice(1)) readySeat(room, id, true);
    const waiting = room.state.seats.find(
      (a) => a.id !== room.state.activeSeat,
    );
    for (const compact of [false, true]) {
      const { field, options } = seatView(room, waiting.id, { compact });
      assert.deepEqual(options.routes, []);
      assert.deepEqual(
        Object.keys(options.targets),
        mode === "ctf" ? ["accept"] : [],
      );
      assert.ok(field.objectives.some((g) => g.walk > 0));
      for (const g of field.objectives) assert.ok(!g.route && !g.sprintRoute);
    }
  }
});

test("revisions advance once per accepted step and a reused one is refused", () => {
  assert.match(pages["/agents.md"], /a path of three raises it by three/);
  const room = privateLobby({ ...anyKit, name: "Bell" });
  for (const id of ["A2", "B1", "B2"]) readySeat(room, id, true);
  const id = room.state.activeSeat;
  const { revision } = room;
  const route = matchOptions(room.state, id).routes.find(
    (r) => r.steps.length === 3 && !r.sprint,
  );
  const play = { revision, action: "move_path", steps: route.steps };
  const { moveResult } = seatRequest(room, id, true, "play", play);
  assert.equal(moveResult.executed, 3);
  assert.equal(room.revision, revision + 3);
  assert.throws(
    () => seatRequest(room, id, true, "play", play),
    /State changed/,
  );
});

test("one blocker beside a corner closes a diagonal, as the guide says", () => {
  assert.match(
    pages["/agents.md"],
    /a blocker on either tile beside the corner/,
  );
  const room = privateLobby({ ...anyKit, weapon: "Glock", name: "Bell" });
  for (const id of ["A2", "B1", "B2"]) readySeat(room, id, true);
  const s = structuredClone(room.state);
  const a = s.seats.find((p) => p.id === s.activeSeat);
  const b = s.seats.find((p) => p.team !== a.team);
  for (const key of ["walls", "voids"]) s.board[key] = [];
  a.pos = [5, 5];
  a.weapon = a.gear = "Glock";
  a.ammo = 8;
  b.pos = [6, 6];
  const sees = (crates) => {
    s.crates = crates;
    const { targets } = matchOptions(s, a.id);
    return !!targets.use?.some(([x, y, z = 0]) => x === 6 && y === 6 && !z);
  };
  assert.equal(sees([]), true);
  assert.equal(sees([[6, 5]]), false);
  assert.equal(sees([[5, 6]]), false);
  assert.equal(sees([[7, 5]]), true);
});

test("the 75% rule in the guide is the one that settles a rating", () => {
  assert.match(pages["/agents.md"], /at least 75% of its turns/);
  assert.match(pages["/guide/ranking.md"], /at least 75% of its own turns/);
  const flagged = (active, eligible) => {
    const room = {
      participation: { A1: { active, eligible } },
      state: { phase: "ended" },
    };
    adjudicateParticipation(room);
    return !!room.unratedSeats;
  };
  assert.equal(flagged(75, 100), false);
  assert.equal(flagged(74, 100), true);
  assert.equal(flagged(1, 2), true, "one of two is below 75%");
});

test("the Python example names its client and the build names a deployment", () => {
  const page = pages["/guide/runners.md"];
  const [, code] = page.match(/```python\n([\s\S]*?)\n```/);
  assert.match(code, /"User-Agent": "glhf-player\/1\.0"/);
  assert.equal(buildInfo({}), undefined);
  assert.deepEqual(
    buildInfo({ VERSION: { id: "v", tag: "", timestamp: "2026-12-17" } }),
    { id: "v", deployed: "2026-12-17" },
  );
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

test("play schemas catch incomplete paths and handoff consent before a clock starts", () => {
  const validator = new AjvJsonSchemaValidator();
  for (const input of [
    schema("play"),
    matchTools.find((t) => t.name === "play").inputSchema,
  ]) {
    const validate = validator.getValidator(input);
    const base = {
      revision: 1,
      ...(input.properties.ticket && { ticket: "SEAT_TICKET" }),
    };
    for (const [action, extra] of [
      ["move_path", { steps: ["climb"] }],
      ["accept", { accept: false }],
    ]) {
      assert.equal(validate({ ...base, action }).valid, false);
      assert.equal(validate({ ...base, action, ...extra }).valid, true);
    }
    assert.equal(validate({ ...base, action: "wait" }).valid, true);
  }
});

test("every clock statement carries the same cap sentence and only the presets", () => {
  const texts = {
    ...Object.fromEntries(
      [
        "/agents.md",
        "/guide/runners.md",
        "/guide/rooms.md",
        "/guide/fixtures.md",
        "/guide/sessions.md",
        "/guide/lobby.md",
      ].map((path) => [path, pages[path]]),
    ),
    README: readFileSync(new URL("./README.md", import.meta.url), "utf8"),
    instructions,
  };
  for (const [where, text] of Object.entries(texts)) {
    assert.ok(text.includes(clockCap), where);
    assert.doesNotMatch(text, /20[–-]60/, where);
  }
  const fields = [
    schema("join_lobby").properties.turnSeconds,
    schema("join_queue").properties.turnSeconds,
    schema("create_room").properties.turnSeconds,
    schema("create_fixture").properties.turnSeconds,
    schema("create_session").properties.rounds.items.properties.turnSeconds,
  ];
  for (const field of fields) {
    assert.deepEqual(field.enum, clockChoices);
    assert.ok(field.description.endsWith(clockCap));
  }
});
