// Split only recognized family prefixes. Arbitrary registry paths, parameter
// sizes, dates, quantizations and release suffixes carry model identity.
const families = [
  ["GPT", /^(?:openai[- /_]+)?gpt(?:[- _]+|$)/i],
  ["Claude", /^(?:anthropic[- /_]+)?claude(?:[- _]+|$)/i],
  ["Gemini", /^(?:google[- /_]+)?gemini(?:[- _]+|$)/i],
  ["GLM", /^(?:z[.]?ai[- /_]+)?glm(?:[- _]+|$)/i],
  ["DeepSeek", /^deepseek(?:[- _]+|$)/i],
];
const runner = /(?:[-_ ]+bot)+$/i;
const alias =
  /^(opus|sonnet|haiku|fable|astra|sol|terra|luna|neon|carbon|hydrogen|flash|pro|mini)[ _-]+(\d+(?:\.\d+)*)(?=$|[ _-])/i;

export function normalizeName(family, version) {
  const full = [family, version].filter(Boolean).join(" ");
  for (const [name, prefix] of families) {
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
