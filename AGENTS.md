# cube-td

Web remake (single lane) of the WC3 map Cube Defense 5.2. Source data was decoded from the .w3x
(war3map.j, .w3u, .w3r, .wpm) into `src/core/data.ts` (the original 114x114 lane grid lived in `src/core/lane1.ts`, removed with the Original mode; see git history).

## Status (2026-12-04)
- Everything is on `main` and live at https://jlee-hq.github.io/cube-td/ (GitHub Actions deploys on push to `main`).
- Shipped: tall 24x36 portrait map (solo only), painted Scenario art for towers, turrets, map, portals, projectiles/fx and the mercenary creep crew with painted walk cycles, tuned difficulty curve (`hpByLevel` / `armorByLevel`), creeps walking exactly the previewed path.
- Scenario spend so far: ~1,060 credits (Riot team, VALORANT project, no task id required).
- Open items: the user has not yet confirmed the new walk cycles and flyer flap in motion; Hard difficulty got noticeably harder with the new curve (bot: ground-only dies ~L10); walk cycles exist only for the 4 humans (roller/hovertank/bossmech use procedural roll/hover, glider/flyer procedural flap).

## Location
- Vite's dependency cache lives in the OS temp dir (`cacheDir` in vite.config.ts); inside Dropbox the cache rename fails with EBUSY and every dep returns 504.
- Lives in the ai-claude Dropbox vault (`cube-td/`). `node_modules` is excluded from Dropbox sync via the `com.dropbox.ignored` stream; after a fresh clone or delete, recreate the folder and run `Set-Content -Path node_modules -Stream com.dropbox.ignored -Value 1` (PowerShell) before `npm ci`. Keep `dist/` and render logs out of the vault: local builds write to `<OS temp>/cube-td-dist` (`build.outDir` in vite.config.ts); CI (`CI` env set) still builds to `dist/` for GitHub Pages.

## Layout
- `src/core/` - framework-agnostic game: `data.ts` (waves, towers, difficulties), `solo-map.ts` (the only map: 24x36 grid at `CELL` = 64 WC3 units/cell, waypoints), `sim.ts` (Game class: pathing, spawning, combat, economy).
- `src/ui/` - shared DOM panel, input controller, theme/terrain drawing.
- `src/vanilla/main.ts` - Canvas 2D front end (`vanilla.html`).
- `src/phaser/main.ts` - Phaser 4 front end (`phaser.html`).

## Commands
- `npm run dev` - dev server on http://localhost:5199
- `npm run typecheck`
- `npm test` - vitest headless sim tests (includes a full 30-level run, ~10s)
- `npm run build` - typecheck + production build (temp dir locally, `dist/` in CI)

## Notes
- Creep movement and `previewPath()` share one route: `Game.advance()` walks cell centre to cell centre down the flow field and through the centre of every waypoint (`Creep.tgt` = cell being walked to, re-chosen on arrival or when a tower blocks it). `predictPosition()` uses the same function. Creeps spawn at the spawn centre. Don't reintroduce corner-cutting or random spawn offsets: with many equal-length grid routes they put creeps on a different route than the drawn one.
- Distance fields must stay `Float64Array`; Float32 rounding makes Dijkstra re-relax nodes forever.
- `new Game({ bugfixes: false })` reproduces original HP capping, unused USG table, and the Super Tower 3 skip.
- Large heredocs in the agent shell get truncated; write big files with the file tool.

## Art pipeline
- All art is procedural by default: `src/art/procedural.ts` (tower bases + turrets per family/tier, 30 creeps, projectiles, portals, fx, terrain).
- To swap in real art, drop PNGs in `public/sprites/` and map keys in `public/sprites/manifest.json`, e.g. `{ "creep:hC26": "creeps/noob.png", "tower:oC33": "towers/dilapidated.png", "turret:oC33": "turrets/dilapidated.png" }`.
  Keys: `tower:<id>`, `turret:<id>` (drawn pointing right, rotated to aim), `creep:<waveId>` (facing right), `proj:<arrow|rock|bolt|shard|orb|fireball|bullet|shell>`, `portal:spawn|exit`, `fx:dot|spark|ring|shadow`. Images are scaled to the procedural size.
- `http://localhost:5199/dev/sheet.html` renders the old procedural sprites (dev only). `http://localhost:5199/dev/creeps.html` is the creep sheet for the shipped painted art: all 30 levels animated with their in-game tint and scale, HP/armor/speed/bounty per difficulty (from `Game`, so it reflects `RULES`), plus every model's full direction x frame sheet.
- Tower layout for the start-page backdrop and `?demo` lives in `src/core/showcase.ts` (solo-map coordinates).
- Dev-only URL flags: `?demo` (prebuilt board, level 15 mid-wave), `?demo=walk` (few towers, 99 lives), `&fit` (Phaser: start zoomed out).
- Headless check: `chrome --headless=new --use-angle=swiftshader --enable-unsafe-swiftshader --timeout=9000 --window-size=1500,950 --screenshot=out.png "http://localhost:5199/phaser.html?demo"`. Very large windows render black under swiftshader; that is a headless limitation.

## Balance bot
- `src/core/bot.ts`: a gold-honest automated player. Strategies: `defense`, `ground`, `super`, `greedy`, `maze` (maze = also places cheap towers on the path to lengthen it). Spends only earned gold, buys anti-air before air waves, optional life buying.
- `npm run balance` runs `test/balance.test.ts` (excluded from `npm test`). Env: `DIFFS=easy,normal`, `STRATS=maze,super`, `SEEDS=1,2`, `LIVES=1`, `OUT=file.log` (rows are appended as each game finishes; console output only flushes at the end). Each row is followed by a per-level depth string: furthest tenth of the route any creep of that wave reached (0-9), `X` = leaked. Flat 0s mean no pressure; use it to judge the difficulty curve, not just win/loss.
- Runs are slow (super/maze ~1.5-5 min per game). Run one process per difficulty in parallel.
- The bot is a lower bound on what a good player can do, not a ceiling.

## Audio
- `src/audio/sfx.ts`: procedural WebAudio SFX (no files). Created lazily on first pointer/key press (autoplay policy). Mute: M key or panel button; volume persisted in localStorage `cube-td:audio`.

## Game modes
- Solo is the only mode (the Original 114x114 mode was removed). `RULES` in `src/core/data.ts` is a single rule set for the tall phone-first 24x36 map in `src/core/solo-map.ts`: route zig-zags spawn (top-left) -> WP1 (top-right) -> WP2 (left) -> WP3 (centre of a four-gate cube courtyard) -> WP4 (lower right) -> WP5 (lower left) -> exit room (bottom right); unmazed route ~94 cells. ASCII-editable: `#` wall, `.` buildable, `,` walkable no-build; waypoint rects in `SOLO_MAP_WAYPOINTS`; showcase tower layout in `src/core/showcase.ts` must stay valid (The Cube is 4x4); 3 lives, +10 start gold, economy per difficulty in `byDifficulty`.
- Difficulty curve: `hpByLevel` (HP multiplier per level) and `armorByLevel` (armor per level, replacing the decoded wave armor; read via `Game.armorFor()`) were tuned with the bot's depth strings: slightly tougher start (1.1-1.2x), more mid-game HP (up to 2x around L16, where towers outscaled the original tables), and armor ramping from L10 instead of jumping 0 -> 4 at L21.
- `new Game({ rules })` accepts partial rule overrides for tuning. Balance runs: `RULES='{"bountyMul":2}' npm run balance`; `{"hpByLevel":[]}` reverts to the raw decoded HP tables.
- Portrait-only on phones: `src/ui/portrait.css` (imported by the start page and Phaser) covers landscape touch screens with a rotate prompt. There is no landscape layout.

## Entry points (Phaser is the only active front end)
- `index.html` + `src/start/` - start page with an attract-mode backdrop (real sim with a fixed tower layout, canvas 2D at 0.6x resolution, 30 fps cap; do not run the bot here, its path searches stall the main thread). Pressing Start (or Enter) unlocks audio and lazy-loads `src/phaser/main.ts`; Phaser (~1.4 MB) is not downloaded until then.
- `phaser.html` - direct game entry, used for dev flags (`?demo`, `?demo=walk`, `&fit`).
- `vanilla.html` / `src/vanilla/` - FROZEN. Keep it compiling; do not add features.
- `npm run smoke -- <url> <out.png> <waitMs>` - real-click smoke test via Chrome DevTools Protocol (clicks Start, reports whether Phaser booted, saves a screenshot). Chrome CLI `--screenshot` mode stalls dynamic imports, so use this for the start flow.

## Send next wave
- `Game.sendNext()` / `canSendNext()` / `earlyCallReward()`: skips the countdown/break (pays `earlyCallGold` per 5 s skipped), or once all 10 creeps of the current wave have spawned, starts the next level immediately and pays that round's bonus up front (waves overlap). Panel button + `N` key.
- Panel (`src/ui/panel.ts`) takes the art map to render tower/creep icons; sections re-render only when their HTML changes.

## Projectiles
- Damage resolves on impact. Towers create `Game.projectiles` (homing; speed from `missileSpeed()` in `data.ts`, estimated per tower; 0 = instant hit, used by Storm and The Cube). On arrival `impact()` applies damage, slow/stun/snare/armor shred, splash and bounce. If the target died first, splash towers still land at the last position; single-target shots fizzle (overkill is wasted, like WC3).
- Effect kinds: `fire` (launch, for sound), `hit` (impact sparks/crit), `shot` (instant line or bounce link), `splash`, `death`, `leak`. Phaser renders projectiles from `game.projectiles`, not from effects.
- All missiles fly straight (no homing) to the target's predicted position; non-artillery shots still apply damage to their target on arrival. Artillery (`isArtillery()` in `data.ts`: Ground line + Shrapnel Cannon) is ground-targeted: the shell flies to a fixed spot (`targetId` 0) chosen with `Game.predictPosition()`, which walks the creep along its flow field for the flight time, and deals only splash at the landing point. Creeps slowed, stunned or rerouted after the shot can dodge it.

## Isometric art (current Phaser look)
- 3D sources (CC0) live in `art-src/`: Kenney Tower Defense Kit (GLB) and Quaternius Animated Monsters (FBX), with their licence files.
- `src/art3d/render.ts` (three.js, dev-only via `dev/render.html`) renders towers (base + 16-direction turret), creeps (8 directions x 8 walk frames; tinted per wave at runtime), ammo, and both maps as pre-lit isometric sprite sheets. Run `npm run render:sprites` with the dev server up; output goes to `public/sprites/iso/` + `iso.json` (frame sizes and anchors). Re-run after changing towers, creep models or maps.
- `src/phaser/main.ts` is a straight-on 3/4 view (camera azimuth 0, elevation 55 deg, set in `ISO` in render.ts and `SIN`/`HZ` in main.ts; keep them in sync): x maps straight across, y is squashed by sin(55), height lifts by cos(55); depth sorts by y; range circles are ellipses; input inverts the projection. Default view fits the whole map. `window.__scene` is exposed in dev for debugging.
- Chrome's CLI `--screenshot` often captures the Phaser canvas blank; use a DevTools capture (see scripts/smoke-start.mjs pattern) instead.
- Blender 5.2.3 LTS (portable) is installed at `D:\Users\joslee\tools\blender-5.2.3-windows-x64\blender.exe` (not on PATH). Run headless with `blender.exe -b -P script.py`. The current sprite pipeline still uses three.js; Blender is available for a higher-quality render pass.
- Blender pipeline (`npm run render:blender`, needs the dev server running): `scripts/render-blender.mjs` exports a scene spec via `exportSpec()` in render.ts, then `scripts/blender_render.py` renders with Cycles (shadow catcher, soft sun, denoise) into the same sheet format and merges `iso.json`. Full run ~18 min (2px Freestyle outlines, rim light, AgX Punchy grading, and `stylize()` per material: AO-darkened creases + 1.15 saturation; ground excluded; creeps skip AO and outlines and get a 1.45x brighter base colour); `ONLY=tower|creep|ammo|map` and `FILTER=<tower ids>` limit it. SHIPPED: all sheets (towers, creeps, ammo, maps) come from Blender. Quaternius FBX materials import with Alpha 0 (invisible); `import_fbx()` forces Alpha 1. Kenney GLBs contain every face twice (one copy inward-facing), which blacks out Cycles shading; `fix_normals()` deletes the duplicates. Note `render:sprites` overwrites all sheets with the three.js versions.
- After any `render:sprites` / `render:blender` run, run `npm run optimize:sprites` (dev server up): converts sheets to WebP (~10x smaller), writes `@half` map variants, deletes the PNGs and updates `iso.json`. Phones/touch devices (`LOW` in phaser/main.ts) load half-size maps and emit half the particles.

## Scenario art
- Painted tower bases, turrets and the solo map come from Scenario (Riot team, VALORANT project; model `model_openai-gpt-image-2-5-sunburst`, img2img with the Blender render as structure + approved painted art as style refs). Sources/outputs live in `art-src/scenario/{in,out,orig}`; `in/` and `out/` (raw Scenario PNGs, ~160 MB) are gitignored and only backed up by Dropbox; `orig/` holds the Blender originals used for footprint fitting.
- `scripts/scenario-sheet.mjs prep <name> <ids...>` / `import <name> <png>`: several bases per generation; import scales each painted tower to the original's opaque width and bottom-centres it on the footprint.
- `scripts/scenario-turret.mjs prep|import <id> [png]`: 16 turret directions as a 4x4 grid in one generation (keeps rotation consistent). After import, turrets are re-centred on the painted platform (x = base centre, y = base top + 0.33 * base width).
- Map repaint must keep every wall on the same pixels; verify with a 50% overlay against `orig/map-solo.webp` before writing `map-solo.webp` + `@half`.
- `npm run render:sprites` / `render:blender` would overwrite the painted sheets, so both refuse to run while `iso.json` has a `paint` section (set `FORCE=1` to override). Phaser draws a soft `fx:shadow` ellipse under every tower because painted bases have no baked shadow.
- Creeps (mercenary theme): 4 walkers on the former skeleton levels, untinted: `grunt` L1-3,5; `brawler` L6,7,9,11; `heavy` L14,15,19; `captain` L22,23. Machines keep the per-wave tint (painted light/neutral): `roller` (barrel-bot, former slime levels), `glider` + `flyer` (air, former bat/dragon), `hovertank` L21, `bossmech` L30. `iso.json` `creepLook` is the source of truth for model/tint/scale (render.ts `CREEP_LOOK` is stale; renders are guarded anyway).
- Creep pipeline: `M=14 node scripts/scenario-creep.mjs grow <guide>` adds room around every frame of `in/creep-<guide>.png` so bulkier repaints aren't clipped; `AS=<model> node scripts/scenario-creep.mjs importfit <guide>-g <png>` writes `creep-<model>.webp` + `iso.creeps.<model>`, sizing frames to whatever was painted in each cell around the guide's foot anchor (plain `import` crops to the guide frame and cut off feet, mallets and plumes). Guide frame metadata comes from `art-src/scenario/orig/creeps.json`. The image model does NOT keep the guide's 8 headings, so after import make a row contact sheet, pick the rows that face down/down-left/left/up-left/up (check the side views at full size: a row whose face looks left can still be running right; using the wrong one makes the mirrored copy walk backwards), and run `node scripts/creep-remap.mjs <model> D,DL,L,UL,U`: it rebuilds the sheet in Phaser dir order (0 right, 1 down-right, 2 down, 3 down-left, 4 left, 5 up-left, 6 up, 7 up-right; left rows mirrored for right) with the anchor centred. (The old Blender skeleton/slime sheets were also rotated against Phaser's dirs.) The bat/dragon red-dot guides were followed correctly, so glider/flyer were not remapped. Prompts avoid weapons: tools/shields/props only.
- Walkers use painted walk cycles: `scripts/scenario-walk.mjs guide` draws a chunky mannequin at the game camera (5 headings x 8 stride frames, left limbs red, right limbs blue, nose/chest mark on the front) and `ref <model>` exports the character's current poses; the repaint prompt uses guide + ref + the tower style ref (see the prompts for grunt/brawler/heavy/captain, one generation of 2 options each, pick the one whose rows keep heading and stride). `import <model> <png>` sizes frames to the painted content, mirrors the 5 headings into Phaser's 8 dirs and sets `stride` (cells per cycle); Phaser picks the frame from distance walked, so feet don't slide. Then `node scripts/creep-pose.mjs <model> clean all` removes specks. Repainting a whole 8x8 grid over the old thin skeleton guide did NOT produce a walk cycle (frames were one pose with jitter); procedural fakes (whole-body hop, cut-out legs that lift or rotate) were tried and rejected.
- Flyers (glider, flyer) are one pose per direction (`creep-pose.mjs <model> fly 0`) with a procedural flap (quick wing-span stretch), bob and bank; the painted 2-frame flaps were two different paintings and flickered. `gait`: `roll` (barrel-bot rock), `hover` (slow float), `fly`; the old `walk` cut-out-leg path in `syncCreeps`/`buildLegFrames` is unused by shipped models. `dev/creeps.html` previews all of this.
- Portals: `iso.json` `portals: { spawn, exit }` -> painted `portal-*.webp` drawn with normal blend and a slow pulse (falls back to the procedural spinning portals when absent).
- Projectiles and hit effects: `scripts/scenario-proj.mjs <png>` cuts a 4x3 sheet (arrow, bolt, rock, shell / bullet, shard, fireball, orb / spark, puff, coin, ring) into `proj-*.webp` / `fx-*.webp` and records them in `iso.json` `paint` (texture key -> file). Phaser loads them under the same keys as the procedural textures (`proj:<kind>`, `fx:spark`, `fx:ring`), so they replace them; painted projectiles use normal blend, sizes in `PAINTED_SIZE`, and `fx:puff` / `fx:coin` are painted-only extras. The orb is white so it can be tinted per tower.
- Turret re-centring after `scenario-turret.mjs import` is a constant per-tower vertical shift of the imported sheet (e.g. oC36 +21 px, oC08 +50 px); when replacing a turret sheet, measure the shift between the old import and the shipped sheet and apply it to the new one. The OpenAI model can reject prompts that mention weapons ("crossbow"); describe them as props.
- Walls are baked into the map, so Phaser cuts each exposed wall row out of the map texture along its painted top edge (`buildWallFronts`) and draws it above anything standing behind. Range ellipses are clipped to the map rectangle (`rangeRing`).
- Path preview is animated cream chevrons with a dark outline; range ellipses are cream with a soft dark halo.
