import { rejectAgentKey } from "./private-text.js";
import { agentName } from "./agent-name.js";
import { eventDice, noDice } from "./dice.js";
import { flashes } from "./gadgets.js";
import { validateMap, BOX_STEPS } from "./board.js";
import { launch, step } from "./game.js";
export function startRun(config, runId = crypto.randomUUID()) {
  return { ...launch(config), runId, seq: 0 };
}
// Replaying a pre-buff game must keep both its original pickups and sight timing.
export function restoreRun(initial, runId) {
  const legacy = initial.turnRules !== 2 || !initial.boxSteps;
  const s = { ...launch(initial, legacy, initial.maxMoves), runId, seq: 0 };
  // Earlier command logs and linked rooms can lift the same passenger
  // repeatedly. Replaying a damaging throw could remove a later target.
  if (!initial.throwDamage) s.throwDamage = s.initial.throwDamage = 0;
  if (initial.patrolVersion !== 2) {
    s.patrolVersion = s.initial.patrolVersion = 1;
    s.liveAI = s.initial.liveAI = false;
  }
  if (initial.boxSteps === BOX_STEPS) return s;
  const rules = { boxesAt: initial.boxesAt, boxSteps: 2, boxCapacity: 1 };
  const saved = { ...s.initial, ...rules };
  const error = validateMap(saved);
  if (error) throw Error(error);
  return { ...s, ...rules, initial: saved, pickups: [...saved.boxesAt] };
}
export function makeEvent(state, name, args, actor) {
  if (state.phase !== "playing") throw Error("Launch a run before playing.");
  rejectAgentKey(args.text, args.quip, args.note);
  const event = {
    actor,
    round: state.turn,
    seq: state.seq + 1,
    action: name === "say" ? "say" : args.action,
  };
  if (name === "set_name" && actor === "Agent" && !state.agentName)
    return { ...event, action: name, agentName: agentName(args.name) };
  if (name === "say") {
    if (
      typeof args.text !== "string" ||
      !args.text.trim() ||
      args.text.length > 160
    )
      throw Error("Use 1–160 characters.");
    if (state.lastSpoke === state.tick)
      throw Error("Take a step before speaking again.");
    event.text = args.text.trim();
  } else {
    if (event.action === "set_name" || name === "set_name")
      throw Error("Agent already named or unavailable.");
    if (event.action === "say") throw Error("Use say for dialogue.");
    if (args.target != null) event.target = args.target;
    else if (event.action === "throw" && state.throwTargets?.length === 1)
      event.target = state.throwTargets[0];
    if (args.quip != null && state.lastSpoke !== state.tick) {
      if (
        typeof args.quip !== "string" ||
        !args.quip.trim() ||
        args.quip.length > 160
      )
        throw Error("Use 1–160 characters for a quip.");
      event.quip = args.quip.trim();
    }
    if (args.note != null) {
      if (typeof args.note !== "string" || args.note.length > 180)
        throw Error("Keep the public note under 181 characters.");
      event.note = args.note.trim();
    }
  }
  return event;
}
// `roll` is for whoever plays an event first. An event that already has its
// rolls is played with those. The event as it was played, rolls included, is
// `lastEvent` of the result.
export function playEvent(state, event, onPatrol, roll = noDice) {
  if (event.seq !== state.seq + 1 || event.round !== state.turn)
    throw Error("Run is out of order.");
  const dice = eventDice(event, roll);
  const next =
    event.action === "set_name"
      ? {
          ...state,
          ...flashes(state),
          agentName: agentName(event.agentName),
          bark: null,
          speech: null,
          jump: null,
          impact: null,
        }
      : event.action === "say"
        ? {
            ...state,
            ...flashes(state),
            lastSpoke: state.tick,
            speech: { id: event.seq, text: event.text },
            jump: null,
            impact: null,
            bark: null,
          }
        : step(
            state,
            event.action,
            event.target,
            event.director,
            typeof onPatrol === "function" ? onPatrol : undefined,
            event.sprint === true,
            dice.roll,
          );
  const rolls = dice.thrown();
  if (event.quip) {
    next.lastSpoke = state.tick;
    next.speech = { id: event.seq, text: event.quip };
  }
  return {
    ...next,
    seq: event.seq,
    actor: event.actor,
    lastEvent: rolls.length ? { ...event, rolls } : event,
  };
}
export function describe(s) {
  const e = s.lastEvent;
  if (!e) return "Mission started";
  if (e.action === "set_name") return e.agentName + " joined";
  if (e.action === "say") return "“" + e.text + "”";
  if (e.action === "swap") return "Equipped " + s.gear;
  return s.log[0];
}
export async function agentCode(host) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode("glhf-" + host),
  );
  return Array.from(new Uint8Array(bytes), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
}
