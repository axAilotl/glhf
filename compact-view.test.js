import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { lobbyState, seatRequest, seatView, expireTurn } from "./match-room.js";
import { playMatch } from "./match.js";
import { bots } from "./catalog.js";
import {
  buildRoomPayload,
  defaultMcpCompact,
  sayReceipt,
  summarizeEvents,
} from "./compact-view.js";

const utf8Bytes = (value) => Buffer.byteLength(JSON.stringify(value), "utf8");

function makeRoom({
  mode = "hill",
  size,
  teamSize = 2,
  duel = false,
  kitBySeat,
  opener = "A",
  seed = 1,
} = {}) {
  const ids =
    mode === "escort"
      ? ["A1", "A2"]
      : duel
        ? ["A1", "B1"]
        : teamSize === 3
          ? ["A1", "A2", "A3", "B1", "B2", "B3"]
          : ["A1", "A2", "B1", "B2"];
  const r = lobbyState({
    hostSeat: null,
    opener,
    ...(duel ? { duel: true } : { teamSize }),
    generate: { mode, ...(size && { size }), seed },
    controls: Object.fromEntries(ids.map((id) => [id, "Agent"])),
  });
  const defaultTeamKits = [
    ["Biscuit", "Mortar"],
    ["Otto", "Flamer"],
    ["Stampede", "Arc"],
  ];
  for (const s of r.state.seats) {
    const [bot, weapon] = defaultTeamKits[Number(s.id[1]) - 1];
    const kit = kitBySeat?.(s.id) ?? {
      bot,
      weapon,
      utility: "Jetpack",
    };
    seatRequest(r, s.id, true, "loadout", { revision: r.revision, ...kit });
  }
  for (const s of r.state.seats)
    seatRequest(r, s.id, true, "ready", { revision: r.revision, ready: true });
  const { initial } = seatRequest(r, "host", false, "launch", {
    revision: r.revision,
  });
  const frames = [{ delta: initial }];
  const listFrames = async (afterSeq) =>
    frames.filter((f) => f.event && f.event.seq > afterSeq);
  async function invoke(who, name, args = {}, { mcp = true, waitMs = 0 } = {}) {
    let result = {},
      error,
      duplicate = false,
      sentLine;
    const snap = structuredClone(r);
    try {
      if (name !== "observe") {
        result = await seatRequest(r, who, mcp, name, args);
        if (result.deltas) frames.push(...result.deltas);
        if (name === "say") sentLine = r.comms.at(-1);
      }
    } catch (e) {
      error = e.message;
      duplicate = !!e.duplicate;
      Object.assign(r, snap);
    }
    return buildRoomPayload({
      r,
      who,
      mcp,
      name,
      args,
      result,
      error,
      duplicate,
      sentLine,
      waitMs: mcp && name === "observe" ? waitMs : 0,
      seatView,
      listFrames,
    });
  }
  return { r, frames, invoke, listFrames };
}

test("every mode and supported size preserves all legal routes, targets, area and executes identically", () => {
  const formats = [
    { mode: "hill", size: "compact", duel: true, teamSize: 1 },
    { mode: "hill", size: "large", teamSize: 2 },
    { mode: "hill", size: "large", teamSize: 3 },
    { mode: "hill", size: "grand", teamSize: 3 },
    { mode: "dom", size: "compact", teamSize: 2 },
    { mode: "dom", size: "large", teamSize: 2 },
    { mode: "dom", size: "grand", teamSize: 3 },
    { mode: "ctf", size: "compact", teamSize: 2 },
    { mode: "ctf", size: "large", teamSize: 2 },
    { mode: "ctf", size: "grand", teamSize: 3 },
    { mode: "escort", size: "large", teamSize: 2 },
  ];
  for (const cfg of formats) {
    const { r } = makeRoom(cfg);
    const full = seatView(r, "A1", { routeGoal: 0 });
    const compact = seatView(r, "A1", { compact: true, routeGoal: 0 });
    assert.equal(compact.compact, true);
    assert.equal(compact.board, undefined);
    assert.deepEqual(compact.options.targets, full.options.targets);
    assert.deepEqual(compact.options.area, full.options.area);
    assert.equal(compact.options.routes.length, full.options.routes.length);
    assert.deepEqual(
      compact.field.objectives[0].remainingByRoute,
      full.field.objectives[0].remainingByRoute,
    );
    for (let i = 0; i < full.options.routes.length; i++) {
      const fr = full.options.routes[i];
      const cr = compact.options.routes[i];
      assert.deepEqual(cr.to, fr.to);
      assert.deepEqual(cr.steps, fr.steps);
      // cost is stated only when rubble makes it differ from the steps.
      assert.equal(cr.cost ?? cr.steps.length, fr.cost);
      if (fr.cost === fr.steps.length) assert.equal(cr.cost, undefined);
      assert.equal(Boolean(cr.allowSprint), Boolean(fr.allowSprint));
      assert.equal(
        cr.stop ?? null,
        fr.stop === "exhausted" ? null : (fr.stop ?? null),
      );
      const fromFull = playMatch(r.state, {
        seat: "A1",
        action: "move_path",
        steps: fr.steps,
        allowSprint: fr.allowSprint,
      }).at(-1);
      const fromCompact = playMatch(r.state, {
        seat: "A1",
        action: "move_path",
        steps: cr.steps,
        allowSprint: cr.allowSprint,
      }).at(-1);
      assert.deepEqual(fromCompact.seats[0].pos, fromFull.seats[0].pos);
      assert.equal(fromCompact.seats[0].movesLeft, fromFull.seats[0].movesLeft);
      assert.equal(
        fromCompact.seats[0].actionsLeft,
        fromFull.seats[0].actionsLeft,
      );
    }
    // Standard kits fit comfortably near/under the ~10 KB trial budget, and every
    // compact observation is less than half of the full payload.
    assert.ok(utf8Bytes(compact) < utf8Bytes(full) * 0.45, cfg.mode + cfg.size);
    const followUp = seatView(r, "A1", {
      compact: true,
      boardHash: full.boardHash,
    });
    assert.ok(utf8Bytes(followUp) < utf8Bytes(compact));
  }
});

// Turn starts from four eval matches (1v1, 2v2 and 3v3): board, kits and
// played actions only. Each position is rebuilt in a launched room.
const evalPositions = JSON.parse(
  gunzipSync(
    readFileSync(new URL("fixtures/eval-positions.json.gz", import.meta.url)),
  ),
);
const refused = ({ message }) =>
  /available action|No \w+ target|aimed by direction|Blocked tile|Wait for your turn|No action left|Stuck in slime/.test(
    message,
  );
function* evalTurnStarts() {
  for (const { source, opener, board, seats, events } of evalPositions) {
    const ids = seats.map((a) => a.id);
    const r = lobbyState({
      hostSeat: null,
      opener,
      ...(ids.length === 2 ? { duel: true } : { teamSize: ids.length / 2 }),
      board,
      controls: Object.fromEntries(ids.map((id) => [id, "Agent"])),
    });
    // These kits were recorded before a team fielded each weapon once. A room
    // that was ready with such a lineup still starts.
    for (const { id, bot, weapon, utility } of seats) {
      const seat = r.state.seats.find((a) => a.id === id);
      Object.assign(seat, { bot, weapon, utility, ready: true });
      delete seat.needsKit;
    }
    seatRequest(r, "host", false, "launch", { revision: r.revision });
    let i = 0,
      active = null;
    while (i < events.length && r.state.phase === "playing") {
      if (r.state.activeSeat !== active) {
        active = r.state.activeSeat;
        yield { source, i, r };
      }
      const { action, target, sprint, accept } = events[i];
      // The actions were recorded under older gear rules (Boinger's single
      // 4 HP hit, tracks riding belts), so later positions drift from the
      // recording while staying legal. Stop a match at the first recorded
      // action the current rules refuse. Anything else is a real failure.
      let frames;
      try {
        frames = playMatch(r.state, {
          action,
          target,
          allowSprint: sprint,
          accept,
        });
      } catch (error) {
        if (!refused(error)) throw error;
        break;
      }
      r.state = frames.at(-1);
      r.revision += frames.length;
      i += frames.length;
    }
  }
}

test("compact routes on real positions keep every destination, stay sendable and a third of the expanded size", (t) => {
  let positions = 0,
    routes = 0,
    fullBytes = 0,
    compactBytes = 0;
  const allowed = new Set([
    ...["to", "steps", "cost", "allowSprint", "stop", "tail", "fallDamage"],
    ...["wouldDisable", "stomp", "split", "belt", "in", "foes"],
  ]);
  for (const { source, i, r } of evalTurnStarts()) {
    const seat = r.state.activeSeat;
    const boardHash = r.state.board.hash;
    const full = seatView(r, seat, { boardHash });
    const compact = seatView(r, seat, { compact: true, boardHash });
    const where = source + " event " + i;
    positions++;
    routes += full.options.routes.length;
    fullBytes += utf8Bytes(full.options.routes);
    compactBytes += utf8Bytes(compact.options.routes);
    // Same legal destinations in the same order, so routeGoal indices hold.
    assert.deepEqual(
      compact.options.routes.map((x) => x.to),
      full.options.routes.map((x) => x.to),
      where,
    );
    assert.deepEqual(compact.options.targets, full.options.targets, where);
    for (const [k, fr] of full.options.routes.entries()) {
      const cr = compact.options.routes[k];
      for (const key of Object.keys(cr)) assert.ok(allowed.has(key), key);
      assert.deepEqual(cr.steps, fr.steps, where);
      assert.equal(cr.cost ?? cr.steps.length, fr.cost, where);
      assert.equal(cr.cost === fr.steps.length, false, where);
      assert.equal(cr.allowSprint ?? false, fr.allowSprint, where);
      // Sent exactly as listed, a route lands where it says, unless the
      // drop it previews disables the robot.
      if (cr.wouldDisable) continue;
      const end = playMatch(r.state, {
        action: "move_path",
        steps: cr.steps,
        allowSprint: cr.allowSprint,
      }).at(-1);
      assert.deepEqual(end.seats.find((a) => a.id === seat).pos, cr.to, where);
    }
    for (const goal of compact.field.objectives)
      for (const hint of [goal.route, goal.sprintRoute].filter(Boolean)) {
        assert.ok(hint.stop !== null && hint.allowSprint !== false, where);
        assert.ok(
          compact.options.routes.some(
            (x) =>
              String(x.to) === String(hint.to) &&
              (x.allowSprint ?? false) === (hint.allowSprint ?? false),
          ),
          where,
        );
      }
    // The roster is static. With boardHash only field.players names seats.
    assert.equal(compact.seats, undefined);
    assert.ok(seatView(r, seat, { compact: true }).seats.length);
    // One route per turn goes through the real play path as well.
    const pick = compact.options.routes.findLast((x) => !x.wouldDisable);
    if (pick) {
      const room = structuredClone(r);
      const { moveResult } = seatRequest(room, seat, true, "play", {
        revision: room.revision,
        action: "move_path",
        steps: pick.steps,
        ...(pick.allowSprint && { allowSprint: true }),
      });
      assert.deepEqual(moveResult.pos, pick.to, where);
    }
  }
  t.diagnostic(JSON.stringify({ positions, routes, compactBytes, fullBytes }));
  assert.ok(positions >= 30 && routes > 1000, positions + " " + routes);
  assert.ok(compactBytes < fullBytes / 3, compactBytes + " " + fullBytes);
});

test("a compact route states cost only when rubble makes it differ from its steps", () => {
  const { r } = makeRoom({
    mode: "hill",
    size: "large",
    kitBySeat: (id) => ({
      bot: { A1: "Dusty", A2: "Otto", B1: "Otto", B2: "Tread" }[id],
      weapon: id[1] === "1" ? "Glock" : "Slime",
      utility: "Bubble",
    }),
  });
  const before = seatView(r, "A1").options.routes;
  const step = before.find((x) => x.steps.length === 1 && x.to.length === 2);
  // Dusty rolls on wheels, so one tile of rubble takes two moves.
  r.state.board = { ...r.state.board, rubble: [step.to] };
  const full = seatView(r, "A1").options.routes;
  const compact = seatView(r, "A1", { compact: true }).options.routes;
  const k = full.findIndex((x) => String(x.to) === String(step.to));
  assert.equal(full[k].cost, 2);
  assert.deepEqual(compact[k], { to: step.to, steps: step.steps, cost: 2 });
  for (const [i, x] of full.entries())
    assert.equal(compact[i].cost ?? compact[i].steps.length, x.cost);
  assert.ok(compact.some((x) => x.cost === undefined));
});

test("special routes retain ledge fallDamage, Stampede stomp previews and Escort worker tails", () => {
  const { r } = makeRoom({
    mode: "hill",
    size: "large",
    kitBySeat: (id) => ({
      bot: id[1] === "1" ? "Stampede" : "Dusty",
      weapon: id[1] === "1" ? "Chainsword" : "Glock",
      utility: "Jetpack",
    }),
  });
  // Place Stampede on an L1 ledge directly above B1 on L0.
  const b = r.state.board;
  const gap = b.voids.find(
    (v) =>
      v[2] === 1 &&
      !b.voids.some((g) => !g[2] && g[0] === v[0] && g[1] === v[1]) &&
      !b.walls.some((w) => !w[2] && w[0] === v[0] && w[1] === v[1]) &&
      [
        [0, 1],
        [0, -1],
        [1, 0],
        [-1, 0],
      ].some(([dx, dy]) => {
        const px = v[0] + dx,
          py = v[1] + dy;
        return (
          px > 1 &&
          py > 1 &&
          px < b.width - 2 &&
          py < b.height - 2 &&
          !b.voids.some((u) => u[2] === 1 && u[0] === px && u[1] === py) &&
          !b.walls.some((u) => u[2] === 1 && u[0] === px && u[1] === py)
        );
      }),
  );
  if (gap) {
    const adj = [
      [0, 1],
      [0, -1],
      [1, 0],
      [-1, 0],
    ]
      .map(([dx, dy]) => [gap[0] + dx, gap[1] + dy, 1])
      .find(
        (p) =>
          !b.voids.some((u) => u[2] === 1 && u[0] === p[0] && u[1] === p[1]) &&
          !b.walls.some((u) => u[2] === 1 && u[0] === p[0] && u[1] === p[1]),
      );
    r.state.crates = [];
    r.state.crateHP = [];
    r.state.seats[0].pos = adj;
    r.state.seats[1].pos = [gap[0], gap[1]];
    const full = seatView(r, "A1");
    const compact = seatView(r, "A1", { compact: true });
    const fullStomp = full.options.routes.find((rt) => rt.stomp);
    if (fullStomp) {
      const cmpStomp = compact.options.routes.find((rt) => rt.stomp);
      assert.deepEqual(cmpStomp.stomp, fullStomp.stomp);
      assert.equal(cmpStomp.fallDamage, fullStomp.fallDamage);
    }
  }
  const escort = makeRoom({
    mode: "escort",
    kitBySeat: (id) => ({
      bot: id === "A1" ? bots[0] : bots[1],
      weapon: id === "A1" ? "Glock" : "Slime",
      utility: "Bubble",
    }),
  });
  const w = escort.r.state.workers[0];
  w.leader = "A1";
  w.order = 1;
  w.pos = [...escort.r.state.seats[0].pos];
  w.pos[0] = Math.max(0, w.pos[0] - 1);
  const fullEscort = seatView(escort.r, "A1");
  const cmpEscort = seatView(escort.r, "A1", { compact: true });
  for (let i = 0; i < fullEscort.options.routes.length; i++) {
    if (fullEscort.options.routes[i].tail.length) {
      assert.deepEqual(
        cmpEscort.options.routes[i].tail,
        fullEscort.options.routes[i].tail,
      );
    }
  }
});

test("MCP defaults to compact views while full=true, compact=false and non-MCP keep full views", async () => {
  const { r, invoke } = makeRoom({ mode: "escort" });
  assert.equal(defaultMcpCompact(true, "playing", {}), true);
  assert.equal(defaultMcpCompact(true, "playing", { compact: false }), false);
  assert.equal(defaultMcpCompact(true, "playing", { full: true }), false);
  assert.equal(defaultMcpCompact(false, "playing", {}), false);
  assert.equal(defaultMcpCompact(true, "lobby", {}), false);

  const mcpDefault = (await invoke("A1", "observe", {})).payload;
  assert.equal(mcpDefault.compact, true);
  assert.equal(mcpDefault.board, undefined);
  assert.equal(mcpDefault.workers, undefined);
  assert.equal(mcpDefault.patrol, undefined);
  assert.ok(mcpDefault.field.workers.length > 0);
  assert.ok(mcpDefault.options.routes.length > 0);

  const mcpFull = (await invoke("A1", "observe", { full: true })).payload;
  assert.equal(mcpFull.compact, undefined);
  assert.ok(mcpFull.board);
  assert.ok(mcpFull.workers.length > 0);
  assert.ok(mcpFull.patrol.length > 0);
  assert.ok(mcpFull.options.routes[0].path);

  const mcpUncompacted = (
    await invoke("A1", "observe", {
      compact: false,
      boardHash: mcpFull.boardHash,
    })
  ).payload;
  assert.equal(mcpUncompacted.compact, undefined);
  assert.equal(mcpUncompacted.board, undefined);
  assert.ok(mcpUncompacted.workers.length > 0);
  assert.ok(mcpUncompacted.options.routes[0].path);

  const step = mcpDefault.options.routes.find((rt) => rt.steps.length === 1);
  const mcpPlay = (
    await invoke("A1", "play", {
      revision: r.revision,
      action: "move_path",
      steps: step.steps,
    })
  ).payload;
  assert.equal(mcpPlay.compact, true);
  assert.equal(mcpPlay.board, undefined);
  assert.equal(mcpPlay.changes, undefined);
  assert.equal(mcpPlay.moveResult.executed, 1);

  const watch = (await invoke("watch", "observe", {}, { mcp: false })).payload;
  assert.ok(watch.board);
  assert.ok(watch.workers.length > 0);
});

test("MCP say returns lightweight <1KB receipts on-turn and off-turn with quota status and team privacy", async () => {
  const { r, invoke } = makeRoom({ mode: "dom", teamSize: 2 });
  const startRev = r.revision;
  const startDeadline = r.deadline;

  // Rival team message first: must not advance A-team inbox!
  const rivalSay = (
    await invoke("B1", "say", {
      channel: "Team",
      text: "Secret B flank up the west ramp.",
    })
  ).payload;
  assert.equal(rivalSay.receipt, true);
  assert.equal(rivalSay.sent, true);
  assert.equal(rivalSay.inbox, 1);
  assert.ok(utf8Bytes(rivalSay) < 1024);

  // Max-length 500-char Team message on-turn from A1 still stays strictly < 1 KB.
  const longPlan = "Hold middle branch and cover ramp. ".repeat(14).trim();
  assert.ok(longPlan.length > 450 && longPlan.length <= 500);
  const onTurnSay = (
    await invoke("A1", "say", { channel: "Team", text: longPlan })
  ).payload;
  assert.equal(onTurnSay.receipt, true);
  assert.equal(onTurnSay.sent, true);
  assert.equal(onTurnSay.revision, startRev);
  assert.equal(onTurnSay.deadline, startDeadline);
  assert.equal(onTurnSay.yourTurn, true);
  assert.ok(onTurnSay.msLeft > 0);
  assert.equal(onTurnSay.inbox, 1); // B1's team call is invisible to A1!
  assert.equal(onTurnSay.delivered.channel, "Team");
  assert.equal(onTurnSay.delivered.chars, longPlan.length);
  assert.equal(onTurnSay.board, undefined);
  assert.equal(onTurnSay.field, undefined);
  assert.equal(onTurnSay.options, undefined);
  assert.equal(onTurnSay.canSend.teamCall, true);
  assert.ok(onTurnSay.channels.Team.remaining < 48);
  assert.ok(utf8Bytes(onTurnSay) < 1024);

  // Duplicate message returns <1KB error receipt with duplicate flag and channel status.
  const dup = (await invoke("A1", "say", { channel: "Team", text: longPlan }))
    .payload;
  assert.equal(dup.receipt, true);
  assert.equal(dup.sent, false);
  assert.equal(dup.duplicate, true);
  assert.match(dup.error, /Duplicate Team/i);
  assert.equal(dup.revision, startRev);
  assert.ok(utf8Bytes(dup) < 1024);

  // Off-turn ping receipt from A2.
  const ping = (await invoke("A2", "say", { ping: "HOLD", at: [5, 5, 1] }))
    .payload;
  assert.equal(ping.sent, true);
  assert.equal(ping.yourTurn, false);
  assert.equal(ping.msLeft, undefined);
  assert.deepEqual(ping.delivered.at, [5, 5, 1]);
  assert.equal(ping.delivered.ping, "HOLD");
  assert.equal(ping.inbox, 2);
  assert.ok(utf8Bytes(ping) < 1024);

  // Full state remains available on explicit request.
  const fullSay = (
    await invoke("A2", "say", {
      channel: "All",
      text: "Good luck!",
      full: true,
    })
  ).payload;
  assert.equal(fullSay.receipt, undefined);
  assert.ok(fullSay.board);
  assert.ok(fullSay.field);
});

test("off-turn agents follow teammate/opponent events and chat between turns without leaking private info or busy-polling", async () => {
  const { r, frames, invoke } = makeRoom({ mode: "ctf", teamSize: 2 });
  const a2Start = (await invoke("A2", "observe", {})).payload;
  const b2Start = (await invoke("B2", "observe", {})).payload;
  assert.equal(a2Start.field.yourTurn, false);
  const reference = seatView(r, "A2").field;
  for (const key of ["key", "usable", "ground", "floorRule", "goal"])
    assert.deepEqual(a2Start.field[key], reference[key]);

  // Polling off-turn with revision + inbox (even without boardHash!) waits when unchanged.
  const waitCheck = await invoke(
    "A2",
    "observe",
    { revision: a2Start.revision, inbox: a2Start.inbox },
    { waitMs: 5000 },
  );
  assert.equal(waitCheck.waitTeam, "A");

  // Wake-up read when only chat arrived (or wait timed out) without boardHash stays <1KB unchanged!
  await invoke("A1", "say", { channel: "Team", text: "Pushing east ramp" });
  const chatWake = (
    await invoke("A2", "observe", {
      revision: a2Start.revision,
      inbox: a2Start.inbox,
    })
  ).payload;
  assert.equal(chatWake.unchanged, true);
  assert.equal(chatWake.compact, true);
  assert.deepEqual(
    chatWake.comms.map((c) => c.text),
    ["Pushing east ramp"],
  );
  assert.ok(utf8Bytes(chatWake) < 1024);

  // Opponent B2 still sees no change and 0 inbox messages from A1's team call.
  const b2WaitStill = await invoke(
    "B2",
    "observe",
    { revision: b2Start.revision, inbox: b2Start.inbox },
    { waitMs: 5000 },
  );
  assert.equal(b2WaitStill.waitTeam, "B");

  // Now A1 walks 3 steps with a caption note and ends turn.
  const a1View = (await invoke("A1", "observe", {})).payload;
  const walk3 = a1View.options.routes.find(
    (rt) => rt.steps.length === 3 && !rt.stop,
  );
  await invoke("A1", "play", {
    revision: r.revision,
    action: "move_path",
    steps: walk3.steps,
    note: "A1 team-visible caption",
    actionSource: "live",
  });
  await invoke("A1", "play", {
    revision: r.revision,
    action: "wait",
    teamCall: "Hold flag stand",
    quip: "Coming through!",
  });

  // Teammate A2 observes off-turn (now B1 is active): sees collapsed move_path + wait, A1's note, and both Team + All chat!
  const a2Update = (
    await invoke("A2", "observe", {
      revision: chatWake.revision,
      boardHash: a2Start.boardHash,
      inbox: chatWake.inbox,
    })
  ).payload;
  assert.equal(a2Update.field.yourTurn, false);
  assert.equal(a2Update.activeSeat, "B1");
  assert.ok(a2Update.events.length >= 2);
  const a2Move = a2Update.events.find((e) => e.action === "move_path");
  assert.deepEqual(a2Move.steps, walk3.steps);
  assert.equal(a2Move.note, "A1 team-visible caption");
  assert.deepEqual(
    a2Update.comms.map((c) => [c.channel, c.text]),
    [
      ["Team", "Hold flag stand"],
      ["All", "Coming through!"],
    ],
  );
  assert.ok(utf8Bytes(a2Update) < 6000);

  // Opponent B2 observes off-turn: sees A1's collapsed move_path + wait and All quip,
  // NEVER A1's Team chat, note, actionSource or messageSource!
  const b2Update = (
    await invoke("B2", "observe", {
      revision: b2Start.revision,
      inbox: b2Start.inbox,
    })
  ).payload;
  assert.ok(b2Update.events.some((e) => e.action === "move_path"));
  assert.deepEqual(
    b2Update.comms.map((c) => [c.channel, c.text]),
    [["All", "Coming through!"]],
  );
  const b2Text = JSON.stringify(b2Update);
  const b2EventsText = JSON.stringify([b2Update.events, b2Update.lastEvent]);
  assert.ok(!b2Text.includes("Pushing east ramp"));
  assert.ok(!b2Text.includes("Hold flag stand"));
  assert.ok(!b2Text.includes("A1 team-visible caption"));
  assert.ok(!b2Text.includes("actionSource"));
  assert.ok(!b2EventsText.includes("messageSource"));

  // Timeout events are also visible in off-turn event summaries.
  frames.push(...expireTurn(r, r.deadline));
  const afterTimeout = (
    await invoke("A2", "observe", {
      revision: a2Update.revision,
      inbox: a2Update.inbox,
    })
  ).payload;
  assert.ok(afterTimeout.events.some((e) => e.timeout === true));
  assert.equal(
    summarizeEvents(frames, 0, "B").some((e) => e.note),
    false,
  );
});

test("walk summaries keep a caption only when something happened on the walk", () => {
  const step = (seq, action, extra = {}) => ({
    event: {
      seat: "A1",
      action,
      message: "Robot moved " + action + ".",
      round: 1,
      seq,
      revision: seq,
      stop: null,
      ...extra,
    },
  });
  const [plain] = summarizeEvents(
    [step(1, "north"), step(2, "east", { stop: "exhausted" })],
    0,
    "A",
  );
  assert.deepEqual(plain.steps, ["north", "east"]);
  assert.equal(plain.message, undefined);
  const [single] = summarizeEvents([step(1, "south")], 0, "A");
  assert.equal(single.message, undefined);
  const [fall] = summarizeEvents(
    [step(1, "west"), step(2, "west", { stop: "fall", message: "Fell 1 HP." })],
    0,
    "A",
  );
  assert.equal(fall.stop, "fall");
  assert.equal(fall.message, "Fell 1 HP.");
  // Robots the closing floor took are on the last step of a walk.
  const closed = { stop: "exhausted", closed: ["B1"], message: "Closed." };
  const [last, ...more] = summarizeEvents(
    [step(1, "west"), step(2, "west", closed), step(3, "west")],
    0,
    "A",
  );
  assert.deepEqual([last.steps, last.closed], [["west", "west"], ["B1"]]);
  assert.equal(last.message, "Closed.");
  assert.equal(more.length, 1);
});

test("a seat without an inbox cursor gets the latest lines, not the whole log", () => {
  const { r } = makeRoom({
    mode: "hill",
    size: "compact",
    duel: true,
    teamSize: 1,
  });
  for (let i = 0; i < 30; i++)
    r.comms.push({
      seat: "A1",
      channel: "All",
      text: "line " + i,
      round: r.state.round,
      seq: i,
    });
  const bare = seatView(r, "A1", { compact: true });
  assert.equal(bare.comms.length, 12);
  assert.equal(bare.comms.at(-1).text, "line 29");
  assert.equal(bare.commsOmitted, 18);
  assert.equal(bare.inbox, 30);
  const all = seatView(r, "A1", { compact: true, inbox: 0 });
  assert.equal(all.comms.length, 30);
  assert.equal(all.commsOmitted, undefined);
  assert.equal(seatView(r, "A1", { compact: true, inbox: 28 }).comms.length, 2);
  assert.equal(seatView(r, "A1", { full: true }).comms.length, 30);
});

test("an off-turn inbox cursor behind returns the new lines, one ahead returns at once with the wait hint", async () => {
  const { r, invoke } = makeRoom({ mode: "ctf", teamSize: 2 });
  const start = (await invoke("A2", "observe", {})).payload;
  await invoke("A1", "say", { channel: "Team", text: "Holding the ramp" });
  const cursor = (inbox) => ({
    revision: r.revision,
    inbox,
    boardHash: start.boardHash,
  });
  const behind = await invoke("A2", "observe", cursor(start.inbox), {
    waitMs: 5000,
  });
  assert.equal(behind.waitTeam, undefined);
  assert.equal(behind.payload.inbox, start.inbox + 1);
  assert.deepEqual(
    behind.payload.comms.map((c) => c.text),
    ["Holding the ramp"],
  );
  assert.equal(behind.payload.waitHint, undefined);
  const caughtUp = await invoke("A2", "observe", cursor(behind.payload.inbox), {
    waitMs: 5000,
  });
  assert.equal(caughtUp.waitTeam, "A");
  const ahead = await invoke(
    "A2",
    "observe",
    cursor(behind.payload.inbox + 4),
    { waitMs: 5000 },
  );
  assert.equal(ahead.waitTeam, undefined);
  assert.equal(ahead.payload.inbox, behind.payload.inbox);
  assert.match(ahead.payload.waitHint, /Send the current revision and inbox/);
});

test("steps cut from a long absence are counted, by both limits", async () => {
  const { r, invoke } = makeRoom({ mode: "hill", size: "large", teamSize: 3 });
  const start = (await invoke("A1", "observe", {})).payload;
  const round = async (swaps) => {
    for (let seat = 0; seat < 6; seat++) {
      const who = r.state.activeSeat;
      for (let i = 0; i < swaps; i++)
        await invoke(who, "play", { revision: r.revision, action: "swap" });
      await invoke(who, "play", { revision: r.revision, action: "wait" });
    }
  };
  const observe = async (args) =>
    (await invoke("A1", "observe", { boardHash: start.boardHash, ...args }))
      .payload;
  const caughtUp = (view, since) => {
    const listed = view.events.reduce((n, e) => n + (e.steps?.length ?? 1), 0);
    assert.equal(listed + (view.eventsOmitted ?? 0), r.revision - since);
  };
  await round(1);
  const short = await observe({ revision: start.revision, since: start.seq });
  caughtUp(short, start.revision);
  assert.equal(short.eventsOmitted, undefined);
  assert.equal(short.changes.length, 12);
  assert.equal(short.changesOmitted, undefined);
  // Eighteen more single steps pass the sixteen entries.
  await round(2);
  const entries = await observe({ revision: start.revision });
  assert.equal(entries.events.length, 16);
  assert.equal(entries.eventsOmitted, 14);
  // And more than 48 steps pass the frames one reply reads.
  await round(5);
  const steps = await observe({ revision: start.revision, since: start.seq });
  assert.equal(steps.eventsOmitted, 50);
  caughtUp(steps, start.revision);
  assert.equal(steps.changes, undefined);
  assert.equal(steps.changesOmitted, 66);
});

test("boardHash leaves out only what the seat holds or the reply repeats", async () => {
  const { r, invoke } = makeRoom({ mode: "dom", size: "grand", teamSize: 3 });
  r.brief = "Friday shift.";
  const id = r.state.activeSeat;
  const first = (await invoke(id, "observe")).payload;
  const { boardHash } = first;
  const known = (await invoke(id, "observe", { boardHash })).payload;
  const absent = (a, b) =>
    Object.keys(a).filter(
      (key) => a[key] !== undefined && b[key] === undefined,
    );
  assert.deepEqual(absent(first, known).sort(), [
    "duel",
    "roundCap",
    "seats",
    "teamSize",
  ]);
  for (const key of absent(first.field, known.field))
    assert.ok(["key", "goal", "floorRule", "usable"].includes(key), key);
  assert.equal(known.field.cap, first.roundCap);
  assert.equal(known.field.players.length + 1, first.teamSize * 2);
  // Everything else is the same reply, apart from the clock.
  for (const key of Object.keys(known))
    if (!["field", "now"].includes(key))
      assert.deepEqual(known[key], first[key], key);
  for (const key of Object.keys(known.field))
    if (known.field[key] !== undefined && key !== "msLeft")
      assert.deepEqual(known.field[key], first.field[key], key);
});

test("a held boardHash hides nothing a rematch or a queue seat has not read", async () => {
  // queue_status and a rematch both leave a seat with the hash of a map whose
  // match settings it has not read.
  const { r, invoke } = makeRoom({ mode: "dom", size: "grand", teamSize: 3 });
  const boardHash = r.state.board.hash;
  const id = r.state.activeSeat;
  r.brief = "Friday shift.";
  r.opener = "B";
  r.agentGraceMs = 15_000;
  r.shiftLeads = { A: "A1", B: "B1" };
  const view = (await invoke(id, "observe", { boardHash })).payload;
  assert.equal(view.seats, undefined);
  assert.equal(view.brief, "Friday shift.");
  assert.equal(view.opener, "B");
  assert.equal(view.agentGraceMs, 15_000);
  assert.ok(view.leadRule);
  assert.ok(view.field.ground);
});
