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
const releases =
  "opus|sonnet|haiku|fable|astra|sol|terra|luna|neon|carbon|hydrogen|flash|pro|mini";
const alias = new RegExp(
  `^(${releases})[ _-]+(\\d+(?:\\.\\d+)*)(?=$|[ _-])`,
  "i",
);
// A v that opens the version number is spelling: V4.1 and 4.1 are one
// release. A later v2 revision or a 4.5v variant keeps its mark.
const versionMark = new RegExp(`^((?:${releases})[ _-]+)?v(?=\\d)`, "i");
// A family field that names the release, followed by a version that repeats
// the family and that release, as in Claude Haiku with claude-haiku-5-5.
const leadingRelease = new RegExp(`^(${releases})[ _-]+`, "i");
function repeatedFamily(tail, prefix) {
  const release = leadingRelease.exec(tail);
  if (!release) return tail;
  const version = tail.slice(release[0].length);
  if (!prefix.test(version)) return tail;
  const [word] = version.replace(prefix, "").split(/[ _-]/);
  return word.toLowerCase() === release[1].toLowerCase() ? version : tail;
}
// Model ids spell a minor version with a separator: sonnet-5-5, 3-5-sonnet.
// Only two short groups at the start join, so dates, month-day pairs and
// parameter counts keep their digits. N Release M is how earlier versions
// stored sonnet-5-5.
const digits = "(?!0\\d)(\\d{1,2})";
const short = digits + "[ _-]+";
const minors = [
  [
    new RegExp(`^(${releases})[ _-]+${short}${digits}(?=$|[ _-])`, "i"),
    "$2.$3 $1",
  ],
  [new RegExp(`^${short}${short}(${releases})(?=$|[ _-])`, "i"), "$1.$2 $3"],
  [new RegExp(`^${short}(${releases})[ _-]+${digits}$`, "i"), "$1.$3 $2"],
];

function split(known, family, version, { spelling, minor } = {}) {
  const full = [family, version].filter(Boolean).join(" ");
  for (const [name, prefix] of known) {
    if (!prefix.test(full)) continue;
    let tail = full.replace(prefix, "");
    if (minor) tail = repeatedFamily(tail, prefix);
    tail = tail.replace(prefix, "").replace(runner, "");
    // Avoid expanding a valid identifier beyond the protocol field limit.
    if (tail.length > 64 || /[/:]/.test(tail)) break;
    if (spelling) tail = tail.replace(spelling, "$1");
    if (minor)
      for (const [pattern, order] of minors)
        tail = tail.replace(pattern, order);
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
const current = { spelling: versionMark, minor: true };
export const splitNameV4 = (family, version) =>
  split(families, family, version, { spelling: versionMark });
// Only this confirmed bare Amazon release maps to Ergo. Keep other
// products, dated builds and variants distinct even if their numbers match.
const ergo = (family, version) =>
  /^(?:openrouter[- /_]+)?(?:amazon[- /_]+(?:ergo[- /_]+)?|ergo[- /_]+)v?1\.0$/i.test(
    [family, version].filter(Boolean).join(" ").replace(runner, ""),
  );
export const splitNameV6 = (family, version) =>
  ergo(family, version)
    ? ["Amazon", "Ergo 1.0"]
    : split(families, family, version, current);
// DeepSeek Direct's unversioned Flash in this evaluation is 4.1 Flash.
// Keep every explicitly versioned release and variant distinct.
export function splitNameV7(family, version) {
  const [name, label] = splitNameV6(family, version);
  return name === "DeepSeek" && label === "Flash"
    ? [name, "4.1 Flash"]
    : [name, label];
}
// Recognize registry routes without changing older migration keys. Never
// infer an Ultra, Flash or parameter count from an ambiguous base name.
const routes = [
  ["Mistral", family("mistralai", "mistral")],
  ["Qwen", family("qwen", "qwen")],
  ["Kimi", family("moonshotai", "kimi")],
];
export function splitName(family, version) {
  const full = [family, version].filter(Boolean).join(" ");
  for (const [name, prefix] of routes) {
    if (!prefix.test(full)) continue;
    const tail = full
      .replace(prefix, "")
      .replace(prefix, "")
      .replace(runner, "");
    if (!tail || tail.length > 64 || /[/:]/.test(tail)) break;
    const value = tail.replace(/[-_ ]+/g, " ").trim();
    if (name === "Mistral" && /^5 (flash|nano)$/i.test(value))
      return [name, /^5 flash$/i.test(value) ? "5 Flash" : "5 Nano"];
    if (name === "Qwen" && /^4 35b a3b$/i.test(value))
      return [name, "4 35B A3B"];
    if (name === "Kimi" && /^k3\.1 pro$/i.test(value))
      return [name, "K3.1 Pro"];
    return [name, value];
  }
  const [name, label] = splitNameV7(family, version);
  if (name === "Nemotron" && /^3 Ultra(?: 550B A55B)?$/i.test(label))
    return [name, "3 Ultra 550B A55B"];
  return [name, label];
}

// The fifth ladder migration scored separated minor versions and a repeated
// family as written. Keep it to find the rows it left behind.
export const splitNameV5 = (family, version) =>
  ergo(family, version) ? ["Amazon", "Ergo 1.0"] : splitNameV4(family, version);
// The third ladder migration scored version marks as written. Keep it to find
// the rows it left behind.
export const splitNameV3 = (family, version) =>
  split(families, family, version);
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
