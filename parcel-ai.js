// One-shot AI desk scriptwriter for newly completed qualifying matches.
// Follows GLHF's strict prompt hygiene: only server-owned game facts, seat
// codes, chassis and numeric scores reach the models. Player and venue names
// are substituted locally after validation. Never runs on playback.
import { deepseek, colorTokens } from "./broadcast-ai.js";
import { chassis } from "./catalog.js";
import { inkling, maxTokens, spokenLine } from "./director.js";
import { modes } from "./foundry/recipes.js";

export function segmentCueCard(segment, tape) {
  const seats = Object.values(tape.deltas[0].seats);
  const robots = Object.fromEntries(
    seats.map(({ id, bot }) => [id, `${bot} (${chassis[bot] || "courier"})`]),
  );
  const keyEvent = tape.events[segment.clip.keySeq - 1];
  const disabled = keyEvent?.disabled ?? [];
  return {
    mode: modes[segment.mode] || segment.mode,
    format: segment.format,
    category: segment.category,
    round: segment.round,
    starSeat: segment.star?.seat || null,
    starBot: segment.star?.bot || null,
    starTeam: segment.star?.team || null,
    action: keyEvent?.action || "play",
    disabled,
    scoreBefore: `${segment.teams.A.scoreBefore}-${segment.teams.B.scoreBefore}`,
    scoreAfter: `${segment.teams.A.scoreAfter}-${segment.teams.B.scoreAfter}`,
    finalScore:
      segment.mode === "escort"
        ? `${segment.aboard}/4 aboard`
        : `${segment.teams.A.final}-${segment.teams.B.final}`,
    winner: segment.winner,
    robots,
  };
}

function buildFactSheet(card) {
  const parts = [
    `${card.format} ${card.mode}, Round ${card.round}.`,
    `Highlight: ${card.category}.`,
  ];
  if (card.starSeat)
    parts.push(
      `Playmaker: ${card.starSeat} (${card.starBot}, Team ${card.starTeam}).`,
    );
  if (card.disabled.length)
    parts.push(`Knocked out: ${card.disabled.join(" and ")}.`);
  if (card.mode === "Last Bus") {
    parts.push(`Bus result: ${card.finalScore}.`);
  } else {
    parts.push(
      `Score changed ${card.scoreBefore} to ${card.scoreAfter}. Final: ${card.finalScore}, winner: ${card.winner}.`,
    );
  }
  return parts.join(" ");
}

function validateLine(
  result,
  card,
  { requireStar = false, maxWords = 20 } = {},
) {
  const line = spokenLine(result)
    ?.replace(
      /^(?:Hal(?: Hertz)?|Pip(?: Sparks)?|announcer|commentator|anchor|color)\s*:\s*/i,
      "",
    )
    .trim();
  if (
    !line ||
    line.split(/\s+/).length > maxWords ||
    /[\p{Cc}\p{Cf}*#]/u.test(line)
  )
    return undefined;
  const knownText = buildFactSheet(card) + " " + JSON.stringify(card.robots);
  const ids = /\b(?:[AB]\d+|Zone\d+|\d+)\b/g;
  const known = new Set(knownText.match(ids));
  if (line.match(ids)?.some((id) => !known.has(id))) return undefined;
  if (requireStar && card.starSeat && !line.includes(card.starSeat))
    return undefined;
  return line;
}

function localizeLine(value, tape) {
  const seats = Object.values(tape.deltas[0].seats);
  const zones = tape.initial.board.zones ?? [];
  const labels = Object.fromEntries([
    ...seats.map((a) => [a.id, a.name]),
    ...zones.map((z, i) => ["Zone" + (i + 1), z.name]),
  ]);
  const text = value.replace(
    /\b([AB][123]|Zone[123])\b/g,
    (key) => labels[key] ?? key,
  );
  return text.length <= 150 && !/[\p{Cc}\p{Cf}]/u.test(text) ? text : value;
}

export async function scriptParcelSegment(card, run) {
  const facts = buildFactSheet(card);
  const callModel = async (model, messages, maxComp, effort, temp, opts) => {
    try {
      const res = await run(model, {
        messages,
        max_completion_tokens: maxComp,
        reasoning_effort: effort,
        temperature: temp,
      });
      return validateLine(res, card, opts);
    } catch {
      return undefined;
    }
  };

  const intro = await callModel(
    inkling,
    [
      {
        role: "system",
        content:
          "You are Hal Hertz, veteran robot sports anchor on Parcel Center (an ESPN-style highlight show for an absurd robot office sport). Give one crisp desk lead-in introducing this highlight clip. Keep exact seat codes and facts. Only the spoken line, 8 to 15 words.",
      },
      { role: "user", content: facts },
    ],
    maxTokens,
    "minimal",
    0.8,
    { requireStar: !!card.starSeat, maxWords: 20 },
  );

  const replay = await callModel(
    inkling,
    [
      {
        role: "system",
        content:
          "You are Hal Hertz on Parcel Center breaking down a slow-motion instant replay. Give one vivid, serious play-by-play analysis line using only the given facts and seat codes. Only the spoken line, 8 to 15 words.",
      },
      {
        role: "user",
        content: `${facts}\n${intro ? `You already said: "${intro}"\n` : ""}Give the instant replay breakdown line.`,
      },
    ],
    maxTokens,
    "minimal",
    0.85,
    { maxWords: 20 },
  );

  const reaction = await callModel(
    deepseek,
    [
      {
        role: "system",
        content:
          "You are Pip Sparks, tiny hyped robot color commentator on Parcel Center. Answer Hal's replay breakdown with one dry, funny workplace-robot punchline. Do not invent scores or new stats. Only the spoken line, 7 to 15 words.",
      },
      {
        role: "user",
        content: `${facts}\nCast: ${JSON.stringify(card.robots)}\nHal just said: "${replay ?? intro ?? facts}"\nDeliver your studio punchline to Hal.`,
      },
    ],
    colorTokens,
    "none",
    0.95,
    { maxWords: 18 },
  );

  return {
    intro,
    replay: replay === intro ? undefined : replay,
    reaction: reaction === intro || reaction === replay ? undefined : reaction,
  };
}

export function applySegmentScript(segment, tape, script) {
  if (!script) return segment;
  const lines = { ...segment.lines };
  let aiScripted = !!segment.aiScripted;
  if (script.intro) {
    lines.intro = {
      host: "anchor",
      text: localizeLine(script.intro, tape),
      source: "Inkling",
    };
    aiScripted = true;
  }
  if (script.replay) {
    lines.replay = {
      host: "anchor",
      text: localizeLine(script.replay, tape),
      source: "Inkling",
    };
    aiScripted = true;
  }
  if (script.reaction) {
    lines.reaction = {
      host: "color",
      text: localizeLine(script.reaction, tape),
      source: "DeepSeek",
    };
    aiScripted = true;
  }
  return { ...segment, lines, aiScripted };
}
