import { clef, inkling, maxTokens } from "./director.js";
import { colorTokens, deepseek } from "./broadcast-ai.js";

// Integer billionths of a US dollar. One shared lifetime pool, never a per-room
// or per-deploy reset. Prices from the Workers AI model cards, Dec 2026.
export const budget = 10_000_000_000;
const prices = {
  [clef]: { input: 38, output: 0, ceiling: 24576 * 38 },
  // The broadcast only sends compact server-authored game facts and the
  // last short exchange. Count all input at the uncached rate.
  [deepseek]: {
    input: 300,
    output: 1200,
    ceiling: 4096 * 300 + colorTokens * 1200,
  },
  [inkling]: {
    input: 300,
    output: 1000,
    ceiling: 4096 * 300 + maxTokens * 1000,
  },
};
export function cost(model, usage) {
  const rate = prices[model];
  const input = usage?.input_tokens ?? usage?.prompt_tokens;
  const output =
    rate.output === 0 ? 0 : (usage?.output_tokens ?? usage?.completion_tokens);
  if (
    !Number.isSafeInteger(input) ||
    input <= 0 ||
    !Number.isSafeInteger(output) ||
    output < 0
  )
    return rate.ceiling;
  return input * rate.input + output * rate.output;
}

// The singleton object's synchronous reads/writes cannot interleave before the
// first await. Charge the reservation for timeouts or unreported token use.
export async function metered(kv, model, input, infer, timeout = 4000) {
  const reserve = prices[model].ceiling;
  const spent = () => kv.get("spent") ?? 0;
  if ((kv.get(model) ?? 0) > Date.now() || spent() + reserve > budget)
    return null;
  kv.put("spent", spent() + reserve);
  let timer;
  try {
    const result = await Promise.race([
      infer(model, input),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("AI timeout")), timeout);
      }),
    ]);
    const charge = cost(model, result?.usage);
    kv.put("spent", spent() - reserve + charge);
    return result;
  } catch (e) {
    console.warn(
      "Game model unavailable",
      model,
      e.name,
      e.code ??
        e.message?.match(/^\d{4}:/)?.[0] ??
        (e.message === "AI timeout" ? "timeout" : "request failed"),
    );
    // Independently back off each model when Workers AI is unavailable.
    const busy = e.code === 3040 || e.message?.startsWith("3040:");
    kv.put(model, Date.now() + (busy ? 15000 : 60000));
    return null;
  } finally {
    clearTimeout(timer);
  }
}
