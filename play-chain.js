import { spendsAction } from "./gear-facts.js";
import { sprintForm } from "./movement-budget.js";

// Why the commands after this one were not sent, or nothing to go on.
function stopReason(view, m) {
  if (view.error || !m) return "refused";
  if (m.turnEnded || m.next !== "play") return "turnEnded";
  if (m.stop !== "complete") return m.stop;
  if (view.attention || view.field?.attention) return "attention";
  if (!Number.isSafeInteger(view.revision)) return "refused";
}
function receipt(commands, accepted, stopped) {
  const rest = commands.slice(accepted.length);
  const unsent = ["teamCall", "quip", "note"].filter((key) =>
    rest.some((step) => step?.[key] != null),
  );
  return {
    accepted,
    remaining: rest.length,
    ...(rest.length && { stopped }),
    ...(unsent.length && { unsent }),
  };
}
// The whole chain is refused before any of it is sent.
function malformed(commands, message) {
  const list = Array.isArray(commands) ? commands : [];
  return Object.assign(Error(message), {
    chain: receipt(list, [], "refused"),
  });
}
// Each step uses the ordinary seat endpoint and its revision check. Never
// schedule future actions or retry an uncertain result after a transport error.
export async function playChain(args, submit, allowed) {
  const {
    commands,
    revision,
    compact = true,
    boardHash,
    inbox,
    actionSource,
    messageSource,
  } = args;
  if (!Array.isArray(commands) || !commands.length || commands.length > 6)
    throw malformed(
      commands,
      'Send commands, a list of 1 to 6 plays like {"action":"wait"}.',
    );
  if (!Number.isSafeInteger(revision) || revision < 0)
    throw malformed(commands, "Send the current revision beside commands.");
  for (const [i, step] of commands.entries()) {
    const at = "commands[" + i + "]";
    if (!step || !allowed.action.enum.includes(step.action))
      throw malformed(
        commands,
        at +
          " needs an action. One of: " +
          allowed.action.enum.join(", ") +
          "." +
          (step?.action === "sprint" ? " " + sprintForm : ""),
      );
    const stray = Object.keys(step).filter((k) => !Object.hasOwn(allowed, k));
    if (stray.length)
      throw malformed(
        commands,
        at +
          " can't have " +
          stray.join(", ") +
          ". A command takes play fields. ticket, revision, compact, boardHash and inbox go on the chain.",
      );
  }
  const accepted = [],
    told = [];
  let view, stopped;
  for (const step of commands) {
    try {
      view = await submit({
        actionSource,
        messageSource,
        ...step,
        compact,
        boardHash,
        inbox,
        revision: view?.revision ?? revision,
      });
    } catch {
      return {
        error: "Delivery uncertain. Observe before deciding again.",
        chain: { accepted, uncertainIndex: accepted.length },
      };
    }
    const m = view.moveResult;
    if (!view.error && m) {
      accepted.push(m);
      told.push(view.lastEvent);
    }
    stopped = stopReason(view, m);
    if (stopped) break;
  }
  // The last view holds one event. A shot before it would go unmentioned,
  // while accepted already says where each walk ended.
  const earlier = told.filter(
    (e) =>
      e && spendsAction(e.action) && e.revision !== view.lastEvent?.revision,
  );
  return {
    chain: receipt(commands, accepted, stopped),
    ...view,
    ...(earlier.length && { events: [...earlier, ...(view.events ?? [])] }),
  };
}
