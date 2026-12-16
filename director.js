import { chassis } from "./catalog.js";

// Build a signal from the pieces' own observations, before any of them move.
// Neither model receives player text, credentials or the robot's hidden position.
export function situation(s, action) {
  if (!s.liveAI || s.patrolVersion !== 2 || !s.patrol.length) return null;
  const confused = action === "ask" || s.spent?.includes("ask");
  const urgent = confused || s.impact || s.roundAlarm || s.seenThisRound;
  const elapsed = s.turn - (s.lastOrder?.round ?? -10);
  if (!confused && elapsed < (urgent ? 2 : 4)) return null;
  const active = s.patrol.flatMap((unit, i) =>
    unit.stun
      ? []
      : [
          {
            id: unit.id,
            tier: unit.tier,
            tile: s.visitors[i],
            clue: unit.memory?.target,
          },
        ],
  );
  if (!active.length && !confused) return null;
  const speaker = confused
    ? s.patrol.find((u) => u.stun === 2)
    : s.patrol.find((u) => !u.stun && u.memory);
  const incident = confused
    ? "The robot asked you a confusing question. Try to answer it and forget why you were stopping it"
    : s.impact
      ? "The robot bounced off a picket sign"
      : s.roundAlarm
        ? "The alarm just rang"
        : s.seenThisRound
          ? "Someone spotted the robot"
          : s.lastSpoke === s.tick - 1
            ? "The robot just spoke over the radio"
            : !s.parcel
              ? "The robot collected the parcel"
              : "The robot just clocked in for its delivery shift";
  const report = {
    stage: s.theme,
    floors: s.floors,
    robot: s.bot,
    round: s.turn,
    incident,
    parcel: s.parcel ?? "on board",
    dock: s.dock,
    lastSeen:
      s.alert || s.roundAlarm || s.seenThisRound ? s.lastSeen : undefined,
    squad: active,
    hazards: s.fires?.map((f) => f.at),
    countdown: s.marks?.map((m) => m.at),
    previous: s.lastOrder?.order,
  };
  return {
    report,
    agentName: s.agentName, // Used locally after inference, outside both model inputs.
    speaker: speaker?.id ?? active[0]?.id ?? s.patrol[0].id,
    talk: confused || !!s.impact || s.turn - (s.lastVoiceRound ?? -10) >= 6,
  };
}

export const clef = "@cf/cloudflare/clef-flash";
export const inkling = "@cf/thinkingmachines/inkling-2-small";
// The provider counts internal tokens toward the completion limit even at
// its lowest effort setting. Keep only the short spoken message.
export const maxTokens = 768;
export const orderLabels = {
  normal: "Patrol",
  sweep: "Search last sighting",
  cutoff: "Intercept parcel",
  guard: "Guard dock",
};

export function orderInput(report) {
  const criteria = {
    normal:
      "Keep varied patrol routes and existing searches. Best when the courier is unlocated and coverage is good.",
    guard:
      "Cover the green delivery dock, especially once the parcel is carried.",
  };
  if (Array.isArray(report.parcel))
    criteria.cutoff = "Move toward the uncollected parcel to block the pickup.";
  if (report.lastSeen)
    criteria.sweep =
      "Investigate a fresh sighting to surround the robot and bump it off course.";
  return {
    model: "clef-flash",
    state: report,
    questions: {
      order: {
        type: "choice",
        instructions:
          "In this fictional turn-based board game, pick a team order to stop the robot from delivering. Bumps cost a robot HP. Each picketer can move one tile and bump an adjacent courier that phase. Units with clues investigate independently. Use only recent sightings. Avoid leaving other routes open.",
        criteria,
      },
    },
  };
}

const venues = {
  warehouse: "parcel warehouse",
  diner: "drive-through burger joint",
  server: "data center",
  desert: "desert trading post",
  office: "corporate cube farm",
  city: "city skywalk",
};
const bits = [
  "overworked union rep",
  "self-important shift supervisor",
  "conspiracy theorist obsessed with packing tape",
  "rookie on their first day",
  "fed-up forklift clerk",
  "dramatic sports commentator",
];
export function voiceInput({ report, speaker, agentName }) {
  const persona = bits[(report.round + speaker) % bits.length];
  return {
    messages: [
      {
        role: "system",
        content:
          "One funny in-character picket line for a cartoon robot delivery game. 4–12 words. Punchy, specific, absurd workplace humor. No narration, stage directions, labels, threats, emoji or hashtags. Return just the spoken line.",
      },
      {
        role: "user",
        content: `You are a ${persona} on strike at a ${venues[report.stage]}. ${agentName ? "Courier" : report.robot} is the ${chassis[report.robot].toLowerCase()}. ${report.incident}. Improvise a joke about it.${agentName ? " Address Courier by name." : ""}`,
      },
    ],
    max_completion_tokens: maxTokens,
    reasoning_effort: "none",
    chat_template_kwargs: { enable_thinking: false, clear_thinking: true },
    temperature: 0.95,
  };
}

export function spokenLine(result) {
  const choice = result?.choices?.[0];
  if (choice?.finish_reason === "length") return;
  const raw = choice?.message?.content ?? result?.response;
  if (typeof raw !== "string") return;
  const line = raw
    .trim()
    .replace(/^(?:"([^"]*)"|“([^“”]*)”)$/u, "$1$2")
    .trim();
  if (
    !line ||
    line.length > 110 ||
    /[<>\[\]{}\n]|https?:|www\./i.test(line) ||
    !/[A-Za-z]/.test(line)
  )
    return;
  return line;
}

export const localPlan = { order: "normal", fallback: true };
export async function direct(moment, run) {
  const input = orderInput(moment.report);
  const [plan, voice] = await Promise.allSettled([
    run(clef, input),
    moment.talk ? run(inkling, voiceInput(moment)) : null,
  ]);
  const choice = plan.value?.answers?.order?.choice;
  const order = Object.hasOwn(input.questions.order.criteria, choice)
    ? { order: choice }
    : { ...localPlan };
  if (moment.talk) {
    let line = spokenLine(voice.value);
    if (line && moment.agentName) {
      line = /\bcourier\b/i.test(line)
        ? line.replace(/\bcourier\b/gi, moment.agentName)
        : moment.agentName + "! " + line;
      if (line.length > 160) line = undefined;
    }
    if (line) Object.assign(order, { line, speaker: moment.speaker });
    else order.voiceFallback = true;
  }
  return order;
}
