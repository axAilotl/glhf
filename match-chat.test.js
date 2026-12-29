import test from "node:test";
import assert from "node:assert/strict";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { agentTools } from "./agent-protocol.js";
import { highlight, replayTrack } from "./broadcast.js";
import { boothLine } from "./match-booth.js";
import { matchTools } from "./match-protocol.js";
import { expireTurn, lobbyState, seatRequest, seatView } from "./match-room.js";
import { matchFrames, matchTape, normalizeMatchTape } from "./match-tape.js";
import {
  captionText,
  chatLimits,
  chatStatus,
  clipText,
  liveDisplayText,
  speechText,
} from "./match-view.js";
import { playMatch } from "./match.js";
import { agentPublication, publication } from "./publication.js";
import { readySeat } from "./any-kit.js";
import { openRoom } from "./test-worker.js";

function launch(mode = "dom", teamSize = 2) {
  const controls = Object.fromEntries(
    (teamSize === 3
      ? ["A1", "A2", "A3", "B1", "B2", "B3"]
      : ["A1", "A2", "B1", "B2"]
    ).map((id) => [id, "Agent"]),
  );
  const room = lobbyState({
    hostSeat: null,
    opener: "A",
    teamSize,
    generate: { mode, seed: 1, ...(teamSize === 3 && { size: "large" }) },
    controls,
  });
  for (const { id } of room.state.seats) readySeat(room, id, true);
  const { initial } = seatRequest(room, "host", false, "launch", {
    revision: room.revision,
  });
  const entries = [{ delta: initial }];
  const say = (id, args) => seatRequest(room, id, true, "say", args);
  const play = (id, args) => {
    const out = seatRequest(room, id, true, "play", {
      revision: room.revision,
      ...args,
    });
    entries.push(...out.deltas);
    return out;
  };
  return { room, entries, say, play };
}

test("off-turn Team strategy allows multiple longer lines and ongoing All banter stays short and private", () => {
  const { room, say } = launch("dom", 2);
  const beforeRev = room.revision;
  const beforeDeadline = room.deadline;
  const longPlan1 =
    "A1: I will push the upper East ramp next turn to contest North Branch while you keep Bubble ready by the central lift. " +
    "If B1 rotates stairs with Flamer, step back one tile out of splash range and cover our chute line. " +
    "Let me know whether you want to grab the repair pack first or hold the choke immediately so we sync both turns cleanly.";
  const longPlan2 =
    "A2: Copy that — I can take the repair pack on L0, hold cover behind the central crate, and swing upstairs once B2 commits west. " +
    "Watch for B1's Mortar mark on the landing; if they fire early we can slide right through the south connector instead and take two branches uncontested.";
  assert.ok(
    longPlan1.length > 250 && longPlan1.length <= chatLimits.Team.chars,
  );
  assert.ok(
    longPlan2.length > 250 && longPlan2.length <= chatLimits.Team.chars,
  );

  // Off-turn multi-line Team exchange in round 1 (A1 is active, A2 is off-turn)
  say("A2", { text: longPlan1 });
  say("A1", { text: longPlan2 });
  say("A2", { text: "Confirmed, holding south cover until your signal." });
  say("A2", { ping: "HOLD", at: [4, 4] });
  say("A2", { ping: "GO", at: [6, 5] });

  // Ongoing short All banter from both sides in the same round
  say("B1", { channel: "All", text: "Bold strategy, standing in the lobby." });
  say("A2", { channel: "All", text: "Just checking the fire exits." });
  say("B1", { channel: "All", text: "You will need them shortly." });

  // Off-turn chat never alters revision or deadline
  assert.equal(room.revision, beforeRev);
  assert.equal(room.deadline, beforeDeadline);

  // Overlong Team (>500) and All (>160) rejected cleanly
  assert.throws(
    () => say("A1", { text: "t".repeat(chatLimits.Team.chars + 1) }),
    /500/,
  );
  assert.throws(
    () =>
      say("B2", {
        channel: "All",
        text: "q".repeat(chatLimits.All.chars + 1),
      }),
    /160/,
  );

  // Team privacy: opponents see ONLY the 3 All lines, zero Team lines or pings
  for (const rival of ["B1", "B2"]) {
    for (const compact of [false, true]) {
      const view = seatView(room, rival, { compact });
      assert.equal(view.inbox, 3);
      assert.deepEqual(
        view.comms.map((c) => c.channel),
        ["All", "All", "All"],
      );
      assert.ok(!JSON.stringify(view).includes("upper East ramp"));
      assert.ok(!JSON.stringify(view).includes("south cover"));
      assert.ok(!JSON.stringify(view).includes("HOLD"));
    }
  }

  // Opponent inbox cursor stays unchanged when Team A sends another private line
  const b1Before = seatView(room, "B1");
  say("A1", { text: "Keep this strictly between us." });
  const b1After = seatView(room, "B1", { inbox: b1Before.inbox });
  assert.equal(b1After.inbox, b1Before.inbox);
  assert.deepEqual(b1After.comms, []);

  // Teammate A1 receives all Team lines (full text) and recent lines in field.heard
  const a1 = seatView(room, "A1");
  assert.equal(
    a1.comms.filter((c) => c.channel === "Team" && !c.ping).length,
    4,
  );
  assert.equal(a1.comms[0].text, longPlan1);
  assert.deepEqual(
    a1.field.heard
      .filter((c) => c.channel === "Team" && !c.ping)
      .map((c) => c.text),
    [longPlan1, "Confirmed, holding south cover until your signal."],
  );
  assert.deepEqual(
    a1.field.heard.filter((c) => c.channel === "All").map((c) => c.text),
    ["Bold strategy, standing in the lobby.", "You will need them shortly."],
  );

  // Spectator sees both teams' lines and pings
  const watch = seatView(room, "watch");
  assert.equal(watch.comms.length, 9);
});

test("no per-round limit: burst window reopens within the same round, and duplicates differ from limits", (t) => {
  let clock = 1_700_000_000_000;
  t.mock.method(Date, "now", () => clock);

  const { room, say, play } = launch("hill", 2);

  // Send full Team burst (4 lines) in round 1
  for (let i = 1; i <= chatLimits.Team.burst; i++) {
    say("A1", { text: "Team plan step " + i });
    clock += 1000;
  }
  assert.equal(seatView(room, "A1").canSend.teamCall, false);
  assert.equal(seatView(room, "A1").canSend.quip, true);

  // 5th distinct Team message hits rate limit (with retry seconds)
  assert.throws(
    () => say("A1", { text: "Team plan step 5" }),
    /rate limit.*4 per 15s.*Try again in/i,
  );

  // Attaching a DIFFERENT Team line to play reports rate limit in omitted while move succeeds!
  const swap1 = play("A1", {
    action: "swap",
    teamCall: "Different line while rate limited",
    quip: "Short banter works independently.",
  });
  assert.equal(swap1.deltas.length, 1);
  assert.match(swap1.moveResult.omitted.teamCall, /rate limit/i);
  assert.equal(swap1.moveResult.alreadySent, undefined);
  assert.equal(swap1.moveResult.omitted.quip, undefined);

  // Attaching the EXACT same line as previous reports duplicate in alreadySent (not omitted)
  const swap2 = play("A1", {
    action: "swap",
    teamCall: "Team plan step 4",
    quip: "Short banter works independently.",
  });
  assert.equal(swap2.deltas.length, 1);
  assert.deepEqual(swap2.moveResult.alreadySent, ["teamCall", "quip"]);
  assert.equal(swap2.moveResult.omitted, undefined);

  // Advance clock past the 15s window WITHOUT advancing the round -> channel reopens!
  clock += chatLimits.Team.windowMs;
  assert.equal(room.state.round, 1);
  assert.equal(seatView(room, "A1").canSend.teamCall, true);
  say("A1", { text: "Team plan step 5 in the exact same round" });
  assert.equal(
    room.comms.filter((c) => c.seat === "A1" && c.channel === "Team").length,
    5,
  );

  // All burst limit (3 per 15s) and Ping burst limit (2 per 15s)
  say("A2", { channel: "All", text: "Banter 1" });
  say("A2", { channel: "All", text: "Banter 2" });
  say("A2", { channel: "All", text: "Banter 3" });
  assert.equal(seatView(room, "A2").canSend.quip, false);
  assert.throws(
    () => say("A2", { channel: "All", text: "Banter 4" }),
    /All chat rate limit/i,
  );
  say("A2", { ping: "GO", at: [2, 2] });
  say("A2", { ping: "HOLD", at: [3, 3] });
  assert.equal(seatView(room, "A2").canSend.ping, false);
  assert.throws(
    () => say("A2", { ping: "HELP", at: [4, 4] }),
    /Team ping rate limit/i,
  );
});

test("per-seat match caps bound total storage while allowing multi-line play across rounds", (t) => {
  let clock = 1_700_000_000_000;
  t.mock.method(Date, "now", () => clock);

  const { room, say, play } = launch("hill", 2);
  for (let i = 1; i <= chatLimits.Team.match; i++) {
    say("A2", { text: `Strategy note #${i} from A2.` });
    clock += chatLimits.Team.windowMs + 100;
  }
  const status = chatStatus(room.comms, room.state, "A2", "Team", {
    pace: room.chatPace,
    now: clock,
  });
  assert.equal(status.available, false);
  assert.equal(status.remaining, 0);
  assert.match(status.reason, /match limit reached/i);
  assert.equal(seatView(room, "A2").canSend.teamCall, false);
  assert.throws(
    () => say("A2", { text: "One over the match cap." }),
    /match limit reached/i,
  );

  // Rejected play cannot consume burst or match quota
  const countBefore = room.comms.length;
  assert.throws(() =>
    play("A1", {
      action: "move_path",
      steps: ["sideways"],
      teamCall: "Never committed",
    }),
  );
  assert.equal(room.comms.length, countBefore);
  assert.equal(
    chatStatus(room.comms, room.state, "A1", "Team", {
      pace: room.chatPace,
      now: clock,
    }).burstRemaining,
    chatLimits.Team.burst,
  );
});

test("replays preserve full 500-char Team text and multiple lines while validating channel bounds", () => {
  const { room, entries, say } = launch("hill", 2);
  room.publicMatch = true;
  for (const seat of room.state.seats) {
    seat.model = {
      family: seat.team === "A" ? "Quill" : "Raven",
      version: "v4",
      tier: "standard",
    };
    seat.rating = 1200;
  }

  const fullStrategy =
    "Long team plan: " +
    Array.from({ length: 20 }, (_, i) => `segment-${i + 1}-east-ramp`).join(
      " ",
    );
  assert.ok(fullStrategy.length > 350 && fullStrategy.length <= 500);
  const fullStrategy2 = "Second call in the same round: " + "z".repeat(469);
  assert.equal(fullStrategy2.length, 500);

  say("A1", { text: fullStrategy });
  say("A2", { text: fullStrategy2 });
  say("B1", { channel: "All", text: "Opening banter 1." });
  say("B1", { channel: "All", text: "Opening banter 2." });

  while (room.deadline) entries.push(...expireTurn(room, room.deadline));
  const tape = matchTape(room, entries);
  const clean = normalizeMatchTape(JSON.parse(JSON.stringify(tape)));
  assert.equal(clean.public[0].text, fullStrategy);
  assert.equal(clean.public[1].text, fullStrategy2);
  assert.equal(clean.public.length, 4);

  // Manual and automatic publications preserve full text
  for (const record of [
    publication("replay", { title: "Long strategy", data: tape }),
    agentPublication(room, tape),
  ]) {
    const frames = Array.from(matchFrames(record.data));
    assert.equal(frames[0].comms[0].text, fullStrategy);
    assert.equal(frames[0].comms[1].text, fullStrategy2);
    const track = replayTrack(record.data, frames);
    assert.ok(track.public.some((entry) => entry.text === fullStrategy));
    assert.ok(track.public.some((entry) => entry.text === fullStrategy2));
  }

  // normalizeMatchTape enforces Team <= 500 and All <= 160
  const overTeam = structuredClone(clean);
  overTeam.public[0].text = "a".repeat(chatLimits.Team.chars + 1);
  assert.throws(() => normalizeMatchTape(overTeam));

  const overAll = structuredClone(clean);
  overAll.public[2].text = "b".repeat(chatLimits.All.chars + 1);
  assert.throws(() => normalizeMatchTape(overAll));
});

test("live spectator display and speech truncate long lines while replay, teammates and commentary stay intact", () => {
  const { room } = launch("hill", 2);
  const s = room.state;
  const longText =
    "Coordinate on the upper east landing: I will flank around the northern corridor, trigger Bubble on entry, and shove B1 off Returns while you cover the stairwell from the south pillar so neither rival can retake before round close.";
  assert.ok(longText.length > 200);
  const teamEntry = {
    seat: "A1",
    channel: "Team",
    round: 1,
    seq: 1,
    text: longText,
  };
  const boothEntry = {
    seat: "Booth",
    channel: "Booth",
    host: "anchor",
    source: "Local",
    round: 1,
    seq: 1,
    text: "A1 cleared the tie at Returns. Team A has it alone.",
  };

  // clipText respects word boundaries and max length
  const clipped = clipText(longText, chatLimits.liveDisplayChars);
  assert.ok(clipped.length <= chatLimits.liveDisplayChars);
  assert.ok(clipped.endsWith("…"));
  assert.equal(clipText("Short banter.", 160), "Short banter.");

  // Live spectator truncates long Team display while Booth and Picket stay intact
  const spectatorState = { ...s, selfSeat: null };
  assert.equal(liveDisplayText(spectatorState, teamEntry, null), clipped);
  assert.equal(
    liveDisplayText(spectatorState, boothEntry, null),
    boothEntry.text,
  );

  // Replay and human teammates preserve full untruncated text
  assert.equal(
    liveDisplayText(spectatorState, teamEntry, { index: 1 }),
    longText,
  );
  const teammateState = { ...s, selfSeat: "A2" };
  assert.equal(liveDisplayText(teammateState, teamEntry, null), longText);

  // Live speech and board caption truncate long player lines; Booth stays untouched
  assert.equal(captionText(teamEntry), clipped);
  assert.ok(speechText(teamEntry).length <= chatLimits.liveDisplayChars);
  assert.ok(!speechText(teamEntry).endsWith("…"));
  assert.equal(captionText(boothEntry), boothEntry.text);
  assert.equal(speechText(boothEntry), boothEntry.text);

  // Commentary is preserved even when both Team strategy and All banter occur on the same step
  s.seats[0].pos = [12, 4];
  s.seats[1].pos = [11, 4];
  const after = playMatch(s, { action: "shove", target: [11, 4] }).at(-1);
  Object.assign(after.lastEvent, { seq: 14, round: 2 });
  after.comms = [
    { seat: "A1", channel: "Team", round: 2, seq: 14, text: longText },
    {
      seat: "A1",
      channel: "All",
      round: 2,
      seq: 14,
      text: "Meeting adjourned!",
    },
  ];
  assert.ok(boothLine(after, s));
  const beat = highlight(after, s, []);
  assert.ok(beat?.anchor);
  assert.ok(beat?.color);
});

test("chat tool schemas accept longer Team lines and short All banter", () => {
  const validator = new AjvJsonSchemaValidator();
  for (const tools of [matchTools, agentTools]) {
    const saySchema = tools.find((t) => t.name === "say").inputSchema;
    const playSchema = tools.find((t) => t.name === "play").inputSchema;
    const validateSay = validator.getValidator(saySchema);
    const validatePlay = validator.getValidator(playSchema);
    const extra = saySchema.properties.ticket ? { ticket: "SEAT_TICKET" } : {};

    assert.equal(
      validateSay({ ...extra, channel: "Team", text: "a".repeat(500) }).valid,
      true,
    );
    assert.equal(
      validateSay({ ...extra, channel: "Team", text: "a".repeat(501) }).valid,
      false,
    );
    assert.equal(
      validatePlay({
        ...extra,
        revision: 1,
        action: "wait",
        teamCall: "a".repeat(500),
        quip: "b".repeat(160),
      }).valid,
      true,
    );
  }
});

test("a say that cannot be sent names the argument at fault", () => {
  const { say } = launch();
  const refused = (args, message) =>
    assert.throws(() => say("A1", args), { message });
  refused({}, "Send the line as text.");
  refused({ channel: "All", text: null }, "Send the line as text.");
  refused(
    { text: "Go", ping: "GO", at: [4, 4] },
    "Send a ping without text. It takes ping and at.",
  );
  const ping =
    "Ping your team with ping GO, HOLD, PASS or HELP and at, a tile [x,y] or [x,y,1].";
  refused({ ping: "GO" }, ping);
  refused({ ping: "RUN", at: [4, 4] }, ping);
  refused({ channel: "All", ping: "GO", at: [4, 4] }, ping);
  say("A1", { ping: "GO", at: [4, 4] });
});

test("a refused line is an error for the MCP client, and a sent one is not", async () => {
  const room = await openRoom();
  const say = (text) => room.result("A1", "say", { channel: "All", text });
  assert.equal((await say("Hello")).isError, false);
  for (const text of ["Hello", "", "x".repeat(400)]) {
    const { isError, content } = await say(text);
    assert.equal(isError, true, text);
    assert.ok(JSON.parse(content[0].text).error);
  }
});
