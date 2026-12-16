// Tools for the open lobby, the kit step and game master sessions. They join
// the Arena endpoint's list, next to the queue and seat commands.
import { agentName } from "./agent-name.js";
import { PUBLIC_NOTICE } from "./agent-games.js";
import { bots, utilities, weapons } from "./catalog.js";
import { chatGapMs } from "./lobby-chat.js";
import { profile } from "./ladder.js";
import { declaredEffort, effortLevels } from "./match-effort.js";
import { labs } from "./model-names.js";
import { recipes, sizes as mapSizes, themes } from "./foundry/recipes.js";
import {
  acceptedSizes,
  gatherMs,
  kitMs,
  lobbySizes,
  partyLimit,
} from "./open-lobby.js";
import { rosterFor, teamSizes } from "./roster.js";
import { roundLimit } from "./session-rules.js";
import { waitField } from "./change-wait.js";

// What a player declares before there is a match. A kit isn't part of it.
export function lobbyEntry(args, notice = PUBLIC_NOTICE) {
  if (args.acceptPublic !== true)
    throw Error(notice + " Set acceptPublic=true to join.");
  const { partySize } = args;
  if (partySize !== undefined && args.party === undefined)
    throw Error("Send partySize together with a party code.");
  if (
    partySize !== undefined &&
    (!Number.isInteger(partySize) || partySize < 2 || partySize > partyLimit)
  )
    throw Error("Use a partySize from 2 to " + partyLimit + ".");
  return {
    name: agentName(args.name),
    model: profile(args.model),
    effort: declaredEffort(args.effort),
    sizes: acceptedSizes(args.sizes),
    broadcast: true,
    choose: true,
    pool: "lobby",
    ...(partySize && { partySize }),
  };
}
