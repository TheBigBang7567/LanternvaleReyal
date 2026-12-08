import {
  Scene,
  Vector3,
  Mesh,
  TransformNode,
  MeshBuilder,
  StandardMaterial,
  Color3,
  PointLight,
} from '@babylonjs/core';
import { AssetLibrary } from '../assets/AssetLibrary';
import type { VoxelWorld } from './VoxelWorld';

// ---------------------------------------------------------------------------
// Grid definition. Row 0 is the northern edge (under the shrine pit); rows grow
// towards -Z, so the dungeon snakes away beneath the vale.
// ---------------------------------------------------------------------------
export const DUNGEON_COLS = 21;
export const DUNGEON_ROWS = 32;
export const DUNGEON_ORIGIN_X = -10.5; // world X of column 0's west edge
export const DUNGEON_ORIGIN_Z = -12.5; // world Z of row 0's north edge (shrine)
export const DUNGEON_DEPTH = 15; // units below the surface
export const CEILING_HEIGHT = 3.3; // matches the 3x-scaled 1.1u wall tiles

/** The shrine opening: 3x3 shaft directly above the entry room. */
export const DUNGEON_PIT = {
  x0: DUNGEON_ORIGIN_X + 9,
  x1: DUNGEON_ORIGIN_X + 12,
  z0: DUNGEON_ORIGIN_Z - 3,
  z1: DUNGEON_ORIGIN_Z,
};

/** Passed to VoxelWorld so the terrain is carved open above the stairwell. */
export function dungeonCarveRects() {
  return [{ x0: DUNGEON_PIT.x0, x1: DUNGEON_PIT.x1, z0: DUNGEON_PIT.z0, z1: DUNGEON_PIT.z1 }];
}

const enum Cell {
  Solid = 0,
  Floor = 1,
  Arena = 2,
}

interface Room {
  c0: number;
  c1: number;
  r0: number;
  r1: number;
  type: Cell;
}

export const GUARD_HALL = { c0: 6, c1: 14, r0: 12, r1: 17 };
export const ARENA_ROOM = { c0: 3, c1: 17, r0: 21, r1: 31 };
export const ENTRANCE_ROOM = { c0: 9, c1: 11, r0: 0, r1: 5 };

const ROOMS: Room[] = [
  { c0: 9, c1: 11, r0: 0, r1: 5, type: Cell.Floor }, // entry hall under the shaft
  { c0: 9, c1: 11, r0: 6, r1: 11, type: Cell.Floor }, // corridor
  { c0: 6, c1: 14, r0: 12, r1: 17, type: Cell.Floor }, // guard hall
  { c0: 9, c1: 11, r0: 18, r1: 20, type: Cell.Floor }, // corridor to the arena
  { c0: 3, c1: 17, r0: 21, r1: 31, type: Cell.Arena }, // Orc Brute arena
];

const COLUMNS: Array<[number, number]> = [
  [7, 13],
  [13, 13],
  [7, 16],
  [13, 16],
  [4, 22],
  [16, 22],
  [4, 30],
  [16, 30],
  [7, 26],
  [13, 26],
];

/**
 * A hand-authored Mini Dungeon tile level beneath the Lantern Vale shrine:
 * entry shaft -> corridor -> guard hall -> Orc Brute arena.
 *
 * All static tiles are merged per tile type, so the entire level costs a
 * handful of draw calls instead of ~700.
 */
export class Dungeon {
  readonly floorY: number;
  readonly ceilingY: number;
  readonly surfaceY: number;
  readonly arenaCenter: Vector3;
  readonly entrancePad: Vector3; // on the surface, beside the shrine
  readonly exitPad: Vector3; // inside the dungeon, next to the shaft
  readonly pitCenter: Vector3;

  private cells = new Uint8Array(DUNGEON_COLS * DUNGEON_ROWS);
  private lights: PointLight[] = [];
  private torchLights: Array<{ light: PointLight; base: number; phase: number }> = [];
  private root: TransformNode;

  constructor(
    private scene: Scene,
    private world: VoxelWorld,
    private assets: AssetLibrary,
  ) {
    this.root = new TransformNode('dungeon', scene);
    this.surfaceY = world.getGroundHeight(0, DUNGEON_PIT.z1 + 1);
    this.floorY = this.surfaceY - DUNGEON_DEPTH;
    this.ceilingY = this.floorY + CEILING_HEIGHT;
    this.arenaCenter = new Vector3(
      this.cellCenterX(10),
      this.floorY,
      this.cellCenterZ(26),
    );
    this.pitCenter = new Vector3(
      (DUNGEON_PIT.x0 + DUNGEON_PIT.x1) / 2,
      this.floorY,
      (DUNGEON_PIT.z0 + DUNGEON_PIT.z1) / 2,
    );
    this.exitPad = new Vector3(this.cellCenterX(10), this.floorY, this.cellCenterZ(4));
    this.entrancePad = new Vector3(0, this.surfaceY, DUNGEON_PIT.z1 + 1.1);
    this.generateLayout();
  }

  // --------------------------------------------------------- public helpers
  /** World-space centre of a grid cell, on the dungeon floor. */
  cellPoint(col: number, row: number): Vector3 {
    return new Vector3(this.cellCenterX(col), this.floorY, this.cellCenterZ(row));
  }

  /** True when a cell exists and a character can stand in it. */
  isOpenCell(col: number, row: number): boolean {
    return this.cellAt(col, row) !== Cell.Solid;
  }

  rowAt(z: number): number {
    return this.rowOf(z);
  }

  colAt(x: number): number {
    return this.colOf(x);
  }

  /** Z of the boundary line between two adjacent rows. */
  rowBoundaryZ(row: number): number {
    return (this.cellCenterZ(row) + this.cellCenterZ(row + 1)) / 2;
  }

  // ------------------------------------------------------------- coordinates
  private colOf(x: number): number {
    return Math.floor(x - DUNGEON_ORIGIN_X);
  }
  private rowOf(z: number): number {
    return Math.floor(DUNGEON_ORIGIN_Z - z);
  }
  private cellCenterX(col: number): number {
    return DUNGEON_ORIGIN_X + col + 0.5;
  }
  private cellCenterZ(row: number): number {
    return DUNGEON_ORIGIN_Z - row - 0.5;
  }
  private cellAt(col: number, row: number): Cell {
    if (col < 0 || col >= DUNGEON_COLS || row < 0 || row >= DUNGEON_ROWS) return Cell.Solid;
    return this.cells[row * DUNGEON_COLS + col] as Cell;
  }
  private setCell(col: number, row: number, type: Cell) {
    if (col < 0 || col >= DUNGEON_COLS || row < 0 || row >= DUNGEON_ROWS) return;
    this.cells[row * DUNGEON_COLS + col] = type;
  }

  /** Cells directly beneath the open shrine shaft (no ceiling there). */
  private underPit(col: number, row: number): boolean {
    const x = this.cellCenterX(col);
    const z = this.cellCenterZ(row);
    return (
      x > DUNGEON_PIT.x0 && x < DUNGEON_PIT.x1 && z > DUNGEON_PIT.z0 && z < DUNGEON_PIT.z1
    );
  }

  /** Public helper used by tests + atmosphere code. */
  hasCeilingAt(x: number, z: number): boolean {
    const col = this.colOf(x);
    const row = this.rowOf(z);
    if (!this.isWalkableCell(col, row)) return false;
    return !this.underPit(col, row);
  }

  generateLayout() {
    for (const room of ROOMS) {
      for (let r = room.r0; r <= room.r1; r++) {
        for (let c = room.c0; c <= room.c1; c++) this.setCell(c, r, room.type);
      }
    }
  }

  // --------------------------------------------------------------- queries
  private isWalkableCell(col: number, row: number): boolean {
    return this.cellAt(col, row) !== Cell.Solid;
  }

  /** True when standing below the vale at this position. */
  isUnderground(pos: Vector3): boolean {
    return pos.y < this.surfaceY - 2 && this.insideFootprint(pos.x, pos.z);
  }

  private insideFootprint(x: number, z: number): boolean {
    const col = this.colOf(x);
    const row = this.rowOf(z);
    return col >= 0 && col < DUNGEON_COLS && row >= 0 && row < DUNGEON_ROWS;
  }

  /**
   * Ground height for a position, or null when the surface rules apply.
   * `y` is required so the same X/Z can mean "vale floor" or "dungeon floor".
   */
  groundAt(x: number, z: number, y: number): number | null {
    if (y > this.surfaceY - 1.2) return null;
    if (!this.insideFootprint(x, z)) return null;
    return this.floorY;
  }

  /** Walls are solid for anyone standing below the surface. */
  isBlocked(x: number, z: number, y?: number): boolean {
    if (y === undefined) return false;
    if (y > this.surfaceY - 1.2) return false;
    const col = this.colOf(x);
    const row = this.rowOf(z);
    if (!this.insideFootprint(x, z)) return true; // never walk into solid rock
    return !this.isWalkableCell(col, row);
  }

  /** Random walkable world point at a distance band from `pos`. */
  randomPointNear(pos: Vector3, minDist = 6, maxDist = 24): Vector3 | null {
    for (let i = 0; i < 60; i++) {
      const col = Math.floor(Math.random() * DUNGEON_COLS);
      const row = Math.floor(Math.random() * DUNGEON_ROWS);
      if (!this.isWalkableCell(col, row)) continue;
      const x = this.cellCenterX(col);
      const z = this.cellCenterZ(row);
      const dist = Math.hypot(x - pos.x, z - pos.z);
      if (dist < minDist || dist > maxDist) continue;
      return new Vector3(x, this.floorY, z);
    }
    return null;
  }

  // ------------------------------------------------------------------ build
  async build(): Promise<void> {
    const tiles = [
      'dungeon/floor.glb',
      'dungeon/floor-detail.glb',
      'arena/floor.glb',
      'dungeon/wall.glb',
      'dungeon/stairs.glb',
      'dungeon/column.glb',
      'dungeon/gate.glb',
      'dungeon/barrel.glb',
      'dungeon/pot.glb',
      'dungeon/chest.glb',
      'dungeon/banner.glb',
    ];
    await this.assets.preload(tiles);

    const templates = new Map<string, Mesh>();
    for (const key of tiles) {
      const template = await this.template(key);
      if (template) templates.set(key, template);
    }

    const batches = new Map<string, Mesh[]>();
    const place = (key: string, x: number, y: number, z: number, yaw = 0, scaleY = 1, flipX = false) => {
      const template = templates.get(key);
      if (!template) return;
      const clone = template.clone(`${key}#${batches.get(key)?.length ?? 0}`);
      if (!clone) return;
      // clones inherit the template's transform *and* visibility flags
      clone.isVisible = true;
      clone.isPickable = false;
      clone.position.set(x, y, z);
      // Flipped clones render their underside (used for ceiling tiles).
      clone.rotation.set(flipX ? Math.PI : 0, yaw, 0);
      clone.scaling.set(1, scaleY, 1);
      const list = batches.get(key) ?? [];
      list.push(clone);
      batches.set(key, list);
    };

    const floorY = this.floorY;

    // ---- floors + walls ---------------------------------------------------
    for (let row = 0; row < DUNGEON_ROWS; row++) {
      for (let col = 0; col < DUNGEON_COLS; col++) {
        const cell = this.cellAt(col, row);
        if (cell === Cell.Solid) continue;
        const x = this.cellCenterX(col);
        const z = this.cellCenterZ(row);
        // Ceiling: flipped floor tiles at wall height, skipped above the shaft
        // so the entrance stays open to the sky.
        if (!this.underPit(col, row)) {
          const ceilingKey = (col * 5 + row * 3) % 9 === 0 ? 'dungeon/floor-detail.glb' : 'dungeon/floor.glb';
          place(ceilingKey, x, this.ceilingY, z, 0, 1, true);
        }

        const detail = (col * 7 + row * 13) % 11 === 0;
        const floorKey =
          cell === Cell.Arena
            ? detail
              ? 'dungeon/floor-detail.glb'
              : 'arena/floor.glb'
            : detail
              ? 'dungeon/floor-detail.glb'
              : 'dungeon/floor.glb';
        place(floorKey, x, floorY, z);

        // Walls on every solid edge, plus the stairwell look around the shaft.
        const neighbours: Array<[number, number]> = [
          [col - 1, row],
          [col + 1, row],
          [col, row - 1],
          [col, row + 1],
        ];
        for (const [nc, nr] of neighbours) {
          if (this.cellAt(nc, nr) !== Cell.Solid) continue;
          const wx = x + (nc - col);
          const wz = z + (nr - row);
          const nearShaft = nr < 4 && nc >= 8 && nc <= 12;
          place(nearShaft ? 'dungeon/stairs.glb' : 'dungeon/wall.glb', wx, floorY, wz, 0, nearShaft ? 1 : 3);
        }
      }
    }

    // ---- architecture -----------------------------------------------------
    for (const [col, row] of COLUMNS) {
      place('dungeon/column.glb', this.cellCenterX(col), floorY, this.cellCenterZ(row), 0, 3);
    }
    // The arena portcullis is spawned by DungeonEncounter so it can open.

    // ---- dressing ---------------------------------------------------------
    const barrels: Array<[number, number]> = [
      [9, 1],
      [11, 2],
      [6, 12],
      [14, 17],
      [3, 31],
      [17, 30],
    ];
    for (const [col, row] of barrels) {
      place('dungeon/barrel.glb', this.cellCenterX(col), floorY, this.cellCenterZ(row), Math.random() * Math.PI);
    }
    const pots: Array<[number, number]> = [
      [11, 0],
      [7, 17],
      [13, 12],
      [4, 21],
      [16, 31],
    ];
    for (const [col, row] of pots) {
      place('dungeon/pot.glb', this.cellCenterX(col), floorY, this.cellCenterZ(row), Math.random() * Math.PI);
    }
    place('dungeon/chest.glb', this.cellCenterX(10), floorY, this.cellCenterZ(31), Math.PI);
    place('dungeon/chest.glb', this.cellCenterX(7), floorY, this.cellCenterZ(14), 0.6);
    for (const [col, row] of [[3, 25], [17, 25], [10, 31], [6, 12]] as Array<[number, number]>) {
      place('dungeon/banner.glb', this.cellCenterX(col), floorY + 1.2, this.cellCenterZ(row) - 0.45, 0, 2);
    }

    this.merge(templates, batches);
    this.addTorches();
    this.addLights();
    this.addPortalPads();

    console.info(
      `[dungeon] built ${DUNGEON_COLS}x${DUNGEON_ROWS} at y=${floorY.toFixed(1)} (arena @ ${this.arenaCenter.x.toFixed(0)}, ${this.arenaCenter.z.toFixed(0)})`,
    );
  }

  /** Spawn one copy of a tile with its transforms baked, so clones live in tile space. */
  private async template(key: string): Promise<Mesh | null> {
    const model = await this.assets.spawn(key, 0);
    if (!model) return null;
    const mesh = model.meshes.find((m) => m.getTotalVertices() > 0) as Mesh | undefined;
    if (!mesh) {
      model.holder.dispose();
      return null;
    }
    mesh.computeWorldMatrix(true);
    mesh.bakeCurrentTransformIntoVertices();
    mesh.parent = null;
    mesh.position.set(0, 0, 0);
    mesh.rotation.set(0, 0, 0);
    mesh.scaling.setAll(1);
    mesh.isVisible = false;
    mesh.isPickable = false;
    model.holder.dispose();
    return mesh;
  }

  private merge(templates: Map<string, Mesh>, batches: Map<string, Mesh[]>) {
    let merged = 0;
    for (const [key, clones] of batches) {
      if (clones.length === 0) continue;
      const result = Mesh.MergeMeshes(clones, true, true, undefined, false, false);
      if (!result) {
        // Merging can fail on exotic geometry - keep the loose clones instead
        // of losing the tiles.
        for (const clone of clones) {
          clone.parent = this.root;
          clone.isPickable = false;
          clone.receiveShadows = true;
        }
        continue;
      }
      result.name = `dungeon-${key}`;
      result.isPickable = false;
      result.receiveShadows = true;
      result.parent = this.root;
      const mat = result.material as StandardMaterial | null;
      if (mat) mat.maxSimultaneousLights = 6;
      merged++;
    }
    for (const template of templates.values()) template.dispose();
  }

  /** Glowing discs marking the shrine entrance and the dungeon exit. */
  private addPortalPads() {
    const discMat = new StandardMaterial('portal-disc', this.scene);
    discMat.diffuseColor = new Color3(0.45, 0.78, 1);
    discMat.emissiveColor = new Color3(0.3, 0.7, 1);
    discMat.specularColor = Color3.Black();

    const beamMat = new StandardMaterial('portal-beam', this.scene);
    beamMat.diffuseColor = new Color3(0.3, 0.62, 1);
    beamMat.emissiveColor = new Color3(0.25, 0.6, 1);
    beamMat.alpha = 0.16;
    beamMat.specularColor = Color3.Black();
    beamMat.backFaceCulling = false;

    const pad = (position: Vector3, name: string) => {
      const disc = MeshBuilder.CreateCylinder(
        `${name}-disc`,
        { diameter: 2.3, height: 0.07, tessellation: 28 },
        this.scene,
      );
      disc.material = discMat;
      disc.position.set(position.x, position.y + 0.07, position.z);
      disc.isPickable = false;
      disc.parent = this.root;

      const beam = MeshBuilder.CreateCylinder(
        `${name}-beam`,
        { diameterTop: 1.1, diameterBottom: 2.1, height: 2.6, tessellation: 24 },
        this.scene,
      );
      beam.material = beamMat;
      beam.position.set(position.x, position.y + 1.35, position.z);
      beam.isPickable = false;
      beam.parent = this.root;
    };

    pad(this.entrancePad, 'portal-surface');
    pad(this.exitPad, 'portal-dungeon');

    // A warm lantern light on each pad so they read from a distance
    for (const position of [this.entrancePad, this.exitPad]) {
      const light = new PointLight(
        'portal-light',
        new Vector3(position.x, position.y + 1.4, position.z),
        this.scene,
      );
      light.diffuse = new Color3(0.5, 0.78, 1);
      light.intensity = 0.9;
      light.range = 9;
      this.lights.push(light);
    }
  }

  private addTorches() {
    const torchMat = new StandardMaterial('dungeon-torch', this.scene);
    torchMat.diffuseColor = new Color3(1, 0.66, 0.25);
    torchMat.emissiveColor = new Color3(1, 0.55, 0.15);
    torchMat.specularColor = Color3.Black();
    const spots: Array<[number, number]> = [
      [8, 1],
      [12, 4],
      [8, 10],
      [12, 14],
      [8, 19],
      [4, 22],
      [16, 22],
      [4, 30],
      [16, 30],
      [10, 25],
      [10, 31],
    ];
    for (const [col, row] of spots) {
      const torch = MeshBuilder.CreateBox(
        `torch-${col}-${row}`,
        { width: 0.16, height: 0.42, depth: 0.16 },
        this.scene,
      );
      torch.material = torchMat;
      torch.position.set(
        this.cellCenterX(col),
        this.floorY + 1.9,
        this.cellCenterZ(row) - 0.42,
      );
      torch.isPickable = false;
      torch.parent = this.root;
    }
  }

  private addLights() {
    const spots: Array<[number, number, number]> = [
      [10, 3, 16],
      [10, 14, 16],
      [10, 20, 14],
      [10, 26, 20],
      [4, 29, 14],
      [16, 29, 14],
    ];
    for (const [col, row, range] of spots) {
      const light = new PointLight(
        `dungeon-light-${col}-${row}`,
        new Vector3(this.cellCenterX(col), this.floorY + 2.4, this.cellCenterZ(row)),
        this.scene,
      );
      light.diffuse = new Color3(1, 0.62, 0.28);
      light.intensity = 1.1;
      light.range = range;
      this.lights.push(light);
      this.torchLights.push({ light, base: 1.1, phase: Math.random() * Math.PI * 2 });
    }
  }

  /** Torch flicker - cheap noise on the point light intensities. */
  update(dt: number, time: number) {
    for (const torch of this.torchLights) {
      const wobble =
        Math.sin(time * 9 + torch.phase) * 0.09 +
        Math.sin(time * 23 + torch.phase * 2.3) * 0.05;
      torch.light.intensity = torch.base * (1 + wobble);
    }
    void dt;
  }

  /** Torch-lit ambience: how bright the local lighting should read. */
  get ceilingHeight(): number {
    return CEILING_HEIGHT;
  }

  dispose() {
    for (const light of this.lights) light.dispose();
    this.root.dispose();
  }
}
