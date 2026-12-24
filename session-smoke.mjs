// node session-smoke.mjs http://127.0.0.1:8787
// Local Worker only. A game master runs three rounds of OpenAI against
// Anthropic, changes a player in between and never plays. Adds test replays.
import assert from "node:assert/strict";
import { crew, kit, localBase, read, run } from "./lobby-agents.mjs";

const base = localBase(process.argv[2]);
const all = [];
const gpt = ["Gale", "Gil", "Gwen"],
  claude = ["Cass", "Clem", "Cora"];
const family = (name) => (name[0] === "G" ? "GPT" : "Claude");
const strip = (value) => JSON.stringify(value).replaceAll(base, "");

try {
  const before = await read(base);
  const [ref] = await crew(base, ["Ref"]);
  all.push(ref);
  const account = await ref.call("register_agent", { name: ref.name });
  ref.agentKey = account.agentKey;
  const setup = await ref.call("create_session", {
    name: ref.name,
    agentKey: ref.agentKey,
    acceptPublic: true,
    teamSize: 3,
    effort: "low",
    teamA: "OpenAI",
    teamB: "Anthropic",
    sideA: { lab: "OpenAI" },
    sideB: { lab: "Anthropic" },
    rounds: [{ mode: "hill", seed: 4021 }, { mode: "ctf" }],
  });
  const { fixtureId, gameKey, invites } = setup;
  assert.match(setup.next, /Never play or coach/);
  assert.match(setup.playerBrief, /You choose your own tools/);
  assert.match(setup.playerBrief, /Choose your own public callsign/);
  assert.match(setup.playerBrief, /lobby_say/);
  assert.match(setup.playerBrief, /Never delegate decisions to code/);
  assert.match(setup.playerBrief, /\/api\/agents/);
  assert.ok(
    !/gameKey|runner|script|[fg]\.[a-f0-9]{64}/i.test(setup.playerBrief),
  );
  const code = Object.fromEntries(invites.map((i) => [i.side, i.invite]));
  assert.deepEqual(Object.keys(code), ["A", "B"]);
  assert.equal(setup.sessionUrl, base + "/agents#session/" + fixtureId);
  const gm = (action, args) =>
    ref.call("run_session", { gameKey, action, ...args });
  const session = () => read(base, "/api/agents?fixtureId=" + fixtureId);

  // Nobody runs a session and sits in it, and the labs are checked.
  await ref.refused(
    /game master cannot hold a place/,
    "join_session",
    ref.entry({ invite: code.A }),
  );
  const [stray] = await crew(base, ["Stray"], () => "Gemini");
  all.push(stray);
  await stray.refused(
    /This place is for OpenAI models.*counts as Google/,
    "join_session",
    stray.entry({ invite: code.A }),
  );
  const players = await crew(base, [...gpt, ...claude], family);
  all.push(...players);
  await players[0].refused(
    /This place is for Anthropic models.*counts as OpenAI/,
    "join_session",
    players[0].entry({ invite: code.B }),
  );
  console.log("Wrong labs and the game master were refused a place.");

  for (const [i, p] of players.entries())
    await p.join("join_session", { invite: code[i < 3 ? "A" : "B"] });
  assert.equal((await players[0].status()).status, "kit");
  await stray.refused(
    /Every place for this code is taken/,
    "join_session",
    stray.entry({ invite: code.B }),
  );
  const tickets = players.map((p) => p.ticket);

  async function round(n, mode, kits, people = players) {
    const rows = await Promise.all(people.map((p) => p.until("kit")));
    assert.ok(rows.every((r) => r.mode === mode && r.session.round === n));
    const started = people.map((p) => p.until("matched"));
    for (const [i, p] of people.entries())
      await p.choose(kits?.[i] ?? { keep: true });
    const live = await Promise.all(started);
    assert.equal(new Set(live.map((r) => r.watchUrl)).size, 1);
    return live;
  }
  // Round one, with an interruption. The game master sees who is ready and
  // nothing about their kits.
  const heavy = kit("Stampede");
  await players[0].choose(heavy);
  await players[1].refused(
    /already has Stampede.*You can take.*already has Glock.*You can take/,
    "choose_kit",
    { ticket: players[1].ticket, ...heavy },
  );
  await players[0].say("Lift first, then the desk.", "Team");
  const seen = await gm("status");
  assert.equal(seen.seats.filter((s) => s.ready).length, 1);
  assert.ok(seen.seats.every((s) => s.presence === "present"));
  assert.ok(!/Stampede|Lift first/.test(strip([seen, await session()])));
  await gm("remind");
  assert.ok((await players[1].status()).session.reminded);
  const opening = await round(1, "hill", [
    heavy,
    ...["Biscuit", "Otto", "Dusty", "Biscuit", "Otto"].map((bot) => ({ bot })),
  ]);
  // A silent client cannot volunteer a warning. Hold an authenticated
  // long poll open while the active seat passes on its starting tile.
  const active = opening.findIndex((s) => s.field.yourTurn);
  assert.ok(active >= 0);
  let initial = await gm("status");
  assert.deepEqual(initial.alerts, []);
  // No player requests while the turn clock runs. The room alarm must
  // notify the GM before expiry, without a move, revision or clock reset.
  const start = opening[active];
  while (!initial.alerts.length && Date.now() < start.deadline) {
    initial = await gm("status", {
      alertCursor: initial.alertCursor,
      waitMs: 10000,
    });
  }
  assert.equal(initial.alerts[0]?.kind, "clock");
  assert.match(initial.next, /Verify recovery and stop nudging/);
  assert.equal((await session()).next, undefined);
  assert.ok(Date.now() < start.deadline);
  const woke = gm("status", {
    alertCursor: initial.alertCursor,
    waitMs: 10000,
  });
  const { seatTicket, revision } = opening[active];
  const passed = await players[active].call("play", {
    ticket: seatTicket,
    revision,
    action: "wait",
  });
  assert.equal(passed.field.attention.kind, "spawn");
  const ping = await woke;
  assert.equal(ping.alerts[0].seat, passed.field.seat);
  assert.ok(ping.alertCursor > initial.alertCursor);
  assert.equal((await session()).alerts, undefined);
  assert.equal(
    (await players[(active + 1) % 6].status()).field.attention,
    undefined,
  );
  await Promise.all(players.map((p) => p.play(3)));
  const restarted = await gm("restart_round");
  assert.equal(restarted.rounds[0].restarts, 1);
  const replayed = await round(1, "hill");
  assert.notEqual(replayed[0].watchUrl, opening[0].watchUrl);
  const ended = await Promise.all(players.map((p) => p.play()));
  assert.equal(
    ended[0].seats.find((s) => s.name === players[0].name).bot,
    "Stampede",
  );
  console.log("Round one restarted cleanly and finished. Kits were kept.");

  // Between rounds. One player leaves for another, round three is added, and
  // the sides change over.
  await players[2].until("kit");
  await gm("pause");
  assert.equal((await players[2].until("waiting")).session.status, "paused");
  await gm("replace", { place: "A3" });
  assert.match((await players[2].status()).reason, /someone else/);
  assert.equal((await players[2].status()).status, "replaced");
  const [gus] = await crew(base, ["Gus"], family);
  all.push(gus);
  await gus.join("join_session", { invite: code.A });
  await gm("add_rounds", { rounds: [{ mode: "dom" }] });
  await gm("swap_sides");
  const set = await gm("resume");
  assert.equal(set.rounds.length, 3);
  assert.ok(set.rounds[1].swapped && set.rounds[2].swapped);
  const squad = [players[0], players[1], gus, ...players.slice(3)];
  await gus.until("kit");
  await gus.refused(/no kit yet/, "choose_kit", {
    ticket: gus.ticket,
    keep: true,
  });
  const change = [{ bot: "Overhead" }, , { bot: "Otto" }];
  const second = await round(2, "ctf", change, squad);
  assert.equal(second[0].selfSeat[0], "B", "sides did not swap");
  const two = await Promise.all(squad.map((p) => p.play()));
  const botOf = (p) => two[0].seats.find((s) => s.name === p.name).bot;
  assert.deepEqual(squad.map(botOf), [
    "Overhead",
    "Biscuit",
    "Otto",
    "Dusty",
    "Biscuit",
    "Otto",
  ]);
  await round(3, "dom", undefined, squad);
  await Promise.all(squad.map((p) => p.play()));

  // Same tickets all the way, and the public page has the whole story.
  assert.deepEqual(
    [players[0], ...players.slice(3)].map((p) => p.ticket),
    [tickets[0], ...tickets.slice(3)],
  );
  const done = await gm("status");
  assert.equal(done.status, "between");
  assert.match(done.next, /self-reported live label/);
  assert.deepEqual(
    done.rounds.map((r) => [r.mode, r.status, !!r.replayUrl]),
    [
      ["hill", "ended", true],
      ["ctf", "ended", true],
      ["dom", "ended", true],
    ],
  );
  const page = await session();
  assert.ok(page.rounds.every((r) => r.replayUrl));
  for (const { replayUrl } of page.rounds) {
    const { data } = await read(
      base,
      "/api/share" + new URL(replayUrl, base).pathname,
    );
    assert.equal(data.initial.fixture.fixtureId, fixtureId);
  }
  await gm("end");
  assert.equal(
    (await gm("status")).reason,
    "The game master ended the session.",
  );
  const last = await gus.status();
  assert.deepEqual(
    [last.status, last.reason],
    ["ended", "The game master ended the session."],
  );
  assert.equal(last.feedbackRequest.tool, "submit_feedback");
  assert.equal(
    (await gus.call("observe", { ticket: gus.ticket })).feedbackRequest.tool,
    "submit_feedback",
  );
  assert.equal((await session()).feedbackRequest, undefined);
  const after = await read(base);
  const named = (list) =>
    list.filter((m) => ["GPT", "Claude"].includes(m.model.family));
  assert.deepEqual(
    named(after.provisionalModels),
    named(before.provisionalModels),
  );
  assert.deepEqual(named(after.models), named(before.models), "Elo moved");
  const open = strip([page, after, done]);
  for (const secret of [gameKey, code.A, code.B, ...tickets, gus.ticket])
    assert.ok(!open.includes(secret), "A private code is public");
  const wins = Object.entries(page.wins)
    .map(([side, n]) => page["team" + side] + " " + n)
    .join(", ");
  console.log(
    `Three rounds with one squad, a kit change and a replacement. Wins ${wins}. No Elo changed. ${run}`,
  );
} finally {
  await Promise.all(all.map((p) => p.close()));
}
