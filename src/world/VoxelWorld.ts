import {
  Scene,
  StandardMaterial,
  Color3,
  Color4,
  Matrix,
  Vector3,
  Quaternion,
  VertexData,
  Mesh,
  MeshBuilder,
  PointLight,
} from '@babylonjs/core';
import { Noise } from './Noise';
import type { Dungeon } from './Dungeon';

export interface CarveRect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export const WORLD_SIZE = 96; // voxels across (x and z)
export const HALF = WORLD_SIZE / 2;
export const CHUNK_SIZE = 16;

export enum VoxelType {
  Grass = 0,
  Dirt = 1,
  Stone = 2,
  Sand = 3,
  Snow = 4,
  Wood = 5,
  Leaves = 6,
  Lantern = 7,
}

/**
 * Chunked voxel terrain.
 *
 * Rendering strategy: ONE ThinInstanceMesh per (chunk × voxel type).
 * A 96×96 world = 36 chunks × ~6 types ≈ 200 draw calls max, but each
 * mesh holds thousands of cubes — this is what keeps voxel worlds at 60fps.
 *
 * Collision strategy: heightmap lookup (bilinear). No physics engine needed
 * for terrain; trees/rocks are decoration-only in this prototype.
 */
export class VoxelWorld {
  readonly noise = new Noise(20261208);
  readonly lanternPositions: Vector3[] = [];
  private heights = new Float32Array(WORLD_SIZE * WORLD_SIZE);
  private materials = new Map<VoxelType, StandardMaterial>();
  private root: Mesh | null = null;
  /** Optional underground level that takes over ground/collision queries. */
  dungeon: Dungeon | null = null;
  /** Runtime colliders (portcullis, etc). Kept tiny - checked after the grid. */
  readonly blockers: Array<{
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    minY: number;
    maxY: number;
    active: boolean;
  }> = [];

  constructor(private scene: Scene, private carveRects: CarveRect[] = []) {
    this.buildMaterials();
    this.computeHeights();
    this.buildChunks();
    this.placeLanterns();
  }

  /** Columns removed from the terrain, e.g. the shrine stairwell. */
  private isCarved(wx: number, wz: number): boolean {
    for (const r of this.carveRects) {
      if (wx >= r.x0 && wx < r.x1 && wz >= r.z0 && wz < r.z1) return true;
    }
    return false;
  }

  /** True when a character may not stand here (dungeon walls). */
  isBlocked(x: number, z: number, y?: number): boolean {
    for (const b of this.blockers) {
      if (!b.active) continue;
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
      if (y !== undefined && (y < b.minY || y > b.maxY)) continue;
      return true;
    }
    return this.dungeon ? this.dungeon.isBlocked(x, z, y) : false;
  }

  // ---------------------------------------------------------------- heights
  private computeHeights() {
    for (let x = 0; x < WORLD_SIZE; x++) {
      for (let z = 0; z < WORLD_SIZE; z++) {
        const wx = x - HALF;
        const wz = z - HALF;
        // Flatten near spawn so the player starts on a nice little plaza.
        const distSpawn = Math.hypot(wx, wz);
        const flatten = Math.max(0, Math.min(1, (distSpawn - 6) / 10));
        const raw = 5 + this.noise.fbm(wx * 0.045 + 100, wz * 0.045 + 100, 4) * 9;
        const h = 7 + (raw - 7) * flatten;
        this.heights[z * WORLD_SIZE + x] = h;
      }
    }
  }

  /** Integer top-voxel height at a world cell */
  heightAt(x: number, z: number): number {
    const cx = Math.max(0, Math.min(WORLD_SIZE - 1, Math.round(x + HALF)));
    const cz = Math.max(0, Math.min(WORLD_SIZE - 1, Math.round(z + HALF)));
    return Math.round(this.heights[cz * WORLD_SIZE + cx]);
  }

  /**
   * Smooth ground surface Y at a world position.
   * When `y` is supplied, an underground level can claim the query instead.
   */
  getGroundHeight(wx: number, wz: number, y?: number): number {
    if (this.dungeon && y !== undefined) {
      const underground = this.dungeon.groundAt(wx, wz, y);
      if (underground !== null) return underground;
    }
    // Open shafts have no floor at all - characters fall through them.
    if (this.isCarved(wx, wz)) return -500;
    const fx = wx + HALF;
    const fz = wz + HALF;
    const x0 = Math.max(0, Math.min(WORLD_SIZE - 2, Math.floor(fx)));
    const z0 = Math.max(0, Math.min(WORLD_SIZE - 2, Math.floor(fz)));
    const tx = Math.max(0, Math.min(1, fx - x0));
    const tz = Math.max(0, Math.min(1, fz - z0));
    const h00 = this.heights[z0 * WORLD_SIZE + x0];
    const h10 = this.heights[z0 * WORLD_SIZE + x0 + 1];
    const h01 = this.heights[(z0 + 1) * WORLD_SIZE + x0];
    const h11 = this.heights[(z0 + 1) * WORLD_SIZE + x0 + 1];
    const top =
      h00 + (h10 - h00) * tx + (h01 - h00) * tz + (h00 - h10 - h01 + h11) * tx * tz;
    return top + 0.5; // voxel centre -> surface
  }

  topType(h: number): VoxelType {
    if (h <= 6) return VoxelType.Sand;
    if (h <= 10) return VoxelType.Grass;
    if (h <= 12) return VoxelType.Stone;
    return VoxelType.Snow;
  }

  // -------------------------------------------------------------- materials
  private buildMaterials() {
    const defs: Record<VoxelType, { color: Color3; emissive?: Color3 }> = {
      [VoxelType.Grass]: { color: new Color3(0.32, 0.62, 0.28) },
      [VoxelType.Dirt]: { color: new Color3(0.45, 0.32, 0.2) },
      [VoxelType.Stone]: { color: new Color3(0.5, 0.52, 0.58) },
      [VoxelType.Sand]: { color: new Color3(0.85, 0.76, 0.5) },
      [VoxelType.Snow]: { color: new Color3(0.92, 0.95, 1.0) },
      [VoxelType.Wood]: { color: new Color3(0.42, 0.28, 0.15) },
      [VoxelType.Leaves]: { color: new Color3(0.2, 0.45, 0.22) },
      [VoxelType.Lantern]: {
        color: new Color3(1.0, 0.72, 0.25),
        emissive: new Color3(1.0, 0.55, 0.12),
      },
    };
    for (const [key, def] of Object.entries(defs)) {
      const t = Number(key) as VoxelType;
      const mat = new StandardMaterial(`voxel-${t}`, this.scene);
      mat.diffuseColor = def.color;
      if (def.emissive) mat.emissiveColor = def.emissive;
      mat.specularColor = new Color3(0.08, 0.08, 0.08);
      this.materials.set(t, mat);
    }
  }

  // ----------------------------------------------------------------- chunks
  private buildChunks() {
    const chunksPerSide = WORLD_SIZE / CHUNK_SIZE;
    for (let cx = 0; cx < chunksPerSide; cx++) {
      for (let cz = 0; cz < chunksPerSide; cz++) {
        const buckets = new Map<VoxelType, Matrix[]>();
        const add = (t: VoxelType, x: number, y: number, z: number) => {
          const arr = buckets.get(t) ?? [];
          arr.push(Matrix.Compose(new Vector3(1, 1, 1), Quaternion.Identity(), new Vector3(x, y, z)));
          buckets.set(t, arr);
        };

        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          for (let lz = 0; lz < CHUNK_SIZE; lz++) {
            const x = cx * CHUNK_SIZE + lx;
            const z = cz * CHUNK_SIZE + lz;
            const wx = x - HALF;
            const wz = z - HALF;
            if (this.isCarved(wx, wz)) continue;
            const h = this.heightAt(wx, wz);
            const top = this.topType(h);

            add(top, wx, h, wz);
            add(VoxelType.Dirt, wx, h - 1, wz);
            add(top === VoxelType.Sand ? VoxelType.Sand : VoxelType.Stone, wx, h - 2, wz);

            // Trees (grass only, away from spawn plaza)
            const distSpawn = Math.hypot(wx, wz);
            if (top === VoxelType.Grass && distSpawn > 7 && this.noise.cellRandom(wx, wz, 1) < 0.014) {
              const trunkH = 3 + Math.floor(this.noise.cellRandom(wx, wz, 2) * 2);
              for (let i = 1; i <= trunkH; i++) add(VoxelType.Wood, wx, h + i, wz);
              const ly = h + trunkH;
              for (let dx = -2; dx <= 2; dx++) {
                for (let dz = -2; dz <= 2; dz++) {
                  for (let dy = 0; dy <= 1; dy++) {
                    if (Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
                    if (dx === 0 && dz === 0 && dy === 0) continue;
                    if (this.noise.cellRandom(wx + dx, wz + dz, 3 + dy) < 0.15) continue;
                    add(VoxelType.Leaves, wx + dx, ly + dy, wz + dz);
                  }
                }
              }
              add(VoxelType.Leaves, wx, ly + 2, wz);
            }

            // Rocks
            if (top !== VoxelType.Sand && this.noise.cellRandom(wx, wz, 5) < 0.01) {
              add(VoxelType.Stone, wx, h + 1, wz);
              if (this.noise.cellRandom(wx, wz, 6) < 0.5) add(VoxelType.Stone, wx + 1, h + 1, wz);
            }
          }
        }

        for (const [type, matrices] of buckets) {
          if (matrices.length === 0) continue;
          const mesh = new Mesh(`chunk-${cx}-${cz}-${type}`, this.scene);
          VertexData.CreateBox({ width: 1, height: 1, depth: 1 }).applyToMesh(mesh);
          mesh.material = this.materials.get(type)!;
          // One matrix per cube -> one draw call for the whole batch.
          const flat = new Float32Array(matrices.length * 16);
          matrices.forEach((m, i) => m.copyToArray(flat, i * 16));
          mesh.thinInstanceSetBuffer('matrix', flat, 16, true);
          mesh.thinInstanceRefreshBoundingInfo(true);
          mesh.isPickable = false;
          mesh.checkCollisions = false;
          mesh.alwaysSelectAsActiveMesh = true;
        }
      }
    }
  }

  // --------------------------------------------------------------- lanterns
  private placeLanterns() {
    const spots: Array<[number, number]> = [
      [4, 4], [-5, 3], [3, -6], [-4, -5], [10, 0], [-11, 1], [0, 11], [1, -12],
      [14, 8], [-14, -8], [8, -14], [-9, 13], [18, -4], [-18, 5],
    ];
    const lanternMat = this.materials.get(VoxelType.Lantern)!;
    const woodMat = this.materials.get(VoxelType.Wood)!;
    const stoneMat = this.materials.get(VoxelType.Stone)!;

    for (const [wx, wz] of spots) {
      const h = this.heightAt(wx, wz);
      const base = h + 0.5;
      // Stone base + wood pole + glowing lantern cube
      const baseMesh = MeshBuilder.CreateBox(`lantern-base-${wx}-${wz}`, { width: 0.7, height: 0.5, depth: 0.7 }, this.scene);
      baseMesh.position.set(wx, base + 0.25, wz);
      baseMesh.material = stoneMat;

      const pole = MeshBuilder.CreateBox(`lantern-pole-${wx}-${wz}`, { width: 0.28, height: 1.6, depth: 0.28 }, this.scene);
      pole.position.set(wx, base + 0.5 + 0.8, wz);
      pole.material = woodMat;

      const lamp = MeshBuilder.CreateBox(`lantern-lamp-${wx}-${wz}`, { width: 0.55, height: 0.55, depth: 0.55 }, this.scene);
      lamp.position.set(wx, base + 0.5 + 1.6 + 0.28, wz);
      lamp.material = lanternMat;

      const cap = MeshBuilder.CreateBox(`lantern-cap-${wx}-${wz}`, { width: 0.8, height: 0.18, depth: 0.8 }, this.scene);
      cap.position.set(wx, base + 0.5 + 1.6 + 0.62, wz);
      cap.material = woodMat;

      this.lanternPositions.push(new Vector3(wx, lamp.position.y, wz));
    }
  }

  /** Pooled point lights that follow the nearest lanterns to the player. */
  createLanternLights(count = 10): PointLight[] {
    const lights: PointLight[] = [];
    for (let i = 0; i < count; i++) {
      const light = new PointLight(`lantern-light-${i}`, new Vector3(0, -100, 0), this.scene);
      light.diffuse = new Color3(1.0, 0.62, 0.22);
      light.intensity = 2.2;
      light.range = 11;
      lights.push(light);
    }
    return lights;
  }

  updateLanternLights(lights: PointLight[], playerPos: Vector3, flicker: number) {
    const sorted = [...this.lanternPositions].sort(
      (a, b) => Vector3.DistanceSquared(a, playerPos) - Vector3.DistanceSquared(b, playerPos),
    );
    lights.forEach((light, i) => {
      const p = sorted[i];
      if (p) {
        light.position.copyFrom(p);
        light.intensity = 2.0 + Math.sin(flicker * 9 + i * 1.7) * 0.35;
      } else {
        light.position.set(0, -100, 0);
      }
    });
  }

  dispose() {
    this.root?.dispose();
  }
}
