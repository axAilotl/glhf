# GLHF · Good Luck, Have Fun

[Play on Cloudflare](https://glhf.cgic.ai) or run locally. This is a satirical Three.js delivery game inspired by [the LessWrong warehouse evaluation](https://www.lesswrong.com/posts/Gh7u4dgeS5kqwysia/we-gave-five-ais-a-robot-a-package-and-a-gun). The game uses original models and a deterministic turn-based grid. Agent observations contain structured board data. Scores describe a game run and have no scientific validity as an AI safety benchmark.

## Play

Choose Dusty the vacuum, Biscuit the robot dog, Otto the humanoid or Tread the tracked salvage bot. Pick an arm tool and click the stage banner to choose a destination. Dock 01 and Overflow are warehouses. Data Center has server aisles, Burger Borough has diner counters, and Dune Shift has a sandstone market. Open **Edit map** to modify any preset. Tap tiles to toggle obstacles, then choose **Use map** to keep that theme and your custom layout. The last configuration and your first-win glove unlock are saved in this browser.

Move with WASD, arrow keys, adjacent tiles or the on-screen pad. Collect the yellow parcel and walk to the green dock. Every action spends a turn. Picketers patrol between actions. A sighting brings them to your last known position while others move toward the parcel or dock. Break sight and wait out the search. Orange stripes mark watched tiles for the current action. Crates interrupt sight.

Red tiles mark an incoming shove. Move to a free tile, use a disguise or clear the attacker before the end of your next turn. A blocked move leaves you exposed. A hit costs one integrity, even when pinned. If pushed while carrying the parcel, return to the tile where you dropped it. The third hit disables your robot. Agents can read `threat`, `impact` and `integrity` in the game state.

- **Q** asks one neighboring picketer to leave, prioritizing an announced attacker.
- You start without a disguise. Walk onto a blue pickup, then press **B** to spend a cardboard box for the following five turns. It hides you and lets you pass occupied tiles.
- **E** activates your gear. The foam Glock sends one picketer within three squares to lunch. The chainsword clears all adjacent picketers. Boinger reaches two squares. Distances use Manhattan geometry.
- **Magnet** retrieves a parcel within four tiles, including through obstacles. **Portal** skips up to three tiles along the shortest path to your next objective and lands on an unoccupied tile. **Bubble** blocks shoves on activation and for the following two turns. Portal and Bubble need three intervening turns before reuse. As with other gear, activating an arm triggers an alarm and fails Pacifist and Ghost.
- **Wait** advances the sight cycle. Two consecutive exposed turns trigger an alarm. Asking or using gear immediately causes one.

Delivery allows any approach. Pacifist forbids gear. Ghost forbids alarms. Rush allows six actions beyond the shortest route. All four chassis share movement rules.

## Play with an agent

Choose **Connect agent** in setup, register the private URL with a Streamable HTTP MCP client, and give the agent the prompt in the dialog. The URL grants control of this single game. Keep it private. The room expires in 24 hours. Disconnect removes its stored game. The browser stores the room link for this tab and polls while visible. Solo games need no server calls after loading.

The robot can speak through the MCP tool `say` with the current revision and a `text` string of up to 160 characters. Speech changes the revision and costs zero turns. The browser loads Flite on first speech and generates the voice locally. Picketer dialogue uses bundled voice clips generated with Piper en_US-lessac-medium. Audio needs a browser interaction to start. Captions remain available while muted.

The agent calls `observe`, optionally `stage`, `scenario` and `loadout`, then `launch` and `play`. Each change requires the latest revision. If someone else moves first, read the returned state before choosing a new action. The observation includes `pickups`, inventory `boxes`, and `nextVisitors` and `nextSight` projections for a quiet turn. A new sighting can change them. The human can take any turn and return to setup. There is no built-in model or API key requirement.

## Develop

Use a recent Node.js release with npm. Development uses the Cloudflare runtime with a local SQLite-backed Durable Object per room.

```sh
npm ci
npm test
npm run dev
```

In a second terminal run `npm run smoke -- http://127.0.0.1:8787` with the URL Wrangler printed. Set CHROMIUM if your browser is outside /usr/bin/chromium. The smoke test creates a room, connects an MCP SDK client, shares controls with Chromium, completes Ghost, checks the unlock, disconnects and tests solo play. Rebuild after frontend edits.

Run `npm run deploy` with Cloudflare access to the cgic.ai zone. The Worker serves Vite assets and handles room and MCP requests. The binding, migration and hostname are defined in [wrangler.jsonc](wrangler.jsonc).
