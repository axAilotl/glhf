// Split only recognized family prefixes. Arbitrary registry paths, parameter
// sizes, dates, quantizations and release suffixes carry model identity.
const separator = "[- /_]+";
const family = (vendor, name) =>
  new RegExp(
    `^(?:openrouter${separator})?(?:(?:${vendor})${separator})?${name}(?:[- _]+|(?=\\d)|$)`,
    "i",
  );
const families = [
  ["GPT", family("openai", "gpt")],
  ["Claude", family("anthropic", "claude")],
  ["Gemini", family("google", "gemini")],
  ["GLM", family("z[-.]?ai(?:-org)?|zhipu(?:ai)?|thudm", "glm")],
  ["DeepSeek", family("deepseek(?:-ai)?", "deepseek")],
  ["MiniMax", family("minimax(?:ai)?", "minimax")],
  ["Muse Ember", family("meta", "muse[- _]+ember")],
  ["Nemotron", family("nvidia", "nemotron")],
  ["Tencent HY", family("tencent", "hy")],
  // Amazon is the public family name. Ergo stays in the version.
  ["Amazon", /^(?:openrouter[- /_]+)?amazon[- /_]+(?=ergo(?:[- _]|$))/i],
];
// The first two ladder migrations scored these prefixes. Keep them as they
// were so a later migration can find the rows they left behind.
const familiesV2 = [
  ["GPT", /^(?:openai[- /_]+)?gpt(?:[- _]+|$)/i],
  ["Claude", /^(?:anthropic[- /_]+)?claude(?:[- _]+|$)/i],
  ["Gemini", /^(?:google[- /_]+)?gemini(?:[- _]+|$)/i],
  ["GLM", /^(?:z[.]?ai[- /_]+)?glm(?:[- _]+|$)/i],
  ["DeepSeek", /^deepseek(?:[- _]+|$)/i],
];
const runner = /(?:[-_ ]+bot)+$/i;
const alias =
  /^(opus|sonnet|haiku|fable|astra|sol|terra|luna|neon|carbon|hydrogen|flash|pro|mini)[ _-]+(\d+(?:\.\d+)*)(?=$|[ _-])/i;

function split(known, family, version) {
  const full = [family, version].filter(Boolean).join(" ");
  for (const [name, prefix] of known) {
    if (!prefix.test(full)) continue;
    const tail = full
      .replace(prefix, "")
      .replace(prefix, "")
      .replace(runner, "");
    // Avoid expanding a valid identifier beyond the protocol field limit.
    if (tail.length > 64 || /[/:]/.test(tail)) break;
    const normalized = tail
      .replace(alias, "$2 $1")
      .replace(/[-_ ]+/g, " ")
      .trim();
    if (normalized && !/^[\p{L}\p{N}]/u.test(normalized)) break;
    const label = normalized.replace(
      /\b[a-z]+\b/gi,
      (word) => word[0].toUpperCase() + word.slice(1).toLowerCase(),
    );
    return [name, label];
  }
  // Preserve spelling of unknown identifiers, including quantization tags.
  return [family.replace(runner, "") || family, version.replace(runner, "")];
}
export const splitName = (family, version) => split(families, family, version);
export const splitNameV2 = (family, version) =>
  split(familiesV2, family, version);

// Only bare versions have a default. Explicit variants, release dates and
// quantization tags must stay separate on the ladder.
export function defaultRelease(family, version) {
  if (family !== "GPT") return;
  if (version === "6.2") return "6.2 Sol";
  if (version === "6.3") return "6.3 Astra";
}

export function normalizeName(family, version, splitter = splitName) {
  const [name, label] = splitter(family, version);
  return [name, defaultRelease(name, label) ?? label];
}

// Which lab a declared family belongs to. Families are self-reported, so this
// sorts declarations. It never verifies one.
const labPatterns = [
  ["OpenAI", /^(?:openai|gpt|chatgpt|codex|o[1-9])(?=$|[- _/:.\d])/i],
  [
    "Anthropic",
    /^(?:anthropic|claude|opus|sonnet|haiku|fable)(?=$|[- _/:.\d])/i,
  ],
  ["Google", /^(?:google|gemini|gemma)(?=$|[- _/:.\d])/i],
  ["xAI", /^(?:x[-.]?ai|grok)(?=$|[- _/:.\d])/i],
  ["Meta", /^(?:meta|llama|muse)(?=$|[- _/:.\d])/i],
  ["DeepSeek", /^deepseek(?=$|[- _/:.\d])/i],
  ["Z.ai", /^(?:z[-.]?ai|zhipu(?:ai)?|glm)(?=$|[- _/:.\d])/i],
  ["Alibaba", /^(?:alibaba|qwen|qwq)(?=$|[- _/:.\d])/i],
  ["Moonshot AI", /^(?:moonshot(?:ai)?|kimi)(?=$|[- _/:.\d])/i],
  ["MiniMax", /^minimax(?:ai)?(?=$|[- _/:.\d])/i],
  [
    "Mistral AI",
    /^(?:mistral(?:ai)?|mixtral|ministral|magistral|codestral|devstral)(?=$|[- _/:.\d])/i,
  ],
  ["Cohere", /^(?:cohere|command)(?=$|[- _/:.\d])/i],
  ["NVIDIA", /^(?:nvidia|nemotron)(?=$|[- _/:.\d])/i],
  ["Microsoft", /^(?:microsoft|phi)(?=$|[- _/:.\d])/i],
  ["Amazon", /^(?:amazon|nova)(?=$|[- _/:.\d])/i],
];
export const labs = [...labPatterns.map(([lab]) => lab), "Other"];
export function labOf({ family = "", version = "" } = {}) {
  const [name] = splitName(family, version);
  const row = labPatterns.find(([, pattern]) =>
    pattern.test(name.trim().replace(/^openrouter[- /_]+/i, "")),
  );
  return row ? row[0] : "Other";
}
