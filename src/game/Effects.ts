import {
  Scene,
  Mesh,
  StandardMaterial,
  Color3,
  Vector3,
  MeshBuilder,
  ParticleSystem,
  Texture,
  Color4,
} from '@babylonjs/core';

interface Ring {
  mesh: Mesh;
  life: number;
  maxLife: number;
  from: number;
  to: number;
}

interface Particle {
  mesh: Mesh;
  vel: Vector3;
  life: number;
  maxLife: number;
  gravity: number;
  spin: Vector3;
}

export type ParticleColor = 'orange' | 'green' | 'white' | 'purple' | 'gold' | 'red';

/**
 * Pooled CPU particles (small voxel cubes) — no textures needed,
 * matches the voxel art style, and zero allocation during gameplay.
 */
export class Effects {
  private pool: Particle[] = [];
  private fireflies: Array<{ mesh: Mesh; center: Vector3; phase: number; radius: number }> = [];
  private rings: Ring[] = [];
  private materials = new Map<ParticleColor, StandardMaterial>();
  private spark!: ParticleSystem;
  private dust!: ParticleSystem;
  private smoke!: ParticleSystem;
  private slash!: ParticleSystem;

  constructor(private scene: Scene) {
    const defs: Record<ParticleColor, Color3> = {
      orange: new Color3(1, 0.6, 0.2),
      green: new Color3(0.4, 0.9, 0.45),
      white: new Color3(0.95, 0.95, 1),
      purple: new Color3(0.7, 0.45, 1),
      gold: new Color3(1, 0.85, 0.3),
      red: new Color3(1, 0.25, 0.2),
    };
    for (const [name, color] of Object.entries(defs)) {
      const m = new StandardMaterial(`fx-${name}`, scene);
      m.diffuseColor = color;
      m.emissiveColor = color.scale(0.7);
      m.disableLighting = true;
      this.materials.set(name as ParticleColor, m);
    }

    // Expanding shockwave rings (ground slams, gate slams)
    for (let i = 0; i < 4; i++) {
      const mesh = MeshBuilder.CreateTorus(
        `fx-ring-${i}`,
        { diameter: 2, thickness: 0.16, tessellation: 32 },
        scene,
      );
      const m = new StandardMaterial(`fx-ring-mat-${i}`, scene);
      m.diffuseColor = new Color3(1, 0.6, 0.2);
      m.emissiveColor = new Color3(1, 0.5, 0.15);
      m.disableLighting = true;
      m.alpha = 0.85;
      mesh.material = m;
      mesh.isVisible = false;
      mesh.isPickable = false;
      this.rings.push({ mesh, life: 0, maxLife: 1, from: 1, to: 1 });
    }

    for (let i = 0; i < 260; i++) {
      const mesh = MeshBuilder.CreateBox(`fx-p-${i}`, { width: 0.13, height: 0.13, depth: 0.13 }, scene);
      mesh.isVisible = false;
      mesh.isPickable = false;
      this.pool.push({
        mesh,
        vel: new Vector3(0, 0, 0),
        life: 0,
        maxLife: 1,
        gravity: -9,
        spin: new Vector3(0, 0, 0),
      });
    }

    // Ambient fireflies that drift around the player
    const flyMat = new StandardMaterial('fx-firefly', scene);
    flyMat.diffuseColor = new Color3(1, 0.9, 0.4);
    flyMat.emissiveColor = new Color3(1, 0.8, 0.25);
    flyMat.disableLighting = true;
    // Sprite-based VFX from the Kenney Particle Pack
    this.spark = this.buildSpriteSystem('fx-spark-sys', 'spark_05.png', 260, {
      minSize: 0.3, maxSize: 0.85, minLife: 0.14, maxLife: 0.38, speed: 9, gravity: -9,
      color1: new Color4(1, 0.9, 0.5, 1), color2: new Color4(1, 0.5, 0.15, 1), additive: true,
    });
    this.slash = this.buildSpriteSystem('fx-slash-sys', 'slash_01.png', 60, {
      minSize: 0.8, maxSize: 1.7, minLife: 0.13, maxLife: 0.26, speed: 3.5, gravity: 0,
      color1: new Color4(1, 1, 0.85, 1), color2: new Color4(0.6, 0.8, 1, 1), additive: true,
    });
    this.dust = this.buildSpriteSystem('fx-dust-sys', 'magic_02.png', 220, {
      minSize: 0.05, maxSize: 0.14, minLife: 2.6, maxLife: 6, speed: 0.35, gravity: 0.12,
      color1: new Color4(0.75, 0.8, 1.0, 0.45), color2: new Color4(0.55, 0.6, 0.9, 0.2), additive: true,
    });
    this.dust.minEmitBox = new Vector3(-7, -1, -7);
    this.dust.maxEmitBox = new Vector3(7, 3, 7);
    this.dust.emitRate = 0;

    this.smoke = this.buildSpriteSystem('fx-smoke-sys', 'smoke_03.png', 120, {
      minSize: 0.8, maxSize: 2.2, minLife: 0.4, maxLife: 1.0, speed: 2.2, gravity: 1.5,
      color1: new Color4(0.5, 0.45, 0.55, 0.8), color2: new Color4(0.25, 0.22, 0.3, 0.5), additive: false,
    });

    for (let i = 0; i < 36; i++) {
      const mesh = MeshBuilder.CreateBox(`firefly-${i}`, { width: 0.09, height: 0.09, depth: 0.09 }, scene);
      mesh.material = flyMat;
      mesh.isPickable = false;
      this.fireflies.push({
        mesh,
        center: new Vector3(0, 2, 0),
        phase: Math.random() * Math.PI * 2,
        radius: 3 + Math.random() * 9,
      });
    }
  }

  private buildSpriteSystem(
    name: string,
    texture: string,
    capacity: number,
    cfg: {
      minSize: number; maxSize: number; minLife: number; maxLife: number;
      speed: number; gravity: number; color1: Color4; color2: Color4; additive: boolean;
    },
  ): ParticleSystem {
    const ps = new ParticleSystem(name, capacity, this.scene);
    ps.particleTexture = new Texture(`/assets/vfx/${texture}`, this.scene);
    ps.emitter = new Vector3(0, -200, 0);
    ps.minEmitBox = new Vector3(-0.15, -0.15, -0.15);
    ps.maxEmitBox = new Vector3(0.15, 0.15, 0.15);
    ps.color1 = cfg.color1;
    ps.color2 = cfg.color2;
    ps.colorDead = new Color4(0, 0, 0, 0);
    ps.minSize = cfg.minSize;
    ps.maxSize = cfg.maxSize;
    ps.minLifeTime = cfg.minLife;
    ps.maxLifeTime = cfg.maxLife;
    ps.emitRate = 0;
    ps.blendMode = cfg.additive ? ParticleSystem.BLENDMODE_ADD : ParticleSystem.BLENDMODE_STANDARD;
    ps.gravity = new Vector3(0, cfg.gravity, 0);
    ps.direction1 = new Vector3(-cfg.speed, cfg.speed * 0.6, -cfg.speed);
    ps.direction2 = new Vector3(cfg.speed, cfg.speed, cfg.speed);
    ps.minAngularSpeed = -Math.PI;
    ps.maxAngularSpeed = Math.PI;
    ps.start();
    return ps;
  }

  /** Spark burst on a melee hit. */
  hitSpark(pos: Vector3, kind: 'enemy' | 'player' = 'enemy') {
    this.spark.emitter = pos.clone();
    this.spark.color1 = kind === 'enemy'
      ? new Color4(1, 0.88, 0.45, 1)
      : new Color4(1, 0.35, 0.3, 1);
    this.spark.manualEmitCount += 18;
  }

  /** Big slash flash in front of the player. */
  slashFlash(pos: Vector3) {
    this.slash.emitter = pos.clone();
    this.slash.manualEmitCount += 6;
  }

  /** Dust / death puff. */
  smokePuff(pos: Vector3, count = 10) {
    this.smoke.emitter = pos.clone();
    this.smoke.manualEmitCount += count;
  }

  /** Slow drifting motes that hang in the dungeon air. */
  dungeonDust(active: boolean, center: Vector3) {
    this.dust.emitter = center.clone();
    this.dust.emitRate = active ? 14 : 0;
  }

  /**
   * Expanding ground ring - used by the Orc Brute's slam and the portcullis.
   * `radius` is the final world radius.
   */
  shockRing(pos: Vector3, radius = 5, color: ParticleColor = 'orange', life = 0.45) {
    const ring = this.rings.find((r) => r.life <= 0) ?? this.rings[0];
    if (!ring) return;
    const mat = ring.mesh.material as StandardMaterial;
    const c = this.materials.get(color)?.emissiveColor ?? new Color3(1, 0.6, 0.2);
    mat.emissiveColor = c;
    mat.diffuseColor = c;
    mat.alpha = 0.9;
    ring.mesh.position.set(pos.x, pos.y + 0.14, pos.z);
    ring.mesh.rotation.set(0, 0, 0);
    ring.mesh.scaling.setAll(0.25);
    ring.mesh.isVisible = true;
    ring.life = ring.maxLife = life;
    ring.from = 0.25;
    ring.to = radius;
  }

  burst(pos: Vector3, color: ParticleColor, count = 14, speed = 6, up = 4, life = 0.55) {
    const mat = this.materials.get(color)!;
    let spawned = 0;
    for (const p of this.pool) {
      if (spawned >= count) break;
      if (p.life > 0) continue;
      p.mesh.isVisible = true;
      p.mesh.material = mat;
      p.mesh.position.copyFrom(pos);
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * speed;
      p.vel.set(Math.cos(a) * r, Math.random() * up, Math.sin(a) * r);
      p.life = p.maxLife = life * (0.6 + Math.random() * 0.7);
      p.gravity = -10;
      p.spin.set(Math.random() * 10, Math.random() * 10, Math.random() * 10);
      const s = 0.6 + Math.random() * 0.9;
      p.mesh.scaling.setAll(s);
      spawned++;
    }
  }

  /** Directional slash arc particles */
  slashArc(pos: Vector3, facing: Vector3, color: ParticleColor = 'white') {
    const mat = this.materials.get(color)!;
    let spawned = 0;
    for (const p of this.pool) {
      if (spawned >= 18) break;
      if (p.life > 0) continue;
      p.mesh.isVisible = true;
      p.mesh.material = mat;
      const side = new Vector3(-facing.z, 0, facing.x);
      const offset = side.scale((Math.random() - 0.5) * 2.4).add(facing.scale(1.2 + Math.random() * 0.8));
      p.mesh.position.set(pos.x + offset.x, pos.y + 0.8 + Math.random() * 0.8, pos.z + offset.z);
      p.vel.copyFrom(facing.scale(4 + Math.random() * 4)).add(side.scale((Math.random() - 0.5) * 5));
      p.vel.y = Math.random() * 2;
      p.life = p.maxLife = 0.28;
      p.gravity = 0;
      p.spin.set(0, 0, 0);
      p.mesh.scaling.setAll(0.7 + Math.random() * 0.6);
      spawned++;
    }
  }

  update(dt: number, playerPos: Vector3, time: number) {
    for (const p of this.pool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.isVisible = false;
        continue;
      }
      p.vel.y += p.gravity * dt;
      p.mesh.position.addInPlace(p.vel.scale(dt));
      p.mesh.rotation.x += p.spin.x * dt;
      p.mesh.rotation.y += p.spin.y * dt;
      p.mesh.rotation.z += p.spin.z * dt;
      const k = p.life / p.maxLife;
      p.mesh.scaling.setAll(Math.max(0.05, k));
    }

    for (const ring of this.rings) {
      if (ring.life <= 0) continue;
      ring.life -= dt;
      if (ring.life <= 0) {
        ring.mesh.isVisible = false;
        continue;
      }
      const k = 1 - ring.life / ring.maxLife; // 0 -> 1
      const eased = 1 - Math.pow(1 - k, 2.2);
      ring.mesh.scaling.setAll(ring.from + (ring.to / 1 - ring.from) * eased);
      const mat = ring.mesh.material as StandardMaterial;
      mat.alpha = 0.9 * (1 - k);
    }

    for (const f of this.fireflies) {
      f.phase += dt * 0.7;
      // Keep fireflies near the player
      if (Vector3.DistanceSquared(f.center, playerPos) > 900) {
        f.center.set(playerPos.x + (Math.random() - 0.5) * 24, playerPos.y + 1 + Math.random() * 3, playerPos.z + (Math.random() - 0.5) * 24);
      }
      f.mesh.position.set(
        f.center.x + Math.cos(f.phase) * f.radius,
        f.center.y + Math.sin(time * 1.7 + f.phase * 3) * 0.7,
        f.center.z + Math.sin(f.phase) * f.radius,
      );
      const pulse = 0.7 + Math.sin(time * 5 + f.phase * 7) * 0.4;
      f.mesh.scaling.setAll(Math.max(0.2, pulse));
    }
  }
}
