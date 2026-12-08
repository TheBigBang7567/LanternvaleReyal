import {
  Scene,
  Mesh,
  TransformNode,
  StandardMaterial,
  Color3,
  Vector3,
  MeshBuilder,
} from '@babylonjs/core';
import { VoxelWorld } from '../world/VoxelWorld';
import { AnimationRig } from '../assets/AssetLibrary';

export type EnemyKind = 'slime' | 'golem';

export interface EnemyEvents {
  onPlayerHit: (damage: number, fromPos: Vector3) => void;
  onDeath: (enemy: Enemy) => void;
  onHit: (enemy: Enemy, damage: number) => void;
  /** Ground-slam shockwave (Orc Brute phase 2). Jump to dodge it. */
  onSlam?: (pos: Vector3, radius: number, damage: number) => void;
}

const STATS: Record<EnemyKind, { hp: number; speed: number; damage: number; range: number; scale: number }> = {
  slime: { hp: 36, speed: 4.6, damage: 8, range: 1.9, scale: 0.85 },
  golem: { hp: 220, speed: 2.6, damage: 22, range: 2.8, scale: 1.9 },
};

/**
 * Voxel enemy with a simple state machine:
 * idle -> chase -> windup -> strike -> recover, plus stagger + death.
 */
export class Enemy {
  root: TransformNode;
  position = new Vector3(0, 0, 0);
  velocity = new Vector3(0, 0, 0);
  hp: number;
  maxHp: number;
  kind: EnemyKind;
  dead = false;
  isBoss = false;
  /** Phase 2 flag for bosses (set through enrage()). */
  enraged = false;

  private state:
    | 'idle'
    | 'chase'
    | 'windup'
    | 'strike'
    | 'recover'
    | 'stagger'
    | 'slamWindup'
    | 'slam' = 'idle';
  private speedMul = 1;
  private damageMul = 1;
  private slamCooldown = 6;
  private telegraph = 0;
  private stateTimer = 0;
  private attackCooldown = 0;
  private flashTimer = 0;
  private bodyMat: StandardMaterial;
  private bodyMesh: Mesh;
  private eyeL: Mesh;
  private eyeR: Mesh;
  private armL: TransformNode | null = null;
  private armR: TransformNode | null = null;
  private squashPhase = Math.random() * Math.PI * 2;
  private wanderTarget: Vector3 | null = null;
  private wanderTimer = 0;
  private rig: AnimationRig | null = null;
  private lastMoveSpeed = 0;
  private deathAnimDone = false;

  readonly stats: (typeof STATS)[EnemyKind];

  constructor(
    private scene: Scene,
    private world: VoxelWorld,
    kind: EnemyKind,
    spawnPos: Vector3,
    private events: EnemyEvents,
    /** Wave scaling for encounter bosses (1 = base stats). */
    hpScale = 1,
  ) {
    this.kind = kind;
    this.stats = STATS[kind];
    this.hp = Math.round(this.stats.hp * hpScale);
    this.maxHp = this.hp;
    this.isBoss = kind === 'golem';
    this.position.copyFrom(spawnPos);
    this.position.y = world.getGroundHeight(spawnPos.x, spawnPos.z, spawnPos.y);

    this.root = new TransformNode(`enemy-${kind}`, scene);
    const built = this.buildModel(kind);
    this.bodyMat = built.mat;
    this.bodyMesh = built.body;
    this.eyeL = built.eyeL;
    this.eyeR = built.eyeR;
    this.armL = built.armL;
    this.armR = built.armR;
    this.syncMesh();
  }

  private mat(color: Color3, emissive?: Color3): StandardMaterial {
    const m = new StandardMaterial(`e-${color.toHexString()}-${Math.random()}`, this.scene);
    m.diffuseColor = color;
    if (emissive) m.emissiveColor = emissive;
    m.specularColor = new Color3(0.1, 0.1, 0.1);
    return m;
  }

  private buildModel(kind: EnemyKind) {
    const s = this.stats.scale;
    if (kind === 'slime') {
      const mat = this.mat(new Color3(0.35, 0.85, 0.4), new Color3(0.05, 0.2, 0.08));
      const body = MeshBuilder.CreateBox('slime-body', { width: 1.1 * s, height: 0.9 * s, depth: 1.1 * s }, this.scene);
      body.material = mat;
      body.parent = this.root;
      body.position.y = 0.45 * s;
      const eyeMat = this.mat(new Color3(0.05, 0.08, 0.05));
      const eyeL = MeshBuilder.CreateBox('eyeL', { width: 0.16, height: 0.22, depth: 0.05 }, this.scene);
      eyeL.material = eyeMat;
      eyeL.parent = this.root;
      eyeL.position.set(-0.22 * s, 0.55 * s, 0.56 * s);
      const eyeR = eyeL.clone('eyeR');
      eyeR.position.x = 0.22 * s;
      // little crown of leaves
      const leafMat = this.mat(new Color3(0.2, 0.5, 0.25));
      const crown = MeshBuilder.CreateBox('crown', { width: 0.5 * s, height: 0.2 * s, depth: 0.5 * s }, this.scene);
      crown.material = leafMat;
      crown.parent = this.root;
      crown.position.y = 0.95 * s;
      return { mat, body, eyeL, eyeR, armL: null, armR: null };
    }

    // Golem — big stone brute with glowing core
    const mat = this.mat(new Color3(0.48, 0.5, 0.56));
    const darkMat = this.mat(new Color3(0.32, 0.34, 0.4));
    const coreMat = this.mat(new Color3(1, 0.6, 0.2), new Color3(1, 0.45, 0.1));
    const body = MeshBuilder.CreateBox('golem-body', { width: 1.3 * s, height: 1.2 * s, depth: 0.9 * s }, this.scene);
    body.material = mat;
    body.parent = this.root;
    body.position.y = 1.1 * s;

    const head = MeshBuilder.CreateBox('golem-head', { width: 0.8 * s, height: 0.7 * s, depth: 0.8 * s }, this.scene);
    head.material = darkMat;
    head.parent = this.root;
    head.position.y = 2.05 * s;

    const eyeMat = this.mat(new Color3(1, 0.3, 0.15), new Color3(1, 0.2, 0.05));
    const eyeL = MeshBuilder.CreateBox('g-eyeL', { width: 0.18, height: 0.12, depth: 0.05 }, this.scene);
    eyeL.material = eyeMat;
    eyeL.parent = this.root;
    eyeL.position.set(-0.2 * s, 2.1 * s, 0.42 * s);
    const eyeR = eyeL.clone('g-eyeR');
    eyeR.position.x = 0.2 * s;

    const core = MeshBuilder.CreateBox('golem-core', { width: 0.4 * s, height: 0.4 * s, depth: 0.1 }, this.scene);
    core.material = coreMat;
    core.parent = this.root;
    core.position.set(0, 1.15 * s, 0.48 * s);

    const mkArm = (name: string, x: number) => {
      const pivot = new TransformNode(name, this.scene);
      pivot.parent = this.root;
      pivot.position.set(x, 1.55 * s, 0);
      const arm = MeshBuilder.CreateBox(name + '-m', { width: 0.45 * s, height: 1.1 * s, depth: 0.45 * s }, this.scene);
      arm.material = darkMat;
      arm.parent = pivot;
      arm.position.y = -0.5 * s;
      const fist = MeshBuilder.CreateBox(name + '-f', { width: 0.6 * s, height: 0.5 * s, depth: 0.6 * s }, this.scene);
      fist.material = mat;
      fist.parent = pivot;
      fist.position.y = -1.05 * s;
      return pivot;
    };
    const armL = mkArm('g-armL', -0.95 * s);
    const armR = mkArm('g-armR', 0.95 * s);
    // legs
    const legMat = darkMat;
    for (const x of [-0.4 * s, 0.4 * s]) {
      const leg = MeshBuilder.CreateBox('g-leg', { width: 0.5 * s, height: 0.6 * s, depth: 0.5 * s }, this.scene);
      leg.material = legMat;
      leg.parent = this.root;
      leg.position.set(x, 0.3 * s, 0);
    }
    return { mat, body, eyeL, eyeR, armL, armR };
  }

  /** Replace the procedural block body with an animated GLB creature. */
  attachRig(rig: AnimationRig) {
    const existing = this.root.getChildMeshes();
    this.rig = rig;
    rig.model.holder.parent = this.root;
    rig.model.holder.position.set(0, 0, 0);
    rig.model.holder.rotation.set(0, 0, 0);
    for (const mesh of existing) mesh.setEnabled(false);
    rig.play(['idle'], true);
  }

  get hasRig(): boolean {
    return this.rig !== null;
  }

  takeDamage(damage: number, fromPos: Vector3, heavy: boolean): boolean {
    if (this.dead) return false;
    this.hp -= damage;
    this.flashTimer = 0.12;
    // knockback (golem barely budges)
    const dir = this.position.subtract(fromPos);
    dir.y = 0;
    if (dir.length() > 0.001) {
      dir.normalize();
      const kb = this.kind === 'golem' ? 1.2 : 5;
      this.velocity.x += dir.x * kb * (heavy ? 1.6 : 1);
      this.velocity.z += dir.z * kb * (heavy ? 1.6 : 1);
    }
    this.rig?.flash(new Color3(1, 1, 1), 0.1 + (heavy ? 0.06 : 0));
    this.events.onHit(this, damage);
    if (this.hp <= 0) {
      this.hp = 0;
      this.dead = true;
      this.events.onDeath(this);
      return true;
    }
    // stagger on heavy hits
    if (heavy && this.kind === 'slime') {
      this.state = 'stagger';
      this.stateTimer = 0.45;
    }
    return true;
  }

  /** Boss phase 2: faster, harder hitting, and able to slam the floor. */
  enrage() {
    if (this.enraged || this.dead) return;
    this.enraged = true;
    this.speedMul = 1.45;
    this.damageMul = 1.3;
    this.slamCooldown = 1.6;
    this.attackCooldown = 0;
    this.state = 'chase';
  }

  get hpFrac(): number {
    return this.maxHp > 0 ? this.hp / this.maxHp : 0;
  }

  /** True while an attack is committed (used for parry timing/feedback). */
  get isWindingUp(): boolean {
    return this.state === 'windup' || this.state === 'slamWindup';
  }

  /**
   * Interrupt an enemy (parries, ripostes). Cancels a committed wind-up, which
   * is what makes parrying feel like it actually stopped the swing.
   */
  stagger(duration = 1.1) {
    if (this.dead) return;
    this.state = 'stagger';
    this.stateTimer = duration;
    this.attackCooldown = Math.max(this.attackCooldown, duration * 0.5);
    this.telegraph = 0;
  }

  update(dt: number, playerPos: Vector3) {
    if (this.dead) {
      if (this.rig) {
        if (!this.deathAnimDone) {
          this.deathAnimDone = true;
          this.rig.play(['die', 'death'], false, 1);
        }
        this.rig.update(dt);
      }
      return;
    }
    this.flashTimer = Math.max(0, this.flashTimer - dt);
    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    this.slamCooldown = Math.max(0, this.slamCooldown - dt);
    this.stateTimer -= dt;

    const toPlayer = playerPos.subtract(this.position);
    toPlayer.y = 0;
    const dist = toPlayer.length();
    const dirToPlayer = dist > 0.001 ? toPlayer.normalize() : new Vector3(0, 0, 1);
    const aggroRange = this.kind === 'golem' ? 30 : 22;

    let moveX = 0;
    let moveZ = 0;

    switch (this.state) {
      case 'idle': {
        this.wanderTimer -= dt;
        if (this.wanderTimer <= 0) {
          this.wanderTimer = 2 + Math.random() * 3;
          const a = Math.random() * Math.PI * 2;
          this.wanderTarget = new Vector3(this.position.x + Math.cos(a) * 4, 0, this.position.z + Math.sin(a) * 4);
        }
        if (this.wanderTarget) {
          const w = this.wanderTarget.subtract(this.position);
          w.y = 0;
          if (w.length() > 0.4) {
            w.normalize();
            moveX = w.x * this.stats.speed * 0.3;
            moveZ = w.z * this.stats.speed * 0.3;
          }
        }
        if (dist < aggroRange) this.state = 'chase';
        break;
      }
      case 'chase': {
        if (dist > aggroRange + 6) this.state = 'idle';
        else if (this.enraged && this.slamCooldown <= 0 && dist < 9) {
          this.state = 'slamWindup';
          this.stateTimer = 0.7;
        } else if (dist <= this.stats.range && this.attackCooldown <= 0) {
          this.state = 'windup';
          this.stateTimer = this.kind === 'golem' ? 0.55 : 0.35;
        } else {
          moveX = dirToPlayer.x * this.stats.speed * this.speedMul;
          moveZ = dirToPlayer.z * this.stats.speed * this.speedMul;
        }
        break;
      }
      case 'slamWindup': {
        // Plants its feet, glows hot, then pounds the floor.
        if (this.stateTimer <= 0) {
          this.state = 'slam';
          this.stateTimer = 0.28;
          this.slamCooldown = 5.5;
          this.events.onSlam?.(
            this.position.clone(),
            5.4,
            this.stats.damage * 0.85 * this.damageMul,
          );
        }
        break;
      }
      case 'slam': {
        if (this.stateTimer <= 0) {
          this.state = 'recover';
          this.stateTimer = 0.85;
        }
        break;
      }
      case 'windup': {
        if (this.stateTimer <= 0) {
          this.state = 'strike';
          this.stateTimer = 0.22;
          // Strike! Hit check happens at strike start
          if (dist <= this.stats.range + 0.7) {
            this.events.onPlayerHit(this.stats.damage * this.damageMul, this.position.clone());
          }
        }
        break;
      }
      case 'strike': {
        if (this.stateTimer <= 0) {
          this.state = 'recover';
          const boss = this.kind === 'golem';
          this.stateTimer = (boss ? 0.9 : 0.55) / this.speedMul;
          this.attackCooldown = (boss ? 1.4 : 0.9) / this.speedMul;
        }
        break;
      }
      case 'recover': {
        if (this.stateTimer <= 0) this.state = 'chase';
        break;
      }
      case 'stagger': {
        if (this.stateTimer <= 0) this.state = 'chase';
        break;
      }
    }

    this.lastMoveSpeed = Math.hypot(moveX, moveZ);

    // Apply movement + knockback decay
    this.velocity.x *= Math.max(0, 1 - dt * 6);
    this.velocity.z *= Math.max(0, 1 - dt * 6);
    const prevX = this.position.x;
    const prevZ = this.position.z;
    this.position.x += (moveX + this.velocity.x) * dt;
    this.position.z += (moveZ + this.velocity.z) * dt;

    // Slide along dungeon walls (and never clip through them)
    if (this.world.isBlocked(this.position.x, this.position.z, this.position.y)) {
      if (!this.world.isBlocked(this.position.x, prevZ, this.position.y)) this.position.z = prevZ;
      else if (!this.world.isBlocked(prevX, this.position.z, this.position.y)) this.position.x = prevX;
      else {
        this.position.x = prevX;
        this.position.z = prevZ;
      }
    }

    const B = 46;
    this.position.x = Math.max(-B, Math.min(B, this.position.x));
    this.position.z = Math.max(-B, Math.min(B, this.position.z));
    this.position.y = this.world.getGroundHeight(this.position.x, this.position.z, this.position.y);

    // Face player when aggro, else face movement
    if (
      dist < aggroRange ||
      this.state === 'chase' ||
      this.state === 'windup' ||
      this.state === 'strike' ||
      this.state === 'slamWindup' ||
      this.state === 'slam'
    ) {
      this.root.rotation.y = Math.atan2(dirToPlayer.x, dirToPlayer.z);
    } else if (moveX !== 0 || moveZ !== 0) {
      this.root.rotation.y = Math.atan2(moveX, moveZ);
    }

    this.animate(dt, dist);
    this.syncMesh();
  }

  private animate(dt: number, distToPlayer: number) {
    this.squashPhase += dt * (distToPlayer < 22 ? 9 : 4);

    if (this.rig) {
      this.rig.update(dt);
      const speed = this.lastMoveSpeed;
      if (this.state === 'windup' || this.state === 'slamWindup') {
        this.rig.play(['idle'], true, 0.55);
      } else if (this.state === 'strike' || this.state === 'slam') {
        this.rig.play(['attack'], false, 1.6);
      } else if (speed > 0.2) {
        this.rig.play(['run', 'walk', 'sprint'], true, Math.max(0.7, Math.min(1.6, speed / 3)));
      } else {
        this.rig.play(['idle'], true, 1);
      }
      this.bodyMesh.rotation.y = 0;
      return;
    }
    if (this.kind === 'slime') {
      const sq = Math.sin(this.squashPhase);
      this.bodyMesh.scaling.y = 1 + sq * 0.18;
      this.bodyMesh.scaling.x = 1 - sq * 0.12;
      this.bodyMesh.scaling.z = 1 - sq * 0.12;
      this.bodyMesh.position.y = 0.45 * this.stats.scale * (1 + sq * 0.1);
      if (this.state === 'windup') {
        this.bodyMesh.scaling.y = 0.7;
        this.bodyMesh.scaling.x = 1.25;
      }
    } else {
      // Golem arm raise on windup, slam on strike
      if (this.armR) {
        if (this.state === 'windup' || this.state === 'slamWindup') this.armR.rotation.x = -2.2;
        else if (this.state === 'strike' || this.state === 'slam') this.armR.rotation.x = 0.9;
        else if (this.state === 'recover') this.armR.rotation.x = -0.4;
        else this.armR.rotation.x = Math.sin(this.squashPhase * 0.5) * 0.25;
      }
      if (this.armL) this.armL.rotation.x = Math.sin(this.squashPhase * 0.5 + 1) * 0.25;
      this.bodyMesh.position.y = 1.1 * this.stats.scale + Math.abs(Math.sin(this.squashPhase * 0.5)) * 0.06;
    }

    // Attack telegraph: wind-ups glow hot so the swing is readable.
    const winding = this.state === 'windup' || this.state === 'slamWindup';
    const telegraphTarget = winding ? 1 : this.state === 'slam' ? 0.8 : 0;
    this.telegraph += (telegraphTarget - this.telegraph) * Math.min(1, dt * 14);

    // Hit flash
    if (this.flashTimer > 0) {
      this.bodyMat.emissiveColor = new Color3(1, 1, 1);
    } else if (this.telegraph > 0.02) {
      const base = this.kind === 'slime' ? new Color3(0.05, 0.2, 0.08) : new Color3(0, 0, 0);
      const hot = this.enraged ? new Color3(1, 0.18, 0.05) : new Color3(1, 0.55, 0.1);
      this.bodyMat.emissiveColor = Color3.Lerp(base, hot, Math.min(1, this.telegraph));
    } else if (this.enraged) {
      this.bodyMat.emissiveColor = new Color3(0.28, 0.02, 0.01);
    } else {
      this.bodyMat.emissiveColor = this.kind === 'slime' ? new Color3(0.05, 0.2, 0.08) : new Color3(0, 0, 0);
    }
  }

  private syncMesh() {
    this.root.position.copyFrom(this.position);
  }

  dispose() {
    this.root.dispose();
  }
}
