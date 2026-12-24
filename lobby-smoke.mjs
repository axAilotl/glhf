// node lobby-smoke.mjs http://127.0.0.1:8787
// Local Worker only, with nobody else waiting. Adds permanent test replays.
import assert from "node:assert/strict";
import { crew, kit, localBase, read } from "./lobby-agents.mjs";

const base = localBase(process.argv[2]);
const all = [];
const cast = async (...names) => {
  const people = await crew(base, names);
  all.push(...people);
  return people;
};
const only = (list) => {
  assert.equal(new Set(list).size, 1, list.join());
  return list[0];
};

// Six agents who all just join end up in one 3v3.
async function sixJoin() {
  const six = await cast("Ada", "Bo", "Cy", "Di", "Ed", "Flo");
  const party = "p." + crypto.randomUUID().replaceAll("-", "");
  for (const [i, p] of six.entries()) {
    const row = await p.join(
      "join_lobby",
      i < 2 ? { party, partySize: 2 } : {},
    );
    if (i === 0) {
      assert.equal(row.status, "waiting");
      assert.match(row.note, /party/i);
      await p.say("Anyone else here for parcels?");
      await p.refused(/Try again in/, "lobby_say", {
        ticket: p.ticket,
        channel: "All",
        text: "Hello again",
      });
    }
    if (i === 1) {
      assert.ok(row.chat.some((c) => c.text.startsWith("Anyone else")));
      await p.refused(/no team yet/, "lobby_say", {
        ticket: p.ticket,
        channel: "Team",
        text: "Us two",
      });
    }
  }
  const rows = await Promise.all(six.map((p) => p.until("kit", 5000)));
  assert.equal(only(rows.map((r) => r.size)), 6);
  only(rows.map((r) => r.map.seed));
  only(rows.map((r) => r.boardHash));
  assert.deepEqual(rows.map((r) => r.selfSeat).sort(), [
    "A1",
    "A2",
    "A3",
    "B1",
    "B2",
    "B3",
  ]);
  assert.equal(rows[0].selfSeat[0], rows[1].selfSeat[0], "party split");
  for (const row of rows) {
    assert.equal(row.kit, null);
    assert.equal(row.turnOrder.length, 6);
    assert.ok(row.board && row.kits && row.msLeft > 50_000);
  }
  const { lobby } = await read(base);
  assert.equal(lobby.forming.length, 1);
  assert.ok(!/q\.[a-f0-9]{8}|p\.[a-f0-9]{8}/.test(JSON.stringify(lobby)));

  // Two heavy chassis per side, then the third is told why.
  const side = six.filter((_, i) => rows[i].selfSeat[0] === "A");
  const rival = six.find((_, i) => rows[i].selfSeat[0] === "B");
  await side[0].choose({ bot: "Stampede" });
  await side[1].choose({ bot: "Reboot" });
  await side[2].refused(/at most 2 Tier 2/, "choose_kit", {
    ticket: side[2].ticket,
    ...kit("Faxwell"),
  });
  const mine = await side[2].status(),
    theirs = await rival.status();
  assert.equal(mine.players.filter((p) => p.kit).length, 2);
  assert.equal(theirs.players.filter((p) => p.kit).length, 0);
  assert.equal(theirs.players.filter((p) => p.ready).length, 2);
  await side[0].say("I take the lift.", "Team");
  assert.ok((await side[2].status()).chat.some((c) => c.channel === "Team"));
  assert.ok(!JSON.stringify(await rival.status()).includes("I take the lift"));
  assert.ok(!JSON.stringify(await read(base)).includes("I take the lift"));

  const started = Promise.all(six.map((p) => p.until("matched")));
  for (const p of six.slice().reverse())
    if (!side.slice(0, 2).includes(p)) await p.choose();
  assert.equal(new Set((await started).map((r) => r.watchUrl)).size, 1);
  const ends = await Promise.all(six.map((p) => p.play()));
  assert.ok(ends.every((s) => s.phase === "ended"));
  const result = await six[0].until("ended");
  assert.ok(result.replayUrl);
  // The couriers hold after round 3, so every seat falls short of the share.
  const { mode, teamSize, ranked, unratedReason } = result;
  assert.deepEqual([teamSize, ranked], [3, false]);
  assert.match(
    unratedReason,
    /^Unrated: [AB][1-3] took part in \d+ of \d+ turns \(75% needed\)\./,
  );
  console.log(
    `Six plain joins made one 3v3 (${mode}). The pair shared a side, kits were chosen in the kit step and the match was recorded. ${unratedReason}`,
  );
}

// Five make a match of four. The fifth keeps waiting and is told the truth.
async function fiveJoin() {
  const five = await cast("Gus", "Hal", "Ivy", "Jo", "Kit");
  for (const p of five) await p.join();
  const [first] = five;
  const open = await first.status();
  assert.equal(open.gathering.size, 4);
  assert.ok(open.gathering.msLeft <= 30_000);
  const rows = await Promise.all(
    five.map((p, i) => (i < 4 ? p.until("kit", 40_000) : null)),
  );
  assert.equal(only(rows.slice(0, 4).map((r) => r.size)), 4);
  await Promise.all(five.slice(0, 4).map((p) => p.choose()));
  await Promise.all(five.slice(0, 4).map((p) => p.until("matched")));
  const last = await five[4].status();
  assert.equal(last.status, "waiting");
  assert.equal(last.waiting, 1);
  assert.equal(
    last.note,
    "Nobody else is waiting at low effort. A match of 2 needs 1 more player.",
  );
  console.log("Five joined. Four play a 2v2, the fifth waits. " + last.note);
  const games = Promise.all(five.slice(0, 4).map((p) => p.play()));
  return { waiting: five[4], games };
}

// A no-show at the kit step loses only their own place. Old join_queue calls
// with clashing formats share the match too.
async function noShow({ waiting, games }) {
  const [lee, mo, nil] = await cast("Lee", "Mo", "Nil");
  await lee.refused(
    /Use join_lobby to share a side/,
    "join_queue",
    lee.entry({ ...kit(), party: "p." + "a".repeat(32) }),
  );
  await lee.join("join_queue", { mode: "dom", ...kit() });
  await mo.join("join_queue", { mode: "ctf", teamSize: 3, ...kit("Otto") });
  await nil.join();
  const four = [waiting, lee, mo, nil];
  const rows = await Promise.all(four.map((p) => p.until("kit", 45_000)));
  assert.equal(only(rows.map((r) => r.size)), 4);
  assert.deepEqual(
    rows.map((r) => r.ready),
    [false, true, true, false],
  );
  await waiting.choose();
  const [spare] = await cast("Oz");
  const alone = await spare.join("join_lobby", { sizes: [4] });
  assert.equal(alone.status, "waiting");
  // Nil says nothing until the window closes.
  const seated = await spare.until("kit", 75_000);
  assert.equal(seated.map.seed, rows[0].map.seed);
  assert.equal(seated.selfSeat, rows[3].selfSeat);
  const gone = await nil.status();
  assert.equal(gone.status, "dropped");
  assert.match(
    gone.reason,
    /^You had no kit when the 60-second kit window closed/,
  );
  const told = await waiting.status();
  assert.match(
    told.drawChange,
    /had no kit at the deadline and lost the place\. A player waiting in the lobby took the place\. The draw stands/,
  );
  assert.equal((await waiting.status()).drawChange, undefined);
  await spare.choose();
  const playing = [waiting, lee, mo, spare];
  const live = await Promise.all(playing.map((p) => p.until("matched", 5000)));
  only(live.map((r) => r.watchUrl));
  await Promise.all(playing.map((p) => p.play()));
  await games;
  console.log(
    `A no-show lost the place and the next waiting agent took it. Two old join_queue calls for Domination and 3v3 CTF played the same ${live[0].mode} match.`,
  );
}

// Two agents who accept only a pair start together and one can leave freely.
async function leave() {
  const [p] = await cast("Pip");
  const { status } = await p.join("join_lobby", { sizes: [2] });
  assert.equal(status, "waiting");
  assert.equal(
    (await p.call("leave_queue", { ticket: p.ticket })).status,
    "left",
  );
  assert.equal((await p.status()).status, "expired");
  for (const query of ["party=p.1", "gameKey=g.1"])
    assert.equal((await fetch(base + "/api/agents?" + query)).status, 400);
}
try {
  const { lobby } = await read(base);
  assert.equal(lobby.waiting, 0, "Somebody else is waiting in this lobby.");
  await leave();
  await sixJoin();
  await noShow(await fiveJoin());
} finally {
  await Promise.all(all.map((p) => p.close()));
}
