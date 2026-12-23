// Runs the real MatchRoom, its waits and its alarm.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { addComms } from "./match-view.js";
import { waitField } from "./change-wait.js";
import { openArena, openRoom } from "./test-worker.js";

// A started room, and lines from earlier in the match, spaced as the chat pace
// requires.
async function open(options) {
  const room = await openRoom(options);
  return {
    ...room,
    lines: (seat, count) =>
      room.edit((s, r) => {
        for (let i = 1; i <= count; i++)
          addComms(r.comms, s, seat, { text: "Line " + i }, r.seq, {
            now: Date.now() - (count - i + 1) * 20_000,
          });
      }),
    // Lets a match be watched as a broadcast.
    broadcast: () => room.edit((_, r) => (r.broadcast = true)),
  };
}
const cursorOf = ({ revision, boardHash, inbox }) => ({
  revision,
  boardHash,
  inbox,
});
// Whether a call has answered, without waiting for it.
function watch(promise) {
  const call = { promise, done: false };
  promise.then(() => (call.done = true));
  return call;
}
const settle = () => sleep(25);
// Its answer, which has to come now and not when the wait runs out.
async function answered(call) {
  for (let i = 0; i < 80 && !call.done; i++) await settle();
  assert.equal(call.done, true, "still waiting");
  return call.promise;
}
const shown = (events = []) =>
  events.reduce((n, e) => n + (e.steps?.length ?? 1), 0);

test("turn holds through plays and lines, then delivers all of them at once", async () => {
  const { send, read } = await open();
  const start = await send("B2", "observe");
  assert.equal(start.activeSeat, "A1");
  const call = watch(
    send("B2", "observe", { ...cursorOf(start), waitMs: 5000, until: "turn" }),
  );
  await settle();
  let s = await send("A1", "observe");
  const route = s.options.routes.find((r) => r.steps.length === 3 && !r.stop);
  s = await send("A1", "play", {
    revision: s.revision,
    action: "move_path",
    steps: route.steps,
    quip: "First line.",
  });
  await send("B1", "say", { channel: "Team", text: "For our side." });
  await send("A2", "say", { channel: "Team", text: "Not for B." });
  for (const id of ["A1", "B1", "A2"]) {
    await settle();
    assert.equal(call.done, false, id + " is still playing");
    s = await send(id, "play", { revision: s.revision, action: "wait" });
  }
  const view = await answered(call);
  assert.equal(view.field.yourTurn, true);
  assert.equal(view.revision, (await read()).revision);
  assert.ok(view.options.routes.length && view.field.msLeft > 0);
  assert.equal(shown(view.events), view.revision - start.revision);
  assert.equal(view.eventsOmitted, undefined);
  assert.deepEqual(
    view.comms.map((c) => c.text),
    ["First line.", "For our side."],
  );
  assert.ok(!JSON.stringify(view).includes("Not for B."));
  // With the turn already open the same request answers at once.
  const again = watch(
    send("B2", "observe", { ...cursorOf(view), waitMs: 5000, until: "turn" }),
  );
  await answered(again);
});

test("message returns on a visible line or ping and sleeps through plays", async () => {
  const { send } = await open();
  const start = await send("B2", "observe");
  const observe = (cursor) =>
    watch(send("B2", "observe", { ...cursor, waitMs: 5000, until: "message" }));
  let call = observe(cursorOf(start));
  // Without cursors, new means since the wait began.
  const bare = observe({});
  await settle();
  const { revision } = await send("A1", "observe");
  await send("A1", "play", { revision, action: "wait" });
  await send("A1", "say", { channel: "Team", text: "Not for B." });
  await settle();
  assert.equal(call.done, false);
  assert.equal(bare.done, false);
  await send("B1", "say", { ping: "HOLD", at: [5, 5] });
  const view = await answered(call);
  assert.equal(view.field.yourTurn, false);
  assert.equal(view.comms[0].ping, "HOLD");
  assert.equal(shown(view.events), 1);
  assert.equal((await answered(bare)).comms.at(-1).ping, "HOLD");
  // A line said since the last reply is not slept on.
  await send("B1", "say", { channel: "Team", text: "Before you ask." });
  call = observe(cursorOf(view));
  await answered(call);
});

test("change still returns on the first accepted step", async () => {
  const { send } = await open();
  const start = await send("B2", "observe");
  for (const until of [undefined, "change"]) {
    const s = await send("A1", "observe");
    const call = watch(
      send("B2", "observe", { ...cursorOf(s), waitMs: 5000, until }),
    );
    await settle();
    assert.equal(call.done, false);
    await send("A1", "play", { revision: s.revision, action: "swap" });
    const view = await answered(call);
    assert.equal(view.revision, s.revision + 1);
    assert.equal(view.field.yourTurn, false);
  }
  assert.ok(start.revision);
});

test("a handoff change off-turn neither starts a turn nor ends the wait for one", async () => {
  const { send } = await open();
  const start = await send("B2", "observe");
  const wait = (until) =>
    watch(send("B2", "observe", { ...cursorOf(start), waitMs: 5000, until }));
  const [turn, message, change] = ["turn", "message", "change"].map(wait);
  await settle();
  // B2 can answer a handoff while its own observe is still open.
  const accept = !start.field.you.accept;
  const own = await send("B2", "play", {
    revision: start.revision,
    action: "accept",
    accept,
  });
  assert.equal(own.error, undefined);
  assert.equal(own.moveResult.next, "observe");
  assert.equal((await answered(change)).revision, start.revision + 1);
  await settle();
  assert.deepEqual([turn.done, message.done], [false, false]);
  let { revision } = own;
  for (const id of ["A1", "B1", "A2"])
    ({ revision } = await send(id, "play", { revision, action: "wait" }));
  for (const call of [turn, message])
    assert.equal((await answered(call)).field.yourTurn, true);
});

test("an alert the seat has not read ends the wait once, even if it came first", async () => {
  const { send, expire } = await open();
  const mine = await send("A1", "observe");
  // The clock runs out before the seat calls again.
  await expire();
  const late = { waitMs: 5000, until: "turn" };
  const told = await answered(
    watch(send("A1", "observe", { ...cursorOf(mine), ...late })),
  );
  assert.equal(told.attention.kind, "timeout");
  assert.equal(told.field.yourTurn, false);
  const call = watch(send("A1", "observe", { ...cursorOf(told), ...late }));
  await settle();
  assert.equal(call.done, false, "a standing alert is not news");
  // Nobody else plays. The alarm alone moves the match on.
  for (let i = 0; i < 4 && !call.done; i++) {
    await expire();
    await settle();
  }
  const view = await answered(call);
  assert.equal(view.field.yourTurn, true);
  assert.ok(view.events.every((e) => e.timeout));
  assert.equal(shown(view.events), view.revision - told.revision);
});

test("the match end wakes every wait", async () => {
  const { send, read } = await open({ mode: "hill", duel: true });
  let { revision } = await send("A1", "observe");
  const { roundCap } = (await read()).state;
  for (let i = 0; i < roundCap * 2 - 1; i++) {
    const { activeSeat } = (await read()).state;
    ({ revision } = await send(activeSeat, "play", {
      revision,
      action: "wait",
    }));
  }
  const { activeSeat } = (await read()).state;
  const idle = activeSeat === "A1" ? "B1" : "A1";
  const s = await send(idle, "observe");
  const calls = ["turn", "message"].map((until) =>
    watch(send(idle, "observe", { ...cursorOf(s), waitMs: 5000, until })),
  );
  await settle();
  const { options } = await send(activeSeat, "observe");
  const { steps } = options.routes.find((r) => r.steps.length > 1 && !r.stop);
  const walk = { action: "move_path", steps };
  ({ revision } = await send(activeSeat, "play", { revision, ...walk }));
  await send(activeSeat, "play", { revision, action: "wait" });
  for (const call of calls) {
    const view = await answered(call);
    assert.equal(view.phase, "ended");
    // The wait spanned the last steps, so this reply still tells them.
    assert.ok(view.revision > s.revision + 1);
    assert.equal(
      shown(view.events) + (view.eventsOmitted ?? 0),
      view.revision - s.revision,
    );
  }
});

test("a cursor that is missing or never moves on cannot turn a wait into a spin", async () => {
  const room = await open({ teamSize: 2 });
  const { activeSeat } = (await room.read()).state;
  const [mover, idle] = [activeSeat, activeSeat[0] === "A" ? "B2" : "A2"];
  const mate = idle[0] + "1";
  const first = await room.send(idle, "observe", { inbox: 0 });
  await room.send(mover, "say", { channel: "All", text: "Hello there" });

  for (const until of ["change", "message"]) {
    // The same helper many players write: revision kept, inbox always 0.
    const stuck = {
      ...cursorOf(first),
      inbox: 0,
      waitMs: 10_000,
      until,
    };
    if (until === "change") {
      const news = await room.send(idle, "observe", stuck);
      assert.deepEqual(
        news.comms.map((c) => c.text),
        ["Hello there"],
        "a new line still answers at once",
      );
    }
    const again = watch(room.send(idle, "observe", stuck));
    await settle();
    assert.equal(again.done, false, until + " spins on a line already sent");
    await room.send(mover, "say", { channel: "All", text: "Still " + until });
    // Its own cursor still decides what it gets, so nothing is lost.
    const reply = await answered(again);
    assert.equal(reply.comms[0].text, "Hello there");
    assert.equal(reply.comms.at(-1).text, "Still " + until);
    assert.equal(reply.yourTurn, false);
  }

  // No cursors at all, and a full view: the first answers, the repeat waits.
  let line = 0;
  for (const ask of [{}, { full: true }, { routeGoal: 0 }]) {
    const call = () =>
      watch(room.send(idle, "observe", { ...ask, waitMs: 10_000 }));
    if (Object.keys(ask).length) await answered(call());
    const repeat = call();
    await settle();
    assert.equal(repeat.done, false, JSON.stringify(ask));
    // From a teammate: the All channel has a tighter limit.
    const text = "Next " + ++line;
    assert.ok(!(await room.send(mate, "say", { text })).error);
    await answered(repeat);
  }

  // A seat that was sent nothing yet is told the state at once.
  assert.ok(
    (await answered(watch(room.send(mate, "observe", { waitMs: 10_000 }))))
      .field,
  );
});

test("a wait never sleeps on a step, line or alert the seat was not sent", async () => {
  const instant = async (room, seat, args) =>
    answered(watch(room.send(seat, "observe", { waitMs: 10_000, ...args })));
  const sleeps = async (room, seat, args, why) => {
    const call = watch(room.send(seat, "observe", { waitMs: 10_000, ...args }));
    await settle();
    assert.equal(call.done, false, why);
  };

  // Lines that came after the last reply, with a cursor that can't be right.
  for (const inbox of [undefined, 9999, "all"]) {
    const room = await open({ teamSize: 2 });
    await room.send("B2", "observe");
    await room.send("B1", "say", { text: "Right here" });
    const ask = { until: "message", ...(inbox !== undefined && { inbox }) };
    assert.equal(
      (await instant(room, "B2", ask)).comms.at(-1).text,
      "Right here",
    );
    await sleeps(room, "B2", ask, "the same line again");
  }

  // Lines a short reply left out can still be asked for.
  {
    const room = await open({ teamSize: 2 });
    await room.lines("B1", 15);
    const cut = await room.send("B2", "observe");
    assert.equal(cut.commsOmitted, 3);
    for (const until of ["message", "change"]) {
      const ask = { ...cursorOf(cut), inbox: 0, until };
      if (until === "message")
        assert.equal((await instant(room, "B2", ask)).comms.length, 15);
      await sleeps(room, "B2", ask, until + " after all 15 were sent");
    }
  }

  // A reply that lists no steps does not count them as sent.
  for (const [name, args] of [
    ["play", { action: "wait" }],
    ["observe", {}],
  ]) {
    const room = await open({ teamSize: 2 });
    const start = await room.send("B2", "observe");
    const { revision } = await room.send("A1", "observe");
    await room.send("A1", "play", { revision, action: "wait" });
    const sent = { ...args, ...(name === "play" && { revision }) };
    await room.send("B2", name, sent);
    assert.notEqual((await room.read()).state.activeSeat, "B2");
    const view = await instant(room, "B2", cursorOf(start));
    assert.equal(shown(view.events), 1, name + " hid a step");
    await sleeps(room, "B2", cursorOf(start), name + " repeated");
  }
});

test("a cursor from another run, or alternating extras, answer once and then wait", async () => {
  for (const until of ["change", "message", "turn"]) {
    const room = await open({ teamSize: 2 });
    await room.send("B2", "observe");
    const call = watch(
      room.send("B2", "observe", { runId: "old-run", until, waitMs: 10_000 }),
    );
    await settle();
    assert.equal(call.done, false, until);
  }
  const room = await open({ teamSize: 2 });
  await room.send("B2", "observe");
  const ask = (extra) =>
    watch(room.send("B2", "observe", { ...extra, waitMs: 10_000 }));
  const extras = [{ routeGoal: 0 }, { routeGoal: 1 }, { full: true }];
  for (const extra of extras) await answered(ask(extra));
  for (const extra of extras) {
    const again = ask(extra);
    await settle();
    assert.equal(again.done, false, JSON.stringify(extra));
  }
});

test("a broadcast spectator's wait ends on either team's line", async () => {
  const room = await open({ teamSize: 2 });
  await room.broadcast();
  const start = await room.send("watch", "observe");
  await room.send("B1", "say", { text: "Before the wait" });
  const ask = { ...cursorOf(start), waitMs: 10_000 };
  const news = await answered(watch(room.send("watch", "observe", ask)));
  assert.equal(news.comms.at(-1).text, "Before the wait");
  const during = watch(
    room.send("watch", "observe", { ...ask, ...cursorOf(news) }),
  );
  await settle();
  assert.equal(during.done, false);
  await room.send("A2", "say", { text: "During the wait" });
  assert.equal((await answered(during)).comms.at(-1).text, "During the wait");
});

test("a timeout returns the usual short reply, and the lock is free meanwhile", async () => {
  const { send, entries } = await open();
  const start = await send("B2", "observe");
  const before = entries();
  const began = Date.now();
  const call = watch(
    send("B2", "observe", {
      ...cursorOf(start),
      waitMs: 1000,
      until: "turn",
    }),
  );
  await settle();
  const { revision } = await send("A1", "observe");
  await send("B1", "say", { text: "Still here." });
  assert.equal(call.done, false, "other seats get in during the wait");
  const view = await call.promise;
  assert.ok(Date.now() - began >= 995);
  assert.equal(view.unchanged, true);
  assert.equal(view.revision, revision);
  assert.deepEqual(
    view.comms.map((c) => c.text),
    ["Still here."],
  );
  assert.ok(JSON.stringify(view).length < 1024);
  assert.ok(entries() - before < 8, "no spinning");
});

test("a lobby has no turns, so any change there answers", async () => {
  const { send } = await open({ lobby: true });
  const s = await send("B2", "observe");
  const calls = ["turn", "message"].map((until) =>
    watch(send("B2", "observe", { ...cursorOf(s), waitMs: 5000, until })),
  );
  await settle();
  assert.ok(calls.every((call) => !call.done));
  await send("B1", "set_name", { revision: s.revision, name: "Ash" });
  for (const call of calls)
    assert.equal((await answered(call)).revision, s.revision + 1);
});

test("bad values name the valid ones, and until alone says it needs waitMs", async () => {
  const { send } = await open();
  const s = await send("B2", "observe");
  const refused = async (args, pattern) =>
    assert.match((await send("B2", "observe", args)).error, pattern);
  await refused({ until: "never" }, /change, message or turn/);
  await refused({ until: "turn", waitMs: 45_001 }, /from 0 to 45000/);
  await refused({ waitMs: 1.5 }, /whole number/);
  assert.equal(waitField.maximum, 45_000);
  // Without waitMs nothing waits, and the reply says why.
  const now = await send("B2", "observe", { ...cursorOf(s), until: "turn" });
  assert.match(now.waitHint, /only with waitMs/);
});

test("yourTurn stands at the top of every reply during play, as in field", async (t) => {
  const { send } = await open();
  const mine = await send("A1", "observe");
  const theirs = await send("B1", "observe");
  const { revision } = mine;
  const full = { ...cursorOf(mine), compact: false };
  const replies = [
    [true, mine],
    [true, await send("A1", "observe", cursorOf(mine))],
    [true, await send("A1", "observe", full)],
    [true, await send("A1", "observe", { full: true })],
    [false, theirs],
    [false, await send("B1", "observe", { compact: false })],
    [true, await send("A1", "play", { revision: 0, action: "wait" })],
    [true, await send("A1", "play", { revision, action: "swap" })],
    [true, await send("A1", "say", { text: "Hi", compact: false })],
  ];
  for (const [i, [turn, view]] of replies.entries()) {
    assert.equal(view.yourTurn, turn, "reply " + i);
    assert.equal(view.field.yourTurn, turn, "reply " + i);
  }
  const now = await send("B1", "observe");
  for (const compact of [true, false]) {
    const same = await send("B1", "observe", { ...cursorOf(now), compact });
    assert.equal(same.unchanged, true);
    assert.equal(same.yourTurn, false, "compact " + compact);
  }

  // The reply of queue_status that hands over a started match has it too.
  const call = openArena(t);
  const { invites } = await call("create_session", {
    name: "Ref",
    acceptPublic: true,
    teamSize: 1,
    effort: "low",
    codes: "places",
    rounds: [{ mode: "hill" }],
  });
  const tickets = [];
  for (const { id, invite } of invites) {
    const model = { family: "Test " + id, tier: "small" };
    const player = { name: id, model, effort: "low", acceptPublic: true };
    const { ticket } = await call("join_session", { ...player, invite });
    tickets.push(ticket);
    // Without a seat yet, observe reads the same row as queue_status.
    const row = await call("queue_status", { ticket });
    assert.match(row.session.sessionUrl, /^http/);
    const seen = await call("observe", { ticket });
    assert.deepEqual([seen.status, seen.session], [row.status, row.session]);
  }
  const kit = { bot: "Dusty", weapon: "Glock", utility: "Bubble" };
  for (const ticket of tickets) await call("choose_kit", { ticket, ...kit });
  const turns = [];
  for (const ticket of tickets) {
    const view = await call("queue_status", { ticket });
    assert.equal(view.status, "matched");
    assert.equal(view.yourTurn, view.field.yourTurn);
    turns.push(view.yourTurn);
  }
  assert.deepEqual(turns.sort(), [false, true]);
  // Without a ticket the refusal names the argument for both kinds.
  const { error } = await call("observe", { seatTicket: tickets[0] });
  assert.match(error, /ticket as ticket\. A seatTicket goes there too/);
});
