import { isSquad, squadResult } from "./modes/scenarios.js";
// One-shot AI desk scriptwriter for newly completed qualifying matches.
// Follows GLHF's strict prompt hygiene: only server-owned game facts, seat
// codes, chassis and numeric scores reach the models. Player and venue names
// are substituted locally after validation. Never runs on playback.
import { castName, deepseek, colorTokens } from "./broadcast-ai.js";
import { chassisLabel } from "./drives.js";
import { clipLabel } from "./highlight-picks.js";
import { inkling, maxTokens, spokenLine } from "./director.js";
import { matchModes as modes } from "./arenas.js";

export function segmentCueCard(segment, tape) {
  const seats = Object.values(tape.deltas[0].seats);
  const robots = Object.fromEntries(
    seats.map(({ id, bot }) => [id, castName(bot)]),
  );
  const keyEvent = tape.events[segment.clip.keySeq - 1];
  const disabled = keyEvent?.disabled ?? [];
  return {
    treatment: segment.treatment || "rapid-highlight",
    mode: modes[segment.mode] || segment.mode,
    format: segment.format,
    category: segment.category,
    round: segment.round,
    turns: segment.clip.turns || 1,
    hasComms: (segment.comms?.length ?? 0) > 0,
    commsChannels: [...new Set((segment.comms ?? []).map((c) => c.channel))],
    starSeat: segment.star?.seat || null,
    starBot: chassisLabel(segment.star?.bot) || null,
    starTeam: segment.star?.team || null,
    action: keyEvent?.action || "play",
    disabled,
    scoreBefore: `${segment.teams.A.scoreBefore}-${segment.teams.B.scoreBefore}`,
    scoreAfter: `${segment.teams.A.scoreAfter}-${segment.teams.B.scoreAfter}`,
    finalScore: isSquad(segment.mode)
      ? squadResult(segment.mode, segment.winner)
      : segment.mode === "escort"
        ? `${segment.aboard}/4 aboard`
        : `${segment.teams.A.final}-${segment.teams.B.final}`,
    winner: segment.winner,
    robots,
  };
}

function buildFactSheet(card) {
  const parts = [
    `${card.format} ${card.mode}, Round ${card.round} (${card.turns}-turn sequence).`,
    `Highlight: ${clipLabel(card)}.`,
  ];
  if (card.hasComms) {
    parts.push(
      `Includes live robot ${card.commsChannels.join("/")} radio chatter leading into the play.`,
    );
  }
  if (card.starSeat)
    parts.push(
      `Playmaker: ${card.starSeat} (${card.starBot}, Team ${card.starTeam}).`,
    );
  if (card.disabled.length)
    parts.push(`Knocked out: ${card.disabled.join(" and ")}.`);
  if (card.mode === "Last Bus") {
    parts.push(`Bus result: ${card.finalScore}.`);
  } else if (card.mode === modes.drill || card.mode === modes.overtime) {
    parts.push(`Squad outcome: ${card.finalScore}.`);
  } else {
    parts.push(
      `Score changed ${card.scoreBefore} to ${card.scoreAfter}. Final: ${card.finalScore}, winner: ${card.winner}.`,
    );
  }
  return parts.join(" ");
}

// A model's reply as one clean spoken line, without a speaker label.
export function spokenBy(result) {
  const line = spokenLine(result)
    ?.replace(
      /^(?:Hal(?: Hertz)?|Pip(?: Sparks)?|announcer|commentator|anchor|color)\s*:\s*/i,
      "",
    )
    .trim();
  return line && !/[\p{Cc}\p{Cf}*#]/u.test(line) ? line : undefined;
}

function validateLine(
  result,
  card,
  { requireStar = false, maxWords = 20 } = {},
) {
  const line = spokenBy(result);
  if (!line || line.split(/\s+/).length > maxWords) return undefined;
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
    /\b(A[1-6]|B[123]|Zone[123])\b/g,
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

  const isReplay = card.treatment === "instant-replay";
  const isMicUp = card.treatment === "mic-up";

  const intro = await callModel(
    inkling,
    [
      {
        role: "system",
        content: isMicUp
          ? "You are Hal Hertz, veteran robot sports anchor on Parcel Center. Give one crisp desk lead-in teasing a mic'd-up multi-turn play with live robot radio chatter. Keep exact seat codes and facts. Only the spoken line, 8 to 15 words."
          : "You are Hal Hertz, veteran robot sports anchor on Parcel Center (an ESPN-style highlight show for an absurd robot office sport). Give one crisp desk lead-in introducing this multi-turn highlight sequence. Keep exact seat codes and facts. Only the spoken line, 8 to 15 words.",
      },
      { role: "user", content: facts },
    ],
    maxTokens,
    "minimal",
    0.8,
    { requireStar: !!card.starSeat, maxWords: 20 },
  );

  // Only generate an Instant Replay breakdown line when this segment actually
  // earned a slow-motion replay. Otherwise generate a short deadpan studio
  // follow-up for Hal to trade banter with Pip!
  let replay;
  let halBanter;
  if (isReplay) {
    replay = await callModel(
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
  }

  const reaction = await callModel(
    deepseek,
    [
      {
        role: "system",
        content:
          "You are Pip Sparks, tiny hyped robot color commentator on Parcel Center. Answer Hal with one dry, funny workplace-robot punchline about the play. Do not invent scores or new stats. Only the spoken line, 7 to 15 words.",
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

  if (!isReplay && reaction) {
    halBanter = await callModel(
      inkling,
      [
        {
          role: "system",
          content:
            "You are Hal Hertz, serious veteran robot sports anchor. Give one ultra-short deadpan straight-man reply (2 to 7 words) to Pip's joke. No new numbers or seats. Only the spoken line.",
        },
        {
          role: "user",
          content: `${facts}\nPip just joked: "${reaction}"\nGive your brief deadpan reply.`,
        },
      ],
      maxTokens,
      "minimal",
      0.75,
      { maxWords: 9 },
    );
  }

  return {
    intro,
    replay: replay === intro ? undefined : replay,
    reaction: reaction === intro || reaction === replay ? undefined : reaction,
    halBanter:
      halBanter && halBanter !== intro && halBanter !== reaction
        ? halBanter
        : undefined,
  };
}

export function applySegmentScript(segment, tape, script) {
  if (!script) return segment;
  const lines = { ...segment.lines };
  const banter = (segment.lines.banter ?? [segment.lines.reaction]).map(
    (b) => ({
      ...b,
    }),
  );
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
    const pipLine = {
      host: "color",
      text: localizeLine(script.reaction, tape),
      source: "DeepSeek",
    };
    lines.reaction = pipLine;
    banter[0] = pipLine;
    aiScripted = true;
  }
  if (script.halBanter) {
    const halLine = {
      host: "anchor",
      text: localizeLine(script.halBanter, tape),
      source: "Inkling",
    };
    if (banter.length >= 2) {
      banter[1] = halLine;
    } else {
      banter.push(halLine);
    }
    aiScripted = true;
  }
  lines.banter = banter;
  return { ...segment, lines, aiScripted };
}
