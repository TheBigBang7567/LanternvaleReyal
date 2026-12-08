import {
  Scene,
  AssetContainer,
  TransformNode,
  AbstractMesh,
  AnimationGroup,
  Color3,
  Node,
  LoadAssetContainerAsync,
  StandardMaterial,
  PBRMaterial,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';

/** A spawned, scaled model instance ready to be parented into the world. */
export interface RigModel {
  holder: TransformNode;
  meshes: AbstractMesh[];
  groups: AnimationGroup[];
  /** Final world height after normalisation */
  height: number;
  /** Scaling factor that was applied */
  scale: number;
  materials: StandardMaterial[];
}

/**
 * Loads GLB assets once and instantiates cheap clones (skeleton + animation
 * aware). Every failure is non-fatal: callers fall back to procedural models.
 */
export class AssetLibrary {
  private containers = new Map<string, AssetContainer>();
  private pending = new Map<string, Promise<AssetContainer | null>>();
  private failed = new Set<string>();

  constructor(private scene: Scene) {}

  private url(key: string) {
    return `/assets/${key}`;
  }

  async container(key: string): Promise<AssetContainer | null> {
    const ready = this.containers.get(key);
    if (ready) return ready;
    if (this.failed.has(key)) return null;

    let p = this.pending.get(key);
    if (!p) {
      p = LoadAssetContainerAsync(this.url(key), this.scene)
        .then((c) => {
          this.containers.set(key, c);
          return c;
        })
        .catch((err) => {
          this.failed.add(key);
          console.warn(`[assets] could not load ${key}`, err);
          return null;
        });
      this.pending.set(key, p);
    }
    return p;
  }

  /** Preload several assets in parallel; returns how many succeeded. */
  async preload(keys: string[]): Promise<number> {
    const results = await Promise.all(keys.map((k) => this.container(k)));
    return results.filter(Boolean).length;
  }

  /**
   * Instantiate a model. `targetHeight` > 0 normalises its height (in world
   * units) and puts its feet on y = 0.
   */
  async spawn(key: string, targetHeight = 0): Promise<RigModel | null> {
    const container = await this.container(key);
    if (!container) return null;

    let entries;
    try {
      // cloneMaterials: true -> each instance can flash/tint independently
      entries = container.instantiateModelsToScene((n) => n, true);
    } catch (err) {
      console.warn(`[assets] instantiate failed for ${key}`, err);
      return null;
    }

    const holder = new TransformNode(`rig-${key}`, this.scene);
    for (const node of entries.rootNodes) node.parent = holder;

    holder.computeWorldMatrix(true);
    const bounds = holder.getHierarchyBoundingVectors(true);
    let rawHeight = bounds.max.y - bounds.min.y;
    if (!Number.isFinite(rawHeight) || rawHeight <= 0.0001 || rawHeight > 100) rawHeight = 1;
    let scale = targetHeight > 0 ? targetHeight / rawHeight : 1;
    scale = Math.max(0.02, Math.min(40, scale));

    holder.scaling.setAll(scale);
    holder.position.y = -bounds.min.y * scale;

    const meshes = holder.getChildMeshes();
    const materials: StandardMaterial[] = [];
    for (const m of meshes) {
      m.isPickable = false;
      const raw = m.material;
      if (!raw) continue;
      // glTF gives us PBR materials; without an environment map the default
      // metallic look reads as black, so flatten it towards a matte diffuse.
      const pbr = raw as unknown as PBRMaterial;
      if (pbr.metallic !== undefined) {
        pbr.metallic = 0;
        pbr.roughness = 0.92;
        pbr.environmentIntensity = 0.35;
      }
      const mat = raw as unknown as StandardMaterial;
      if (!materials.includes(mat)) materials.push(mat);
    }

    return { holder, meshes, groups: entries.animationGroups, height: rawHeight * scale, scale, materials };
  }
}

/**
 * Drives one character's animation clips with forgiving name matching, because
 * every pack names things differently ("Walk", "Walking", "RatArmature|Rat_Run").
 */
export class AnimationRig {
  private current: AnimationGroup | null = null;
  private currentName = '';
  private flashTimer = 0;

  constructor(public model: RigModel) {}

  private static normalize(name: string): string {
    return name.toLowerCase().replace(/^.*\|/, '').replace(/[\s_]+/g, '');
  }

  private find(match: string | string[]): AnimationGroup | null {
    const wants = (Array.isArray(match) ? match : [match]).map(AnimationRig.normalize);
    let best: AnimationGroup | null = null;
    let bestScore = -1;
    for (const group of this.model.groups) {
      const name = AnimationRig.normalize(group.name);
      for (let i = 0; i < wants.length; i++) {
        const want = wants[i];
        let score = -1;
        if (name === want) score = 100 - i;
        else if (name.startsWith(want)) score = 70 - i;
        else if (name.includes(want)) score = 40 - i;
        if (score > bestScore) {
          bestScore = score;
          best = group;
        }
      }
    }
    return best;
  }

  /** Play the best matching clip. Re-calling with the same clip is a no-op. */
  play(match: string | string[], loop = true, speed = 1): void {
    const group = this.find(match);
    if (!group) return;
    if (this.currentName === group.name) {
      if (this.current) this.current.speedRatio = speed;
      return;
    }
    this.current?.stop();
    group.reset();
    group.speedRatio = speed;
    group.start(loop, 1, group.from, group.to);
    this.current = group;
    this.currentName = group.name;
  }

  findNode(name: string): Node | null {
    const wanted = name.toLowerCase();
    return this.model.holder.getDescendants(false).find((n) => n.name.toLowerCase() === wanted) ?? null;
  }

  flash(color = new Color3(1, 1, 1), duration = 0.12): void {
    for (const mat of this.model.materials) mat.emissiveColor = color;
    this.flashTimer = duration;
  }

  update(dt: number): void {
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) {
        for (const mat of this.model.materials) mat.emissiveColor = Color3.Black();
      }
    }
  }

  dispose(): void {
    this.current?.stop();
    this.model.holder.dispose();
  }
}
