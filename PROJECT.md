# Project: Minecraft Web (TypeScript + Vite + Three.js + WebGL 2.0)

## Summary & Scope Rules
- **Authoritative Spec**: `/home/antigravity/MASTER-PROMPT_Vollständige_Spielspe.txt` (12 sections) + `/home/antigravity/.agents/teamwork/ORIGINAL_REQUEST.md` (including all 5 `/grill-me` user clarifications).
- **Target Repository**: `/home/antigravity/Felsfrucht/Minecraft_Spiel_test_Antigravity` (branch `main`, MIT `LICENSE`, `README.md`).
- **Metadata Hygiene**: Keep ALL `.agents/teamwork/` coordination files under `/home/antigravity/.agents/teamwork/`; never commit `.agents/`, `node_modules/`, `dist/`, `test-results/`, or `playwright-report/`.
- **Core Rule**: Implement all core features explicitly named in the Master Prompt faithfully across playable Vertical-Slice milestones (`M1`–`M6`) with strict per-milestone quality gates (`npm run check && npm run test:e2e`), followed by `M7` (Full E2E Tiers 1–4 + Adversarial Tier 5). Do NOT add out-of-spec bonus features.

---

## Architecture

- **Strict Sim/Render Separation**:
  - `src/sim/` runs deterministically at **20 TPS (`50ms`/tick)** in pure TypeScript with **zero** imports from `three`, DOM APIs, `WebAudio`, `IndexedDB`, or Web Workers (enforced via ESLint `no-restricted-imports` & `no-restricted-globals`).
  - `src/client/gameApp.ts` executes a fixed `50ms` accumulator loop (with spiral-of-death frame clamping) + render interpolation `alpha`, translating DOM inputs via `src/input/` into `PlayerInputTick` and feeding `SimulationSnapshot` + `SimEvent[]` to `src/render/`, `src/audio/`, `src/ui/`, and `src/persistence/`.
- **Web Worker Offloading**:
  - `src/workers/chunkWorker.ts` + `workerPool.ts` offload procedural chunk generation (`src/sim/worldgen/`) and AO-aware chunk greedy meshing (`src/render/meshing/`) via zero-copy `Transferable` `ArrayBuffer` messages (`Uint16Array` blocks, packed `Uint8Array` sky/block nibbles, `Float32Array`/`Uint32Array` geometry).
  - Both `chunkGenerator` and `greedyMesher` contain zero DOM/Three.js dependencies so Vitest tests execute them synchronously in Node.
- **Rendering & Procedural Assets (100% Offline)**:
  - **Three.js WebGL 2.0** custom `THREE.ShaderMaterial` over a procedurally generated `512×512` (`32×32` grid of `16×16` pixel-art tiles, `NearestFilter`, `generateMipmaps = false`) Texture Atlas with visible texture/pixel shading (no flat single-color cubes).
  - **AO-Aware Greedy Meshing**: Merges adjacent co-planar opaque faces only when `(tileId, biomeTint, skyLight, blockLight, ao[0..3], diagFlip)` match, flips quads along `a+c > b+d` to eliminate anisotropy, and tiles atlas UVs cleanly via `fract(vLocalUv)` texel clamping. Non-full blocks (slabs, stairs, fences, walls, doors, torches, redstone wire, crops) and translucent blocks (water, ice, portals) use dedicated cutout/translucent passes.
  - **Visual Polish**: Directional shading (top brightest, sides mid, bottom dark), Vertex AO, biome tinting (grass/foliage/water), thin black target block wireframe + break crack stages (`0..9`), day/night sky + sun/moon/stars + drifting voxel clouds + horizon fog, dynamic FOV (sprint & Speed effect), `F3` debug DOM overlay, `F5` camera perspectives (`1st`, `3rd-back`, `3rd-front` with camera collision raycast).
- **Audio (100% Procedural WebAudio)**:
  - `src/audio/soundEngine.ts` synthesizes all SFX via WebAudio oscillators/noise/filters + 3D `PannerNode` attenuation: `7` block material groups (`stone, wood, grass, sand, glass, metal, wool` + dimension/fluid variants) × `4` actions (`step, mine, break, place`), mob/combat/explosion/mechanism sounds, irregular dimension ambient music, and underground darkness cave mood sounds.
- **i18n, Persistence, Commands & Test Profile**:
  - Central type-safe `src/i18n/` (`de` default, `en` switchable without simulation reset).
  - Singleplayer-only persistence via **IndexedDB** (`src/persistence/`) storing 3 separated parts: (1) Global metadata (`seed, time, weather, rules, difficulty, hardcoreDead`), (2) Player state (`pos, dimension, inventory, vitals, spawnPoint`), and (3) **Modified Chunks only** + block/active entities, plus JSON world **Export/Import**. Unmodified chunks regenerate identically from Seed.
  - Chat + Slash Commands: `/gamemode`, `/tp`, `/give`, `/time`, `/weather`, `/seed` (+ `/help`).
  - Render distance: default `6` (menu slider `4..16`, `simulationDistance = min(renderDistance, 6)`), plus URL query flags (`?rd=4&dpr=1&seed=...&lang=...&autostart=1`) for fast SwiftShader automated testing.

---

## Code Layout

```text
/home/antigravity/Felsfrucht/Minecraft_Spiel_test_Antigravity/
├── PROJECT.md                       # Living architectural & milestone single source of truth
├── TEST_INFRA.md                    # E2E Testing Track architecture & feature coverage matrix
├── TEST_READY.md                    # E2E Testing Track completion signal (published when Tiers 1-4 ready)
├── README.md                        # Setup, controls (DE/EN), slash commands, test instructions
├── LICENSE                          # MIT License (Felsfrucht)
├── .gitignore                       # node_modules, dist, test-results, playwright-report, .env, .agents
├── package.json                     # Scripts & pinned deps (typescript ~5.9.3, three ^0.187.0, vite ^8.4.1, vitest ^5.1.2, @playwright/test 1.65.2)
├── tsconfig.json
├── vite.config.ts
├── vitest.config.ts
├── playwright.config.ts             # Implementation smoke + suite preview :4173 with SwiftShader flags
├── eslint.config.mjs                # Enforces src/sim/ & src/workers/ purity
├── index.html
├── src/
│   ├── main.ts
│   ├── i18n/
│   │   ├── types.ts
│   │   ├── de.ts
│   │   ├── en.ts
│   │   └── index.ts
│   ├── sim/                         # PURE TS ONLY (no DOM, Three, WebAudio, Workers)
│   │   ├── math/
│   │   │   ├── prng.ts
│   │   │   ├── coords.ts
│   │   │   ├── aabb.ts
│   │   │   └── raycast.ts
│   │   ├── registry/
│   │   │   ├── blocks.ts
│   │   │   ├── items.ts
│   │   │   ├── recipes.ts
│   │   │   ├── enchantments.ts
│   │   │   └── biomes.ts
│   │   ├── world/
│   │   │   ├── chunk.ts
│   │   │   ├── worldStore.ts
│   │   │   ├── lighting.ts
│   │   │   ├── fluids.ts
│   │   │   ├── gravity.ts
│   │   │   ├── randomTicks.ts
│   │   │   └── blockEntities.ts
│   │   ├── worldgen/
│   │   │   ├── noisePipeline.ts
│   │   │   ├── layering.ts
│   │   │   ├── ores.ts
│   │   │   ├── structures.ts
│   │   │   ├── decoration.ts
│   │   │   ├── dimensionsGen.ts
│   │   │   └── chunkGenerator.ts
│   │   ├── player/
│   │   │   ├── playerState.ts
│   │   │   ├── physics.ts
│   │   │   ├── survival.ts
│   │   │   └── interaction.ts
│   │   ├── entities/
│   │   │   ├── entityTypes.ts
│   │   │   ├── mobAI.ts
│   │   │   ├── bosses.ts
│   │   │   └── spawner.ts
│   │   ├── redstone/
│   │   │   └── redstoneEngine.ts
│   │   ├── dimensions/
│   │   │   └── dimensionTravel.ts
│   │   ├── commands/
│   │   │   └── commandEngine.ts
│   │   └── simulationWorld.ts
│   ├── workers/
│   │   ├── protocol.ts
│   │   ├── chunkWorker.ts
│   │   └── workerPool.ts
│   ├── render/
│   │   ├── meshing/
│   │   │   ├── types.ts
│   │   │   ├── greedyMesher.ts
│   │   │   └── atlasLayout.ts
│   │   ├── textures/
│   │   │   └── atlasGenerator.ts
│   │   ├── materials.ts
│   │   ├── chunkMeshManager.ts
│   │   ├── skyRenderer.ts
│   │   ├── blockOverlay.ts
│   │   ├── entityRenderer.ts
│   │   ├── particleSystem.ts
│   │   └── gameRenderer.ts
│   ├── audio/
│   │   └── soundEngine.ts
│   ├── persistence/
│   │   ├── types.ts
│   │   ├── serializer.ts
│   │   └── indexedDbStore.ts
│   ├── input/
│   │   └── inputController.ts
│   ├── ui/
│   │   ├── hud.ts
│   │   ├── menus.ts
│   │   ├── screens.ts
│   │   └── chatConsole.ts
│   └── client/
│       └── gameApp.ts
└── tests/
    ├── unit/                        # Vitest white-box simulation, worldgen, lighting, redstone & IDB tests (Implementation Track)
    └── e2e/
        ├── smoke/                   # Per-milestone vertical slice browser quality-gate checks (Implementation Track)
        └── suite/                   # Opaque-box 4-tier E2E test suite owned by E2E Testing Track (+ Tier 5 adversarial later)
```

---

## Feature Inventory

Every single feature extracted by Step 0 Survey (`survey_1` §§1–5/11–12, `survey_2` §§6–10, `survey_3` Clarifications/Architecture) is assigned to a specific milestone (`M1`–`M6`) — **zero unassigned features**.

| # | Feature | Description | Milestone | Source |
|---|---|---|---|---|
| 1 | Project Bootstrap, Repo Governance & ESLint Purity | Vite 8 + TS ~5.9.3 + Three 0.187 + `simplex-noise` + Vitest 5 + `@playwright/test` 1.65.2; `README.md`, MIT `LICENSE`, `.gitignore`; ESLint `src/sim/` purity guard | M1 | User §1, §5; Survey 3 |
| 2 | Centralized `i18n` (`de` default, `en` switch) | Type-safe `TranslationKey` dictionary in `src/i18n/`; German default UI/items/commands; runtime switch to English | M1 | User §4; Survey 1 |
| 3 | `16×16` Voxel Chunk & Sub-Chunk Grid (`Y=-64..319`, `±30M`) | `1×1×1m` integer coords, `16×16` chunks, `24` `16×16×16` sub-chunks, sea level `Y=62` (surface `Y=63`), bedrock `Y=-64..-60`, `±30,000,000` border | M1 | Master §2; Survey 1 |
| 4 | Deterministic `20 TPS` Fixed Loop & Decoupled Renderer | Fixed `50ms` tick accumulator isolated from Three.js render loop + interpolation `alpha` | M1 | Master §2, §12; User §1 |
| 5 | Block Registry, Block States & Basic Block Shapes | Block IDs, directional/open/waterlogged/growth/signal states, solid vs partial vs non-solid vs light-transparent collision/opacity metadata | M1 | Master §4; Survey 1 |
| 6 | Procedural `16×16` Texture Atlas (`NearestFilter`) | Offline canvas-generated `512×512` pixel-art atlas with visible grain/shading (no flat single-color cubes) | M1 | User §3; Master §11 |
| 7 | AO-Aware Chunk Meshing & Custom WebGL2 Shader | Face-culling + AO-aware greedy meshing with `fract()` atlas UV tiling, directional face shading, Vertex AO, diagonal flip (`a+c > b+d`) | M1 | Master §11; User §1, §3; Survey 3 |
| 8 | Sky, Clouds, Horizon Fog, Block Outline & Crack Overlay | Day/night sky gradient, sun/moon/clouds, horizon fog, thin black target wireframe, 10-stage break crack decals | M1 | Master §2, §11; User §3 |
| 9 | Player Postures, Hitboxes, Speeds & AABB Physics | `0.6×1.8×0.6` (`eye=1.62`, walk `4.32`, sprint `5.61`, fly `10.89`), `0.6×1.5×0.6` (`eye=1.27`, sneak `1.30`, edge clamp), `0.6×0.6×0.6` (`eye=0.40`), `0.5` step-height, `~1.25` jump, ice friction, soul sand slow | M1 | Master §5; Survey 1 |
| 10 | Raycasting, Reach (`4.5`/`5.0`/`3.0`) & Break/Place Core | Eye-height 3D DDA voxel traversal + entity ray; break hold w/ reset on release/switch; face-aware placement w/ player hitbox check; sneak places on interactive blocks | M1 | Master §5; Survey 1 |
| 11 | F5 Camera Perspectives, Dynamic FOV & Visible Hand | 1st-person hand/item + F5 3rd-person follower & front views w/ terrain collision raycast; sprint/Speed dynamic FOV | M1 | Master §11; User §3 |
| 12 | HUD, F3 Debug Overlay, Start/Pause Menus & View Distance | Crosshair, 9-slot hotbar, F3 (FPS, TPS, XYZ, facing, biome, light, chunks), Start/Pause menus (`ESC` pauses sim; `4..16` RD, default `6`, `?rd=4&dpr=1` test profile) | M1 | Master §11; User §3 |
| 13 | Procedural WebAudio Engine (`7×4` Block Sounds) | WebAudio synthesis for 7 material groups (`stone, wood, grass, sand, glass, metal, wool`) × 4 actions (`step, mine, break, place`) | M1 | Master §11; User §3 |
| 14 | Chat Console & Core Slash Commands | Chat UI (`T`/`/`) + `/gamemode`, `/tp`, `/time`, `/seed`, `/help` (completed with `/give`, `/weather` in M2/M3) | M1 | User §4; Survey 1 |
| 15 | Web Worker Chunk Gen & Meshing Pool | `src/workers/chunkWorker.ts` zero-copy `ArrayBuffer` offloading for chunk generation & greedy meshing + sync Node fallback | M2 | User §1; Survey 3 |
| 16 | Dynamic Chunk Loader (`renderDistance` vs `simulationDistance`) | Dynamic streaming/unloading around player in separate View (`4..16`) & Simulation distances | M2 | Master §2; Survey 1 |
| 17 | Seeded Multi-Noise Terrain, 3D Caves & Aquifers | `simplex-noise` + Mulberry32: Continentalness, Erosion, Peaks/Valleys, Temp, Humidity, Depth + 3D density overhangs, Cheese/Spaghetti/Noodle caves, water/lava aquifers | M2 | Master §3; Survey 1 |
| 18 | Depth Stratification & 10 Overworld Biomes + Tint | Bedrock `-64..-60`, Deepslate `<=0`, 10 biomes (`plains, forest, desert, taiga, jungle, swamp, mountains, ocean, mushroom_island, deep_dark`) + dynamic grass/foliage/water RGB tint | M2 | Master §3, §11; Survey 1 |
| 19 | Ore Distribution Profiles (8 Overworld Ores) | Triangular/uniform veins (`Coal, Iron, Copper, Gold, Redstone, Lapis, Diamond, Emerald` mountains-only) in Stone/Deepslate | M2 | Master §3; Survey 1 |
| 20 | Decoration Pass (Trees, Flora, Springs, Snow) | Biome-matched trees (log-linked leaves), grasses, flowers, mushrooms, water/lava springs, snow layers | M2 | Master §3; Survey 1 |
| 21 | Dual `0..15` BFS Flood-Fill Lighting | Vertical skylight `15` + `-1` lateral spread (scaled by time/weather) + Manhattan `-1` blocklight (`Glowstone/Lantern/Lava=15, Torch=14, SoulTorch=10, RedstoneTorch=7`), dark-BFS removal | M2 | Master §4; Survey 1 |
| 22 | Hardness, Blast Resistance & Tool Harvest Tiers | `Hand -> Wood -> Stone -> Iron -> Diamond -> Netherite` + fast/fragile `Gold`, preferred tools (`Pickaxe, Axe, Shovel, Hoe, Shears`), missing tier slows + zero drop, airborne/submerged slow | M2 | Master §4; Survey 1 |
| 23 | Gravity Blocks & Falling Block Entities | Sand, Gravel, Anvils, Concrete Powder spawn FallingBlockEntity when unsupported; re-solidify on solid ground or drop item on non-solid (Torch) | M2 | Master §4, §8; Survey 1 |
| 24 | Water & Lava Fluid Physics + Interactions | Water (`8` range, `5` ticks, `5`-block edge search, `>=2` infinite source over solid/water); Lava (`4`/Overworld `30`t, `8`/Nether `10`t, no inf); Water+LavaSource->Obsidian, Water+FlowLava->Cobble, LavaAbove+Water->SmoothStone; buoyancy & bubble columns | M2 | Master §4, §5, §10; Survey 1 |
| 25 | Random Ticks, Day-Night Cycle & Weather (`/weather`) | `3` random ticks/sub-chunk/tick (crops, grass/mycelium spread, leaf decay, ice melt, fire spread, copper oxidation); `24,000`-tick cycle; Clear/Rain/Snow/Thunder (rain extinguishes fire & hydrates farmland; thunder spawns lightning & daytime dark); `/weather` command | M2 | Master §2; Survey 1, §4 |
| 26 | All 5 Game Modes (Survival, Hardcore, Creative, Adventure, Spectator) | Full mode rules: Survival death drops (5m), Hardcore hard-lock & no respawn, Creative infinite/fly/instant-break, Adventure `CanDestroy`/`CanPlaceOn` tool gating, Spectator no-clip/entity POV | M3 | Master §1; Survey 1 |
| 27 | Fall Damage Formula & Mitigation Modifiers | `max(0, floor(fallDistance - 3))` when `>3`; Water/Cobweb/Slime(bounce)/Ladder `0%`; Hay Bale `-80%`; Bed `-50%`; Feather Falling `+3 EPF/lvl`; Slow Falling | M3 | Master §5, §6; Survey 1 & 2 |
| 28 | Survival Vitals (Health, i-Frames, Hunger, Saturation, Exhaustion, Oxygen) | `20` HP, `10`-tick i-frames, `20` Hunger/Saturation/Exhaustion (`4.0` threshold), fast (`10`t) & slow (`80`t) regen, `<7` sprint lock, difficulty-capped starvation, `300`-tick O2 (`2` HP/s drown) | M3 | Master §6; Survey 2 |
| 29 | Combat System & Exact 2-Stage Armor/Toughness/EPF Math | Weapon attack cooldowns, `150%` free-fall crits, sword sweeping, sprint knockback, shield front block & `5s` axe disable, exact Stage 1 ($a, t$) & Stage 2 (EPF) damage equations, all 14 status effects (Poison stops `1` HP; Wither lethal), Offhand Totem of Undying | M3 | Master §6; Survey 2 |
| 30 | Inventory (`36+4+1+2×2`), Stacking, Items & `/give` | 9 hotbar + 27 backpack + 4 armor + 1 offhand + `2×2` grid; `64/16/1` stack limits; Dropped Items (`5`-min despawn); full `/give` command + HUD bars (hearts, armor, hunger, air, XP) | M3 | Master §7, §11; Survey 2 |
| 31 | Shaped (incl. Mirrored) & Shapeless Crafting + Block Entities | `2×2` & `3×3` Crafting Table, Chests, Signs, Spawners; Container menus keep 20 TPS simulation running in singleplayer | M3 | Master §4, §7, §11; Survey 2 |
| 32 | Furnace, Blast Furnace, Smoker, Enchanting, Anvil, Brewing, Smithing & XP | Coal `1,600`t/`8` items, `200`t vs `100`t smelting; `15`-bookshelf (`1` air gap) Lv `30` Enchanting Table + Lapis; Anvil repair/merge/books/rename + prior-work penalty; Brewing Stand + modifiers + Splash/Lingering; Smithing Table Diamond+Template+Netherite; XP Orbs | M3 | Master §7; Survey 2 |
| 33 | Persistence (IndexedDB + World File Export/Import) | Separated 3-part save model (Metadata, Player State, Modified Chunks + Block/Active Entities only) in IndexedDB + JSON Export/Import validation; unmodified chunks regenerate from seed | M3 | Master §11; User §4; Survey 1 |
| 34 | Mob Spawning, Despawning, Caps & Goal-Selector 3D AI | `24..128` sphere, `>128` instant / `>=32` random despawn (named/tamed/villagers immune), `Blocklight==0` + dark skylight + solid top face, Caps (`70/10/20/15`), Goal-Selector + 3D A* pathfinding (jump, avoid lava/cliffs) | M4 | Master §8; Survey 2 |
| 35 | Passive, Neutral & Hostile Mobs + Vehicles | Passive (`Cow, Pig, Sheep, Chicken, Squid` + breeding/growth + `Cod/Bat` cap types); Neutral (`Wolf, Bee, Iron Golem, Enderman` gaze/teleport/block-pickup, `Spider`); Hostile (`Zombie, Skeleton` sunburn/strafe, `Creeper` `1.5s` fuse/water-safe, `Witch, Slime, Guardian`); Boats & Minecarts | M4 | Master §8; Survey 2 |
| 36 | Villager Daily Schedule, Trading, Curing & Iron Golems | Bed <-> Workstation <-> Square cycle, multi-tier Emerald trading, dynamic supply/demand & zombie-curing discounts, Iron Golem defense summoning, Villager Trading UI | M4 | Master §8; Survey 2 |
| 37 | Overworld Structures (All 8 Named Types) | Villages, Temples, Mineshafts, Dungeons w/ Spawners, Shipwrecks, Ocean Monuments (+ Guardians), Strongholds w/ End Portal, Ancient Cities (+ Deep Dark) with loot chests | M4 | Master §3, §8, §10; Survey 1 & 2 |
| 38 | Entity Hierarchical Rendering, 3D Spatial Audio & Cave Mood | Rigged 3D models (player, mobs, items, projectiles, boats, minecarts), WebAudio 3D `PannerNode` attenuation, dimension ambient music, cave mood counter | M4 | Master §11; Survey 1 & 2 |
| 39 | Redstone Core (`0..15`, `2`-Tick Clock, Hard vs Soft Power) | Signal decay `-1`/dust, Redstone tick = `2` game ticks, Hard vs Soft solid-block power propagation, all signal emitters (`Lever, Button, Pressure Plate, Daylight Sensor, Observer 1-tick, Tripwire, Target Block`) | M5 | Master §9; Survey 2 |
| 40 | Redstone Logic (Torch, Repeater, Comparator) | Torch NOT gate (+ burnout guard), Repeater diode (`1..4` RS ticks, side-lock latch), Comparator (`compare`, `subtract`, container fullness `0..15`) | M5 | Master §9; Survey 2 |
| 41 | Redstone Actuators, Transport, Pistons & Primed TNT | Doors, Trapdoors, Lamps, Note Blocks, Dispenser (active use), Dropper, Hopper (`2.5` items/s, Redstone lock), Pistons & Sticky Pistons (`12`-block push limit + Slime/Honey adhesion), Primed TNT (`80`-tick fuse, water-safe) | M5 | Master §9, §4, §8; Survey 2 |
| 42 | The Nether (`4×5` Portal, `1:8` Scale, Terrain, Mobs & Loot) | Obsidian `>=4×5` portal ignition + `1:8` linking; `Y=0..127` bedrock roof, `Y=31` lava ocean, `8`-block/`10`t lava, water vaporizes, beds explode; Nether Wastes/Crimson/Soul Sand; Blaze, Ghast, Zombified Piglin, Piglin bartering, Wither Skeletons, Nether Fortresses, Bastions, Ancient Debris | M6 | Master §10, §4, §8; Survey 2 |
| 43 | Wither Boss & Beacon (`Leuchtfeuer`) | Wither summoning (`4 Soul Sand + 3 Wither Skulls`), 2-phase boss AI + HUD boss bar, drops Nether Star; Beacon construction & status effect aura | M6 | Master §6, §8, §10; Survey 2 |
| 44 | The End, Stronghold Homing, Ender Dragon & Outer Endgame | Thrown Eyes of Ender homing; `12`-eye End Portal; central End Stone island + Obsidian Pillars + healing End Crystals; Ender Dragon multi-phase boss fight + Dragon's Breath; Return Portal + Credits -> continue; End Gateway -> Outer End Islands, End Cities, Shulkers + Shulker Boxes, **Elytra** + Firework Rocket flight | M6 | Master §10, §5, §7, §11; Survey 2 |

---

## Milestones

| # | Name | Scope | Dependencies | Status |
|---|---|---|---|---|
| **M1** | Bootstrap, Core Voxel World, Atlas & Player Sandbox | Repo setup (`README.md`, MIT `LICENSE`, `.gitignore`, ESLint purity), `i18n` (`de`/`en`), `16×16` procedural Texture Atlas, AO-aware Greedy Mesher + custom WebGL2 shader, Sky/Clouds/Fog/Outline/Cracks, `20 TPS` loop, `16×16×384` chunks, AABB physics & DDA raycast, F3/F5/Dynamic FOV, WebAudio `7×4`, Start/Pause/Hotbar, `/gamemode`, `/tp`, `/time`, `/seed`; green `npm run check && npm run test:e2e` -> commit & push to `main` | none | DONE |
| **M2** | Web Workers, Multi-Noise Worldgen, Biomes, Dual Light & Fluids | `chunkWorker` pool, `simplex-noise` terrain + 3D caves + aquifers, Bedrock/Deepslate, 10 Overworld biomes + climate tint, 8 ores, trees/flora, Dual `0..15` BFS lighting, tool harvest tiers, falling gravity blocks, Water & Lava flow/interactions, random ticks (`3`/sub-chunk/tick), 24k day/night + Clear/Rain/Snow/Thunder + `/weather`; commit & push to `main` | M1 | IN_PROGRESS |
| **M3** | Survival, Combat, Processing Stations & IndexedDB Persistence | All 5 game modes, Health/Hunger/Saturation/Exhaustion/O2, cooldowns/crits/sweep/shield, exact Armor+Toughness+EPF formulas, 14 status effects, Fall damage + mitigators, `36+4+1+2×2` inventory, crafting (`3×3` shaped+mirrored/shapeless), Furnaces (`200`/`100`t), Enchanting (`15` shelves/Lv30), Anvil, Brewing, Smithing (Netherite), XP orbs, Totem, `/give`, IndexedDB delta save + Export/Import JSON; commit & push to `main` | M2 | PLANNED |
| **M4** | Entities, Mob Spawning/AI, Villagers & Overworld Structures | `24..128` spawn sphere, `>32`/`>128` despawn, caps (`70/10/20/15`), Goal-Selector + 3D A*, Passive/Neutral/Hostile mobs + breeding, Villager schedule/trades/curing/Iron Golem, Boats/Minecarts, all 8 Overworld structures + loot, 3D entity models, 3D `PannerNode` audio & cave mood; commit & push to `main` | M3 | PLANNED |
| **M5** | Complete Redstone Logic, Pistons, Hoppers & Automation | `0..15` signal decay, `2`-tick Redstone clock, Hard vs Soft power, 7 emitters (incl. Observer `1`-tick), Torch NOT, Repeater (`1..4`t + lock), Comparator (compare/subtract/container), Doors/Lamps/Note Blocks/Dispenser/Dropper/Hopper (`2.5`/s + lock), Pistons/Sticky (`12`-block + Slime/Honey), Primed TNT (`80`t); commit & push to `main` | M4 | PLANNED |
| **M6** | Nether, The End, Wither & Ender Dragon Bosses & Endgame | Nether (`>=4×5` portal, `1:8`, `Y=127`/`31`, vaporize water, bed explosion, Fortresses/Bastions/Debris/Nether mobs), Wither Boss + Beacon, Stronghold Eye homing + `12`-eye End Portal, End Island + Crystals + Ender Dragon + Credits + End Gateway + End Cities + Shulkers + Shulker Boxes + Elytra + Fireworks; commit & push to `main` | M5 | PLANNED |
| **E2E** | E2E Testing Track (Opaque-Box Tiers 1–4 Suite) | Independent requirement-driven Playwright + opaque-box suite in `TEST_INFRA.md` & `tests/e2e/suite/` covering all 44 features (`>=5` Tier 1 + `>=5` Tier 2 per feature, Tier 3 pairwise, Tier 4 real-world scenarios); publishes `TEST_READY.md` | Parallel (bootstraps `TEST_INFRA.md` & specs while `M1` sets up repo; executes progressively once `M1` lands) | IN_PROGRESS |
| **M7** | Final Milestone: Tiers 1–4 E2E Pass + Phase 2 Tier 5 Adversarial | Phase 1: run & fix any Tiers 1–4 E2E failures sequentially; Phase 2: white-box Challenger-initiated Tier 5 adversarial edge-case hardening until zero gaps; final clean `main` commit & push + Victory Audit report to Sentinel | M6, E2E (`TEST_READY.md`) | PLANNED |

---

## Interface Contracts

### 1. Block & Chunk Storage (`src/sim/registry/blocks.ts`, `src/sim/world/chunk.ts`)
- `DimensionId = 'overworld' | 'nether' | 'the_end'`
- `BlockStateId = number` (`uint16`, `0 = air`)
- `SoundGroup = 'stone' | 'wood' | 'grass' | 'sand' | 'glass' | 'metal' | 'wool' | 'netherrack' | 'snow' | 'water' | 'lava'`
- `SubChunkData`: `{ sy, blocks: Uint16Array(4096), light: Uint8Array(4096) /* hi=sky, lo=block */, nonAirCount }` with index `(ly << 8) | (lz << 4) | lx`.
- `ChunkColumnData`: `{ dimension, cx, cz, biomes: Uint8Array(256), heightmap: Int16Array(256), subChunks, blockEntities: Map<number, BlockEntityData>, dirtyMeshMask, dirtyPersist }`.

### 2. Simulation Boundary (`src/sim/simulationWorld.ts`)
- `ISimulationWorld`: `stepTick(input: PlayerInputTick): SimulationSnapshot`, `applyGeneratedChunk(chunk: ChunkColumnData)`, `openContainerAction(action: InventoryAction)`, `executeCommand(rawCommand: string): CommandResult`, `exportSaveDelta(): WorldDeltaSnapshot`.
- `SimulationSnapshot`: `{ tick, dayTime, weather, dimension, player, targetBlock, entities, bossBar, events }`.

### 3. Worker Transfer Protocol (`src/workers/protocol.ts`)
- `generateChunk` -> transferable `biomes`, `heightmap`, `subChunks[]` (`blocks`, `light` `ArrayBuffer`s), `blockEntities`, `pendingSpawns`.
- `meshSubChunk` (`18×18×18` padded neighborhood) -> transferable `SubChunkMeshBuffers` (`opaque`, `cutout`, `translucent` pass TypedArrays: `positions, normals, localUvs, tileBounds, colors, lights, indices`).

### 4. Opaque-Box UI, URL & `data-testid` Contract
- **URL Parameters**: `?rd=4` (`4..16`, normal default `6`), `?dpr=1`, `?seed=<n>`, `?lang=de|en`, `?autostart=1`.
- **Stable `data-testid` attributes**:
  - Menus/Settings: `start-screen`, `btn-new-world`, `input-world-seed`, `select-gamemode`, `slider-render-distance`, `select-language`, `btn-start-world`, `pause-menu`, `btn-resume`, `btn-save-quit`, `btn-export-world`, `input-import-world`.
  - HUD & F3: `game-canvas`, `hud-hotbar`, `hud-slot-0..8`, `hud-health`, `hud-armor`, `hud-hunger`, `hud-air`, `hud-xp-level`, `hud-bossbar`, `chat-log`, `chat-input`, `f3-overlay`, `f3-fps`, `f3-tps`, `f3-coords`, `f3-facing`, `f3-biome`, `f3-light`, `f3-chunks`, `f3-dimension`, `f3-gamemode`.
  - Container/Screen overlays: `screen-inventory`, `screen-crafting`, `screen-furnace`, `screen-chest`, `screen-enchanting`, `screen-anvil`, `screen-brewing`, `screen-smithing`, `screen-trading`, `screen-gameover`, `screen-credits`.
- **Headless Camera & Input Fallback**: `inputController.ts` uses Pointer Lock when active and supports mouse drag / keyboard arrow look + clean focus management so Playwright E2E works reliably in Chromium without pointer-lock traps.

### 5. Resolved Specification Decisions (Single Source of Truth)
1. **Day-Night Ticks**: Use exact integer tick intervals `0..12000`, `12000..13000`, `13000..23000`, `23000..24000`.
2. **Fall Damage**: Literal `Math.max(0, Math.floor(fallDistance - 3))` for `fallDistance > 3`.
3. **Lava Falling Into Water**: Emits `smooth_stone` (`Glatter Stein`) per literal spec §4 (`Water + LavaSource -> obsidian`, `Water + FlowingLava -> cobblestone`, `LavaAbove + Water -> smooth_stone`).
4. **Hardcore & Creative**: Hardcore locks `'hard'` & disables respawn (spectate/delete); Creative breaks any block in 1 click (including Bedrock) with `5`-tick repeat hold cooldown, `5.0` block reach, `3.0` entity reach.
5. **Combat & Damage**: I-frames (`10` ticks) apply differential `max(0, new - lastDamage)` if `new > lastDamage`; Shields block `100%` frontal melee/projectiles (`0` HP) and get disabled `100` ticks (`5s`) by frontal Axe hits; Poison stops at `1` HP; Wither kills to `0` HP; Void bypasses both Armor Stage 1 & EPF Stage 2; Fast Furnace/Smoker burn fuel at `2x` tick speed (`1` Coal = `8` items).
6. **Redstone**: `1` Redstone tick = `2` game ticks; Observer emits a `1`-Redstone-tick (`2` game ticks) pulse; strict adjacency + Hard/Soft Power (no unintended QC bugs); Slime & Honey do not stick to each other; immovable blocks = `bedrock, obsidian, end_portal_frame, extended_piston, chest, furnace, blast_furnace, smoker, hopper, dispenser, dropper, spawner, enchanting_table, brewing_stand, beacon`.
7. **Nether & End**: Beds explode on use in **both** Nether and The End; Nether portal linking searches `128` blocks and clamps safe destination `Y` inside `5..120` (spawning obsidian safety pad if over `Y=31` lava ocean).

---

## Write Ownership & Git Milestone Policy
- **Implementation Track** (`M1`–`M6`, `M7`) exclusively owns: `README.md`, `LICENSE`, `.gitignore`, `package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `playwright.config.ts`, `eslint.config.mjs`, `index.html`, `src/**`, `tests/unit/**`, `tests/e2e/smoke/**`.
- **E2E Testing Track** exclusively owns: `TEST_INFRA.md`, `TEST_READY.md`, `tests/e2e/suite/**` (including its own `tests/e2e/suite/playwright.suite.config.ts`). It MUST NOT modify `src/`, `package.json`, or `playwright.config.ts`.
- **Git Commits on `main`**: Only after a milestone gate passes (`Gate Result: **PASS**`) with `npm run check && npm run test:e2e` exiting `0`, path-stage verified Implementation files + `PROJECT.md` + `README.md`/`LICENSE` (explicitly excluding `.agents/`, `node_modules/`, `dist/`, `test-results/`, `playwright-report/`, and unfinished `tests/e2e/suite/` WIP) and push cleanly to `origin/main`.
