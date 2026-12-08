// Headless smoke test: builds the world + player + enemies with Babylon's NullEngine
// so we catch runtime errors without a browser. Run: npx tsx scripts/smoke.ts
import { NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { VoxelWorld } from '../src/world/VoxelWorld';
import { Player } from '../src/player/Player';
import { Enemy } from '../src/enemies/Enemy';
import { Input } from '../src/game/Input';

const engine = new NullEngine();
const scene = new Scene(engine);

const t0 = Date.now();
const world = new VoxelWorld(scene);
console.log(`world built in ${Date.now() - t0}ms`);
console.log('meshes:', scene.meshes.length, 'lanterns:', world.lanternPositions.length);

const heights: number[] = [];
for (let x = -20; x <= 20; x += 4) heights.push(world.getGroundHeight(x, 0));
console.log('ground heights sample:', heights.map((h) => h.toFixed(1)).join(', '));

const player = new Player(scene, world);
console.log('player start y:', player.position.y.toFixed(2));

const enemy = new Enemy(scene, world, 'golem', new Vector3(8, 0, 8), {
  onPlayerHit: () => {},
  onDeath: () => {},
  onHit: () => {},
});
console.log('golem hp:', enemy.hp, 'pos y:', enemy.position.y.toFixed(2));

// Simulate a few seconds of updates (player needs an Input; stub its DOM usage)
const fakeCanvas = {
  addEventListener: () => {},
  requestPointerLock: () => {},
} as unknown as HTMLCanvasElement;
(globalThis as any).window = {
  addEventListener: () => {},
  removeEventListener: () => {},
};
(globalThis as any).navigator ??= { userAgent: 'node' };
(globalThis as any).document = { addEventListener: () => {}, removeEventListener: () => {} };
const input = new Input(fakeCanvas);

let hits = 0;
player.onAttackHit = () => hits++;
player.startAttack('light');
for (let i = 0; i < 120; i++) {
  player.update(1 / 60, input, 0);
  enemy.update(1 / 60, player.position);
}
console.log('after 2s: player y =', player.position.y.toFixed(2), 'golem pos =', enemy.position.x.toFixed(1), enemy.position.z.toFixed(1));
console.log('attack hit events fired:', hits);

// Damage the golem
const died = enemy.takeDamage(999, player.position, true);
console.log('golem died:', died, 'dead flag:', enemy.dead);

engine.dispose();
console.log('SMOKE OK');
