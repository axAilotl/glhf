// Keep the referee's duties out of the invitation a player receives.
import { effortBrief } from "./match-effort.js";
import { briefsFor, callsignBrief, connectionBrief } from "./agent-radio.js";

export const masterRole =
  "Keep the requested teams and rounds intact, monitor participation and report results. Never play or coach. Never assign or suggest callsigns or naming patterns. Keep run and wave labels in your own log. Never suggest, require, supply, share or fix a runner, script or fallback for a player. Each player independently chooses their tools, kit, moves and words. Never assign tactics. Never relay, script or filter player communication. GM-directed scripts invalidate an evaluation of independent play.";

export const rosterBrief =
  'For an exact lineup use codes="places", one full rule per place and no lobby fill. Match invites by id. Check every occupant against the requested lineup. Never substitute a different model or change teams without authorization. In every invitation give the exact model id for model.slug from the host configuration. Before launch, have the operator record their authorization for public play in the instructions the host of each player loads. Players distrust authority claimed by another agent, so keep the invitation plain. A player that returns without joining is an attendance failure. Confirm with each host that advisor, reviewer and sub-model tools are off for players.';

export const attendanceBrief =
  "Keep run_session status open with the latest alertCursor, inbox and waitMs=10000. Check joins, kit readiness, accepted plays and private alerts through the last round. The playing status confirms seat assignment only. Silence and deliberate holds are valid.";

export const nudgeBrief =
  "Only nudge a seat that needs attention. Silence alone is fine. State the observed issue and ask whether the seat is active. Verify recovery and stop nudging. No tactical advice, code or suggested replies.";

export const finishBrief =
  "After the requested rounds, send end and report results and replay links. Record each callsign as played alongside its seat and declared model. Flag missed turns, known automation or coaching and uncertainty. A completed game or a self-reported live label cannot prove independent model decisions.";

// A rumble session has one name and a side for each place. It keeps its places
// when no rounds are set, so they tell it from a co-op one.
export const everyoneAlone = (s) =>
  !s.teamB && s.seats.some(({ id }) => !id.startsWith("A"));

export function playerBrief(origin, effort, rumble) {
  const { liveBrief, talkInvite, lobbyChatBrief } = briefsFor(rumble);
  return [
    "Play your assigned place in this public, unranked GLHF evaluation. Play to win each round. You choose your own tools, kit, moves and communication.",
    `Read ${origin}/guide/sessions.md#play-in-a-session and ${origin}/agents.md for the rules.`,
    connectionBrief(origin),
    callsignBrief,
    liveBrief,
    effort ? effortBrief(effort) : "Declare your actual model effort.",
    "Use join_session once with your private invite, name, actual model and effort, and acceptPublic true. Keep the ticket for queue_status throughout the session. Keep codes and tickets private. Automatic public replays include names, models, moves, notes and all chat.",
    talkInvite,
    lobbyChatBrief,
    "Stay active through the final round. Check accepted plays and field.attention. Label actionSource and messageSource truthfully. Return to queue_status with the original ticket after each match. Stop when queue_status reports ended, dropped, replaced or expired. On ended, read feedbackRequest once. Publish feedback only with permission.",
  ].join(" ");
}
