# Terraform Wars

A 3D colony builder for phones, set on a lush alien planet. Settle a world, grow a working economy where every good is carried by hand, raise the Command Hub, and (later) raid other colonies and terraform your planet with up to 50 other players.

This branch holds **phase 0**: a single-player prototype that runs in the browser.

## What's in phase 0

- Free-orbit 3D camera over a 96 x 96 tile world with forests, rock outcrops and ice, ferrite and lumenite deposits (drag to rotate, pinch or scroll to zoom, two fingers to pan).
- Territory: you can only build on your own land. It grows with each Command Hub level, and Survey Beacons claim extra patches.
- A Settlers-style economy with 9 goods: timber, planks, stone, water, food, ferrite ore, steel, lumenite and circuits.
  - Woodcutters and quarry workers walk out to trees and rocks, drop what they bring in front of their door, and head out again; a Grove Keeper replants the forest. Each rock holds 12 to 24 stone and never grows back.
  - Production chains: timber to planks, ice to water to food, food feeds the miners, ore to steel, steel and lumenite to circuits.
- Colonists do all the work:
  - New buildings start as construction sites. Carriers bring the materials, then a builder puts it up. Nothing is spent until it arrives.
  - Building comes first, then deliveries to sites, then staffing workplaces, then everyday hauling.
  - Every workplace needs a colonist assigned to it, who walks there and works inside. If nobody is free, it waits.
  - Colonists go in and out through the doors and walk round buildings, never through them. The Command Hub and depots have a door on every side, so colonists cut through them between roads.
  - The colony keeps some colonists back as carriers, so goods keep moving.
  - Carriers move goods in full loads: workplaces are topped up three at a time, and finished goods are collected once there's a full load, unless the workplace has stopped making more.
- 16 buildings with three levels each, unlocked across Command Hub levels 1 to 3, with more of each allowed as the Hub grows.
- Research: a Research Lab (Command Hub 2) with a scientist inside. Pick a project in the research tree (the Research button), carriers bring its goods to the Lab, then a timer runs, even while the game is closed. Crystals finish it early (about 100 for a day left). Six branches and a tier per Hub level; tiers 1 to 3 (about an hour in all) work now, Terraforming and Fleet show as coming soon, and higher tiers wait for higher Hub levels. Rules and the tree are in `src/sim/research.ts`.
- Roads that matter: free to lay, auto-routed around obstacles, and colonists walk faster on them. A building only works once a road links it to the Command Hub.
- Power and housing limits, per-good storage, and a crystal speed-up that finishes a build once its materials are in storage.
- A goals checklist that walks a new player from the first Lumber Camp to Command Hub level 3 and their first research, then steps aside.
- Goods in storage fold away under the storage chip at the top; tap it to see what's in stock.
- Warning labels over buildings (no worker, needs carriers, needs food...) only pop up once a building has been waiting 20 seconds, and never while a carrier is already on the way.
- When storage is full, "Storage full" shows over the Command Hub and the depots, not over every workplace stuck behind it. The goods list shows the full goods in red, and the storage chip turns red too.
- Saves to the browser on this device.

## Bugs and ideas

Players report bugs and ideas from the game menu (**Report a bug or idea**). Reports go to Phil's shared feedback console (https://feedbackprocess.netlify.app) under the app slug `terraformwars`; the contract is `docs/APP-INTEGRATION.md` in Phils-design/Feedback-System, which this repo never changes.

- Each report can carry game details: version, Command Hub level (`diag.level`), the goal the player is on (`diag.stage`, 1-based) and seconds played in this colony (`diag.playtime`).
- The device keeps the keys of its last 30 reports and asks `/api/fbstatus` how they fared, so the panel shows the status, the ship note and Phil's reply. News also shows as a toast and a dot on the menu button.
- **Developer key**: at the bottom of the panel Phil can paste his admin key. It is kept in this device's `localStorage` only and sent as `dk` with his reports, which the console then files as approved. It is never in the repo or the shipped game.
  - The key is checked with the console when it's saved (`GET /api/push` with the `X-Admin-Key` header, the console's one read-only, admin-only call; the reader key is refused). A key the console refuses isn't saved.
  - A saved key is checked again when the panel opens (at most every 10 minutes) and on every send, so a key changed on the console shows up as "no longer accepted" in the panel.
  - Storage belongs to one browser: on iPhone, Safari and the Home Screen icon each need the key entered once.
- Only cards Phil has approved (`st === 'ok'`) are built.

## Running it

```bash
npm install
npm run dev      # local dev server, also reachable from a phone on the same Wi-Fi
npm test         # game-rule tests, plus a scripted play-through on several maps
npm run build    # production build in dist/
```

## Hosting

The game is hosted on Netlify (`netlify.toml`): build `npm run build`, publish `dist`. It needs a real site of its own: a claude.ai artifact preview can't reach the feedback console, so reports fail there.

## Layout

- `src/sim/` game rules with no graphics. Deterministic, so a server can run the same code later.
  - `config.ts` buildings, goods and balance numbers.
  - `map.ts` world generation. `territory.ts` land claims.
  - `jobs.ts` colonist jobs: building, hauling, working.
  - `path.ts` walking routes. `doors.ts` where each building's doors are, and walks that go round buildings. `roads.ts` road planning.
  - `rules.ts` placement and stats. `game.ts` player actions and the simulation step.
  - `research.ts` the research tree, what each project costs, and what it changes.
- `src/render/` Babylon.js scene, stand-in models made from primitives (to be replaced by Blender `.glb` models), colonists carrying crates. Each building turns its door towards its road, and `scale.ts` sets how big buildings and colonists are drawn, so colonists fit through the doors.
- `src/ui/` the touch HUD: goods, goals, build menu, road tool, building and site panels.
- `tests/` Vitest tests for the rules, and `playthrough.test.ts`, a scripted player that plays the goals on real maps and logs how long each step takes.
