// The page's side of a room: one request from a person at a seat, through the
// real Worker. Practice answers with the same code (practice-room.test.js).
import test from "node:test";
import assert from "node:assert/strict";
import { privateLobby } from "./agent-games.js";
import { anyKit, seatKit } from "./any-kit.js";
import { matchFrames, normalizeMatchTape } from "./match-tape.js";
import { openPage } from "./test-worker.js";

// A duel between two people, launched.
async function duel(config) {
  const page = openPage();
  const made = await page.request({ teamSize: 1, opener: "A", ...config });
  assert.equal(made.status, 200);
  const { key, invites } = made.data;
  const call = async (who, name, args = {}) => {
    const { revision } = await page.read();
    return page.request(
      { revision, name, ...args },
      who === "A1" ? key : invites[who],
    );
  };
  for (const id of ["A1", "B1"]) {
    assert.equal((await call(id, "loadout", seatKit(id))).status, 200);
    assert.equal((await call(id, "ready")).status, 200);
  }
  return { page, key, invites, call };
}

test("the page plays a whole match through its room", async () => {
  const { page, key, invites, call } = await duel();
  const early = await call("A1", "replay");
  assert.equal(early.status, 409);
  assert.equal(early.data.phase, "lobby");

  const launched = (await call("A1", "launch")).data;
  assert.equal(launched.phase, "playing");
  assert.ok(launched.deadline > launched.now);
  const since = { since: launched.seq, runId: launched.runId };

  // A refusal changes nothing and still shows the seat its view.
  const refused = await call("B1", "play", { ...since, action: "wait" });
  assert.equal(refused.status, 409);
  assert.match(refused.data.error, /^Wait for your own turn\. .*A1's turn\.$/);
  assert.equal(refused.data.selfSeat, "B1");
  assert.equal(refused.data.revision, launched.revision);
  const stale = await page.request({ name: "play", action: "wait" }, key);
  assert.equal(stale.status, 409);
  assert.match(
    stale.data.error,
    /^State changed\. .* It is your turn, with \d+ ms left\.$/,
  );

  const said = await call("A1", "say", {
    ...since,
    channel: "All",
    text: "Hi",
  });
  assert.equal(said.data.comms.at(-1).text, "Hi");
  assert.equal(said.data.revision, launched.revision);

  const [step] = launched.options.routes[0].steps;
  const played = await call("A1", "play", {
    ...since,
    action: "move_path",
    steps: [step],
  });
  assert.equal(played.status, 200);
  assert.equal(played.data.moveResult.executed, 1);
  assert.equal(played.data.changes.length, 1);
  const seen = await page.request({ name: "observe", ...since }, invites.B1);
  const steps = ({ data }) => data.changes.map((f) => [f.event.seq, f.delta]);
  assert.deepEqual(steps(seen), steps(played));
  const same = await page.request(
    { name: "observe", ...seen.data, since: seen.data.seq },
    invites.B1,
  );
  assert.equal(same.data.unchanged, true);
  assert.equal(same.data.changes, undefined);

  let s = seen.data;
  while (s.phase === "playing")
    s = (await call(s.activeSeat, "play", { action: "wait" })).data;
  const tape = normalizeMatchTape((await call("A1", "replay")).data);
  const last = [...matchFrames(tape)].at(-1);
  assert.equal(last.winner, s.winner);
  assert.equal(last.lastEvent.seq, (await page.read()).seq);
});

test("no request can take a room's clock away", async () => {
  const flags = { untimed: true, deadline: null, turnSeconds: undefined };
  const { page, call } = await duel(flags);
  await call("A1", "configure", { ...flags, brief: "Go" });
  for (const id of ["A1", "B1"]) await call(id, "ready", flags);
  const launched = (await call("A1", "launch", flags)).data;
  assert.equal(launched.brief, "Go");
  assert.ok(launched.deadline > launched.now);
  const next = (await call("A1", "play", { ...flags, action: "wait" })).data;
  assert.ok(next.deadline >= launched.deadline);
  assert.equal("untimed" in (await page.read()), false);
  const agents = privateLobby({
    ...anyKit,
    name: "Bell",
    mode: "ctf",
    ...flags,
  });
  assert.equal("untimed" in agents, false);
});
