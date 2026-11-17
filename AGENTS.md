# cube-td

Web remake (single lane) of the WC3 map Cube Defense 5.2. Source data was decoded from the .w3x
(war3map.j, .w3u, .w3r, .wpm) into `src/core/data.ts` and `src/core/lane1.ts`.

## Layout
- `src/core/` - framework-agnostic game: `data.ts` (waves, towers, difficulties), `lane1.ts` (114x114 grid at 64 WC3 units/cell, waypoints), `sim.ts` (Game class: pathing, spawning, combat, economy).
- `src/ui/` - shared DOM panel, input controller, theme/terrain drawing.
- `src/vanilla/main.ts` - Canvas 2D front end (`vanilla.html`).
- `src/phaser/main.ts` - Phaser 4 front end (`phaser.html`).

## Commands
- `npm run dev` - dev server on http://localhost:5199
- `npm run typecheck`
- `npm test` - vitest headless sim tests (includes a full 30-level run, ~10s)
- `npm run build` - typecheck + production build to `dist/`

## Notes
- Distance fields must stay `Float64Array`; Float32 rounding makes Dijkstra re-relax nodes forever.
- `new Game({ bugfixes: false })` reproduces original HP capping, unused USG table, and the Super Tower 3 skip.
- Large heredocs in the agent shell get truncated; write big files with the file tool.

## Art pipeline
- All art is procedural by default: `src/art/procedural.ts` (tower bases + turrets per family/tier, 30 creeps, projectiles, portals, fx, terrain).
- To swap in real art, drop PNGs in `public/sprites/` and map keys in `public/sprites/manifest.json`, e.g. `{ "creep:hC26": "creeps/noob.png", "tower:oC33": "towers/dilapidated.png", "turret:oC33": "turrets/dilapidated.png" }`.
  Keys: `tower:<id>`, `turret:<id>` (drawn pointing right, rotated to aim), `creep:<waveId>` (facing right), `proj:<arrow|rock|bolt|shard|orb|fireball|bullet|shell>`, `portal:spawn|exit`, `fx:dot|spark|ring|shadow`. Images are scaled to the procedural size.
- `http://localhost:5199/dev/sheet.html` renders every sprite for review (dev only).
- Tower layout for the start-page backdrop and `?demo` lives in `src/core/showcase.ts` (solo-map coordinates).
- Dev-only URL flags: `?demo` (prebuilt board, level 15 mid-wave), `?demo=walk` (few towers, 99 lives), `&fit` (Phaser: start zoomed out).
- Headless check: `chrome --headless=new --use-angle=swiftshader --enable-unsafe-swiftshader --timeout=9000 --window-size=1500,950 --screenshot=out.png "http://localhost:5199/phaser.html?demo"`. Very large windows render black under swiftshader; that is a headless limitation.

## Balance bot
- `src/core/bot.ts`: a gold-honest automated player. Strategies: `defense`, `ground`, `super`, `greedy`, `maze` (maze = also places cheap towers on the path to lengthen it). Spends only earned gold, buys anti-air before air waves, optional life buying.
- `npm run balance` runs `test/balance.test.ts` (excluded from `npm test`). Env: `DIFFS=easy,normal`, `STRATS=maze,super`, `SEEDS=1,2`, `LIVES=1`, `OUT=file.log` (rows are appended as each game finishes; console output only flushes at the end).
- Runs are slow (super/maze ~1.5-5 min per game). Run one process per difficulty in parallel.
- The bot is a lower bound on what a good player can do, not a ceiling.

## Audio
- `src/audio/sfx.ts`: procedural WebAudio SFX (no files). Created lazily on first pointer/key press (autoplay policy). Mute: M key or panel button; volume persisted in localStorage `cube-td:audio`.

## Game modes
- `RULES` in `src/core/data.ts`: `original` (original 114x114 map from `lane1.ts`, map numbers) and `solo` (compact 56x40 map in `src/core/solo-map.ts`: central four-gate "cube" courtyard the route crosses twice (WP3 via the east gate, WP5 via the south gate), WP1 room is a pass-through (enter west, leave south-east to WP2), no path cell is walked twice, two-entrance rooms around spawn, WP1, WP3 and the exit, wall stubs and pillars, ASCII-editable: `#` wall, `.` buildable, `,` walkable no-build; waypoint rects in `SOLO_MAP_WAYPOINTS`; 3 lives, +10 start gold, economy per difficulty in `byDifficulty`). `Game.setMode()` swaps the whole map (dims, grid, route). Chosen on the menu; persisted in localStorage `cube-td:mode` (default solo). Phaser re-renders terrain and re-fits the camera when the map changes; the compact map opens at full-map zoom.
- `new Game({ mode, rules })` accepts partial rule overrides for tuning. Balance runs: `GAME_MODE=solo RULES='{"bountyMul":2}' npm run balance` (do not use `MODE`; Vite reserves it).

## Entry points (Phaser is the only active front end)
- `index.html` + `src/start/` - start page with an attract-mode backdrop (real sim with a fixed tower layout, canvas 2D at 0.6x resolution, 30 fps cap; do not run the bot here, its path searches stall the main thread). Pressing Start (or Enter) unlocks audio and lazy-loads `src/phaser/main.ts`; Phaser (~1.4 MB) is not downloaded until then.
- `phaser.html` - direct game entry, used for dev flags (`?demo`, `?demo=walk`, `&fit`).
- `vanilla.html` / `src/vanilla/` - FROZEN. Keep it compiling; do not add features.
- `npm run smoke -- <url> <out.png> <waitMs>` - real-click smoke test via Chrome DevTools Protocol (clicks Start, reports whether Phaser booted, saves a screenshot). Chrome CLI `--screenshot` mode stalls dynamic imports, so use this for the start flow.

## Send next wave
- `Game.sendNext()` / `canSendNext()` / `earlyCallReward()`: skips the countdown/break (solo pays `earlyCallGold` per 5 s skipped; original pays 0), or once all 10 creeps of the current wave have spawned, starts the next level immediately and pays that round's bonus up front (waves overlap). Panel button + `N` key.
- Panel (`src/ui/panel.ts`) takes the art map to render tower/creep icons; sections re-render only when their HTML changes.

## Projectiles
- Damage resolves on impact. Towers create `Game.projectiles` (homing; speed from `missileSpeed()` in `data.ts`, estimated per tower; 0 = instant hit, used by Storm and The Cube). On arrival `impact()` applies damage, slow/stun/snare/armor shred, splash and bounce. If the target died first, splash towers still land at the last position; single-target shots fizzle (overkill is wasted, like WC3).
- Effect kinds: `fire` (launch, for sound), `hit` (impact sparks/crit), `shot` (instant line or bounce link), `splash`, `death`, `leak`. Phaser renders projectiles from `game.projectiles`, not from effects.
- Artillery (`isArtillery()` in `data.ts`: Ground line + Shrapnel Cannon) is ground-targeted: the shell flies to a fixed spot (`targetId` 0) chosen with `Game.predictPosition()`, which walks the creep along its flow field for the flight time, and deals only splash at the landing point. Creeps slowed, stunned or rerouted after the shot can dodge it.
