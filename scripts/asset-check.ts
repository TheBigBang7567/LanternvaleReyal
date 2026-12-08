// Headless GLB pipeline check: parses each bundled model through Babylon's real
// glTF loader (NullEngine), then mirrors AssetLibrary.spawn()'s normalisation.
// Run: npx tsx scripts/asset-check.ts
import fs from 'fs';
import path from 'path';
import { NullEngine, Scene, LoadAssetContainerAsync } from '@babylonjs/core';
import '@babylonjs/loaders/glTF';

// Minimal DOM stubs so embedded textures don't explode in Node.
(globalThis as any).document ??= {
  createElement: () => ({
    getContext: () => null,
    style: {},
    addEventListener: () => {},
    removeEventListener: () => {},
  }),
  addEventListener: () => {},
  removeEventListener: () => {},
};
(globalThis as any).window ??= {
  addEventListener: () => {},
  removeEventListener: () => {},
  devicePixelRatio: 1,
};
(globalThis as any).navigator ??= { userAgent: 'node' };
(globalThis as any).HTMLImageElement ??= class {};

const engine = new NullEngine();
const scene = new Scene(engine);

const roots = ['characters', 'weapons', 'arena', 'dungeon', 'nature', 'castle'];
const files: string[] = [];
for (const dir of roots) {
  const full = path.join('public/assets', dir);
  for (const f of fs.readdirSync(full)) {
    if (f.endsWith('.glb')) files.push(path.join(full, f));
  }
}

let ok = 0;
let failed = 0;
const problems: string[] = [];

/** Read the glTF JSON chunk out of a GLB without a loader. */
function glbJson(buf: Buffer): any {
  let off = 12;
  while (off < buf.length) {
    const len = buf.readUInt32LE(off);
    const type = buf.readUInt32LE(off + 4);
    if (type === 0x4e4f534a) return JSON.parse(buf.subarray(off + 8, off + 8 + len).toString('utf8'));
    off += 8 + len;
  }
  return {};
}

for (const file of files) {
  const fname = path.basename(file);
  const raw = fs.readFileSync(file);
  // external texture URIs must exist next to the model (relative resolution)
  const json = glbJson(raw);
  for (const img of json.images ?? []) {
    if (img.uri && !img.uri.startsWith('data:')) {
      const texPath = path.join(path.dirname(file), img.uri);
      if (!fs.existsSync(texPath)) problems.push(`${file}: missing texture ${img.uri}`);
    }
  }

  try {
    const data = new Uint8Array(raw);
    const container = await LoadAssetContainerAsync(data, scene, { pluginExtension: '.glb' } as any);
    const entries = container.instantiateModelsToScene((n) => n, true);
    const holder = new (await import('@babylonjs/core')).TransformNode('h', scene);
    for (const node of entries.rootNodes) node.parent = holder;
    holder.computeWorldMatrix(true);
    const bounds = holder.getHierarchyBoundingVectors(true);
    const height = bounds.max.y - bounds.min.y;
    const anims = entries.animationGroups.map((g) => g.name);
    const isCharacter = /character|villager|soldier|rat|spider|wasp|frog|snake|orc|knight/.test(file);
    if (isCharacter && (!Number.isFinite(height) || height <= 0)) problems.push(`${file}: bad bounds ${height}`);
    if (anims.length === 0 && /character|villager|soldier|rat|spider|wasp|frog|snake|orc|knight/.test(file)) {
      problems.push(`${file}: character without animations`);
    }
    console.log(
      `${fname.padEnd(24)} meshes=${String(entries.rootNodes.length).padEnd(3)} ` +
        `h=${height.toFixed(2).padStart(5)} anims=${anims.length}`,
    );
    holder.dispose();
    ok++;
  } catch (err) {
    const message = (err as Error).message;
    // Node has no XMLHttpRequest, so models with external textures can only be
    // verified in a browser. Treat that specific case as "expected".
    if (message.includes('XMLHttpRequest')) {
      console.log(`${fname.padEnd(24)} external texture (browser-only check)`);
      continue;
    }
    failed++;
    problems.push(`${file}: FAILED ${message}`);
  }
}

console.log(`\nloaded ${ok}/${files.length} models, ${failed} failed`);
if (problems.length) {
  console.log('problems:');
  for (const p of problems) console.log('  -', p);
}
engine.dispose();
process.exit(problems.some((p) => p.includes('FAILED')) ? 1 : 0);
