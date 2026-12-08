import { Scene, Vector3, TransformNode } from '@babylonjs/core';
import { AssetLibrary } from '../assets/AssetLibrary';
import { VoxelWorld } from './VoxelWorld';

interface Placement {
  key: string;
  x: number;
  z: number;
  yaw?: number;
  /** 0 = keep native size, otherwise normalise to this height */
  height?: number;
}

/**
 * Hand-placed Mini Arena / Mini Dungeon / Nature / Castle props.
 * Everything is decorative (no collision) and sits on the heightmap.
 */
export class Props {
  readonly placed: TransformNode[] = [];

  constructor(
    private scene: Scene,
    private world: VoxelWorld,
    private assets: AssetLibrary,
  ) {}

  /**
   * The shrine frames the stairwell down into the vale dungeons: the opening
   * spans x [-1.5, 1.5], z [-15.5, -12.5], with the descent pad just north of it.
   */
  private static shrine(): Placement[] {
    return [
      { key: 'arena/gate.glb', x: 0, z: -18.9, yaw: 0 },
      { key: 'arena/column.glb', x: -4, z: -14.6, yaw: 0.2 },
      { key: 'arena/column.glb', x: 4, z: -14.6, yaw: -0.2 },
      { key: 'arena/column-damaged.glb', x: -4, z: -9.6, yaw: 0.4 },
      { key: 'arena/column.glb', x: 4, z: -9.6, yaw: -0.4 },
      { key: 'arena/statue.glb', x: 0, z: -8.4, yaw: Math.PI },
      { key: 'arena/banner.glb', x: -2.9, z: -18.3, yaw: 0 },
      { key: 'arena/banner.glb', x: 2.9, z: -18.3, yaw: 0 },
      { key: 'arena/weapon-rack.glb', x: 3.2, z: -11.9, yaw: -0.7 },
      { key: 'arena/trophy.glb', x: -3.2, z: -11.9, yaw: 0.7 },
      { key: 'arena/block.glb', x: -2.6, z: -10.2, yaw: 0.3 },
      { key: 'arena/block.glb', x: 2.6, z: -10.2, yaw: 0.9 },
      { key: 'castle/flag-banner-short.glb', x: -4.6, z: -16.4, yaw: 0.5 },
      { key: 'castle/flag-banner-short.glb', x: 4.6, z: -16.4, yaw: -0.5 },
    ];
  }

  private static dungeonScatter(): Placement[] {
    const spots: Array<[number, number, string]> = [
      [6.4, -9.2, 'dungeon/barrel.glb'],
      [7.4, -8.4, 'dungeon/barrel.glb'],
      [-6.5, -8.2, 'dungeon/pot.glb'],
      [-7.4, -9.2, 'dungeon/pot.glb'],
      [5.4, -12.5, 'dungeon/chest.glb'],
      [-5.8, -12.8, 'dungeon/table.glb'],
      [-6.6, -11.6, 'dungeon/chair.glb'],
      [9.5, -4, 'dungeon/rocks.glb'],
      [-9.8, -3.4, 'dungeon/stones.glb'],
      [12, 4, 'dungeon/wood-structure.glb'],
      [-12.5, 5.5, 'dungeon/wood-support.glb'],
      [4.2, 8.5, 'dungeon/trap.glb'],
      [-4.4, 9.2, 'dungeon/potion.glb'],
      [15, -12, 'dungeon/key.glb'],
      [-15.5, -11, 'dungeon/coin.glb'],
      [10.8, 10.4, 'dungeon/shield-round.glb'],
      [-10.2, 11.2, 'dungeon/banner.glb'],
      [18, 2.5, 'dungeon/wall-half.glb'],
      [-18.4, 1.8, 'dungeon/wall-narrow.glb'],
    ];
    return spots.map(([x, z, key]) => ({ key, x, z, yaw: Math.random() * Math.PI * 2 }));
  }

  private static natureScatter(): Placement[] {
    // Deterministic ring of nature props so the vale looks alive but stable.
    const out: Placement[] = [];
    const trees = ['nature/tree-default.glb', 'nature/tree-oak.glb', 'nature/tree-blocks.glb', 'nature/tree-pinedefaulta.glb'];
    for (let i = 0; i < 26; i++) {
      const angle = (i / 26) * Math.PI * 2 + 0.3;
      const radius = 12 + ((i * 7) % 5) * 4.5;
      out.push({
        key: trees[i % trees.length],
        x: Math.cos(angle) * radius,
        z: Math.sin(angle) * radius - 4,
        yaw: (i * 1.7) % (Math.PI * 2),
        height: 4.5 + (i % 3) * 1.2,
      });
    }
    for (let i = 0; i < 22; i++) {
      const angle = (i / 22) * Math.PI * 2 + 1.1;
      const radius = 8 + ((i * 5) % 6) * 3.2;
      const rockKeys = ['nature/rock-largea.glb', 'nature/rock-smalla.glb', 'nature/rock-tallc.glb'];
      const plantKeys = ['nature/grass.glb', 'nature/grass-large.glb', 'nature/mushroom-red.glb', 'nature/flower-reda.glb', 'nature/stump-round.glb'];
      const useRock = i % 3 === 0;
      out.push({
        key: useRock ? rockKeys[i % rockKeys.length] : plantKeys[i % plantKeys.length],
        x: Math.cos(angle) * radius,
        z: Math.sin(angle) * radius + 3,
        yaw: Math.random() * Math.PI * 2,
        height: useRock ? 1.6 : 0.9,
      });
    }
    return out;
  }

  async populate(): Promise<number> {
    const placements = [...Props.shrine(), ...Props.dungeonScatter(), ...Props.natureScatter()];
    const keys = [...new Set(placements.map((p) => p.key))];
    await this.assets.preload(keys);

    let count = 0;
    for (const p of placements) {
      const model = await this.assets.spawn(p.key, p.height ?? 0);
      if (!model) continue;
      const y = this.world.getGroundHeight(p.x, p.z);
      model.holder.position.set(p.x, y, p.z);
      model.holder.rotation.y = p.yaw ?? 0;
      this.placed.push(model.holder);
      count++;
    }
    return count;
  }
}
