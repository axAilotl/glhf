// Local MCP integration: run with a clean Wrangler DB.
import assert from "node:assert/strict";
import { crew, localBase } from "./lobby-agents.mjs";
import { anyWalk } from "./any-kit.js";
const players = await crew(localBase(process.argv[2]), [
  "Ash",
  "Bea",
  "Cal",
  "Dee",
  "Eve",
  "Fox",
]);
try {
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
  console.log(
    "MCP seat accepted",
    result.chain.accepted.length,
    "commands, stopped at",
    result.moveResult.stop,
  );
} finally {
  for (const p of players) await p.close();
}
