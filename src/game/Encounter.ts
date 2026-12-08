import {
  Scene,
  Vector3,
  TransformNode,
  PointLight,
  Color3,
  StandardMaterial,
  MeshBuilder,
} from '@babylonjs/core';
import { Dungeon } from '../world/Dungeon';
import type { VoxelWorld } from '../world/VoxelWorld';
import { Enemy, EnemyKind } from '../enemies/Enemy';
import { AssetLibrary } from '../assets/AssetLibrary';
import { Effects } from './Effects';
import { Sound } from './Sound';
import { Shards } from './Shards';
import { HUD } from '../ui/HUD';
import { encounterLayout, EncounterLayout } from '../world/EncounterLayout';

export type EncounterPhase = 'idle' | 'guards' | 'boss' | 'loot' | 'cleared';

export interface EncounterDeps {
  scene: Scene;
  world: VoxelWorld;
  dungeon: Dungeon;
  assets: AssetLibrary;
  effects: Effects;
  sound: Sound;
  hud: HUD;
  shards: Shards;
  /** Spawn a monster into the live enemy list (`hpScale` for wave bosses). */
  spawnEnemy: (kind: EnemyKind, pos: Vector3, hpScale?: number) => Enemy;
  /** Screen shake request. */
  addShake: (amount: number) => void;
  healPlayer: (amount: number) => void;
}

const GUARD_AGGRO_ROW = 8;
const BOSS_TRIGGER_ROW = 22;
const CHEST_REACH = 2.4;
const RESPAWN_DELAY = 26;

/**
 * The authored dungeon encounter:
 *
 *   corridor → guard hall (portcullis sealed) → arena (Orc Brute, 2 phases)
 *            → loot chest → cleared → next wave
 *
 * The portcullis is a runtime collider in VoxelWorld, so the player cannot
 * reach the arena before the guard hall is cleared.
 */
export class DungeonEncounter {
  phase: EncounterPhase = 'idle';
  boss: Enemy | null = null;
  wave = 0;

  private guards: Enemy[] = [];
  private layout: EncounterLayout;
  private gateNodes: TransformNode[] = [];
  private gateBlocker: { active: boolean } | null = null;
  private gateAnim: { t: number; from: number; to: number } | null = null;
  private chestNode: TransformNode | null = null;
  private chestLight: PointLight | null = null;
  private chestOpenTimer = 0;
  private chestOpened = false;
  private respawnTimer = 0;
  private chestBaseScale = 1;

  constructor(private deps: EncounterDeps) {
    this.layout = encounterLayout(deps.dungeon, 0);
  }

  get layoutData(): Readonly<EncounterLayout> {
    return this.layout;
  }

  // ------------------------------------------------------------------ build
  /** Spawns the portcullis and registers its collider. Safe to call once. */
  async init() {
    const { dungeon, world, assets, scene } = this.deps;
    this.wave = 0;
    this.layout = encounterLayout(dungeon, this.wave);

    await assets.preload(['dungeon/gate.glb', 'dungeon/chest.glb']);

    const barHeight = dungeon.ceilingHeight;
    for (const bar of this.layout.gate.bars) {
      const model = await assets.spawn('dungeon/gate.glb', 0);
      const holder = model?.holder ?? null;
      if (holder) {
        holder.position.set(bar.x, dungeon.floorY, bar.z);
        // 0.8u wide bars tile the 3-wide corridor; 0.75u tall gate × 4.4 = 3.3u
        holder.scaling.set(1.25, barHeight / 0.75, 1.2);
        this.gateNodes.push(holder);
      } else {
        // procedural fallback: a slab of iron bars
        const node = new TransformNode(`gate-bar-${bar.x}`, scene);
        node.position.set(bar.x, dungeon.floorY, bar.z);
        const mesh = MeshBuilder.CreateBox(
          `gate-slab-${bar.x}`,
          { width: 1, height: barHeight, depth: 0.16 },
          scene,
        );
        const mat = new StandardMaterial(`gate-mat-${bar.x}`, scene);
        mat.diffuseColor = new Color3(0.32, 0.3, 0.34);
        mesh.material = mat;
        mesh.parent = node;
        mesh.position.y = barHeight / 2;
        this.gateNodes.push(node);
      }
    }

    const gate = this.layout.gate;
    const blocker = {
      minX: gate.x0,
      maxX: gate.x1,
      minZ: gate.z - 0.3,
      maxZ: gate.z + 0.3,
      minY: gate.minY - 1,
      maxY: gate.maxY,
      active: true,
    };
    world.blockers.push(blocker);
    this.gateBlocker = blocker;
  }

  // ------------------------------------------------------------- lifecycle
  /** Called each frame while the game is running. */
  update(dt: number, playerPos: Vector3) {
    const { dungeon } = this.deps;
    const row = dungeon.rowAt(playerPos.z);
    const underground = dungeon.isUnderground(playerPos);

    this.updateGate(dt);
    this.updateChest(dt, playerPos);

    if (!underground) return;

    switch (this.phase) {
      case 'idle': {
        // The guard hall wakes as the player walks past the corridor.
        if (row >= GUARD_AGGRO_ROW && row < 21) this.startGuards();
        break;
      }
      case 'guards': {
        if (this.guards.length === 0) this.openGate();
        break;
      }
      case 'boss': {
        this.maybeStartBoss(playerPos);
        break;
      }
      case 'cleared': {
        this.respawnTimer -= dt;
        if (this.respawnTimer <= 0) this.restart();
        break;
      }
      default:
        break;
    }

    if (this.phase === 'guards' && row >= BOSS_TRIGGER_ROW) {
      // Player forced past the gate somehow - don't leave them bossless.
      this.openGate(true);
    }
  }

  private startGuards() {
    if (this.phase !== 'idle') return;
    this.phase = 'guards';
    this.layout = encounterLayout(this.deps.dungeon, this.wave);
    for (const pos of this.layout.guards) {
      const guard = this.deps.spawnEnemy('slime', pos.clone());
      this.guards.push(guard);
    }
    // Seal the arena mouth behind the player.
    this.closeGate();
    const { hud, sound, addShake } = this.deps;
    hud.toast('⛓️ The portcullis drops — the guard hall wakes!', 2.6);
    sound.gate(false);
    addShake(0.35);
  }

  private closeGate() {
    if (this.gateBlocker) this.gateBlocker.active = true;
    const current = this.gateNodes[0] ? this.gateNodes[0].position.y - this.deps.dungeon.floorY : 3.2;
    this.gateAnim = { t: 0, from: current, to: 0 };
  }

  private openGate(instant = false) {
    if (this.phase !== 'guards') return;
    this.phase = 'boss';
    if (this.gateBlocker) this.gateBlocker.active = false;
    const current = this.gateNodes[0] ? this.gateNodes[0].position.y - this.deps.dungeon.floorY : 0;
    this.gateAnim = instant ? null : { t: 0, from: current, to: 3.2 };
    if (instant) {
      for (const node of this.gateNodes) node.position.y = this.deps.dungeon.floorY + 3.2;
    }
    this.deps.hud.toast('⛓️ The portcullis grinds open. An arena waits.', 2.4);
    this.deps.sound.gate(true);
    this.deps.effects.shockRing(this.layout.gate.bars[1], 3.2, 'orange', 0.5);
    this.deps.addShake(0.25);
  }

  private updateGate(dt: number) {
    if (!this.gateAnim) return;
    const anim = this.gateAnim;
    const { dungeon } = this.deps;
    anim.t = Math.min(1, anim.t + (dt * 1.7) / Math.max(0.001, Math.abs(anim.to - anim.from) || 1));
    const y = anim.from + (anim.to - anim.from) * anim.t;
    for (const node of this.gateNodes) node.position.y = dungeon.floorY + y;
    if (anim.t >= 1) this.gateAnim = null;
  }

  /** Called when the player steps into the arena. */
  private spawnBoss() {
    if (this.boss) return;
    const { hud, sound, effects, addShake, spawnEnemy } = this.deps;
    const hpScale = 1 + this.wave * 0.28;
    const boss = spawnEnemy('golem', this.layout.boss.clone(), hpScale);
    this.boss = boss;
    this.phase = 'boss';
    hud.toast('🪓 The Orc Brute rises from the dark!', 3);
    sound.bossRoar();
    effects.burst(boss.position.add(new Vector3(0, 1.6, 0)), 'red', 26, 6, 5, 0.8);
    effects.shockRing(boss.position, 6, 'orange', 0.6);
    addShake(0.5);
  }

  /** Called by Game on any enemy hit - drives the phase-2 transition. */
  notifyHit(enemy: Enemy) {
    if (!this.boss || enemy !== this.boss || this.boss.enraged) return;
    if (enemy.hpFrac > 0.5) return;
    this.boss.enrage();
    const { hud, sound, effects, addShake } = this.deps;
    hud.toast('🔥 The Brute is ENRAGED — it will slam the floor!', 3);
    sound.bossRoar();
    effects.burst(enemy.position.add(new Vector3(0, 1.8, 0)), 'red', 40, 8, 6, 0.9);
    effects.shockRing(enemy.position, 7, 'red', 0.7);
    addShake(0.7);
  }

  /** Returns true when this enemy belonged to the encounter. */
  notifyDeath(enemy: Enemy): boolean {
    const guardIndex = this.guards.indexOf(enemy);
    if (guardIndex >= 0) {
      this.guards.splice(guardIndex, 1);
      if (this.guards.length === 0) this.openGate();
      return true;
    }
    if (enemy === this.boss) {
      this.boss = null;
      this.phase = 'loot';
      this.spawnChest(enemy.position.clone());
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ chest
  private async spawnChest(at: Vector3) {
    const { dungeon, assets, scene, effects, hud, addShake } = this.deps;
    const pos = this.layout.chest.clone();
    pos.y = dungeon.floorY;
    void at;

    const model = await assets.spawn('dungeon/chest.glb', 1.35);
    if (model) {
      model.holder.position.set(pos.x, pos.y, pos.z);
      model.holder.rotation.y = 0;
      this.chestNode = model.holder;
    } else {
      const node = new TransformNode('chest-fallback', scene);
      node.position.copyFrom(pos);
      const mesh = MeshBuilder.CreateBox(
        'chest-box',
        { width: 1.1, height: 0.8, depth: 0.8 },
        scene,
      );
      const mat = new StandardMaterial('chest-mat', scene);
      mat.diffuseColor = new Color3(0.45, 0.28, 0.14);
      mat.emissiveColor = new Color3(0.25, 0.15, 0.05);
      mesh.material = mat;
      mesh.parent = node;
      mesh.position.y = 0.4;
      this.chestNode = node;
    }

    const light = new PointLight('chest-glow', pos.add(new Vector3(0, 1, 0)), scene);
    light.diffuse = new Color3(1, 0.78, 0.32);
    light.intensity = 1.2;
    light.range = 7;
    this.chestLight = light;

    this.chestOpened = false;
    this.chestOpenTimer = 0;
    effects.shockRing(pos, 3.4, 'gold', 0.6);
    effects.burst(pos.add(new Vector3(0, 0.6, 0)), 'gold', 22, 4, 5, 0.7);
    addShake(0.3);
    hud.toast('🗝️ A chest crashes down in the arena. Claim it.', 3);
  }

  private chestTime = 0;

  private updateChest(dt: number, playerPos: Vector3) {
    if (!this.chestNode) return;
    this.chestTime += dt;
    // idle shimmer
    if (this.chestLight) {
      const flicker = 1.05 + Math.sin(this.chestTime * 5.5) * 0.18;
      this.chestLight.intensity = this.chestOpened ? Math.max(0, this.chestLight.intensity - dt * 1.2) : flicker;
    }

    if (!this.chestOpened) {
      const flat = new Vector3(playerPos.x, 0, playerPos.z);
      const chestFlat = new Vector3(this.chestNode.position.x, 0, this.chestNode.position.z);
      if (Vector3.Distance(flat, chestFlat) <= CHEST_REACH) this.openChest();
      return;
    }

    // pop animation after opening
    this.chestOpenTimer += dt;
    const k = Math.min(1, this.chestOpenTimer / 0.45);
    const pop = 1 + Math.sin(k * Math.PI) * 0.22;
    this.chestNode.scaling.setAll(this.chestBaseScale * pop);
    if (this.chestOpenTimer > 1.2 && this.chestLight && this.chestLight.intensity <= 0.01) {
      this.chestLight.dispose();
      this.chestLight = null;
    }
  }

  private openChest() {
    if (!this.chestNode || this.chestOpened) return;
    this.chestOpened = true;
    this.chestOpenTimer = 0;
    this.chestBaseScale = this.chestNode.scaling.x || 1;
    this.phase = 'cleared';
    this.respawnTimer = RESPAWN_DELAY;

    const { effects, sound, hud, shards, healPlayer, addShake, dungeon } = this.deps;
    const pos = this.chestNode.position;
    sound.chest();
    effects.burst(pos.add(new Vector3(0, 0.8, 0)), 'gold', 46, 7, 7, 1);
    effects.burst(pos.add(new Vector3(0, 0.5, 0)), 'white', 16, 4, 4, 0.6);
    effects.shockRing(pos, 4.5, 'gold', 0.6);
    addShake(0.4);
    shards.spawn(new Vector3(pos.x, dungeon.floorY, pos.z), 22);
    healPlayer(45);
    hud.toast('💰 The Orc Brute\'s hoard! +22 shards, wounds mended.', 3.5);
  }

  // ------------------------------------------------------------------ waves
  private restart() {
    this.clearChest();
    this.wave++;
    this.layout = encounterLayout(this.deps.dungeon, this.wave);
    this.phase = 'idle';
    this.deps.hud.toast('🕯️ Something else stirs deeper in the dungeon…', 3);
  }

  private clearChest() {
    this.chestNode?.dispose();
    this.chestNode = null;
    this.chestLight?.dispose();
    this.chestLight = null;
    this.chestOpened = false;
  }

  /** Registers the boss trigger; called by Game every frame. */
  maybeStartBoss(playerPos: Vector3) {
    if (this.phase !== 'boss' || this.boss) return;
    const row = this.deps.dungeon.rowAt(playerPos.z);
    if (row >= BOSS_TRIGGER_ROW) this.spawnBoss();
  }

  dispose() {
    this.clearChest();
    for (const node of this.gateNodes) node.dispose();
    this.gateNodes = [];
  }
}
