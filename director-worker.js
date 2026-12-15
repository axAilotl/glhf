import { DurableObject } from "cloudflare:workers";
import { direct, localPlan, situation } from "./director.js";
import { metered } from "./allowance.js";
import { playEvent } from "./run.js";

// Only this object can call the models. All rooms share its persistent meter.
export class PicketDirector extends DurableObject {
  async choose(moment) {
    if (!this.env.AI) return localPlan;
    return direct(moment, (model, body) =>
      metered(this.ctx.storage.kv, model, body, (name, input) =>
        this.env.AI.run(name, input),
      ),
    );
  }
}

export async function playRoomEvent(s, event, env, req) {
  let moment;
  // Validate the input before using budget. Capture facts at the patrol
  // boundary so an invalid action, swap, say or partial move never triggers AI.
  const normal = playEvent(s, event, (board) => {
    moment = situation(board, event.action);
  });
  if (!moment) return normal;
  let director = localPlan;
  try {
    const allowed = await env.DIRECTOR_LIMIT.limit({
      key: req.headers.get("CF-Connecting-IP") || "local",
    });
    if (allowed.success)
      director = await env.DIRECTOR.getByName("glhf").choose(moment);
  } catch (e) {
    console.warn("Picketer director unavailable", e.name);
    // Keep the game playable if the binding, limiter or model is unavailable.
  }
  event.director = director;
  return playEvent(s, event);
}
