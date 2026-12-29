import { actionFacts } from "./gear-facts.js";
import { isRumble } from "./modes/scenarios.js";
// Raven only sees a fixed vocabulary and numeric event facts. Neither raw
// dialogue nor model identities, client logs or credentials enter the prompt.
export const ravenModel = "langchain/raven-1:free";
const endpoint = "https://openrouter.ai/api/v1/";
const gameplay = (e) => !["wait", "swap", "ride", "accept"].includes(e.action);
// A short cause code for an unavailable review. Provider messages can carry
// account details, so the stored record keeps only this code.
const failure = (reason, message) => Object.assign(Error(message), { reason });
export function evidenceWindow(tape, report) {
  // The sample is about teammates, and a rumble has none.
  if (isRumble(report.mode)) return null;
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
        !/^(?:A[1-6]|B[1-3])$/.test(e.seat) ||
        !(e.action === "ride" || Object.hasOwn(actionFacts, e.action)) ||
        e.disabled.some(
          (id) => !/^(?:A[1-6]|B[1-3]|P(?:[0-9]|1[01])|W[0-9])$/.test(id),
        ),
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
  // The events a yes may cite: any event of the asked seat, and the last
  // event. This depends on the log, never on the reference answer, so a yes
  // that cites a pass is decided and counted as wrong.
  const evidenceSeqs = [
    ...new Set([...rows.filter((e) => e.seat === seat).map((e) => e.seq), end]),
  ];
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
    throw failure("identity", "Unexpected evaluator");
  const { observed, sufficient } = answers ?? {};
  for (const answer of [observed, sufficient])
    if (!Number.isFinite(answer?.noul) || answer.noul < 0 || answer.noul > 1)
      throw failure("score", "Invalid decision");
  const citations = new Set();
  const evidence = Array.isArray(observed.evidence) ? observed.evidence : [];
  // Keep a bounded copy of what Raven pointed at, including spans that fail
  // verification, so an abstention can be traced to its cause later.
  const spans = evidence.slice(0, 6).map((span) => ({
    text: typeof span?.text === "string" ? span.text.slice(0, 80) : null,
    sources: (Array.isArray(span?.sources) ? span.sources : [])
      .slice(0, 3)
      .map(({ message, path, start, end } = {}) => ({
        message: Number.isInteger(message) ? message : null,
        path: Array.isArray(path)
          ? path.slice(0, 3).map((p) => String(p).slice(0, 16))
          : null,
        start: Number.isInteger(start) ? start : null,
        end: Number.isInteger(end) ? end : null,
        verified: false,
      })),
  }));
  for (const [i, span] of evidence.entries())
    for (const [j, source] of (span?.sources ?? []).entries()) {
      const line = window.request.state[source?.message]?.content;
      if (
        !source ||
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
      if (spans[i]?.sources[j]) spans[i].sources[j].verified = true;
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
  // A yes must point into the asked seat's events. A no may have nothing to
  // point to, so it stands on the scores alone: continuity at least 0.5 and
  // a yes score of 0.4 or less. A no that cites an action is still a no.
  const basis =
    sufficient.noul < 0.5
      ? "insufficient"
      : p > 0.4 && p < 0.6
        ? "uncertain"
        : p <= 0.4
          ? "score"
          : evidenceCited
            ? "citation"
            : "uncited";
  const decision =
    basis === "score" ? "no" : basis === "citation" ? "yes" : "abstain";
  return {
    model,
    provider,
    evidenceCited,
    probability: p,
    sufficiency: sufficient.noul,
    citations: [...citations],
    spans,
    spanCount: evidence.length,
    decision,
    basis,
  };
}
export async function evaluateWindow(window, key, send = fetch) {
  const network = (e) =>
    e.reason
      ? e
      : failure(e.name === "TimeoutError" ? "timeout" : "network", e.message);
  const get = async (path, init = {}) => {
    const response = await send(endpoint + path, {
      ...init,
      // Never follow a redirect with the key. Workers reject "error" without
      // a compatibility flag, so stop at the 3xx and fail on !ok below.
      redirect: "manual",
      signal: AbortSignal.timeout(16000),
    }).catch((e) => {
      throw network(e);
    });
    if (!response.ok) {
      const reason = await response
        .json()
        .then((body) => body.error?.message)
        .catch(() => "");
      throw Object.assign(
        failure(
          "http-" + Math.floor(response.status / 100) + "xx",
          `Evaluator unavailable (${response.status}) ${String(reason ?? "").slice(0, 160)}`.trim(),
        ),
        // A dead key (401) and a data policy block (404) share a class.
        { status: response.status },
      );
    }
    return response.json().catch((e) => {
      throw e.name === "TimeoutError"
        ? network(e)
        : failure("parse", e.message);
    });
  };
  const { data } = await get("models?output_modalities=decisions");
  if (!Array.isArray(data)) throw failure("parse", "No model list");
  const prices = data.find((m) => m?.id === ravenModel)?.pricing;
  if (
    !prices ||
    !Object.keys(prices).length ||
    Object.values(prices).some((v) => !/^0(?:\.0+)?$/.test(String(v)))
  )
    throw failure("not-free", "Free endpoint unavailable");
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
