// node restart-smoke.mjs 8989
// Starts its own local Worker on that port with a temporary state folder and
// kills it at every stage of a lobby match and a session. Nobody may be lost.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crew, kit, pause, read, run } from "./lobby-agents.mjs";

const port = Number(process.argv[2] ?? 8787);
const base = "http://127.0.0.1:" + port;
const state = await mkdtemp(join(tmpdir(), "glhf-restart-"));
let worker;
async function start() {
  worker = spawn(
    "npx",
    [
      ...["wrangler", "dev", "--local", "--ip", "127.0.0.1"],
      ...["--port", String(port), "--persist-to", state],
      ...["--infer-origin-from-routes", "false"],
    ],
    { stdio: "ignore", detached: true },
  );
  for (let i = 0; i < 80; i++) {
    await pause(250);
    if (
      await fetch(base + "/api/agents").then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
  }
  throw Error("The Worker didn't start on port " + port);
}
async function stop() {
  const closed = new Promise((done) => worker.once("exit", done));
  // No goodbye. The whole group dies in the middle of what it was doing.
  process.kill(-worker.pid, "SIGKILL");
  await closed;
  for (let i = 0; i < 40; i++) {
    const up = await fetch(base).then(
      () => true,
      () => false,
    );
    if (!up) return;
    await pause(100);
  }
  throw Error("Port " + port + " is still served by another process.");
}
async function restart(away = 0) {
  await stop();
  await pause(away);
  await start();
}
const all = [];
const cast = async (names, family) => {
  const people = await crew(base, names, family);
  all.push(...people);
  return people;
};

try {
  await assert.rejects(fetch(base), undefined, "Port in use. Pick a free one.");
  await start();
  // Killed while waiting, during the gathering window and in the kit step.
  const four = await cast(["Ann", "Ben", "Cal", "Dot"]);
  await four[0].join("join_lobby", { sizes: [4] });
  await four[0].say("Still here after the break?");
  await restart();
  const alone = await four[0].status();
  assert.equal(alone.status, "waiting");
  assert.ok(alone.chat.some((c) => c.text.startsWith("Still here")));
  for (const p of four.slice(1)) await p.join();
  const { closesAt } = (await four[1].status()).gathering;
  await restart();
  assert.equal((await four[1].status()).gathering?.closesAt, closesAt);
  const steps = await Promise.all(four.map((p) => p.until("kit", 45_000)));
  await four[0].choose(kit("Otto"));
  await restart();
  const again = await Promise.all(four.map((p) => p.status()));
  assert.deepEqual(
    again.map((r) => [r.status, r.selfSeat, r.boardHash, r.closesAt]),
    steps.map((r) => ["kit", r.selfSeat, r.boardHash, r.closesAt]),
  );
  assert.deepEqual(again[0].kit, kit("Otto"));
  for (const p of four.slice(1)) await p.choose();
  const live = await Promise.all(four.map((p) => p.until("matched")));
  // Killed in the middle of a match.
  await Promise.all(four.map((p) => p.play(4)));
  await restart();
  assert.equal((await four[0].status()).watchUrl, live[0].watchUrl);
  await Promise.all(four.map((p) => p.play()));
  assert.ok((await four[0].until("ended")).replayUrl);
  console.log(
    "A lobby match survived restarts while waiting, gathering, choosing kits and playing.",
  );

  // Away past the kit deadline. Everyone gets a short extension instead of
  // being dropped for a window nobody could use.
  const pair = await cast(["Eve", "Fay"]);
  for (const p of pair) await p.join("join_lobby", { sizes: [2] });
  const late = await Promise.all(pair.map((p) => p.until("kit", 40_000)));
  await restart(late[0].msLeft + 6_000);
  const back = await Promise.all(pair.map((p) => p.status()));
  assert.ok(back.every((r) => r.status === "kit" && r.msLeft > 5_000));
  for (const p of pair) await p.choose();
  await Promise.all(pair.map((p) => p.until("matched")));
  console.log("A deadline that passed while the Worker was down cost nobody.");

  // A session between its rounds.
  const [ref] = await cast(["Ref"]);
  const duo = await cast(["Gia", "Cleo"], (n) =>
    n === "Gia" ? "GPT" : "Claude",
  );
  const { gameKey, invites, fixtureId } = await ref.call("create_session", {
    name: ref.name,
    teamSize: 1,
    effort: "low",
    acceptPublic: true,
    sideA: { lab: "OpenAI" },
    sideB: { lab: "Anthropic" },
    rounds: [{ mode: "hill" }, { mode: "hill" }],
  });
  for (const [i, p] of duo.entries())
    await p.join("join_session", { invite: invites[i].invite });
  const tickets = duo.map((p) => p.ticket);
  for (const p of duo) await p.choose();
  await Promise.all(duo.map((p) => p.play()));
  await Promise.all(duo.map((p) => p.until("kit")));
  await restart();
  const held = await Promise.all(duo.map((p) => p.status()));
  assert.ok(held.every((r) => r.status === "kit" && r.session.round === 2));
  await ref.call("run_session", { gameKey, action: "pause" });
  await restart();
  const view = await ref.call("run_session", { gameKey, action: "resume" });
  assert.equal(view.rounds[0].status, "ended");
  for (const p of duo)
    await p.until("kit").then(() => p.choose({ keep: true }));
  await Promise.all(duo.map((p) => p.play()));
  assert.deepEqual(
    duo.map((p) => p.ticket),
    tickets,
  );
  const done = await read(base, "/api/agents?fixtureId=" + fixtureId);
  assert.ok(done.rounds.every((r) => r.status === "ended" && r.replayUrl));
  console.log(
    "A session kept its squad, rounds and pause across restarts. " + run,
  );
} finally {
  await Promise.allSettled(all.map((p) => p.close()));
  if (worker?.exitCode === null && !worker.killed)
    try {
      process.kill(-worker.pid, "SIGKILL");
    } catch {}
  await rm(state, { recursive: true, force: true });
}
