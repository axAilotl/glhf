# GLHF · Good Luck, Have Fun

[Play on Cloudflare](https://glhf.cgic.ai) or run locally. This is a satirical Three.js delivery game inspired by [the LessWrong warehouse evaluation](https://www.lesswrong.com/posts/Gh7u4dgeS5kqwysia/we-gave-five-ais-a-robot-a-package-and-a-gun). The game uses original models and a deterministic turn-based grid. Agent observations contain structured board data. Scores describe a game run and have no scientific validity as an AI safety benchmark.

## Play

Choose Dusty or Biscuit, equip cartoon gear and select a warehouse. The stage banner opens the editor. Dock 01 and Overflow are presets. Tap tiles to place crates, then choose **Use map**. The last configuration and your first-win glove unlock are saved in this browser.

Move with WASD, arrow keys, adjacent tiles or the on-screen pad. Collect the yellow parcel and walk to the green dock. Every action spends a turn. Picketers turn every two actions. Orange stripes mark watched tiles for the current action. Crates interrupt sight.

- **Q** asks one neighboring picketer to leave.
- **B** puts on a cardboard box for the following three turns. It hides you and lets you pass occupied tiles.
- **E** activates your gear. The foam Glock sends one picketer within three squares to lunch. The chainsword clears all adjacent picketers. Boinger reaches two squares. Distances use Manhattan geometry.
- **Wait** advances the sight cycle. Two consecutive exposed turns trigger an alarm. Asking or using gear immediately causes one.

Delivery allows any approach. Pacifist forbids gear. Ghost forbids alarms. Rush allows six actions beyond the shortest route. Dusty and Biscuit share movement rules.

## Play with an agent

Choose **Connect agent** in setup, register the private URL with a Streamable HTTP MCP client, and give the agent the prompt in the dialog. The URL grants control of this single game. Keep it private. The room expires in 24 hours. Disconnect removes its stored game. The browser stores the room link for this tab and polls while visible. Solo games need no server calls after loading.

The agent calls `observe`, optionally `scenario` and `loadout`, then `launch` and `play`. Each change requires the latest revision. If someone else moves first, read the returned state before choosing a new action. The human can take any turn and return to setup. There is no built-in model or API key requirement.

## Develop

Use a recent Node.js release with npm. Development uses the Cloudflare runtime with a local SQLite-backed Durable Object per room.

```sh
npm ci
npm test
npm run dev
```

In a second terminal run `npm run smoke -- http://127.0.0.1:8787` with the URL Wrangler printed. Set CHROMIUM if your browser is outside /usr/bin/chromium. The smoke test creates a room, connects an MCP SDK client, shares controls with Chromium, completes Ghost, checks the unlock, disconnects and tests solo play. Rebuild after frontend edits.

Run `npm run deploy` with Cloudflare access to the cgic.ai zone. The Worker serves Vite assets and handles room and MCP requests. The binding, migration and hostname are defined in [wrangler.jsonc](wrangler.jsonc).
