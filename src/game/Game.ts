import {
  Engine,
  PointLight,
  Scene,
  FreeCamera,
  Vector3,
  HemisphericLight,
  DirectionalLight,
  Color3,
  Color4,
  GlowLayer,
  MeshBuilder,
  StandardMaterial,
  DynamicTexture,
  Matrix,
  Mesh,
  ShadowGenerator,
} from '@babylonjs/core';
import { VoxelWorld } from '../world/VoxelWorld';
import { Player } from '../player/Player';
import { Enemy, EnemyKind } from '../enemies/Enemy';
import { Input } from './Input';
import { Effects } from './Effects';
import { Sound } from './Sound';
import { Shards } from './Shards';
import { DungeonEncounter } from './Encounter';
import { HUD } from '../ui/HUD';
import { AssetLibrary, AnimationRig } from '../assets/AssetLibrary';
import { Props } from '../world/Props';
import { Dungeon, dungeonCarveRects } from '../world/Dungeon';

export class Game {
  readonly engine: Engine;
  readonly scene: Scene;
  readonly world: VoxelWorld;
  readonly player: Player;
  readonly input: Input;
  readonly effects: Effects;
  readonly sound = new Sound();
  readonly shards: Shards;
  readonly hud = new HUD();
  readonly assets: AssetLibrary;
  private props: Props | null = null;
  private dungeon: Dungeon | null = null;
  private portalCooldown = 0;
  private assetsReady = false;
  private villagers: AnimationRig[] = [];

  private camera: FreeCamera;
  private camYaw = Math.PI; // start looking north toward spawn
  private camPitch = 0.42;
  private camDist = 8.2;
  private camPos = new Vector3(0, 0, 0);

  private enemies: Enemy[] = [];
  private lanternLights;
  private hemi!: HemisphericLight;
  private sky!: Mesh;
  private playerTorch!: PointLight;
  private atmosphere = 0;
  private wasUnderground = false;
  private dripTimer = 14;
  private glow: GlowLayer;
  private boss: Enemy | null = null;
  private encounter: DungeonEncounter | null = null;
  private surfaceBossTimer = 40;
  private wave = 1;
  private totalShards = 0;
  private time = 0;
  private hitstop = 0;
  private slowMo = 0;
  private lockTarget: Enemy | null = null;
  private lockMarker: Mesh | null = null;
  private lockPulse = 0;
  private parries = 0;
  private perfectDodges = 0;
  private shake = 0;
  private respawnTimer = 0;
  private bossIntroShown = false;

  constructor(private canvas: HTMLCanvasElement) {
    this.engine = new Engine(canvas, true, { stencil: true, antialias: true }, true);
    this.scene = new Scene(this.engine);
    this.scene.clearColor = new Color4(0.06, 0.07, 0.14, 1);
    this.scene.skipPointerMovePicking = true;
    this.scene.fogMode = Scene.FOGMODE_EXP2;
    this.scene.fogDensity = 0.016;
    this.scene.fogColor = new Color3(0.3, 0.22, 0.32);

    this.assets = new AssetLibrary(this.scene);

    this.camera = new FreeCamera('cam', new Vector3(0, 20, -10), this.scene);
    this.camera.minZ = 0.4;
    this.camera.maxZ = 1200;
    this.camera.fov = 1.05;

    this.buildSky();
    this.buildLights();

    this.shadows = new ShadowGenerator(1024, this.sun);
    this.shadows.useBlurExponentialShadowMap = true;
    this.shadows.blurKernel = 24;
    this.shadows.darkness = 0.35;
    this.shadows.bias = 0.0009;

    this.world = new VoxelWorld(this.scene, dungeonCarveRects());
    for (const mesh of this.scene.meshes) mesh.receiveShadows = true;
    this.lanternLights = this.world.createLanternLights(10);

    this.glow = new GlowLayer('glow', this.scene, { blurKernelSize: 32 });
    this.glow.intensity = 0.65;

    this.effects = new Effects(this.scene);
    this.shards = new Shards(this.scene, this.world);
    this.player = new Player(this.scene, this.world);
    for (const m of this.player.root.getChildMeshes()) this.shadows.addShadowCaster(m);
    this.input = new Input(canvas);

    this.buildLockMarker();
    this.wirePlayerCombat();
    this.spawnInitialPopulation();

    this.scene.imageProcessingConfiguration.toneMappingEnabled = true;
    this.scene.imageProcessingConfiguration.exposure = 1.15;
    this.scene.imageProcessingConfiguration.contrast = 1.15;

    this.engine.runRenderLoop(() => this.frame());
    window.addEventListener('resize', () => this.engine.resize());
  }

  // ------------------------------------------------------------------ setup
  private buildSky() {
    const sky = MeshBuilder.CreateSphere('sky', { diameter: 600, segments: 16 }, this.scene);
    const tex = new DynamicTexture('sky-tex', { width: 64, height: 512 }, this.scene, false);
    const ctx = tex.getContext() as CanvasRenderingContext2D;
    const grad = ctx.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0.0, '#0a0a1f'); // zenith
    grad.addColorStop(0.35, '#1d1a3d');
    grad.addColorStop(0.6, '#3b2d55');
    grad.addColorStop(0.78, '#7a4a63');
    grad.addColorStop(1.0, '#c47a5a'); // warm horizon
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 512);
    tex.update();

    const mat = new StandardMaterial('sky-mat', this.scene);
    mat.emissiveTexture = tex;
    mat.diffuseColor = new Color3(0, 0, 0);
    mat.specularColor = new Color3(0, 0, 0);
    mat.disableLighting = true;
    mat.backFaceCulling = false;
    sky.material = mat;
    sky.infiniteDistance = true;
    sky.isPickable = false;
    sky.applyFog = false;
    this.sky = sky;

    // A distant moon
    const moon = MeshBuilder.CreateBox('moon', { size: 26 }, this.scene);
    const moonMat = new StandardMaterial('moon-mat', this.scene);
    moonMat.emissiveColor = new Color3(1, 0.95, 0.8);
    moonMat.disableLighting = true;
    moon.material = moonMat;
    moon.position.set(-120, 150, 200);
    moon.rotation.set(0.5, 0.3, 0.4);
    moon.infiniteDistance = true;
    moon.isPickable = false;
  }

  private buildLights() {
    const hemi = new HemisphericLight('hemi', new Vector3(0.2, 1, 0.1), this.scene);
    hemi.intensity = 0.55;
    hemi.diffuse = new Color3(0.6, 0.65, 0.95);
    hemi.groundColor = new Color3(0.18, 0.14, 0.22);
    this.hemi = hemi;

    // Personal light that fades in underground so the player is never blind.
    this.playerTorch = new PointLight('player-torch', new Vector3(0, -100, 0), this.scene);
    this.playerTorch.diffuse = new Color3(1, 0.72, 0.42);
    this.playerTorch.intensity = 0;
    this.playerTorch.range = 14;

    this.sun = new DirectionalLight('sun', new Vector3(-0.5, -1, 0.35), this.scene);
    this.sun.intensity = 0.85;
    this.sun.diffuse = new Color3(1, 0.82, 0.66);
    this.sun.specular = new Color3(1, 0.9, 0.8);
  }
  private sun!: DirectionalLight;
  private shadows!: ShadowGenerator;

  // ---------------------------------------------------------------- spawning
  private spawnInitialPopulation() {
    for (let i = 0; i < 14; i++) this.spawnEnemyAtRandom('slime');
  }

  /**
   * Player-relative spawn search: keeps the minimum distance, rejects dungeon
   * walls, water/void and out-of-world spots, and prefers the player's layer
   * (surface vs. dungeon).
   */
  private randomSpawnPos(minDist = 12, maxDist = 34): Vector3 {
    const origin = this.player.position;
    const underground = this.dungeon ? this.dungeon.isUnderground(origin) : false;

    if (underground && this.dungeon) {
      const p = this.dungeon.randomPointNear(origin, Math.min(minDist, 6), maxDist);
      if (p) return p;
    }

    if (!underground) {
      for (let i = 0; i < 40; i++) {
        const angle = Math.random() * Math.PI * 2;
        const radius = minDist + Math.random() * (maxDist - minDist);
        const x = origin.x + Math.cos(angle) * radius;
        const z = origin.z + Math.sin(angle) * radius;
        if (Math.abs(x) > 43 || Math.abs(z) > 43) continue;
        // not inside the shrine shaft or a dungeon wall
        if (this.world.isBlocked(x, z, origin.y)) continue;
        return new Vector3(x, 0, z);
      }
    }

    // fallback: a ring around the player, clamped into the world
    const angle = Math.random() * Math.PI * 2;
    return new Vector3(
      Math.max(-42, Math.min(42, origin.x + Math.cos(angle) * minDist)),
      0,
      Math.max(-42, Math.min(42, origin.z + Math.sin(angle) * minDist)),
    );
  }

  private spawnEnemyAtRandom(kind: EnemyKind, pos?: Vector3, hpScale = 1) {
    const p = pos ?? this.randomSpawnPos();
    p.y = this.world.getGroundHeight(p.x, p.z, p.y);
    const enemy = new Enemy(
      this.scene,
      this.world,
      kind,
      p,
      {
        onPlayerHit: (dmg, from) => this.damagePlayer(dmg, from),
        onDeath: (e) => this.onEnemyDeath(e),
        onHit: (e, dmg) => this.onEnemyHit(e, dmg),
        onSlam: (at, radius, dmg) => this.onEnemySlam(at, radius, dmg),
      },
      hpScale,
    );
    this.enemies.push(enemy);
    if (enemy.isBoss) this.boss = enemy;
    for (const m of enemy.root.getChildMeshes()) this.shadows.addShadowCaster(m);
    void this.attachEnemyRig(enemy);
    return enemy;
  }

  /** Roaming boss for the open vale (the dungeon boss belongs to the encounter). */
  private spawnBoss() {
    const pos = this.randomSpawnPos(24, 34);
    pos.y = this.world.getGroundHeight(pos.x, pos.z, pos.y);
    this.spawnEnemyAtRandom('golem', pos);
    this.bossIntroShown = false;
  }

  // --------------------------------------------------------------- lock-on
  private buildLockMarker() {
    const marker = MeshBuilder.CreateTorus(
      'lock-marker',
      { diameter: 1.5, thickness: 0.075, tessellation: 4 },
      this.scene,
    );
    const mat = new StandardMaterial('lock-marker-mat', this.scene);
    mat.diffuseColor = new Color3(1, 0.82, 0.35);
    mat.emissiveColor = new Color3(1, 0.72, 0.2);
    mat.disableLighting = true;
    mat.alpha = 0.9;
    marker.material = mat;
    marker.isPickable = false;
    marker.isVisible = false;
    this.lockMarker = marker;
  }

  private nearestEnemy(from: Vector3, maxDist: number): Enemy | null {
    let best: Enemy | null = null;
    let bestScore = Infinity;
    for (const enemy of this.enemies) {
      if (enemy.dead) continue;
      const d = Vector3.Distance(enemy.position, from);
      if (d > maxDist) continue;
      // bias towards what the player is already facing
      const to = enemy.position.subtract(this.player.position);
      to.y = 0;
      const facing = this.player.facingDir();
      const dot = to.lengthSquared() > 0.001 ? (to.normalize().x * facing.x + to.z * facing.z) : 0;
      const score = d - dot * 6;
      if (score < bestScore) {
        bestScore = score;
        best = enemy;
      }
    }
    return best;
  }

  /** Tab / middle-click toggles; the lock breaks on death, distance or range. */
  private updateLockOn(rawDt: number) {
    if (this.input.consumeLock()) {
      if (this.lockTarget) {
        this.lockTarget = null;
      } else {
        this.lockTarget = this.nearestEnemy(this.player.position, 26);
        if (!this.lockTarget) this.hud.toast('No target in range', 1.1);
      }
    }

    const target = this.lockTarget;
    if (target && (target.dead || !this.enemies.includes(target))) this.lockTarget = null;
    if (this.lockTarget && Vector3.Distance(this.lockTarget.position, this.player.position) > 34) {
      this.lockTarget = null;
    }

    const marker = this.lockMarker;
    if (!marker) return;
    if (!this.lockTarget) {
      marker.isVisible = false;
      return;
    }
    this.lockPulse += rawDt * 6;
    marker.isVisible = true;
    marker.position.set(
      this.lockTarget.position.x,
      this.lockTarget.position.y + 0.06,
      this.lockTarget.position.z,
    );
    marker.rotation.y += rawDt * 1.8;
    const s = this.lockTarget.isBoss ? 1.9 : 1.15;
    marker.scaling.setAll(s * (1 + Math.sin(this.lockPulse) * 0.04));
  }

  // ------------------------------------------------------------------ combat
  private wirePlayerCombat() {
    this.player.onSwing = () => {
      this.sound.swing();
      this.effects.slashArc(this.player.position, this.player.facingDir(), 'gold');
      this.effects.slashFlash(this.player.position.add(new Vector3(0, 1.1, 0)).addInPlace(this.player.facingDir().scale(1.1)));
    };
    this.player.onDash = () => {
      this.sound.dash();
      this.effects.burst(this.player.position.add(new Vector3(0, 0.6, 0)), 'white', 8, 3, 1, 0.3);
    };
    this.player.onAttackHit = (ev) => {
      const facing = this.player.facingDir();
      const origin = this.player.position;
      let hitAny = false;

      for (const enemy of this.enemies) {
        if (enemy.dead) continue;
        const to = enemy.position.subtract(origin);
        to.y = 0;
        const dist = to.length();
        if (dist > ev.range + enemy.stats.scale * 0.6) continue;
        to.normalize();
        const dot = to.x * facing.x + to.z * facing.z;
        if (dot < ev.arcCos) continue;

        hitAny = true;
        const dmg = ev.damage * (0.9 + Math.random() * 0.2);
        enemy.takeDamage(dmg, origin, ev.heavy);
        const hitPos = enemy.position.add(new Vector3(0, 1.0 * enemy.stats.scale, 0));
        this.effects.burst(hitPos, enemy.kind === 'slime' ? 'green' : 'orange', ev.heavy ? 22 : 14, 7, 5);
        this.effects.hitSpark(hitPos, 'enemy');
        if (ev.heavy) this.effects.smokePuff(hitPos, 6);
        this.hud.registerHit();
      }

      if (hitAny) {
        this.hitstop = ev.heavy ? 0.09 : 0.055;
        this.shake = ev.heavy ? 0.55 : 0.3;
        if (ev.heavy) this.sound.heavyHit();
        else this.sound.hit();
      }
    };
  }

  private onEnemyHit(enemy: Enemy, damage: number) {
    if (enemy.isBoss) this.hud.setBossHp(enemy.hp / enemy.maxHp);
    this.encounter?.notifyHit(enemy);
    const el = document.createElement('div');
    el.className = 'dmg-number';
    el.textContent = String(Math.round(damage));
    document.body.appendChild(el);
    const vp = this.camera.viewport.toGlobal(this.engine.getRenderWidth(), this.engine.getRenderHeight());
    const projected = Vector3.Project(
      enemy.position.add(new Vector3(0, 1.4 * enemy.stats.scale, 0)),
      Matrix.IdentityReadOnly,
      this.scene.getTransformMatrix(),
      vp,
    );
    el.style.left = `${projected.x}px`;
    el.style.top = `${projected.y}px`;
    setTimeout(() => el.remove(), 650);
  }

  /**
   * Ground slam: a shockwave ring plus area damage. Jumping clears it, so the
   * dash/jump kit doubles as the counter to the Brute's phase-2 slam.
   */
  private onEnemySlam(at: Vector3, radius: number, damage: number) {
    this.effects.shockRing(at, radius, 'orange', 0.55);
    this.effects.smokePuff(at.add(new Vector3(0, 0.3, 0)), 18);
    this.effects.burst(at.add(new Vector3(0, 0.4, 0)), 'orange', 22, 7, 5, 0.6);
    this.sound.slam();
    this.shake = Math.max(this.shake, 0.55);

    const p = this.player.position;
    const flat = Math.hypot(p.x - at.x, p.z - at.z);
    if (flat > radius) return;
    const ground = this.world.getGroundHeight(p.x, p.z, p.y);
    if (p.y - ground > 0.7) return; // airborne: dodged
    this.damagePlayer(damage, at);
  }

  /** Parry: negate the hit, stagger the attacker, open a riposte window. */
  private onParry(from: Vector3) {
    this.parries++;
    const attacker = this.nearestEnemy(from, 3.4);
    attacker?.stagger(1.2);
    this.sound.parry();
    this.hitstop = 0.11;
    this.slowMo = Math.max(this.slowMo, 0.18);
    this.shake = Math.max(this.shake, 0.35);
    const at = this.player.position.add(new Vector3(0, 1.25, 0));
    this.effects.hitSpark(at, 'enemy');
    this.effects.burst(at, 'gold', 22, 5, 4, 0.5);
    this.effects.shockRing(this.player.position, 2.8, 'gold', 0.35);
    if (attacker) this.effects.shockRing(attacker.position, 2.2, 'white', 0.3);
    this.hud.registerHit();
    this.hud.toast('⚔️ PARRY — riposte!', 1.3);
  }

  /** Dash i-frames beat an attack: slow time, refund stamina, empower a swing. */
  private onPerfectDodge(from: Vector3) {
    this.perfectDodges++;
    this.player.notifyPerfectDodge();
    this.sound.perfectDodge();
    this.slowMo = Math.max(this.slowMo, 0.45);
    this.shake = Math.max(this.shake, 0.2);
    const at = this.player.position.add(new Vector3(0, 1.1, 0));
    this.effects.burst(at, 'white', 20, 5, 4, 0.5);
    this.effects.shockRing(this.player.position, 2.4, 'white', 0.32);
    this.effects.smokePuff(at, 8);
    this.hud.toast('✨ PERFECT DODGE — next strike empowered', 1.4);
    void from;
  }

  private onEnemyDeath(enemy: Enemy) {
    this.effects.burst(enemy.position.add(new Vector3(0, 0.8, 0)), enemy.isBoss ? 'gold' : 'green', enemy.isBoss ? 60 : 24, 9, 7, 0.9);
    this.sound.death();
    this.shake = enemy.isBoss ? 0.8 : 0.15;
    this.effects.smokePuff(enemy.position.add(new Vector3(0, 0.6, 0)), enemy.isBoss ? 26 : 10);
    this.shards.spawn(enemy.position, enemy.isBoss ? 8 : 2);
    const owned = this.encounter?.notifyDeath(enemy) ?? false;
    if (enemy.isBoss) {
      this.boss = null;
      this.hud.hideBoss();
      if (!owned) {
        this.surfaceBossTimer = 45;
        this.hud.toast('🪓 Orc Brute felled! A stronger one stirs...');
        this.wave++;
        for (let i = 0; i < 4 + this.wave * 2; i++) this.spawnEnemyAtRandom('slime');
        this.player.heal(25);
      }
    }
    this.enemies = this.enemies.filter((e) => e !== enemy);
    // let the death animation play out before the model disappears
    setTimeout(() => enemy.dispose(), 1100);
  }

  private damagePlayer(amount: number, from: Vector3) {
    const guard = this.player.tryGuard(from);
    if (guard === 'parry') {
      this.onParry(from);
      return;
    }
    if (guard === 'block') {
      this.sound.block();
      this.effects.hitSpark(this.player.position.add(new Vector3(0, 1.2, 0)), 'player');
      this.shake = Math.max(this.shake, 0.16);
      return;
    }
    if (guard === 'broken') {
      this.hud.toast('💥 Guard broken!', 1.2);
      this.sound.block();
      this.shake = Math.max(this.shake, 0.4);
      amount *= 1.25;
    }

    if (!this.player.takeDamage(amount, from)) {
      // A dash's i-frames carried the hit: that's a perfect dodge.
      if (this.player.isDashing) this.onPerfectDodge(from);
      return;
    }
    this.sound.hurt();
    this.hud.damageFlash();
    this.shake = Math.max(this.shake, 0.45);
    this.effects.burst(this.player.position.add(new Vector3(0, 1.2, 0)), 'red', 12, 4, 3);
    if (this.player.dead) {
      this.hud.toast('☠️ You fell... the lanterns flicker', 3);
      this.respawnTimer = 2.2;
    }
  }

  // -------------------------------------------------------------- game loop
  resize() {
    this.engine.resize();
  }

  private frame() {
    const rawDt = Math.min(0.033, this.engine.getDeltaTime() / 1000);
    this.time += rawDt;
    this.hitstop = Math.max(0, this.hitstop - rawDt);
    this.slowMo = Math.max(0, this.slowMo - rawDt);
    // Hit-stop freezes frames; slow-mo (perfect dodge, parry) crawls them.
    const timeScale = this.hitstop > 0 ? 0.12 : this.slowMo > 0 ? 0.42 : 1;
    const dt = rawDt * timeScale;

    this.handleCameraInput(rawDt);

    if (this.input.locked) this.everLocked = true;
    // Run the simulation only after "Enter the Vale", and pause when the mouse is released.
    const active = this.started && (!this.everLocked || this.input.locked);
    if (!active) {
      this.updateCamera(rawDt);
      this.scene.render();
      return;
    }

    if (this.respawnTimer > 0) {
      this.respawnTimer -= rawDt;
      if (this.respawnTimer <= 0) this.player.respawn();
    }

    this.updateLockOn(rawDt);
    const lockYaw = this.lockTarget
      ? Math.atan2(
          this.lockTarget.position.x - this.player.position.x,
          this.lockTarget.position.z - this.player.position.z,
        )
      : null;
    if (this.lockTarget && this.player.dead) this.lockTarget = null;
    this.player.update(dt, this.input, this.camYaw, lockYaw);
    for (const e of this.enemies) e.update(dt, this.player.position);

    const collected = this.shards.update(rawDt, this.player.position, this.time);
    if (collected > 0) {
      this.totalShards += collected;
      this.hud.setShards(this.totalShards);
      this.player.heal(4 * collected);
      this.sound.pickup();
      this.effects.burst(this.player.position.add(new Vector3(0, 1.2, 0)), 'gold', 8, 3, 3, 0.4);
    }

    this.updatePortals(rawDt);
    this.dungeon?.update(rawDt, this.time);
    this.updateAtmosphere(rawDt);
    this.effects.update(rawDt, this.player.position, this.time);
    this.world.updateLanternLights(this.lanternLights, this.player.position, this.time);
    this.updateCamera(rawDt);

    this.encounter?.update(rawDt, this.player.position);

    const undergroundNow = this.dungeon ? this.dungeon.isUnderground(this.player.position) : false;

    // Boss bar visibility
    if (this.boss) {
      const d = Vector3.Distance(this.boss.position, this.player.position);
      this.hud.setBossHp(this.boss.hp / this.boss.maxHp);
      if (!this.bossIntroShown && d < 30) {
        this.bossIntroShown = true;
        this.hud.showBoss('ORC BRUTE');
        this.sound.bossRoar();
        this.hud.toast('🪓 An Orc Brute awakens!', 2.5);
      }
    } else if (!undergroundNow) {
      // A roaming vale boss every so often; the dungeon has its own.
      this.surfaceBossTimer -= rawDt;
      if (this.surfaceBossTimer <= 0) {
        this.spawnBoss();
        this.surfaceBossTimer = 999;
      }
    }

    // Keep the *surface* slime population topped up - the dungeon is authored,
    // so nothing random spawns down there.
    if (!undergroundNow && this.enemies.filter((e) => !e.isBoss).length < 10) {
      this.extraSpawnTimer -= rawDt;
      if (this.extraSpawnTimer <= 0) {
        this.extraSpawnTimer = 0.5;
        this.spawnEnemyAtRandom('slime');
      }
    }

    this.sound.footsteps(
      dt,
      Math.hypot(this.player.velocity.x, this.player.velocity.z),
      this.player.onGround,
    );
    this.hud.setGuardState(
      !this.player.guarding ? 'none' : this.player.hasParryOpen ? 'parry' : 'guard',
    );
    this.hud.update(rawDt, this.player.hp, this.player.maxHp, this.player.stamina, this.player.maxStamina);
    this.animateSun();
    this.scene.render();
  }
  private extraSpawnTimer = 0;
  private everLocked = false;
  private started = false;

  private animateSun() {
    const t = this.time * 0.02;
    this.sun.direction = new Vector3(-0.5 + Math.sin(t) * 0.05, -1, 0.35 + Math.cos(t) * 0.05);
  }

  // ----------------------------------------------------------------- camera
  private handleCameraInput(dt: number) {
    const m = this.input.consumeMouse();
    this.camYaw -= m.dx * 0.0026;
    this.camPitch += m.dy * 0.0018;
    this.camPitch = Math.max(-0.15, Math.min(1.05, this.camPitch));
    // Zoom with wheel
    void dt;
  }

  private updateCamera(dt: number) {
    const target = this.player.position.add(new Vector3(0, 1.5, 0));

    // Lock-on: swing the camera behind the player relative to the target.
    if (this.lockTarget) {
      const to = this.lockTarget.position.subtract(this.player.position);
      const desiredYaw = Math.atan2(-to.x, -to.z);
      let diff = desiredYaw - this.camYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.camYaw += diff * Math.min(1, dt * 3.2);
      const desiredPitch = 0.26;
      this.camPitch += (desiredPitch - this.camPitch) * Math.min(1, dt * 2.4);
    }
    const cp = Math.cos(this.camPitch);
    const offset = new Vector3(
      Math.sin(this.camYaw) * cp,
      Math.sin(this.camPitch),
      Math.cos(this.camYaw) * cp,
    ).scale(this.camDist);

    const desired = target.add(offset);
    // Keep camera above terrain
    const ground = this.world.getGroundHeight(desired.x, desired.z) + 1.2;
    if (desired.y < ground) desired.y = ground;

    this.camPos = this.camPos.lengthSquared() === 0
      ? desired
      : Vector3.Lerp(this.camPos, desired, Math.min(1, dt * 12));

    // Shake
    this.shake = Math.max(0, this.shake - dt * 2.4);
    const s = this.shake * 0.45;
    this.camera.position.copyFrom(this.camPos).addInPlace(
      new Vector3((Math.random() - 0.5) * s, (Math.random() - 0.5) * s, (Math.random() - 0.5) * s),
    );
    this.camera.setTarget(target);
  }

  // ------------------------------------------------------------ atmosphere
  private static readonly FOG_SURFACE = new Color3(0.3, 0.22, 0.32);
  private static readonly FOG_DUNGEON = new Color3(0.015, 0.015, 0.03);
  private static readonly HEMI_SURFACE = new Color3(0.6, 0.65, 0.95);
  private static readonly HEMI_DUNGEON = new Color3(0.32, 0.22, 0.18);
  private static readonly CLEAR_SURFACE = new Color4(0.06, 0.07, 0.14, 1);
  private static readonly CLEAR_DUNGEON = new Color4(0.006, 0.006, 0.012, 1);

  /**
   * Crossfades the whole scene between "dusk over the vale" and "torch-lit
   * dungeon": hemisphere + sun light, fog, clear colour, glow, exposure, sky
   * visibility, a personal torch and the audio drone.
   */
  private updateAtmosphere(dt: number) {
    const dungeon = this.dungeon;
    const underground = dungeon
      ? dungeon.isUnderground(this.player.position) &&
        this.player.position.y < dungeon.surfaceY - 3
      : false;

    // entering / leaving feedback
    if (underground && !this.wasUnderground) {
      this.hud.toast('🕯️ The air turns cold and still…', 2);
      this.sound.ambientCreak();
      this.dripTimer = 6;
    } else if (!underground && this.wasUnderground) {
      this.hud.toast('🌤️ Daylight and lantern smoke…', 2);
    }
    this.wasUnderground = underground;

    const target = underground ? 1 : 0;
    this.atmosphere += (target - this.atmosphere) * Math.min(1, dt * 2.6);
    if (Math.abs(this.atmosphere - target) < 0.002) this.atmosphere = target;
    const t = this.atmosphere;

    this.hemi.intensity = 0.55 * (1 - t) + 0.1 * t;
    Color3.LerpToRef(Game.HEMI_SURFACE, Game.HEMI_DUNGEON, t, this.hemi.diffuse);
    this.hemi.groundColor = new Color3(0.18 * (1 - t) + 0.05 * t, 0.14 * (1 - t) + 0.04 * t, 0.22 * (1 - t) + 0.05 * t);

    this.sun.intensity = 0.85 * (1 - t) + 0.02 * t;

    this.scene.fogDensity = 0.016 * (1 - t) + 0.055 * t;
    Color3.LerpToRef(Game.FOG_SURFACE, Game.FOG_DUNGEON, t, this.scene.fogColor);
    Color4.LerpToRef(Game.CLEAR_SURFACE, Game.CLEAR_DUNGEON, t, this.scene.clearColor);

    this.glow.intensity = 0.65 + 0.5 * t;
    this.scene.imageProcessingConfiguration.exposure = 1.15 + 0.25 * t;
    this.sky.visibility = 1 - 0.9 * t;

    this.playerTorch.intensity = 1.6 * t;
    this.playerTorch.position.set(
      this.player.position.x,
      this.player.position.y + 2.2,
      this.player.position.z,
    );

    this.sound.setAmbience(t);
    this.effects.dungeonDust(t > 0.45, this.player.position);

    // occasional settling-stone creaks
    if (t > 0.55) {
      this.dripTimer -= dt;
      if (this.dripTimer <= 0) {
        this.dripTimer = 9 + Math.random() * 16;
        this.sound.ambientCreak();
      }
    }
  }

  // --------------------------------------------------------------- portals
  private updatePortals(dt: number) {
    const dungeon = this.dungeon;
    this.portalCooldown = Math.max(0, this.portalCooldown - dt);
    if (!dungeon || this.portalCooldown > 0 || this.player.dead) return;

    const p = this.player.position;
    const nearEntrance =
      p.y > dungeon.surfaceY - 2 &&
      Math.hypot(p.x - dungeon.entrancePad.x, p.z - dungeon.entrancePad.z) < 1.5;
    if (nearEntrance) {
      this.teleportTo(
        new Vector3(dungeon.pitCenter.x, dungeon.floorY + 0.05, dungeon.pitCenter.z - 1.2),
        '🕯️ You descend into the vale dungeons…',
      );
      return;
    }

    const nearExit =
      p.y < dungeon.surfaceY - 2 &&
      Math.hypot(p.x - dungeon.exitPad.x, p.z - dungeon.exitPad.z) < 1.4;
    if (nearExit) {
      this.teleportTo(
        new Vector3(dungeon.entrancePad.x, dungeon.surfaceY + 0.1, dungeon.entrancePad.z + 1.4),
        '🌙 Back beneath the lanterns…',
      );
    }
  }

  private teleportTo(pos: Vector3, message: string) {
    this.player.position.copyFrom(pos);
    this.player.velocity.setAll(0);
    this.player.onGround = false;
    this.camPos = new Vector3(0, 0, 0);
    this.portalCooldown = 2.2;
    this.effects.burst(pos.add(new Vector3(0, 0.8, 0)), 'purple', 20, 5, 4, 0.6);
    this.effects.hitSpark(pos.add(new Vector3(0, 1, 0)), 'player');
    this.sound.dash();
    this.hud.toast(message, 2);
  }

  // ---------------------------------------------------------------- assets
  get isAssetsReady(): boolean {
    return this.assetsReady;
  }

  /** Load GLB art + audio and swap the procedural stand-ins for real models. */
  async initAssets(): Promise<void> {
    const characters = [
      'characters/knight.glb',
      'characters/orc.glb',
      'characters/soldier.glb',
      'characters/villager-a.glb',
      'characters/villager-b.glb',
      'characters/rat.glb',
      'characters/spider.glb',
      'characters/wasp.glb',
      'characters/frog.glb',
      'characters/snake.glb',
    ];
    try {
      await this.assets.preload([...characters, 'weapons/sword.glb']);
      await this.attachPlayerRig();
      await Promise.all(this.enemies.map((e) => this.attachEnemyRig(e)));
      await this.spawnVillagers();
      this.props = new Props(this.scene, this.world, this.assets);
      const placed = await this.props.populate();

      this.dungeon = new Dungeon(this.scene, this.world, this.assets);
      await this.dungeon.build();
      this.world.dungeon = this.dungeon;

      this.encounter = new DungeonEncounter({
        scene: this.scene,
        world: this.world,
        dungeon: this.dungeon,
        assets: this.assets,
        effects: this.effects,
        sound: this.sound,
        hud: this.hud,
        shards: this.shards,
        spawnEnemy: (kind, pos, hpScale) => this.spawnEnemyAtRandom(kind, pos, hpScale),
        addShake: (amount) => {
          this.shake = Math.max(this.shake, amount);
        },
        healPlayer: (amount) => this.player.heal(amount),
      });
      await this.encounter.init();
      console.info(`[lantern-vale] art loaded: props=${placed}`);
    } catch (err) {
      console.warn('[lantern-vale] asset loading failed, keeping procedural art', err);
    }
    this.assetsReady = true;
  }

  private async attachPlayerRig() {
    const model = await this.assets.spawn('characters/knight.glb', 1.9);
    if (!model) return;
    const rig = new AnimationRig(model);
    this.player.attachRig(rig);
    for (const mesh of model.meshes) this.shadows.addShadowCaster(mesh, true);

    // Sword in the right hand (Kenney mini rig bone name)
    const sword = await this.assets.spawn('weapons/sword.glb', 0);
    const arm = rig.findNode('arm-right');
    if (sword && arm) {
      sword.holder.parent = arm;
      sword.holder.position.set(0, -0.2, 0.02);
      sword.holder.rotation.set(-1.45, 0, 0);
      sword.holder.scaling.setAll(0.9 / model.scale);
    }
  }

  private async attachEnemyRig(enemy: Enemy) {
    if (enemy.dead) return;
    const critters = [
      'characters/rat.glb',
      'characters/spider.glb',
      'characters/wasp.glb',
      'characters/frog.glb',
      'characters/snake.glb',
    ];
    const key = enemy.isBoss ? 'characters/orc.glb' : critters[Math.floor(Math.random() * critters.length)];
    const model = await this.assets.spawn(key, enemy.isBoss ? 3.3 : 0.85);
    if (!model) return;
    if (enemy.dead) {
      model.holder.dispose();
      return;
    }
    const rig = new AnimationRig(model);
    enemy.attachRig(rig);
    for (const mesh of model.meshes) this.shadows.addShadowCaster(mesh, true);
  }

  private async spawnVillagers() {
    const spots: Array<[number, number, number]> = [
      [-4.2, -10.5, 0.9],
      [4.6, -11.2, -1.1],
      [-1.8, -16.4, 0.3],
    ];
    for (let i = 0; i < spots.length; i++) {
      const [x, z, yaw] = spots[i];
      const key = i % 2 === 0 ? 'characters/villager-a.glb' : 'characters/villager-b.glb';
      const model = await this.assets.spawn(key, 1.7);
      if (!model) continue;
      const y = this.world.getGroundHeight(x, z);
      model.holder.position.set(x, y, z);
      model.holder.rotation.y = yaw;
      const rig = new AnimationRig(model);
      rig.play(['idle'], true, 1);
      this.villagers.push(rig);
      for (const mesh of model.meshes) this.shadows.addShadowCaster(mesh, true);
    }
  }

  // ------------------------------------------------------------------- boot
  start() {
    this.started = true;
    this.input.consumePresses();
    this.sound.unlock();
    this.hud.show();
    this.input.lockPointer();
    this.hud.toast('Find the lantern shards. Survive the vale.', 4);
  }
}
