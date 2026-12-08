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
import { Input } from '../game/Input';
import { AnimationRig } from '../assets/AssetLibrary';

export interface AttackEvent {
  damage: number;
  range: number;
  arcCos: number;
  heavy: boolean;
  comboStep: number;
  /** Riposte / perfect-dodge damage multiplier (1 = normal). */
  multiplier: number;
}

export type AttackHitCallback = (ev: AttackEvent) => void;

/**
 * Voxel knight with procedural animation.
 * Movement: WASD relative to camera, gravity + heightmap ground,
 * jump, stamina dash with i-frames.
 * Combat: 3-hit light combo + heavy, buffered inputs.
 */
export class Player {
  root: TransformNode;
  position = new Vector3(0, 10, 0);
  velocity = new Vector3(0, 0, 0);
  facingYaw = 0; // radians, 0 = facing -Z? we use sin/cos consistently below
  hp = 100;
  maxHp = 100;
  stamina = 100;
  maxStamina = 100;
  onGround = false;
  dashTimer = 0;
  dashCooldown = 0;
  invulnerableTimer = 0;
  dead = false;

  // --- guard / parry state ---
  guarding = false;
  /** Remaining perfect-parry window (seconds from guard press). */
  parryTimer = 0;
  guardBrokenTimer = 0;
  guardCooldown = 0;
  /** Riposte window opened by a successful parry: next swing hits double. */
  riposteTimer = 0;
  /** Empowered window opened by a perfect dodge. */
  empoweredTimer = 0;
  parries = 0;
  perfectDodges = 0;
  blocks = 0;

  // attack state
  attackTimer = 0;
  attackDuration = 0;
  attackHasHit = false;
  comboStep = 0;
  bufferedAttack: 'light' | 'heavy' | null = null;
  onAttackHit: AttackHitCallback | null = null;
  onSwing: (() => void) | null = null;
  onDash: (() => void) | null = null;

  private walkCycle = 0;
  private legL: TransformNode;
  private legR: TransformNode;
  private armL: TransformNode;
  private armR: TransformNode;
  private body: TransformNode;
  private sword: TransformNode;
  private bodyMat: StandardMaterial;
  private rig: AnimationRig | null = null;

  private readonly WALK_SPEED = 8.2;
  private readonly JUMP_VEL = 9.5;
  private readonly GRAVITY = -26;
  private readonly DASH_SPEED = 22;
  private readonly DASH_TIME = 0.18;
  private readonly PARRY_WINDOW = 0.22; // tap-guard opens a 220ms perfect parry
  private readonly GUARD_DRAIN = 16; // stamina/second while held
  private readonly GUARD_MOVE_SCALE = 0.35;

  constructor(private scene: Scene, private world: VoxelWorld) {
    this.root = new TransformNode('player', scene);
    const parts = this.buildModel();
    this.legL = parts.legL;
    this.legR = parts.legR;
    this.armL = parts.armL;
    this.armR = parts.armR;
    this.body = parts.body;
    this.sword = parts.sword;
    this.bodyMat = parts.bodyMat;
    this.position.y = world.getGroundHeight(0, 0);
    this.onGround = true; // spawning planted; guard shouldn't need a frame to arm
    this.syncMesh();
  }

  private mat(color: Color3, emissive?: Color3): StandardMaterial {
    const m = new StandardMaterial(`p-${color.toHexString()}`, this.scene);
    m.diffuseColor = color;
    if (emissive) m.emissiveColor = emissive;
    m.specularColor = new Color3(0.1, 0.1, 0.1);
    return m;
  }

  private box(
    name: string,
    w: number,
    h: number,
    d: number,
    mat: StandardMaterial,
    parent: TransformNode,
    x: number,
    y: number,
    z: number,
  ): Mesh {
    const m = MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, this.scene);
    m.material = mat;
    m.parent = parent;
    m.position.set(x, y, z);
    return m;
  }

  private buildModel() {
    const root = this.root;
    const bodyMat = this.mat(new Color3(0.16, 0.2, 0.45)); // deep blue tunic
    const skinMat = this.mat(new Color3(0.95, 0.76, 0.58));
    const pantsMat = this.mat(new Color3(0.3, 0.22, 0.16));
    const hatMat = this.mat(new Color3(0.55, 0.4, 0.18));
    const lanternMat = this.mat(new Color3(1, 0.72, 0.25), new Color3(1, 0.55, 0.12));
    const steelMat = this.mat(new Color3(0.85, 0.88, 0.95), new Color3(0.15, 0.18, 0.22));
    const goldMat = this.mat(new Color3(1, 0.8, 0.3), new Color3(0.4, 0.3, 0.05));

    const body = new TransformNode('body', this.scene);
    body.parent = root;
    body.position.y = 0;

    this.box('torso', 0.72, 0.72, 0.42, bodyMat, body, 0, 1.08, 0);
    this.box('belt', 0.74, 0.14, 0.44, goldMat, body, 0, 0.76, 0);
    this.box('head', 0.56, 0.56, 0.56, skinMat, body, 0, 1.72, 0);
    // eyes (front = -Z? we face +Z of facing dir; put eyes on +Z side)
    this.box('eyeL', 0.09, 0.09, 0.02, this.mat(new Color3(0.05, 0.05, 0.1)), body, -0.13, 1.74, 0.29);
    this.box('eyeR', 0.09, 0.09, 0.02, this.mat(new Color3(0.05, 0.05, 0.1)), body, 0.13, 1.74, 0.29);
    // wide-brim hat with a tiny lantern — the Lantern Vale signature
    this.box('hatBrim', 0.95, 0.1, 0.95, hatMat, body, 0, 2.02, 0);
    this.box('hatTop', 0.55, 0.3, 0.55, hatMat, body, 0, 2.2, 0);
    this.box('hatLantern', 0.22, 0.22, 0.22, lanternMat, body, 0, 2.46, 0);

    const mkLimb = (name: string, x: number, y: number, mat: StandardMaterial, w: number, h: number, d: number) => {
      const pivot = new TransformNode(name, this.scene);
      pivot.parent = body;
      pivot.position.set(x, y, 0);
      this.box(name + '-mesh', w, h, d, mat, pivot, 0, -h / 2, 0);
      return pivot;
    };

    const legL = mkLimb('legL', -0.19, 0.72, pantsMat, 0.28, 0.72, 0.3);
    const legR = mkLimb('legR', 0.19, 0.72, pantsMat, 0.28, 0.72, 0.3);
    const armL = mkLimb('armL', -0.52, 1.38, bodyMat, 0.24, 0.66, 0.26);
    const armR = mkLimb('armR', 0.52, 1.38, skinMat, 0.24, 0.66, 0.26);

    // Sword in right hand
    const sword = new TransformNode('sword', this.scene);
    sword.parent = armR;
    sword.position.set(0, -0.62, 0.05);
    sword.rotation.x = Math.PI / 2; // blade points forward when arm hangs
    this.box('blade', 0.07, 0.85, 0.16, steelMat, sword, 0, 0.55, 0);
    this.box('guard', 0.3, 0.08, 0.24, goldMat, sword, 0, 0.12, 0);
    this.box('grip', 0.09, 0.22, 0.09, pantsMat, sword, 0, -0.02, 0);

    return { legL, legR, armL, armR, body, sword, bodyMat };
  }

  /** Swap the procedural block-knight for an animated GLB character. */
  attachRig(rig: AnimationRig) {
    this.rig?.dispose();
    this.rig = rig;
    this.body.setEnabled(false);
    rig.model.holder.parent = this.root;
    rig.model.holder.position.set(0, 0, 0);
    rig.model.holder.rotation.set(0, 0, 0);
    rig.play(['idle'], true);
  }

  get hasRig(): boolean {
    return this.rig !== null;
  }

  get isDashing(): boolean {
    return this.dashTimer > 0;
  }

  get isAttacking(): boolean {
    return this.attackTimer > 0;
  }

  /** True inside the perfect-parry window (for HUD/VFX hints). */
  get hasParryOpen(): boolean {
    return this.parryTimer > 0;
  }

  /** Direction the player model faces (unit vector on XZ) */
  facingDir(): Vector3 {
    return new Vector3(Math.sin(this.facingYaw), 0, Math.cos(this.facingYaw));
  }

  startAttack(kind: 'light' | 'heavy') {
    if (this.isAttacking) {
      this.bufferedAttack = kind;
      return;
    }
    this.pendingMultiplier = this.attackMultiplier;
    this.riposteTimer = 0;
    this.empoweredTimer = 0;

    if (kind === 'light') {
      this.comboStep = this.comboStep % 3;
      const steps = [
        { dur: 0.32, dmg: 12 },
        { dur: 0.32, dmg: 14 },
        { dur: 0.45, dmg: 22 },
      ];
      const s = steps[this.comboStep];
      this.attackDuration = s.dur;
      this.attackTimer = s.dur;
      this.attackHasHit = false;
      this.pendingDamage = s.dmg;
      this.pendingHeavy = false;
    } else {
      this.attackDuration = 0.6;
      this.attackTimer = 0.6;
      this.attackHasHit = false;
      this.pendingDamage = 34;
      this.pendingHeavy = true;
      this.comboStep = 0;
    }
    this.onSwing?.();
  }

  private pendingDamage = 12;
  private pendingHeavy = false;
  private pendingMultiplier = 1;

  /**
   * Resolve an incoming hit against the guard.
   * `parry`  - pressed guard inside the parry window: negate damage, stagger
   * `block`  - held guard facing the attacker: negate damage, spend stamina
   * `broken` - stamina ran out: guard shattered, the hit lands harder
   */
  tryGuard(fromPos: Vector3): 'parry' | 'block' | 'broken' | null {
    if (!this.guarding || this.dead) return null;
    const to = fromPos.subtract(this.position);
    to.y = 0;
    if (to.lengthSquared() > 0.0001) {
      to.normalize();
      const facing = this.facingDir();
      // cannot guard what hits you in the back
      if (to.x * facing.x + to.z * facing.z < 0.05) return null;
    }

    if (this.parryTimer > 0) {
      this.parryTimer = 0;
      this.guardCooldown = 0.3;
      this.riposteTimer = 1.5;
      this.parries++;
      return 'parry';
    }

    this.stamina = Math.max(0, this.stamina - 18);
    this.blocks++;
    if (this.stamina <= 0.01) {
      this.guarding = false;
      this.guardBrokenTimer = 1;
      this.guardCooldown = 0.8;
      return 'broken';
    }
    return 'block';
  }

  /** Perfect dodge: refund stamina and empower the next swing. */
  notifyPerfectDodge() {
    this.perfectDodges++;
    this.stamina = Math.min(this.maxStamina, this.stamina + 18);
    this.empoweredTimer = 1.8;
  }

  /** Current outgoing damage multiplier from riposte/perfect-dodge windows. */
  get attackMultiplier(): number {
    if (this.riposteTimer > 0) return 2;
    if (this.empoweredTimer > 0) return 1.5;
    return 1;
  }

  takeDamage(amount: number, fromPos: Vector3): boolean {
    if (this.invulnerableTimer > 0 || this.dead) return false;
    this.hp -= amount;
    this.invulnerableTimer = 0.6;
    // knockback away from attacker
    const dir = this.position.subtract(fromPos);
    dir.y = 0;
    if (dir.length() > 0.001) {
      dir.normalize();
      this.velocity.x += dir.x * 7;
      this.velocity.z += dir.z * 7;
      this.velocity.y += 3.5;
    }
    if (this.hp <= 0) {
      this.hp = 0;
      this.dead = true;
    }
    this.rig?.flash(new Color3(1, 0.25, 0.2), 0.22);
    return true;
  }

  heal(amount: number) {
    this.hp = Math.min(this.maxHp, this.hp + amount);
  }

  respawn() {
    this.position.set(0, this.world.getGroundHeight(0, 0), 0);
    this.velocity.set(0, 0, 0);
    this.hp = this.maxHp;
    this.stamina = this.maxStamina;
    this.dead = false;
    this.attackTimer = 0;
    this.dashTimer = 0;
    this.guarding = false;
    this.parryTimer = 0;
    this.riposteTimer = 0;
    this.empoweredTimer = 0;
    this.guardBrokenTimer = 0;
    this.syncMesh();
  }

  update(dt: number, input: Input, cameraYaw: number, faceYaw: number | null = null) {
    if (this.dead) {
      if (this.rig) {
        this.rig.play(['die', 'death'], false, 1.2);
        this.rig.update(dt);
      }
      return;
    }

    this.invulnerableTimer = Math.max(0, this.invulnerableTimer - dt);
    this.dashCooldown = Math.max(0, this.dashCooldown - dt);
    this.parryTimer = Math.max(0, this.parryTimer - dt);
    this.guardCooldown = Math.max(0, this.guardCooldown - dt);
    this.guardBrokenTimer = Math.max(0, this.guardBrokenTimer - dt);
    this.riposteTimer = Math.max(0, this.riposteTimer - dt);
    this.empoweredTimer = Math.max(0, this.empoweredTimer - dt);

    // Guarding suppresses regen; everything else regenerates.
    const regen = this.guarding ? 0 : 26;
    this.stamina = Math.min(this.maxStamina, this.stamina + dt * regen);

    const presses = input.consumePresses();
    const axes = input.moveAxes();

    // --- guard / parry -----------------------------------------------------
    const wantsGuard =
      input.guardHeld && !this.isDashing && this.onGround && this.guardBrokenTimer <= 0 && !this.dead;
    if (wantsGuard && this.guardCooldown <= 0) {
      if (!this.guarding) {
        this.guarding = true;
        // Fresh guard press opens the perfect-parry window.
        this.parryTimer = this.PARRY_WINDOW;
      }
    } else if (this.guarding && !wantsGuard) {
      this.guarding = false;
      this.parryTimer = 0;
    }
    if (this.guarding) {
      this.stamina -= this.GUARD_DRAIN * dt;
      if (this.stamina <= 0) {
        this.stamina = 0;
        this.guarding = false;
        this.guardBrokenTimer = 0.9;
        this.guardCooldown = 0.7;
      }
    }

    // Attacking slows you down slightly; dash is the burst movement tool.
    const guardScale = this.guarding ? this.GUARD_MOVE_SCALE : 1;
    const speed = this.WALK_SPEED * (this.isAttacking ? 0.4 : 1) * guardScale;

    // Camera-relative move direction
    const sin = Math.sin(cameraYaw);
    const cos = Math.cos(cameraYaw);
    // camera forward on XZ (camera looks toward -forward from behind player)
    const fwd = new Vector3(-sin, 0, -cos);
    const right = new Vector3(-cos, 0, sin);
    const moveDir = new Vector3(0, 0, 0);
    moveDir.addInPlace(fwd.scale(axes.z)).addInPlace(right.scale(axes.x));
    const hasMove = moveDir.lengthSquared() > 0.001;
    if (hasMove) moveDir.normalize();

    // --- dash ---
    if (presses.dash && this.dashCooldown <= 0 && this.stamina >= 25 && !this.isDashing) {
      this.stamina -= 25;
      this.dashTimer = this.DASH_TIME;
      this.dashCooldown = 0.45;
      this.invulnerableTimer = Math.max(this.invulnerableTimer, this.DASH_TIME + 0.08);
      const dashDir = hasMove ? moveDir.clone() : this.facingDir();
      this.velocity.x = dashDir.x * this.DASH_SPEED;
      this.velocity.z = dashDir.z * this.DASH_SPEED;
      this.onDash?.();
    }

    // --- jump ---
    if (presses.jump && this.onGround) {
      this.velocity.y = this.JUMP_VEL;
      this.onGround = false;
    }

    // --- attacks (they cancel the guard) ---
    if (presses.attack || presses.heavy) {
      this.guarding = false;
      this.parryTimer = 0;
    }
    if (presses.attack) this.startAttack('light');
    if (presses.heavy) this.startAttack('heavy');

    // Face movement direction, or camera direction while attacking.
    // With a lock-on target the knight always squares up to it.
    if (faceYaw !== null && !this.isDashing) {
      this.facingYaw = this.lerpAngle(this.facingYaw, faceYaw, dt * (this.isAttacking ? 20 : 12));
    } else if (this.isAttacking) {
      const targetYaw = Math.atan2(fwd.x, fwd.z);
      this.facingYaw = this.lerpAngle(this.facingYaw, targetYaw, dt * 18);
    } else if (hasMove) {
      const targetYaw = Math.atan2(moveDir.x, moveDir.z);
      this.facingYaw = this.lerpAngle(this.facingYaw, targetYaw, dt * 14);
    }

    // --- horizontal velocity ---
    if (!this.isDashing) {
      const accel = this.onGround ? 14 : 5;
      this.velocity.x += (moveDir.x * speed - this.velocity.x) * Math.min(1, accel * dt);
      this.velocity.z += (moveDir.z * speed - this.velocity.z) * Math.min(1, accel * dt);
    } else {
      this.dashTimer -= dt;
      // dash friction
      this.velocity.x *= Math.max(0, 1 - dt * 2.2);
      this.velocity.z *= Math.max(0, 1 - dt * 2.2);
    }

    // --- gravity + ground ---
    this.velocity.y += -26 * dt;
    const prevX = this.position.x;
    const prevZ = this.position.z;
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;

    // Dungeon walls: slide along them instead of stopping dead
    if (this.world.isBlocked(this.position.x, this.position.z, this.position.y)) {
      const canX = !this.world.isBlocked(this.position.x, prevZ, this.position.y);
      const canZ = !this.world.isBlocked(prevX, this.position.z, this.position.y);
      if (canX) {
        this.position.z = prevZ;
        this.velocity.z *= 0.2;
      } else if (canZ) {
        this.position.x = prevX;
        this.velocity.x *= 0.2;
      } else {
        this.position.x = prevX;
        this.position.z = prevZ;
        this.velocity.x *= 0.2;
        this.velocity.z *= 0.2;
      }
    }
    this.position.y += this.velocity.y * dt;

    // World bounds
    const B = 46;
    this.position.x = Math.max(-B, Math.min(B, this.position.x));
    this.position.z = Math.max(-B, Math.min(B, this.position.z));

    const ground = this.world.getGroundHeight(this.position.x, this.position.z, this.position.y);
    if (this.position.y <= ground) {
      this.position.y = ground;
      this.velocity.y = 0;
      this.onGround = true;
    } else {
      this.onGround = false;
    }

    // --- attack timing / hit window ---
    if (this.isAttacking) {
      this.attackTimer -= dt;
      const t = 1 - this.attackTimer / this.attackDuration; // 0..1
      // Hit lands in the middle of the swing
      if (!this.attackHasHit && t > 0.35 && t < 0.75) {
        this.attackHasHit = true;
        this.onAttackHit?.({
          damage: this.pendingDamage * this.pendingMultiplier,
          range: this.pendingHeavy ? 3.4 : 2.9,
          arcCos: 0.25,
          heavy: this.pendingHeavy,
          comboStep: this.comboStep,
          multiplier: this.pendingMultiplier,
        });
        if (!this.pendingHeavy) this.comboStep++;
      }
      if (this.attackTimer <= 0) {
        this.attackTimer = 0;
        if (this.bufferedAttack) {
          const next = this.bufferedAttack;
          this.bufferedAttack = null;
          this.startAttack(next);
        } else if (!this.pendingHeavy) {
          // combo window: keep step briefly, reset after a pause handled by timer below
          this.comboResetTimer = 0.9;
        }
      }
    }
    if (this.comboResetTimer > 0) {
      this.comboResetTimer -= dt;
      if (this.comboResetTimer <= 0) this.comboStep = 0;
    }

    this.animate(dt, hasMove, speed);
    this.syncMesh();
  }

  private comboResetTimer = 0;

  private lerpAngle(a: number, b: number, t: number): number {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * Math.min(1, t);
  }

  private animate(dt: number, hasMove: boolean, speed: number) {
    const hSpeed = Math.hypot(this.velocity.x, this.velocity.z);

    // ---- animated GLB character -------------------------------------------
    if (this.rig) {
      this.rig.update(dt);
      if (this.guarding) {
        this.rig.play(['block', 'idle'], true, 0.8);
      } else if (this.isAttacking) {
        const clip = this.comboStep % 2 === 1 ? ['attack-melee-left'] : ['attack-melee-right'];
        const want = this.pendingHeavy ? ['attack-kick-right', 'attack-kick'] : clip;
        const speedRatio = this.attackDuration > 0 ? Math.min(2, 0.42 / this.attackDuration) : 1;
        this.rig.play(want, false, speedRatio);
      } else if (!this.onGround) {
        this.rig.play(['fall', 'jump'], true, 1);
      } else if (hSpeed > 7) {
        this.rig.play(['sprint', 'run'], true, Math.min(1.5, hSpeed / 7));
      } else if (hSpeed > 0.7) {
        this.rig.play(['walk'], true, Math.min(1.6, hSpeed / 4));
      } else {
        this.rig.play(['idle'], true, 1);
      }
      this.rig.model.holder.rotation.x = this.isDashing ? 0.22 : 0;
      return;
    }
    if (hSpeed > 0.5 && this.onGround) this.walkCycle += dt * hSpeed * 1.6;
    const swing = Math.sin(this.walkCycle) * Math.min(1, hSpeed / 5) * 0.75;

    this.legL.rotation.x = swing;
    this.legR.rotation.x = -swing;
    this.armL.rotation.x = -swing * 0.8;

    // Guard pose: sword up, body squared
    if (!this.rig && this.guarding) {
      this.armR.rotation.x = -1.1;
      this.armR.rotation.z = -0.2;
      this.body.rotation.y *= Math.max(0, 1 - dt * 10);
      this.legL.rotation.x = 0.12;
      this.legR.rotation.x = -0.12;
      this.bodyMat.emissiveColor = this.parryTimer > 0
        ? new Color3(0.5, 0.42, 0.1)
        : new Color3(0, 0, 0);
      return;
    }

    // Attack arm animation
    if (this.isAttacking) {
      const t = 1 - this.attackTimer / this.attackDuration;
      const windup = 0.3;
      let armX: number;
      let armZ: number;
      if (t < windup) {
        const k = t / windup;
        armX = -2.4 * k;
        armZ = -0.5 * k;
      } else {
        const k = (t - windup) / (1 - windup);
        armX = -2.4 + 3.1 * k;
        armZ = -0.5 + 0.9 * k;
      }
      // Alternate horizontal slashes per combo step
      if (!this.pendingHeavy && this.comboStep % 2 === 1) {
        armZ = -armZ;
        this.body.rotation.y = 0.5 * Math.sin(kSafe(t) * Math.PI);
      } else {
        this.body.rotation.y = -0.4 * Math.sin(kSafe(t) * Math.PI);
      }
      this.armR.rotation.x = armX;
      this.armR.rotation.z = armZ;
    } else {
      this.armR.rotation.x = swing * 0.8;
      this.armR.rotation.z = 0.12;
      this.body.rotation.y *= Math.max(0, 1 - dt * 10);
    }

    // Air pose
    if (!this.onGround) {
      this.legL.rotation.x = 0.5;
      this.legR.rotation.x = -0.3;
      this.armL.rotation.x = -0.6;
      if (!this.isAttacking) this.armR.rotation.x = -0.4;
    }

    // Dash lean
    this.body.rotation.x = this.isDashing ? 0.35 : 0;

    // Hurt flash
    this.bodyMat.emissiveColor = this.invulnerableTimer > 0.35
      ? new Color3(0.6, 0.1, 0.1)
      : new Color3(0, 0, 0);
  }

  private syncMesh() {
    this.root.position.copyFrom(this.position);
    this.root.rotation.y = this.facingYaw;
  }
}

function kSafe(t: number): number {
  return Math.max(0, Math.min(1, t));
}
