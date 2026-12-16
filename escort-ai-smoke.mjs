import assert from "node:assert/strict";
import { anyKit } from "./test-kits.js";
// Exercise one private unranked patrol. No queue, public replay or rating.
const base = new URL(process.argv[2] ?? "http://127.0.0.1:8787").origin;
const live = base === "https://glhf.cgic.ai";
if (!live && !["localhost", "127.0.0.1"].includes(new URL(base).hostname))
  throw Error("Choose local Wrangler or GLHF.");
async function call(tool, args) {
  const response = await fetch(base + "/api/agents", {
    method: "POST",
    headers: { Origin: base, "content-type": "application/json" },
    body: JSON.stringify({ tool, arguments: args }),
  });
  const data = await response.json();
  if (!response.ok || data.error)
    throw Error((data.error ?? tool).slice(0, 102));
  return data;
}
const room = await call("create_room", {
  ...anyKit,
  name: "Overtime",
  mode: "escort",
  seed: 1,
});
assert.equal(room.publicMatch, false);
const team = { A1: room.ticket, A2: room.invites[0].ticket };
const request = (seat, tool = "observe", args = {}) =>
  call(tool, { ticket: team[seat], ...args });
const invited = await request("A2");
const lobby = await request("A2", "loadout", {
  ...anyKit,
  revision: invited.revision,
});
const launched = await request("A2", "ready", { revision: lobby.revision });
const start = await request(launched.activeSeat);
assert.ok(
  start.field.radio.quip &&
    start.field.radio.note &&
    start.field.radio.teamCall,
);
const first = await request(start.selfSeat, "play", {
  revision: start.revision,
  action: "wait",
  quip: "Can that sign do stairs?",
  teamCall: "I'll cover dispatch. Can you take the workers?",
  note: "Holding the lift until boarding starts.",
});
const partner = await request(first.activeSeat);
assert.equal(partner.field.heard.length, 2);
assert.match(partner.field.radio.teamCall, /Answer/);
const t0 = Date.now();
const after = await request(partner.selfSeat, "play", {
  revision: partner.revision,
  action: "wait",
  teamCall: "Taking the worker line. Keep that lift clear.",
  note: "Watching where the Chaser goes.",
});
const callout = after.comms.find((c) => c.channel === "Picket");
assert.ok(callout);
const current = await request(after.activeSeat);
assert.ok(
  current.field.heard.some(
    (c) => c.channel === "Picket" && c.text === callout.text,
  ),
);
assert.match(current.field.radio.quip, /comeback/);
assert.ok(current.field.msLeft > 15000);
assert.equal(current.revision, start.revision + 2);
assert.ok(callout.text.startsWith("Overtime! "));
console.log({
  private: !room.publicMatch,
  round: current.round,
  order: callout.order,
  source: callout.source,
  text: callout.text,
  replyCue: current.field.radio.quip,
  milliseconds: Date.now() - t0,
  turnBudget: current.field.msLeft,
});
assert.equal(callout.source, live ? "Clef" : "Local");
