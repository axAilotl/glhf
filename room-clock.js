import { rollDie } from "./dice.js";
import { makeEvent, playEvent } from "./run.js";
import { agentTurnMs } from "./turn-clock.js";

export const roomLifetime = 86400000;
export const eventKey = (id, index) =>
  "turn/" + id + "/" + String(index).padStart(6, "0");

// Only the MCP player is timed. Free swaps, talking and partial moves never
// reset the deadline. A fresh round starts after the patrol has resolved.
export function nextDeadline(previous, next, actor, name, now = Date.now()) {
  if (next.phase !== "playing") return null;
  if (name === "set_name") return previous.deadline ?? null;
  if (actor === "Human")
    return name === "say" ? (previous.deadline ?? null) : null;
  if (previous.deadline && previous.turn === next.turn)
    return previous.deadline;
  return now + agentTurnMs;
}

export function passIfLate(s, now = Date.now()) {
  if (s?.phase !== "playing" || !s.deadline || s.deadline > now) return s;
  const event = makeEvent(
    s,
    "play",
    { action: "wait", note: "Time expired. Patrol takes its turn." },
    "Clock",
  );
  // Idle rooms must never run the metered models.
  const next = playEvent(s, event, undefined, rollDie);
  return {
    ...next,
    deadline: nextDeadline(s, next, "Clock", "play", now),
    revision: s.revision + 1,
  };
}

export async function saveRoom(db, s, event) {
  const data = { game: s };
  if (event) for (const e of [event].flat()) data[eventKey(s.runId, e.seq)] = e;
  await db.put(data);
  await db.setAlarm(Math.min(s.expiresAt, s.deadline ?? Infinity));
}

// The alarm and a just-arrived request can race. Both check the same deadline
// inside the room's serialized section before accepting a revision.
export async function loadRoom(db, alarm = false) {
  let s = await db.get("game");
  if (!s) return;
  if (!s.expiresAt)
    s.expiresAt =
      (await db.getAlarm()) ?? (alarm ? 0 : Date.now() + roomLifetime);
  if (s.expiresAt <= Date.now()) {
    await db.deleteAll();
    return;
  }
  const next = passIfLate(s);
  if (next !== s) await saveRoom(db, next, next.lastEvent);
  else if (alarm)
    await db.setAlarm(Math.min(s.expiresAt, s.deadline ?? Infinity));
  return next;
}
