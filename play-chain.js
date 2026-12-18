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
  if (
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !Array.isArray(commands) ||
    !commands.length ||
    commands.length > 6
  )
    throw Error("Send the current revision and 1 to 6 commands.");
  for (const step of commands) {
    if (
      !step ||
      !allowed.action.enum.includes(step.action) ||
      Object.keys(step).some((k) => !Object.hasOwn(allowed, k))
    )
      throw Error(
        "Use play fields inside commands. Put ticket and revision on the chain.",
      );
  }
  const accepted = [];
  let view;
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
    if (view.error || !m) break;
    accepted.push(m);
    if (
      m.turnEnded ||
      m.next !== "play" ||
      m.stop !== "complete" ||
      view.attention ||
      view.field?.attention ||
      !Number.isSafeInteger(view.revision)
    )
      break;
  }
  return {
    chain: { accepted, remaining: commands.length - accepted.length },
    ...view,
  };
}
