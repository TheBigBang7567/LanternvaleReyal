// Headless dungeon validation: layout connectivity, collision queries, spawn
// placement and the carved shrine shaft. Run: npx tsx scripts/dungeon-check.ts
import { NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { VoxelWorld } from '../src/world/VoxelWorld';
import { Dungeon, dungeonCarveRects, DUNGEON_COLS, DUNGEON_ROWS } from '../src/world/Dungeon';

(globalThis as any).window ??= { addEventListener: () => {}, removeEventListener: () => {} };
(globalThis as any).document ??= { addEventListener: () => {}, removeEventListener: () => {} };
(globalThis as any).navigator ??= { userAgent: 'node' };

const engine = new NullEngine();
const scene = new Scene(engine);

// Dungeon only needs preload/spawn; the real GLBs need a browser fetch.
const fakeAssets = {
  preload: async () => 0,
  spawn: async () => null,
} as any;

const world = new VoxelWorld(scene, dungeonCarveRects());
const dungeon = new Dungeon(scene, world, fakeAssets);
await dungeon.build();
world.dungeon = dungeon;

const failures: string[] = [];
const check = (ok: boolean, label: string, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

console.log(`surface y=${dungeon.surfaceY.toFixed(2)}  floor y=${dungeon.floorY.toFixed(2)}`);
console.log(
  `arena center (${dungeon.arenaCenter.x.toFixed(1)}, ${dungeon.arenaCenter.z.toFixed(1)})  ` +
    `exit pad (${dungeon.exitPad.x.toFixed(1)}, ${dungeon.exitPad.z.toFixed(1)})`,
);

// ---- 1. the shrine shaft is open -----------------------------------------
const shaftGround = world.getGroundHeight(0, -14, dungeon.surfaceY + 0.5);
check(shaftGround < -100, 'shaft is open (no invisible floor)', `ground=${shaftGround}`);

// ---- 2. ground switches to the dungeon below ------------------------------
const entryGround = world.getGroundHeight(0, -16, dungeon.floorY + 0.5);
check(
  Math.abs(entryGround - dungeon.floorY) < 0.01,
  'dungeon floor claims ground underground',
  `${entryGround.toFixed(2)}`,
);
const surfaceGround = world.getGroundHeight(0, -16, dungeon.surfaceY + 0.5);
check(surfaceGround > 0, 'surface still solid outside the shaft', `${surfaceGround.toFixed(2)}`);

// ---- 3. walls block ------------------------------------------------------
const wallBlocked = world.isBlocked(-2, -13, dungeon.floorY); // cell (8,0) is solid rock
const corridorOpen = !world.isBlocked(0, -16, dungeon.floorY);
check(wallBlocked, 'wall cells block movement');
check(corridorOpen, 'walkable cells stay open');
check(!world.isBlocked(0, -16, dungeon.surfaceY + 0.5), 'surface walking is never blocked');

// ---- 4. layout connectivity ---------------------------------------------
const cellCenter = (col: number, row: number) =>
  new Vector3(-10.5 + col + 0.5, dungeon.floorY, -12.5 - row - 0.5);

const seen = new Set<number>();
const start = { col: 10, row: 2 };
const queue: Array<[number, number]> = [[start.col, start.row]];
const key = (c: number, r: number) => r * DUNGEON_COLS + c;
seen.add(key(start.col, start.row));
while (queue.length) {
  const [col, row] = queue.pop()!;
  for (const [dc, dr] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    const nc = col + dc;
    const nr = row + dr;
    if (nc < 0 || nc >= DUNGEON_COLS || nr < 0 || nr >= DUNGEON_ROWS) continue;
    if (seen.has(key(nc, nr))) continue;
    const p = cellCenter(nc, nr);
    if (world.isBlocked(p.x, p.z, dungeon.floorY)) continue;
    seen.add(key(nc, nr));
    queue.push([nc, nr]);
  }
}

let walkable = 0;
for (let r = 0; r < DUNGEON_ROWS; r++) {
  for (let c = 0; c < DUNGEON_COLS; c++) {
    const p = cellCenter(c, r);
    if (!world.isBlocked(p.x, p.z, dungeon.floorY)) walkable++;
  }
}
check(walkable > 250, 'dungeon has substantial floor', `${walkable} tiles`);
check(seen.size === walkable, 'every floor tile is reachable from the entry', `${seen.size}/${walkable}`);

const arenaKey = key(
  Math.floor(dungeon.arenaCenter.x + 10.5),
  Math.floor(-12.5 - dungeon.arenaCenter.z),
);
check(seen.has(arenaKey), 'arena is reachable on foot');
check(
  !world.isBlocked(dungeon.arenaCenter.x, dungeon.arenaCenter.z, dungeon.floorY),
  'boss arena centre is walkable',
);
check([dungeon.entrancePad, dungeon.exitPad, dungeon.pitCenter].every((p) => Number.isFinite(p.x + p.y + p.z)), 'portals have finite positions');

// ---- 4b. ceiling ---------------------------------------------------------
check(dungeon.hasCeilingAt(0, -16), 'ceiling covers the entry hall');
check(dungeon.hasCeilingAt(0, -21), 'ceiling covers the corridor');
check(dungeon.hasCeilingAt(0, -39), 'ceiling covers the boss arena');
check(!dungeon.hasCeilingAt(0, -14), 'the shrine shaft stays open to the sky');
check(
  Math.abs(dungeon.ceilingY - (dungeon.floorY + Math.abs(dungeon.ceilingY - dungeon.floorY))) < 0.001 &&
    dungeon.ceilingY - dungeon.floorY >= 2.2,
  'ceiling clears the player',
  `${(dungeon.ceilingY - dungeon.floorY).toFixed(2)}u`,
);

// ---- 5. player-relative spawn placement ----------------------------------
const fakePlayer = arenaCenterClone();
function arenaCenterClone() {
  return dungeon.arenaCenter.clone();
}
let spawnFails = 0;
let spawns = 0;
for (let i = 0; i < 300; i++) {
  const p = dungeon.randomPointNear(fakePlayer, 6, 24);
  if (!p) {
    spawnFails++;
    continue;
  }
  spawns++;
  const dist = Math.hypot(p.x - fakePlayer.x, p.z - fakePlayer.z);
  if (dist < 6 || dist > 24) spawnFails++;
  if (p.y !== dungeon.floorY) spawnFails++;
  if (world.isBlocked(p.x, p.z, p.y)) spawnFails++;
}
check(spawnFails === 0 && spawns > 250, 'monster spawns stay on dungeon floor at the right distance', `${spawns} placed, ${spawnFails} bad`);

console.log(`\n${failures.length === 0 ? 'DUNGEON OK' : 'FAILURES: ' + failures.join(', ')}`);
engine.dispose();
process.exit(failures.length === 0 ? 0 : 1);
