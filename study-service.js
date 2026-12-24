import { studyMatch } from "./match-study.js";
import { evidenceWindow, evaluateWindow } from "./raven-study.js";

export function assembleStudy(tape, meta) {
  const report = studyMatch(tape, meta);
  report.source = meta ? "live" : "archive";
  const window = evidenceWindow(tape, report);
  if (window) {
    const { start, end, seat, expected, request } = window;
    report.probe = {
      start,
      end,
      seat,
      expected,
      question: request.questions.observed.instructions,
    };
  }
  return { report, window };
}
export async function shadowReview(env, tape, meta, evaluate = evaluateWindow) {
  const index = env.COMMUNITY.getByName("replay");
  const { report, window } = assembleStudy(tape, meta);
  const key = env.RAVEN_API_KEY;
  if (!(await index.study(report, !!key))) return;
  let shadow;
  try {
    shadow = { status: "reviewed", ...(await evaluate(window, key)) };
  } catch (e) {
    // Name the cause in the Worker log. A dead key and a provider policy
    // block look the same to readers of the report.
    console.warn("Raven unavailable:", e.message);
    // Store only the cause code. The message can quote the provider.
    shadow = {
      status: "unavailable",
      reason: e.reason ?? "error",
      ...(Number.isInteger(e.status) && { httpStatus: e.status }),
    };
  }
  await index.reviewed(tape.id, shadow);
}
