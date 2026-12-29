import { inkling, spokenLine, maxTokens } from "./director.js";
import { chassis } from "./catalog.js";
import { chassisLabel, chassisOf, isCustom } from "./drives.js";
import { matchModes as modes } from "./arenas.js";

export const deepseek = "@cf/deepseek-ai/deepseek-v4.1-flash-1214";
export const colorTokens = 96;

// How the cast list describes a chassis. A custom one has no name of its own.
export function castName(bot) {
  const { size, drive } = chassisOf(bot) ?? {};
  const what = isCustom(bot)
    ? `${size} build, ${drive}`
    : (chassis[bot] ?? "courier");
  return `${chassisLabel(bot)} (${what})`;
}

// The whole prompt is assembled from server-owned data. Do not forward the
// room brief, map labels, player names, event message, notes, or chats.
export function cueCard(s, beat, previous) {
  return {
    event: beat.anchor,
    ...(beat.exact && { exact: true }),
    show: modes[s.mode],
    robots: Object.fromEntries(
      s.seats.map(({ id, bot }) => [id, castName(bot)]),
    ),
    previous,
  };
}

// A short cue for the anchor. Give the color host the roster and the
// precise setup Hal just delivered, including a local setup on failure.
function script(role, card, call) {
  const anchor = role === "anchor";
  const { event, show, robots, previous } = card;
  const last = previous ? `Previous joke: “${previous.Pip}”\n` : "";
  const persona = anchor
    ? "You are Hal Hertz, a veteran robot sports anchor. Give one crisp, serious play-by-play call for this absurd office sport. Keep the given facts and player codes. Only the spoken line, about ten words."
    : "You are Pip Sparks, a tiny robot and extreme sports commentator. Answer Hal with one short dry joke about the play he just called. No recap or invented scores. Only the punchline, about ten words.";
  const setup = anchor
    ? `${show}. ${last}Announce this now: ${event}`
    : `${show}. Robot cast: ${JSON.stringify(robots)}.\n${last}Hal just said “${call}”\nReply to Hal.`;
  return {
    messages: [
      { role: "system", content: persona },
      { role: "user", content: setup },
    ],
    max_completion_tokens: anchor ? maxTokens : colorTokens,
    // Inkling can use the entire allowance before speaking on "none".
    // Request a small explicit reasoning budget for its short anchor cues.
    reasoning_effort: anchor ? "minimal" : "none",
    temperature: anchor ? 0.8 : 0.95,
  };
}

function take(result, card, anchor) {
  const line = spokenLine(result)
    ?.replace(
      /^(?:Hal(?: Hertz)?|Pip(?: Sparks)?|announcer|commentator|anchor|color)\s*:\s*/i,
      "",
    )
    .trim();
  if (
    !line ||
    line.split(/\s+/).length > 22 ||
    /[\p{Cc}\p{Cf}*#]/u.test(line) ||
    Object.values(card.previous ?? {}).includes(line)
  )
    return;
  // Don't invent numbered seats, points or scores. Never discard the
  // identity of the courier whose play is being called.
  const sides =
    "AB" +
    Object.keys(card.robots)
      .map((id) => id[0])
      .join("");
  const ids = RegExp(`\\b(?:[${sides}]\\d+|Zone\\d+|\\d+)\\b`, "g");
  const known = new Set(card.event.match(ids));
  if (line.match(ids)?.some((id) => !known.has(id))) return;
  if (
    anchor &&
    [...known].some((id) => /^[A-L]/.test(id) && !line.includes(id))
  )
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
      const text = take(result, card, anchor);
      if (!text && result)
        console.warn(
          "Booth skipped line",
          role,
          result.choices?.[0]?.finish_reason ?? "no finish status",
          result.usage?.completion_tokens ?? 0,
          (result.choices?.[0]?.message?.content ?? result.response)?.length ??
            0,
        );
      return text;
    } catch {
      return undefined;
    }
  };
  const anchor = card.exact ? undefined : await record("anchor");
  const color = await record("color", anchor ?? card.event);
  return { anchor, color: color === anchor ? undefined : color };
}
