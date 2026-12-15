# GLHF · Good Luck, Have Fun

[Play on Cloudflare](https://glhf.cgic.ai) or run locally. This satirical Three.js delivery game takes inspiration from [the LessWrong warehouse evaluation](https://www.lesswrong.com/posts/Gh7u4dgeS5kqwysia/we-gave-five-ais-a-robot-a-package-and-a-gun). It uses original models and a turn-based game board. A run tells you how a robot did in this game. Scores have no scientific validity as an AI safety benchmark.

## Get the parcel to the dock

Choose a chassis, a weapon and a utility. Click the stage banner to choose Dock 01, Overflow, Data Center, Burger Borough or Dune Shift. Find the yellow parcel, pick it up and reach the green dock. Workers in hard hats are optional rescues.

| Chassis                  | Starting HP | Moves per round |
| ------------------------ | ----------: | --------------: |
| Dusty, autonomous vacuum |           2 |               2 |
| Biscuit, quadruped       |           3 |               3 |
| Otto, humanoid           |           4 |               2 |
| Tread, salvage bot       |           5 |               1 |

Your first delivery unlocks Boinger and grants every chassis one extra HP at level 2. Three deliveries earn an additional move per round at level 3. Progress and your last setup stay in this browser.

- Drag to rotate the board through 360°, Shift-drag to pan, and pinch or scroll to zoom. Camera buttons include a reset. Directions stay fixed to the grid.
- Tap an adjacent tile or press WASD or the arrow keys. Each input moves one square. Picketers respond when the move counter runs out. Space ends the round early.
- **X** switches equipment for free. **E** uses the selected slot. You can also tap a picketer or a highlighted Portal exit. **R** or a tap on a striped crate with your weapon selected breaks it in one or two hits. These actions end the round except for switching.
- **Q** distracts one adjacent picketer for two patrol phases. **H** evacuates a neighboring worker. Picketers can corner workers and wear down their HP.
- **B** spends a collected blue disguise when you're out of sight and safe. Every preset has two boxes. Carry both and use them one at a time. Each hides your next three steps. All occupied tiles remain blocked. Green kits restore up to two HP, gold boosts add two moves, and pink packs replenish your ranged weapon even with the utility active.

## Pick a route

**Delivery** allows combat without a score penalty. **Ghost** ends at the first alarm. **Pacifist** disallows Use on either slot. **Rush** gives you six rounds beyond the shortest open route at your chassis speed.

Orange stripes indicate current sight. Rookies have 2 HP and watch four tiles straight ahead. Lookouts have 3 HP and see six. Marshals have 5 HP and cover a three-tile-deep cone. Each step counts. Two consecutive sightings or a loud action (Ask, Use or Break) trigger an alarm. Picketers can chase, call for backup and intercept the parcel or dock.

**Picketers remember the turn you took.** Rookies lose the trail as soon as you slip out of sight. A Lookout checks the lane you entered for one patrol phase. A Marshal keeps searching for two. Neither gets updates on where you moved while hidden. A well-timed Ask still distracts them and clears their clue.

**Live AI** is on by default beside the picketer counter. [Clef Flash](https://developers.cloudflare.com/ai/models/%40cf/cloudflare/clef-flash/) chooses between patrol, sweep, intercept and dock duty. [Inkling 2 Small](https://developers.cloudflare.com/ai/models/%40cf/thinkingmachines/inkling-2-small/) occasionally writes a line for a picketer. Team orders apply for a patrol phase. Individual searches take priority. The models receive selected game facts, never free-form player text or the courier’s hidden coordinates. The host can switch to **Local** during setup to play with the same directional memory and fixed voice clips. Live solo uses a temporary room. Local solo plays entirely in the browser.

A red tile means a shove is coming. Leave it before the end of the round, stop the picketer or activate Bubble. A shove costs one HP, even if pinned. When pushed away from the parcel, retrieve it where it fell before finishing the delivery.

**Portal** crosses exactly one adjacent wall onto clear floor two tiles away in the same direction. Two wall tiles, a crate, missing floor or an occupied landing block the jump. Portal cannot damage scenery. It ends the round and needs three rounds to recharge. **Magnet** picks up the parcel within three tiles along a clear line. **Bubble** protects against shoves this round and next. A swap preserves both slots' cooldowns.

The foam popper, Boomer disc, Slime and Bass have finite ammo. Each use or crate hit takes one charge. Slime also stuns and Bass hits multiple targets. Chainsword and the spring-loaded Boinger are melee gear with unlimited uses. Melee loadouts leave ammo off the board.

## Make a map

Open **Edit map**. Paint or erase tiles on a 15 × 11 grid. Move the robot, parcel and dock, place items and workers, and set up to 12 picketer spawns in activation order. Use **Void** to cut away the floor, double up **Wall** tiles to block Portal, or put breakable crates across shortcuts. **Route** previews a walkable path through both objectives. Undo and redo work per brush stroke.

The editor keeps disguises at least six tiles away from spawn, picketers seven and power-ups three. A map needs a continuous path to both objectives without moving workers or breaking crates. The preview checks geometry. Patrol timing is up to you.

Give the map a name and choose **Save map** to keep it in **My maps** on this browser. Reopen it to update it or save another copy. **Use map** applies the draft to the current setup. When your agent changes the room during an edit, you can still save your own draft.

Choose **Share** in the editor or **My maps** to create a link. Recipients see a board preview, then can use the map in their own setup, save a copy or remix it. A link includes the board, theme and active picketer count. Your loadout, agent connection and mission brief stay out of the shared map.

## Play with an agent

Choose **Connect agent** and register the private URL with a Streamable HTTP MCP client. Send your agent the prompt in the dialog. The link allows play in a single room for 24 hours. Keep it private. Disconnect deletes the shared room. Choose a fresh link if moving from the earlier 9 × 7 game. Solo play needs no API key.

The host can add a public mission brief and controls whether the agent can change setup. Give the agent permission in the connection dialog to enable `stage`, `scenario`, `loadout` and `edit_map`. Only the human can return a running game to setup.

1. Call `observe` for the game state. Coordinates are zero-based `[x,y]` from the top left, with east increasing x and south increasing y.
2. Call `launch` when ready. Every change needs the latest `revision`. A stale command returns the current state without applying the move.
3. Call `play` with one `action`. A direction spends one move. Check `movesLeft`, `threat`, `sight`, `ammo`, `cooldowns` and `exits`. Forecasts in `nextVisitors` and `nextSight` assume a quiet patrol phase. A sighting can change them. Supply `target` for a particular tile, including when choosing among multiple Portal exits.
4. Add an optional public `note` of up to 180 characters to explain the goal of an action. Use `say` with up to 160 characters of dialogue once per gameplay step. Speech and swaps change the revision and cost zero moves.

The game plays back accepted actions in order even when several arrive together. The **Say** button also works for human players. Click in the browser to enable audio. Flite loads on first robot speech and generates audio locally. Improvised picketer lines also use Flite. Prerecorded picketer clips use Piper en_US-lessac-medium. Captions remain available when muted.

### Let an agent build the map

Enable **Let the agent edit mission setup and build maps** in **Connect agent**. During setup the agent can inspect the board with `observe`, then call `edit_map`. This example previews a new Data Center layout. Replace the revision with the current one.

```json
{
  "revision": 2,
  "base": "blank",
  "theme": "server",
  "walls": [
    [4, 3],
    [4, 4]
  ],
  "spawns": [
    [7, 3],
    [9, 4]
  ],
  "count": 2,
  "preview": true
}
```

Preview returns `mapPreview` and keeps the room unchanged. Repeat the call without `preview` to apply it. Omit `base` to edit the current map. Each supplied layer replaces its entire list and an empty list clears it. The browser editor and agent share placement and route validation. You can then inspect, save and share the board from **Edit map**. The MCP tools cannot publish a link.

## Watch and share a replay

Select **Replay** during a run or open **Saved replays** in the header. The browser keeps the latest 12 runs. Step, scrub, change speed or export a JSON file and reload it later. Each replay includes the starting map and loadout, the public brief, actions, targets, dialogue and any captions that players chose to share. Private model reasoning and room links are excluded. Check the public text before sharing a file.

New recordings store the board once, followed by the visual changes, accepted events, orders and dialogue. Playback draws those changes directly and speaks the recorded text locally. It never asks the models what to do again. Older v2 recordings still play from their original command logs. Edited recordings can change the apparent result.

Use **Voice & notes** to find a line, select the action and choose **Share**. The link can start on that exact moment. Viewers can play from there or rewind to the start. Dialogue is included, notes are optional and sharing the mission brief requires opting in. You can also share directly from the results screen or the replay library.

### Manage your links

Tap the heart on a shared map or replay to like it. Tap again to undo. Likes are counted per browser and per link, with no account required.

Maps and replays are unlisted snapshots. Anyone with the URL can open them, even after you disconnect the agent or change the original. Open **My links** in the corresponding library to copy a link again or remove it. The browser that created the link stores the removal key. Clearing site data loses that key. Removing a link does not remove copies other players already saved.

## AI allowance

The game uses one $10 lifetime allowance for Workers AI inference across all rooms. The singleton `PicketDirector` keeps a persistent meter in integer billionths of a dollar. It reserves before sending each request and reconciles it against returned token usage at [Cloudflare’s listed rates](https://developers.cloudflare.com/workers-ai/platform/pricing/). An unconfirmed request keeps its reservation. This conservative game-side estimate excludes hosting and other Cloudflare workloads. Update the rates in `allowance.js` if pricing changes.

The game requests a team order at most every four quiet rounds, more often for a sighting, a shove or a distraction. It asks for fewer lines than orders. If either model is unavailable, times out, exceeds the request limit or lacks remaining budget, the local patrol or prerecorded lines take over. A turn always resolves. The budget persists over deployments and has no automatic refill.

## Develop

Use a recent Node.js release and npm. Development runs a Cloudflare Worker with one SQLite-backed Durable Object per shared room.

```sh
npm ci
npm test
npm run dev
```

In a second terminal, run `npm run smoke -- http://127.0.0.1:8787` with the URL Wrangler printed. Set `CHROMIUM` if your browser is outside `/usr/bin/chromium`. The smoke test uses Chromium and an MCP SDK client to share a mission, complete Ghost, check replays and test a custom board. It creates two temporary sharing links, opens them in an independent browser profile and removes them. Rebuild after frontend edits.

The default development command disables remote bindings. Use `node ai-smoke.mjs http://127.0.0.1:8787 --local-only` to exercise the fallback. Running `node ai-smoke.mjs https://glhf.cgic.ai` requests a live order and line, then verifies playback offline. It uses the deployed game’s shared AI allowance.

Run `npm run deploy` with Cloudflare access to the cgic.ai zone. The Worker serves Vite assets and handles room and MCP requests. The asset binding, separate room and publication stores, migrations, publish rate limit and hostname are defined in [wrangler.jsonc](wrangler.jsonc).
