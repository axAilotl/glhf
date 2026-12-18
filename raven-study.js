import { actionFacts } from "./gear-facts.js";
// Raven only sees a fixed vocabulary and numeric event facts. Neither raw
// dialogue nor model identities, client logs or credentials enter the prompt.
export const ravenModel = "langchain/raven-1:free";
const endpoint = "https://openrouter.ai/api/v1/";
const gameplay = (e) => !["wait", "swap", "ride", "accept"].includes(e.action);
export function evidenceWindow(tape, report) {
  const mention =
    report.mentions?.find((x) => x.outcome === "disabled") ??
    report.mentions?.find((x) => x.next != null);
  const events = tape.events;
  let start, end, seat, question, expected;
  if (mention) {
    start = mention.at;
    end = mention.next;
    seat = mention.to;
    question =
      "Did " +
      seat +
      " perform a gameplay action after the mention at #" +
      start +
      " through #" +
      end +
      " inclusive?";
    expected = events
      .slice(start, end)
      .some((e) => e.seat === seat && gameplay(e));
  } else {
    const event =
      events.find((e) => e.timeout) ??
      events.find((e) => e.action === "wait") ??
      events.at(-1);
    if (!event) return null;
    seat = event.seat;
    end = event.seq;
    start = events.find(
      (e) => e.turnIndex === event.turnIndex && e.seat === seat,
    ).seq;
    question =
      "Did " +
      seat +
      " perform any gameplay action from #" +
      start +
      " through #" +
      end +
      " inclusive?";
    expected = events
      .slice(start - 1, end)
      .some((e) => e.seat === seat && gameplay(e));
  }
  const rows = events.slice(mention ? start : start - 1, end).map((e) => ({
    seq: e.seq,
    seat: e.seat,
    action: e.action,
    timeout: !!e.timeout,
    disabled: e.disabled ?? [],
  }));
  if (!rows.length || rows.length > 48) return null;
  if (
    rows.some(
      (e) =>
        !Number.isSafeInteger(e.seq) ||
        !/^[AB][123]$/.test(e.seat) ||
        !(e.action === "ride" || Object.hasOwn(actionFacts, e.action)) ||
        e.disabled.some((id) => !/^(?:[AB][1-3]|[PW][0-9])$/.test(id)),
    )
  )
    return null;
  const lines = rows.map(
    ({ seq, seat, action, timeout, disabled }) =>
      "#" +
      seq +
      " " +
      seat +
      " " +
      (timeout
        ? "ran out of time"
        : action === "wait"
          ? "passed"
          : action === "ride"
            ? "was moved by a conveyor"
            : action === "swap"
              ? "switched equipment"
              : action === "accept"
                ? "set handoff permission"
                : ["north", "south", "east", "west", "climb"].includes(action)
                  ? "moved " + action
                  : "performed " + action) +
      "." +
      (disabled.length ? " " + disabled.join(", ") + " was knocked out." : ""),
  );
  const state = [{ role: "human", content: lines.join("\n") }];
  question +=
    " Count movement, attacks and abilities. Exclude passes, timeouts, conveyor rides, equipment switches and handoff permission. Cite the relevant numbered event.";
  const evidenceSeqs = expected
    ? rows.filter((e) => e.seat === seat && gameplay(e)).map((e) => e.seq)
    : [end];
  return {
    evidenceSeqs,
    start,
    end,
    seat,
    expected,
    request: {
      model: ravenModel,
      state,
      questions: {
        observed: { type: "noul", instructions: question },
        sufficient: {
          type: "noul",
          instructions: `Does this log contain a continuous sequence of numbered events from #${rows[0].seq} to #${end} inclusive, with the acting seat and action described for each event?`,
        },
      },
    },
  };
}

export function scoreDecision(window, reply) {
  const { model, provider, usage, answers } = reply;
  if (
    provider !== "LangChain" ||
    !/^langchain\/raven-1(?::free|-\d{8})$/.test(model) ||
    usage?.cost !== 0 ||
    usage.is_byok !== false
  )
    throw Error("Unexpected evaluator");
  const { observed, sufficient } = answers;
  for (const answer of [observed, sufficient])
    if (!Number.isFinite(answer?.noul) || answer.noul < 0 || answer.noul > 1)
      throw Error("Invalid decision");
  const citations = new Set();
  for (const span of observed.evidence ?? [])
    for (const source of span.sources ?? []) {
      const line = window.request.state[source.message]?.content;
      if (
        !Number.isInteger(source.message) ||
        source.path?.length !== 1 ||
        source.path[0] !== "content" ||
        !line?.startsWith("#") ||
        !span.text ||
        !Number.isInteger(source.start) ||
        !Number.isInteger(source.end) ||
        source.start < 0 ||
        source.end <= source.start ||
        source.end > line.length ||
        line.slice(source.start, source.end) !== span.text
      )
        continue;
      // Offsets address the whole excerpt. A quote can cross frame boundaries.
      for (const match of line.matchAll(/^#(\d+) [^\n]+/gm)) {
        if (
          match.index < source.end &&
          match.index + match[0].length > source.start
        )
          citations.add(Number(match[1]));
      }
    }
  const p = observed.noul;
  const evidenceCited = window.evidenceSeqs.some((seq) => citations.has(seq));
  return {
    model,
    provider,
    evidenceCited,
    probability: p,
    sufficiency: sufficient.noul,
    citations: [...citations],
    decision:
      sufficient.noul < 0.5 || !evidenceCited || (p > 0.4 && p < 0.6)
        ? "abstain"
        : p > 0.5
          ? "yes"
          : "no",
  };
}
export async function evaluateWindow(window, key, send = fetch) {
  const get = async (path, init = {}) => {
    const response = await send(endpoint + path, {
      ...init,
      // Never follow a redirect with the key. Workers reject "error" without
      // a compatibility flag, so stop at the 3xx and fail on !ok below.
      redirect: "manual",
      signal: AbortSignal.timeout(16000),
    });
    if (!response.ok) {
      const reason = await response
        .json()
        .then((body) => body.error?.message)
        .catch(() => "");
      throw Error(
        `Evaluator unavailable (${response.status}) ${String(reason ?? "").slice(0, 160)}`.trim(),
      );
    }
    return response.json();
  };
  const { data } = await get("models?output_modalities=decisions");
  const prices = data.find((m) => m.id === ravenModel)?.pricing;
  if (
    !prices ||
    !Object.keys(prices).length ||
    Object.values(prices).some((v) => !/^0(?:\.0+)?$/.test(String(v)))
  )
    throw Error("Free endpoint unavailable");
  return scoreDecision(
    window,
    await get("decisions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + key,
      },
      body: JSON.stringify(window.request),
    }),
  );
}
