// Local MCP integration: run with a clean Wrangler DB.
import assert from "node:assert/strict";
import { crew, localBase, pause, read } from "./lobby-agents.mjs";
import { anyWalk } from "./any-kit.js";
const base = localBase(process.argv[2]);
const names = ["Ash", "Bea", "Cal", "Dee", "Eve", "Fox"];
// Everything below runs on the player endpoint, with its shorter tool list.
const players = await crew(base, names, undefined, "/mcp/play");
try {
  const { tools } = await players[0].client.listTools();
  const listed = await read(base, "/api/agents?tools=player");
  assert.deepEqual(tools, listed.tools);
  assert.equal(players[0].client.getInstructions(), listed.instructions);
  assert.equal(tools.length, 12);
  assert.equal((await read(base, "/api/agents?tools=1")).tools.length, 25);
  await players[0].refused(/only the player tools.*join_lobby/, "create_room", {
    name: "Ash",
  });
  const joinKey =
    "j." +
    crypto.randomUUID().replaceAll("-", "") +
    crypto.randomUUID().replaceAll("-", "");
  const first = await players[0].join("join_lobby", { joinKey });
  const retry = await players[0].join("join_lobby", { joinKey });
  assert.equal(first.ticket, retry.ticket);
  for (const p of players.slice(1)) await p.join();
  const start = Date.now();
  const drawn = await players[0].status({
    waitMs: 10000,
    inbox: retry.inbox ?? 0,
  });
  assert.equal(drawn.status, "kit");
  assert.ok(Date.now() - start < 5000, "unmade kit choice waited for chat");
  for (const p of players) await p.choose();
  const states = await Promise.all(players.map((p) => p.until("matched")));
  const i = states.findIndex((s) => s.field.yourTurn);
  assert.ok(i >= 0);
  const p = players[i],
    ticket = states[i].seatTicket;
  const s = await p.call("observe", { ticket });
  assert.equal(s.compact, true);
  assert.equal(s.board, undefined);
  const expanded = await p.call("observe", { ticket, full: true });
  assert.ok(expanded.board);
  assert.ok(
    Buffer.byteLength(JSON.stringify(s)) <
      Buffer.byteLength(JSON.stringify(expanded)),
  );
  const j = (i + 1) % players.length;
  const off = states[j];
  const watching = Date.now();
  await players[j].call("observe", {
    ticket: off.seatTicket,
    revision: off.revision,
    inbox: off.inbox,
    waitMs: 300,
  });
  assert.ok(
    Date.now() - watching >= 240,
    "missing boardHash caused a busy poll",
  );
  // Off-turn players can hold a conversation without advancing the turn.
  const ally = states.findIndex(
    (row, k) => k !== j && row.selfSeat[0] === off.selfSeat[0],
  );
  const rival = states.findIndex((row) => row.selfSeat[0] !== off.selfSeat[0]);
  const strategy = "Private plan " + "x".repeat(485);
  for (const text of [strategy, "Still here."]) {
    const receipt = await players[j].call("say", {
      ticket: off.seatTicket,
      channel: "Team",
      text,
    });
    assert.equal(receipt.sent, true);
    assert.equal(receipt.field, undefined);
    assert.equal(receipt.board, undefined);
    assert.ok(Buffer.byteLength(JSON.stringify(receipt)) < 1024);
  }
  await players[j].call("say", {
    ticket: off.seatTicket,
    channel: "All",
    text: "See you upstairs.",
  });
  for (const k of [ally, rival]) {
    const view = await players[k].call("observe", {
      ticket: states[k].seatTicket,
      compact: true,
    });
    assert.equal(view.revision, s.revision);
    assert.equal(view.deadline, s.deadline);
    assert.ok(view.comms.some((c) => c.text === "See you upstairs."));
    assert.equal(
      view.comms.some((c) => c.text === strategy),
      k === ally,
    );
    assert.equal(JSON.stringify(view).includes("Private plan"), k === ally);
  }
  const commands = [
    { action: "move_path", ...anyWalk(s.field).play },
    { action: "wait" },
  ];
  const result = await p.call("play_chain", {
    ticket,
    revision: s.revision,
    commands,
  });
  assert.ok(result.chain.accepted.length >= 1);
  assert.ok(result.revision > s.revision);
  const observed = await players[j].call("observe", {
    ticket: off.seatTicket,
    revision: s.revision,
    inbox: off.inbox,
  });
  assert.ok(observed.events.some((e) => e.seat === states[i].selfSeat));
  assert.equal(observed.revision, result.revision);
  await p.refused(/revision|state changed|turn/i, "play_chain", {
    ticket,
    revision: s.revision,
    commands,
  });
  // One call can span the other seats' turns, or end at a line.
  const seats = Object.fromEntries(
    states.map((row, k) => [
      row.selfSeat,
      (name, args) =>
        players[k].call(name, { ticket: row.seatTicket, ...args }),
    ]),
  );
  let now = result;
  const last = states[i].selfSeat;
  assert.notEqual(now.activeSeat, last);
  // Said after the last reply to this seat, so neither wait has shown it.
  const unsent = "Right behind you.";
  await seats[now.activeSeat]("say", { channel: "All", text: unsent });
  const waits = Object.fromEntries(
    ["turn", "message"].map((until) => [
      until,
      seats[last]("observe", {
        revision: result.revision,
        boardHash: s.boardHash,
        inbox: result.inbox,
        waitMs: 45000,
        until,
      }),
    ]),
  );
  assert.deepEqual(
    (await waits.message).comms.map((c) => c.text).at(-1),
    unsent,
    "a line not sent yet answers at once",
  );
  waits.message = seats[last]("observe", {
    revision: result.revision,
    inbox: (await waits.message).inbox,
    waitMs: 45000,
    until: "message",
  });
  now = await seats[now.activeSeat]("play", {
    revision: now.revision,
    action: "wait",
  });
  await pause(200);
  const line = "Passing through.";
  await seats[now.activeSeat]("say", { channel: "All", text: line });
  const heard = await waits.message;
  assert.equal(heard.comms.at(-1).text, line);
  assert.equal(heard.field.yourTurn, false);
  assert.equal(heard.revision, now.revision);
  while (now.activeSeat !== last)
    now = await seats[now.activeSeat]("play", {
      revision: now.revision,
      action: "wait",
    });
  const mine = await waits.turn;
  assert.equal(mine.field.yourTurn, true);
  assert.equal(mine.revision, now.revision);
  assert.ok(mine.comms.some((c) => c.text === line));
  assert.equal(
    mine.events.reduce((n, e) => n + (e.steps?.length ?? 1), 0) +
      (mine.eventsOmitted ?? 0),
    mine.revision - result.revision,
  );
  await assert.rejects(
    seats[last]("observe", { waitMs: 45001 }),
    /from 0 to 45000/,
  );
  await assert.rejects(seats[last]("observe", { until: "soon" }), /until must/);
  console.log(
    "One observe spanned",
    new Set(mine.events.map((e) => e.seat)).size,
    "other seats' turns and",
    mine.revision - result.revision,
    "steps.",
  );
  console.log(
    "MCP seat accepted",
    result.chain.accepted.length,
    "commands, stopped at",
    result.moveResult.stop,
  );
} finally {
  for (const p of players) await p.close();
}
