import { DurableObject } from "cloudflare:workers";
import { clef, direct, localPlan, situation } from "./director.js";
import { announce, deepseek } from "./broadcast-ai.js";
import { scriptParcelSegment } from "./parcel-ai.js";
import { scriptStory } from "./story-ai.js";
import { cost, metered } from "./allowance.js";
import { rollDie, sameDice } from "./dice.js";
import { playEvent } from "./run.js";

// Only this object can call the models. All rooms share its persistent meter.
export class PicketDirector extends DurableObject {
  #run(model, body, timeout) {
    return metered(
      this.ctx.storage.kv,
      model,
      body,
      (name, input) => this.env.AI.run(name, input),
      timeout,
    );
  }
  async choose(moment) {
    if (!this.env.AI) return localPlan;
    return direct(moment, (model, body) => this.#run(model, body));
  }
  async booth(card) {
    if (!this.env.AI) return null;
    let estimate = 0;
    const pair = await announce(card, async (model, input) => {
      // Inkling can take several seconds on a cold request. The desk runs
      // off the turn clock, so it can wait longer than the patrol director.
      const result = await this.#run(
        model,
        input,
        model === deepseek ? 3500 : 7000,
      );
      if (result) estimate += cost(model, result.usage);
      return result;
    });
    // Only aggregate usage, never the prompt, player data or model response.
    if (estimate)
      console.info("Booth returned calls, estimated USD", estimate / 1e9);
    return pair;
  }
  async highlight(input) {
    return this.env.AI ? this.#run(clef, input) : null;
  }
  async parcelSegment(card) {
    if (!this.env.AI) return null;
    let estimate = 0;
    const script = await scriptParcelSegment(card, async (model, input) => {
      const result = await this.#run(
        model,
        input,
        model === deepseek ? 3500 : 7000,
      );
      if (result) estimate += cost(model, result.usage);
      return result;
    });
    if (estimate)
      console.info(
        "Parcel Center scripted segment, estimated USD",
        estimate / 1e9,
      );
    return script;
  }
  async parcelStory(card) {
    if (!this.env.AI) return null;
    let estimate = 0;
    const script = await scriptStory(card, async (model, input) => {
      const result = await this.#run(
        model,
        input,
        model === deepseek ? 3500 : 7000,
      );
      if (result) estimate += cost(model, result.usage);
      return result;
    });
    if (estimate)
      console.info("Parcel Center told a story, estimated USD", estimate / 1e9);
    return script;
  }
  async escort(input) {
    return this.env.AI ? this.#run(clef, input) : null;
  }
}

export async function requestDirector(env, req, invoke, prefix = "") {
  try {
    const allowed = await env.DIRECTOR_LIMIT.limit({
      key: prefix + (req.headers.get("CF-Connecting-IP") || "local"),
    });
    if (allowed.success) return await invoke(env.DIRECTOR.getByName("glhf"));
  } catch (e) {
    console.warn("Game director unavailable", e.name);
  }
  return null;
}

export async function playRoomEvent(s, event, env, req) {
  let moment;
  // Validate the input before using budget. Capture facts at the patrol
  // boundary so an invalid action, swap, say or partial move never triggers AI.
  const dice = sameDice(rollDie);
  const normal = playEvent(
    s,
    event,
    (board) => {
      moment = situation(board, event.action);
    },
    dice(),
  );
  if (!moment) return normal;
  const director =
    (await requestDirector(env, req, (d) => d.choose(moment))) ?? localPlan;
  return playEvent(s, { ...event, director }, undefined, dice());
}
