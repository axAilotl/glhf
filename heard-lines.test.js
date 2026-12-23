import assert from "node:assert/strict";
import test from "node:test";
import { privateLobby } from "./agent-games.js";
import { seatRequest, seatView } from "./match-room.js";
import { anyKit, readySeat } from "./any-kit.js";

function start(mode, duel = false) {
  const room = privateLobby({ ...anyKit, name: "Juno", mode, duel, seed: 1 });
  const request = (seat, tool, args = {}) =>
    seatRequest(room, seat, true, tool, { revision: room.revision, ...args });
  for (const seat of room.state.seats.slice(1)) readySeat(room, seat.id, true);
  const play = (action, extra = {}) =>
    request(room.state.activeSeat, "play", { action, ...extra });
  return {
    room,
    play,
    view: (seat = room.state.activeSeat, cursor = {}) =>
      seatView(room, seat, cursor),
    say: (seat, args) => request(seat, "say", args),
  };
}

test("the turn view says what was heard and never what to say", () => {
  for (const mode of ["hill", "dom", "ctf", "escort"]) {
    const { view } = start(mode);
    const { field } = view();
    assert.equal(field.radio, undefined);
    assert.equal(field.heard, undefined);
    assert.equal(view("watch").field, undefined);
  }
  const { view, say } = start("dom");
  say("A2", { text: "Go east with me." });
  say("B1", { channel: "All", text: "Nice wheels." });
  const { inbox, boardHash, revision, field } = view();
  const heard = [
    { seat: "A2", round: 1, channel: "Team", text: "Go east with me." },
    { seat: "B1", round: 1, channel: "All", text: "Nice wheels." },
  ];
  assert.deepEqual(field.heard, heard);
  const reread = view("A1", { inbox, boardHash, revision });
  assert.deepEqual(reread.comms, []);
  assert.deepEqual(reread.field.heard, heard);
  say("A2", { ping: "HELP", at: [5, 5] });
  say("A1", { ping: "GO", at: [7, 7] });
  assert.deepEqual(view().field.heard.at(-1), {
    seat: "A2",
    round: 1,
    channel: "Team",
    ping: "HELP",
    at: [5, 5],
  });
  assert.equal(view("A2").field.heard, undefined);
});

test("a compact reply sends each line once and loses none", () => {
  const { room, view, say } = start("ctf");
  const key = ({ seat, channel, round, text, ping, at }) =>
    JSON.stringify([seat, channel, round, text ?? [ping, at]]);
  const check = (cursor = {}) => {
    const plain = view("A1", cursor);
    const { comms, field, inbox, commsOmitted } = view("A1", {
      ...cursor,
      compact: true,
    });
    const heard = (field.heard ?? []).map(key);
    const sent = comms.map(key);
    assert.deepEqual(comms, plain.comms);
    assert.deepEqual(
      heard,
      (plain.field.heard ?? []).map(key).filter((k) => !sent.includes(k)),
    );
    return { heard: field.heard, comms, inbox, commsOmitted };
  };
  say("A2", { text: "Taking the lift." });
  say("B1", { channel: "All", text: "Nice wheels." });
  const first = check();
  assert.equal(first.comms.length, 2);
  assert.equal(first.heard, undefined);
  // Read once, then only the newest line is in comms and the others in heard.
  say("A2", { ping: "HELP", at: [5, 5] });
  const second = check({ inbox: first.inbox });
  assert.deepEqual(
    second.comms.map((c) => c.ping),
    ["HELP"],
  );
  assert.equal(second.heard.length, 2);
  assert.equal(check({ inbox: second.inbox }).heard.length, 3);
  // The same words said twice are two lines. The one already read stays.
  const [line] = room.comms;
  room.comms.push({ ...line });
  const again = view("A1", { inbox: second.inbox, compact: true });
  assert.equal(again.comms.length, 1);
  assert.equal(again.field.heard.filter((c) => c.text === line.text).length, 1);
  // Without a cursor comms holds the latest 12. An older rival line that the
  // cut leaves out is still heard.
  for (let i = 0; i < 12; i++)
    room.comms.push({ ...line, seat: "A1", text: "Line " + i });
  const cut = view("A1", { compact: true });
  assert.equal(cut.commsOmitted, 4);
  assert.ok(cut.field.heard.some((c) => c.text === "Nice wheels."));
});

test("a rival's team calls, pings and notes are never heard", () => {
  const { say, view, play } = start("ctf");
  say("B1", { text: "Private call" });
  say("B2", { ping: "PASS", at: [6, 7] });
  assert.equal(view().inbox, 0);
  assert.equal(view().field.heard, undefined);
  play("wait", { note: "Hidden note" });
  assert.equal(view().lastEvent.note, undefined);
  assert.doesNotMatch(JSON.stringify(view().field), /Hidden note/);
});

test("lines attached to a path are recorded once", () => {
  const { room, play } = start("escort");
  const { deltas } = play("move_path", {
    steps: ["north", "north"],
    teamCall: "I'm getting the parcel.",
    quip: "Anybody got bus fare?",
    note: "The ramp is closest.",
  });
  assert.equal(room.comms.length, 2);
  assert.equal(deltas.filter((d) => d.event.note).length, 1);
});

test("a real Escort patrol is heard by the next player and fades after a round", async () => {
  const { room, view, play, say } = start("escort");
  play("wait");
  say("A2", { text: "I have the parcel." });
  say("A2", { channel: "All", text: "Show me your union card." });
  say("A2", { ping: "GO", at: [5, 5] });
  await seatRequest(
    room,
    "A2",
    true,
    "play",
    { action: "wait", revision: room.revision },
    async () => null,
  );
  const picket = room.comms.at(-1);
  assert.equal(picket.channel, "Picket");
  const { field } = view("A1", { inbox: 4 });
  assert.equal(field.heard.length, 4);
  assert.deepEqual(field.heard.at(-1), {
    seat: picket.seat,
    round: 1,
    channel: "Picket",
    text: picket.text,
  });
  play("wait");
  play("wait");
  assert.equal(view().field.heard, undefined);
});
