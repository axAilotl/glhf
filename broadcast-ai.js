import { inkling, spokenLine, maxTokens } from "./director.js";
import { hostNames } from "./broadcast.js";
import { chassis } from "./catalog.js";
import { modes } from "./foundry/recipes.js";

export const deepseek = "@cf/deepseek-ai/deepseek-v4.1-flash-1214";
export const colorTokens = 96;

// The whole prompt is assembled from server-owned data. Do not forward the
// room brief, map labels, player names, event message, notes, or chats.
export function cueCard(s, beat, previous) {
  return {
    event: beat.anchor,
    show: modes[s.mode],
    round: beat.round,
    robots: Object.fromEntries(
      s.seats.map(({ id, bot }) => [id, bot + " (" + chassis[bot] + ")"]),
    ),
    previous,
  };
}

const format =
  "Only the spoken words, 6 to 13 words, one line. No speaker labels, stage directions, quotes, markup or emoji. Keep robot codes like A1 and Zone1 exact. No invented plays, motives, or statistics.";
function script(role, card, call) {
  const anchor = role === "anchor";
  const persona = anchor
    ? "You are Hal Hertz, veteran robot sports anchor. Treat a ridiculous office delivery tournament like the most prestigious final on earth. Call the current event accurately in crisp present tense. Leave your partner Pip an opening. If appropriate, deadpan a response to the previous joke. Keep the result and any named robot codes."
    : "You are Pip Sparks, a tiny robot with the swagger of an extreme sports commentator. Fire one dry, surprising punchline back at Hal. Twist a specific word or image in his call. You take office sports personally. Address Hal directly. No generic praise, recycled catchphrases or recap.";
  const { event, show, robots, previous, round } = card;
  return {
    messages: [
      { role: "system", content: persona + " " + format },
      {
        role: "user",
        content: JSON.stringify({
          show,
          robots,
          round,
          previous,
          currentEvent: event,
          ...(call && { [hostNames.anchor]: call }),
        }),
      },
    ],
    max_completion_tokens: anchor ? maxTokens : colorTokens,
    reasoning_effort: "none",
    ...(anchor && {
      chat_template_kwargs: { enable_thinking: false, clear_thinking: true },
    }),
    temperature: anchor ? 0.55 : 0.95,
  };
}

function take(result, card, anchor) {
  const line = spokenLine(result);
  if (
    !line ||
    line.split(/\s+/).length > 22 ||
    /[\p{Cc}\p{Cf}*#]|^(?:hal|pip|announcer|commentator|anchor|color)\b[^:]{0,14}:/iu.test(
      line,
    ) ||
    Object.values(card.previous ?? {}).includes(line)
  )
    return;
  // Don't invent numbered seats, points or scores. Never discard the
  // identity of the courier whose play is being called.
  const ids = /\b(?:[AB]\d+|Zone\d+|\d+)\b/g;
  const known = new Set(card.event.match(ids));
  if (line.match(ids)?.some((id) => !known.has(id))) return;
  if (anchor && [...known].some((id) => /^[AB]/.test(id) && !line.includes(id)))
    return;
  return line;
}

export async function announce(card, run) {
  const record = async (role, call) => {
    const anchor = role === "anchor";
    try {
      const result = await run(
        anchor ? inkling : deepseek,
        script(role, card, call),
      );
      return take(result, card, anchor);
    } catch {
      return undefined;
    }
  };
  const anchor = await record("anchor");
  const color = await record("color", anchor ?? card.event);
  return { anchor, color: color === anchor ? undefined : color };
}
