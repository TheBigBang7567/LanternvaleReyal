// Headless combat-depth validation: guard, parry, riposte, perfect dodge and
// the enemy stagger they rely on. Run: npx tsx scripts/combat-check.ts
import { NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { VoxelWorld } from '../src/world/VoxelWorld';
import { Player } from '../src/player/Player';
import { Input } from '../src/game/Input';

(globalThis as any).window ??= { addEventListener: () => {}, removeEventListener: () => {} };
(globalThis as any).document ??= { addEventListener: () => {}, removeEventListener: () => {} };
(globalThis as any).navigator ??= { userAgent: 'node' };

const engine = new NullEngine();
const scene = new Scene(engine);
const world = new VoxelWorld(scene);

// Input just needs a canvas-shaped object with an event listener.
const fakeCanvas = { addEventListener: () => {}, requestPointerLock: () => {} } as any;
const input = new Input(fakeCanvas);

const failures: string[] = [];
const check = (ok: boolean, label: string, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

const player = new Player(scene, world);
player.position.set(0, world.getGroundHeight(0, 0), 0);
player.facingYaw = 0; // facing +Z

/** Hold guard for `seconds` of simulated frames. */
const holdGuard = (seconds: number, keys: string[]) => {
  input.keys = new Set(keys);
  let t = 0;
  while (t < seconds) {
    player.update(1 / 60, input, 0);
    t += 1 / 60;
  }
};

// ---- 1. guard opens a parry window on the press ---------------------------
input.keys = new Set(['KeyF']);
player.update(1 / 60, input, 0);
check(player.guarding && player.hasParryOpen, 'tapping guard opens the parry window');

// ---- 2. a frontal hit inside the window is a PARRY ------------------------
const front = player.position.add(new Vector3(0, 0, 2)); // attacker in front (+Z)
const first = player.tryGuard(front);
check(first === 'parry', 'frontal hit inside the window parries', String(first));
check(player.riposteTimer > 0, 'a parry opens a riposte window', `${player.riposteTimer.toFixed(2)}s`);
check(player.attackMultiplier === 2, 'riposte doubles the next swing', `x${player.attackMultiplier}`);

// ---- 3. the window is consumed - the next hit is a plain block -----------
const second = player.tryGuard(front);
check(second === 'block', 'a second hit only blocks (window consumed)', String(second));
check(player.attackMultiplier === 2, 'blocking does not consume the riposte');

// ---- 4. you cannot guard your back --------------------------------------
const behind = player.position.add(new Vector3(0, 0, -2));
check(player.tryGuard(behind) === null, 'hits from behind ignore the guard');

// ---- 5. guard drains stamina and eventually breaks -----------------------
player.stamina = 100;
holdGuard(1.2, ['KeyF']);
check(player.stamina < 100, 'holding guard drains stamina', `${player.stamina.toFixed(0)}`);
player.stamina = 40; // two blocks worth
player.guarding = true;
player.parryTimer = 0;
const b1 = player.tryGuard(front);
const b2 = player.tryGuard(front);
const b3 = player.tryGuard(front);
check(
  b1 === 'block' && b2 === 'block' && b3 === 'broken',
  'stamina exhaustion breaks the guard',
  `${b1}/${b2}/${b3}`,
);
check(player.guardBrokenTimer > 0 && !player.guarding, 'a broken guard locks guarding out briefly');

// ---- 6. attacking cancels the guard ------------------------------------
player.stamina = 100;
holdGuard(1.3, ['KeyF']); // wait out the guard-break lockout
check(player.guarding, 'guard re-arms once the break lockout expires');
input.keys = new Set(['KeyF']);
input.attackPressed = true;
player.update(1 / 60, input, 0);
check(!player.guarding && player.isAttacking, 'attacking cancels the guard');

// ---- 7. perfect dodge empowers the next swing ---------------------------
player.attackTimer = 0;
player.riposteTimer = 0;
player.notifyPerfectDodge();
check(player.perfectDodges === 1 && player.empoweredTimer > 0, 'perfect dodge registers a buff');
check(player.attackMultiplier === 1.5, 'empowered swing is x1.5', `x${player.attackMultiplier}`);

let seen: { damage: number; multiplier: number } | null = null;
player.onAttackHit = (ev) => {
  seen = { damage: ev.damage, multiplier: ev.multiplier };
};
player.startAttack('light');
for (let i = 0; i < 40 && !seen; i++) player.update(1 / 60, input, 0, null);
check(seen !== null, 'the empowered swing produced a hit event');
if (seen) {
  const s: { damage: number; multiplier: number } = seen;
  check(s.multiplier === 1.5, 'hit event carries the dodge multiplier', `x${s.multiplier}`);
  check(s.damage > 12, 'empowered damage beats a raw light hit', `${s.damage.toFixed(1)} vs 12`);
}

// ---- 8. riposte multiplier reaches the hit event ------------------------
player.attackTimer = 0;
player.riposteTimer = 1.5;
seen = null;
player.startAttack('heavy');
for (let i = 0; i < 60 && !seen; i++) player.update(1 / 60, input, 0, null);
const riposteSeen: { damage: number; multiplier: number } | null = seen;
check(
  riposteSeen !== null && riposteSeen.multiplier === 2 && riposteSeen.damage > 60,
  'riposte doubles heavy damage (34 -> 68)',
  riposteSeen ? `x${riposteSeen.multiplier}, ${riposteSeen.damage.toFixed(0)}` : 'no hit',
);

// ---- 9. lock-on facing override ----------------------------------------
player.attackTimer = 0;
player.facingYaw = 0;
const lockYaw = Math.PI; // face -Z
input.keys = new Set();
for (let i = 0; i < 60; i++) player.update(1 / 60, input, 0, lockYaw);
const facing = player.facingDir();
check(
  Math.abs(facing.x) < 0.05 && facing.z < -0.9,
  'lock-on yaw turns the knight to face the target',
  `dir (${facing.x.toFixed(2)}, ${facing.z.toFixed(2)})`,
);

// ---- 10. stamina regenerates when not guarding -------------------------
player.stamina = 10;
input.keys = new Set();
for (let i = 0; i < 30; i++) player.update(1 / 60, input, 0);
check(player.stamina > 10, 'stamina regenerates out of guard', `${player.stamina.toFixed(0)}`);

console.log(`\n${failures.length === 0 ? 'COMBAT OK' : 'FAILURES: ' + failures.join(', ')}`);
engine.dispose();
process.exit(failures.length === 0 ? 0 : 1);
