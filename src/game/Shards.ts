import {
  Scene,
  Mesh,
  StandardMaterial,
  Color3,
  Vector3,
  MeshBuilder,
} from '@babylonjs/core';
import { VoxelWorld } from '../world/VoxelWorld';

interface Shard {
  mesh: Mesh;
  vel: Vector3;
  baseY: number;
  phase: number;
  alive: boolean;
  life: number;
}

/** Glowing lantern shards: drop from enemies, bob, and magnet toward the player. */
export class Shards {
  private items: Shard[] = [];
  private mat: StandardMaterial;

  constructor(private scene: Scene, private world: VoxelWorld) {
    this.mat = new StandardMaterial('shard-mat', scene);
    this.mat.diffuseColor = new Color3(1, 0.8, 0.3);
    this.mat.emissiveColor = new Color3(1, 0.65, 0.15);
    this.mat.specularColor = new Color3(1, 1, 1);
  }

  spawn(pos: Vector3, count = 3) {
    for (let i = 0; i < count; i++) {
      const mesh = MeshBuilder.CreateBox(
        'shard',
        { width: 0.26, height: 0.4, depth: 0.26 },
        this.scene,
      );
      mesh.material = this.mat;
      mesh.position.copyFrom(pos);
      mesh.position.y += 1;
      mesh.isPickable = false;
      const a = Math.random() * Math.PI * 2;
      this.items.push({
        mesh,
        vel: new Vector3(Math.cos(a) * 3, 5 + Math.random() * 2, Math.sin(a) * 3),
        baseY: 0,
        phase: Math.random() * Math.PI * 2,
        alive: true,
        life: 26,
      });
    }
  }

  /** Returns number of shards collected this frame. */
  update(dt: number, playerPos: Vector3, time: number): number {
    let collected = 0;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const s = this.items[i];
      if (!s.alive) continue;
      s.life -= dt;
      s.phase += dt * 4;
      s.mesh.rotation.y += dt * 3;

      const ground = this.world.getGroundHeight(s.mesh.position.x, s.mesh.position.z, s.mesh.position.y);
      s.vel.y -= 18 * dt;
      s.mesh.position.addInPlace(s.vel.scale(dt));

      if (s.mesh.position.y <= ground + 0.55) {
        s.mesh.position.y = ground + 0.55;
        s.vel.y = -s.vel.y * 0.35;
        s.vel.x *= 0.7;
        s.vel.z *= 0.7;
        if (Math.abs(s.vel.y) < 0.6) s.vel.y = 0;
        s.baseY = ground + 0.55;
      }

      // Magnet toward player
      const toPlayer = playerPos.add(new Vector3(0, 1, 0)).subtract(s.mesh.position);
      const dist = toPlayer.length();
      if (dist < 5.5) {
        toPlayer.normalize();
        const pull = (5.5 - dist) * 26;
        s.vel.addInPlace(toPlayer.scale(pull * dt));
      }
      if (dist < 1.2) {
        s.alive = false;
        s.mesh.dispose();
        collected++;
        continue;
      }
      if (s.life <= 0) {
        s.alive = false;
        s.mesh.dispose();
        continue;
      }
      s.mesh.position.y += Math.sin(s.phase) * 0.004;
      s.mesh.scaling.setAll(1 + Math.sin(s.phase) * 0.12);

      // Despawn fade near end of life
      if (s.life < 3) s.mesh.scaling.setAll(Math.max(0.1, s.life / 3));
    }
    this.items = this.items.filter((s) => s.alive);
    return collected;
  }
}
