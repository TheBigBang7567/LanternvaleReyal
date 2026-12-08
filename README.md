# 🏮 Lantern Vale

A **fast-paced voxel open-world combat game** built with **Babylon.js + TypeScript**.
Everything is made of cubes: the terrain, the knight, the enemies, the lanterns, even the particles.

> **Play the prototype:** `npm install && npm run dev` → http://localhost:5173

---

## 🎮 Controls

| Action | Input |
| --- | --- |
| Move | `W A S D` / arrows |
| Look | Mouse (pointer lock; drag-to-look if blocked) |
| Light attack (3-hit combo) | `Left click` or `J` |
| Heavy attack (stagger + more damage) | `Right click` or `K` |
| Guard / parry (hold) | `F` or `C` |
| Lock on / release | `Tab` or `Middle click` |
| Jump | `Space` |
| Dash (i-frames, perfect-dodge window) | `Shift` |
| Release mouse | `Esc` |

Pick up 🏮 **lantern shards** dropped by enemies — they heal you.
Fight 🟢 **Slimes** and the 🗿 **Vale Golem** (boss). Kill the golem and a new, bigger wave arrives.

---

## ✅ What's built (M0 – M3)

### M0 — Foundation
- Vite + TypeScript + Babylon.js, strict mode, zero-asset build.
- Dusk skybox (procedural gradient), exponential fog, moon, glow layer, tone mapping.
- DOM HUD: HP / stamina bars, combo counter, boss health bar, toasts, damage vignette, floating damage numbers.

### M1 — Voxel world
- Seeded value-noise + fBm heightmap (96×96 voxels), flattened spawn plaza.
- **Chunked thin-instance rendering**: one mesh per `chunk × voxel type`, thousands of cubes per draw call.
- Biome-by-height materials (sand → grass → stone → snow), dirt/stone strata, procedurally scattered trees and rocks.
- 14 hand-placed lantern posts with pooled point lights that follow the player (only the 10 nearest are lit).
- Bilinear heightmap collision — no physics engine needed for terrain.

### M2 — Player
- Procedural voxel knight (body, hat + head lantern, arms, legs, sword) with walk/air/attack/dash poses.
- Camera-relative movement, third-person orbit camera with terrain-aware collision and smoothing.
- Jump, stamina-gated dash with invulnerability frames, knockback.

### M3 — Combat
- 3-hit light combo with input buffering + a heavy attack; arc + range hit detection in the facing direction.
- Hitstop, camera shake, pooled voxel particles (hit bursts, slash arcs), synthesized WebAudio SFX.
- Enemy state machine: idle wander → chase → windup → strike → recover, plus stagger and death.
- Two enemy types with distinct scale, speed, damage and animation; boss health bar and wave escalation.
- Shard drops with magnet pickup, healing, and score tracking.

---

## ⚔️ Combat depth (M6)

Four systems layered over the M3 combo, all resolved in `Player`/`Game`:

### Guard & parry
Hold **`F`** to guard. A *fresh* press opens a **220 ms perfect-parry window** —
`Player.tryGuard()` returns one of four outcomes:

| Result | Effect |
| --- | --- |
| `parry` | Hit negated, attacker **staggered** (their wind-up is cancelled), **riposte window** opens |
| `block` | Hit negated, 18 stamina spent |
| `broken` | Stamina hit zero: guard shatters, the hit lands **25 % harder** and guarding is locked out ~1 s |
| `null` | Hit came from behind (dot < 0.05) — always lands |

Guarding drains 16 stamina/s, suppresses regen, and cuts move speed to 35 %.
Attacking cancels the guard. The HUD shows a **GUARD** pill that flips to a gold
**PARRY!** during the window, so the timing is visible.

### Riposte
A parry opens 1.5 s of riposte: the next swing deals **×2** damage (34 → 68 on a
heavy). The multiplier rides on `AttackEvent.multiplier`, so resolution stays in one place.

### Perfect dodge
Dash i-frames already existed — now they're rewarded. If a hit lands while dashing,
`Game.onPerfectDodge()` fires: **0.45 s slow-mo** (time scale 0.42), stamina refund,
white burst, and a 1.8 s **×1.5** empowered swing.

### Lock-on
**`Tab`** (or middle-click) locks the best target within 26 u, biased toward what
you're already facing. While locked: a spinning gold ring marks the target, the
camera swings behind you relative to it, and the knight squares up so strafing
still faces the enemy. The lock drops on death, or beyond 34 u.

Parries and perfect dodges also feed a short **hit-stop** + slow-mo on top of the
existing `hitstop` scaling, so the impact reads.

`scripts/combat-check.ts` validates the whole matrix headlessly (`COMBAT OK`).

## 🕯️ The Vale Dungeon (M4)

A real tile-built level beneath the shrine, assembled from the Kenney **Mini Dungeon**
set by `src/world/Dungeon.ts`:

```
shrine pit (surface, x -1.5..1.5 · z -15.5..-12.5)
        │  fall or step on the blue pad
        ▼
entry hall ── corridor ── guard hall ── corridor ── ORC BRUTE ARENA
 (rows 0-5)   (6-11)       (12-17)        (18-20)      (21-31)
```

- **21 × 32 tile grid**, 15 units below the vale (`floorY ≈ -7.5`).
- **Merged geometry**: ~700 tile placements are baked into one mesh per tile type,
  so the whole level costs a handful of draw calls.
- **Layer-aware collision**: `VoxelWorld.getGroundHeight(x, z, y)` hands the query to
  the dungeon when you're below the surface, and `isBlocked()` turns solid tiles into
  walls (with axis-separated sliding for player and enemies).
- **Carved shaft**: the terrain generator skips the 3×3 shrine footprint, so there is
  a genuine hole to fall through — no invisible floor.
- **Portal pads**: glowing discs teleport you down from the shrine and back up again.
- **Boss arena**: the Orc Brute spawns at `arenaCenter`, framed by columns, a gate,
  banners, torches and pooled point lights.

### Ceiling & atmosphere

- **Ceiling** — flipped floor tiles at wall height (3.3u, matching the 3×-scaled walls)
  cover every room, merged into the same tile batches, and are skipped directly under
  the shrine shaft so the entrance stays open to the sky.
- **Atmosphere crossfade** (`Game.updateAtmosphere`) blends the whole scene between dusk
  and torchlight as you enter/leave the dungeon: hemisphere + sun intensity and colour,
  exp² fog density (0.016 → 0.055) and colour, clear colour, glow (0.65 → 1.15),
  exposure, sky visibility, and a **personal warm point light** that fades in with you.
- **Torch flicker** — each dungeon point light wobbles on layered sine noise.
- **Dust motes** — a sprite particle system drifts around the player underground.
- **Audio** — a filtered 55 Hz / 82.5 Hz drone crossfades in, with occasional settling
  creaks, so the dungeon sounds different from the vale.

### Dungeon population — the guard hall encounter

The dungeon isn't random-spawn territory any more; it runs an authored encounter
owned by `src/game/Encounter.ts`.

| Phase | What happens |
| --- | --- |
| **idle** | The hall is quiet. Walking past row 8 wakes it. |
| **guards** | A portcullis **slams down** at the arena mouth (`VoxelWorld.blockers` runtime collider) and 4 critters rise in the guard hall. |
| **boss** | Clear the guards → the gate grinds open → the **Orc Brute** walks out of the dark. |
| **loot** | Kill it → a chest crashes into the far end of the arena. |
| **cleared** | Step on the chest: **+22 shards, +45 HP**, gold burst. 26 s later the next wave begins. |

**Two phases.** At 50 % health the Brute *enrages* — `Enemy.enrage()` gives it
+45 % speed, +30 % damage, faster recoveries, a red-hot emissive tint, and a new
**ground slam**: it plants its feet, telegraphed by a glowing wind-up, then sends
out a 5.4u shockwave. The ring damages anyone on the ground inside it — **jump to
dodge**, so the movement kit is the answer to the attack.

Every wind-up now glows hot (`Enemy.telegraph`), so swings are readable instead
of instantaneous.

**Waves.** Each cleared wave raises the boss HP scale (+28 % per wave) and the
guard count (`4 + wave × 2`, capped at 10), both derived from the pure
`encounterLayout(dungeon, wave)` helper so they can be validated headlessly.

### Monster placement

`Game.randomSpawnPos()` is now **player-relative** instead of world-origin-relative:

- picks a ring 12–34 units around the **player**, not `(0,0)`;
- rejects dungeon walls, out-of-bounds and carved voids;
- spawns on the player's current layer — dungeon critters inside the dungeon,
  surface critters outside;
- ground height is resolved with the y-aware query so nothing floats or sinks.

`scripts/dungeon-check.ts` asserts all of it headlessly: shaft open, floor claims
ground, walls block, **264/264 floor tiles reachable**, arena walkable, 300/300
spawn samples valid, and the whole encounter layout — guards inside the guard hall,
boss and chest on open arena floor, the portcullis splitting rows 20/21, and the
gate collider sealing then releasing the arena mouth.

## 🎨 Art & audio (CC0)

The prototype originally ran on fully procedural art. It now streams real **CC0**
GLB characters, props, sprites and samples — see [CREDITS.md](CREDITS.md).

| System | Implementation |
| --- | --- |
| Models | `src/assets/AssetLibrary.ts` — loads each GLB once, then instantiates skeleton- and animation-aware clones; normalises height and plants feet on the ground |
| Animation | `AnimationRig` picks clips by forgiving name matching (`idle`, `walk`, `sprint`, `attack-melee-right`, `RatArmature\|Rat_Run`, …) |
| Player | Mini Dungeon knight + sword parented to the `arm-right` bone |
| Enemies | Quaternius critters (rat / spider / wasp / frog / snake) + a scaled **Orc Brute** boss |
| World dressing | Lantern shrine (Mini Arena), dungeon props, Nature Kit foliage, Castle Kit gate |
| Audio | `src/game/AudioBank.ts` plays Kenney RPG + Impact samples, with the old WebAudio synth as fallback |
| VFX | Kenney Particle Pack sprites wired into pooled `ParticleSystem` bursts |

Every model load is optional: if an asset is missing or blocked, the game silently keeps
the procedural stand-in instead of breaking.

## 🗺️ Roadmap (next milestones)

| Milestone | Contents |
| --- | --- |
| **M4 — Streaming world** | Replace the fixed 96² island with an infinite chunk grid (load/unload around the player, LOD for distant chunks, worker-thread meshing). |
| **M5 — Biomes & landmarks** | Noise-driven biomes (mire, pinewood, ashlands), ruined shrines, lantern villages with NPCs, a boss arena. |
| ~~**M6 — Combat depth**~~ | ✅ lock-on, guard/parry, riposte, perfect dodge, attack telegraphs. Still open: weapon movesets, elite variants, ranged lantern-bolt. |
| **M7 — Progression** | Shard economy, lantern upgrades, ability tree, loot rarity, save/load (localStorage → backend later). |
| **M8 — Presentation** | Day/night cycle driven by lit lanterns, dynamic music, screen-space outlines, post FX, mobile/touch controls. |
| **M9 — Online** | Supabase-backed accounts & leaderboards, then co-op via a lightweight authoritative server. |

---

## 🧱 Project layout

```
src/
  main.ts                 boot + start screen + DOM glue
  style.css               HUD / start screen styling
  game/
    Game.ts               engine, scene, camera, spawning, game loop, combat resolution
    Input.ts              keyboard/mouse + pointer lock (drag fallback)
    Effects.ts            pooled voxel particles, fireflies, shockwave rings
    Encounter.ts          guard hall → portcullis → 2-phase boss → chest → waves
    Shards.ts             lantern shard pickups (magnet, bob, lifetime)
    Sound.ts              Kenney samples + WebAudio synth fallback, dungeon drone
  world/
    Noise.ts              seeded value noise + fBm
    VoxelWorld.ts         heightmap, chunk meshing, lanterns, height queries
  player/
    Player.ts             movement, dash, combo, guard/parry, riposte, lock facing
  enemies/
    Enemy.ts              slime + golem models, AI state machine, damage/knockback
  assets/
    AssetLibrary.ts       GLB loading, instancing, height normalisation, animation rigs
  game/
    AudioBank.ts          sample playback (HTMLAudio clones)
  world/
    Dungeon.ts            tile-built underground level, collision + arena queries
    EncounterLayout.ts    pure (Babylon-free) encounter positions + wave scaling
    Props.ts              hand-placed shrine/dungeon/nature/castle props
  ui/
    HUD.ts                bars, combo, boss bar, toasts
scripts/
  smoke.ts                headless state-machine test (Babylon NullEngine)
  combat-check.ts         guard/parry/riposte/perfect-dodge/lock-on assertions
```

## 🛠️ Scripts

```bash
npm run dev      # dev server on 0.0.0.0:5173
npm run build    # tsc typecheck + production bundle
npm run preview  # serve the production build
npx tsx scripts/smoke.ts        # headless world/AI/combat smoke test
npx tsx scripts/asset-check.ts  # parses every bundled GLB, checks textures + animations
npx tsx scripts/dungeon-check.ts # layout, collision, spawns + encounter layout/gate
npx tsx scripts/combat-check.ts  # guard, parry, riposte, perfect dodge, lock-on
```

## ⚡ Performance notes

- Terrain = thin instances grouped per chunk/type; ~250 draw calls for the whole vale.
- Particles, fireflies, shards and lantern lights are pooled — no per-frame allocation.
- Only the 10 nearest lanterns own point lights.
- No physics library: heightmap collision + hand-tuned gravity.
