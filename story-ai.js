// One model pass over a match's top story, once, when the match ends. The
// facts reach the model as the desk's own lines with every name replaced by a
// token. Names go back in locally, and any line that adds a number or a token
// is dropped in favour of the local one.
import { colorTokens, deepseek } from "./broadcast-ai.js";
import { inkling, maxTokens } from "./director.js";
import { spokenBy } from "./parcel-ai.js";
import { nameTokens, storyLines, storyNames } from "./story-lines.js";

const tokens = Object.values(nameTokens);
const numberWords =
  /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|dozen|half|double|triple)\b/gi;

export function storyCueCard(story) {
  const { win, lose, who } = nameTokens;
  const { setup, call } = storyLines(
    { ...story, who: story.who && who },
    { win, lose: story.n.aboard == null ? lose : null },
  );
  return { kind: story.kind, facts: setup + " " + call };
}

export function checkStoryLine(line, facts, maxWords) {
  if (!line || line.split(/\s+/).length > maxWords) return undefined;
  const within = (pattern) => {
    const known = new Set(
      (facts.match(pattern) ?? []).map((w) => w.toLowerCase()),
    );
    return (line.match(pattern) ?? []).every((w) => known.has(w.toLowerCase()));
  };
  const caps = new RegExp(
    `\\b(?:${tokens.join("|")}|[AB][1-6]|Zone\\d)\\b`,
    "g",
  );
  return within(/\d+/g) && within(numberWords) && within(caps)
    ? line
    : undefined;
}

export async function scriptStory(card, run) {
  const ask = async (model, system, user, maxWords, budget, effort, heat) => {
    try {
      const result = await run(model, {
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        max_completion_tokens: budget,
        reasoning_effort: effort,
        temperature: heat,
      });
      return checkStoryLine(spokenBy(result), card.facts, maxWords);
    } catch {
      return undefined;
    }
  };
  const setup = await ask(
    inkling,
    `You are Hal Hertz, veteran anchor of a robot sports show. Say the story in one or two short spoken sentences, before the play is shown. Use only the given facts. Copy numbers as digits. Keep ${tokens.join(", ")} exactly as written; they are replaced with names later. Only the spoken line, at most 20 words.`,
    `Story type: ${card.kind}. Facts: ${card.facts}`,
    22,
    maxTokens,
    "minimal",
    0.8,
  );
  const reply = await ask(
    deepseek,
    "You are Pip Sparks, tiny hyped robot co-host. Answer Hal with one dry workplace joke about this exact story. State no numbers, scores or events. Only the spoken line, 6 to 14 words.",
    `Facts: ${card.facts}\nHal said: "${setup ?? card.facts}"`,
    16,
    colorTokens,
    "none",
    0.95,
  );
  return { setup, reply };
}

// What the index keeps: spoken lines with real names and the numbers they
// were written for.
export function storyScript(story, facts, written) {
  const names = { ...storyNames(story, facts), who: story.who };
  const swap = (line, source) =>
    line && {
      text: line.replace(
        new RegExp(`\\b(?:${tokens.join("|")})\\b`, "g"),
        (token) =>
          names[Object.keys(nameTokens).find((k) => nameTokens[k] === token)] ??
          token,
      ),
      source,
    };
  const setup = swap(written?.setup, "Inkling");
  const reply = swap(written?.reply, "DeepSeek");
  if (!setup && !reply) return null;
  return {
    key: story.key,
    n: story.n,
    lines: { ...(setup && { setup }), ...(reply && { reply }) },
  };
}
