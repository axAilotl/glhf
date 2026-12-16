import { DurableObject } from "cloudflare:workers";
import { clef, direct, localPlan, situation } from "./director.js";
import { metered } from "./allowance.js";
import { playEvent } from "./run.js";

// Only this object can call the models. All rooms share its persistent meter.
export class PicketDirector extends DurableObject {
  #run(model, body) {
    return metered(this.ctx.storage.kv, model, body, (name, input) =>
      this.env.AI.run(name, input),
    );
  }
  async choose(moment) {
    if (!this.env.AI) return localPlan;
    return direct(moment, (model, body) => this.#run(model, body));
  }
  async escort(input) {
    return this.env.AI ? this.#run(clef, input) : null;
  }
}

export async function requestDirector(env, req, invoke) {
  try {
    const allowed = await env.DIRECTOR_LIMIT.limit({
      key: req.headers.get("CF-Connecting-IP") || "local",
    });
    if (allowed.success) return await invoke(env.DIRECTOR.getByName("glhf"));
  } catch (e) {
    console.warn("Picketer director unavailable", e.name);
  }
  return null;
}

export async function playRoomEvent(s, event, env, req) {
  let moment;
  // Validate the input before using budget. Capture facts at the patrol
  // boundary so an invalid action, swap, say or partial move never triggers AI.
  const normal = playEvent(s, event, (board) => {
    moment = situation(board, event.action);
  });
  if (!moment) return normal;
  event.director =
    (await requestDirector(env, req, (d) => d.choose(moment))) ?? localPlan;
  return playEvent(s, event);
}
