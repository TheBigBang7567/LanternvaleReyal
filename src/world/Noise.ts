/**
 * Seeded value-noise + fBm. Deterministic so the vale is the same every run
 * (seed can be changed later for a "new world" button).
 */
export class Noise {
  private seed: number;

  constructor(seed = 1337) {
    this.seed = seed;
  }

  private hash(ix: number, iz: number): number {
    let h = ix * 374761393 + iz * 668265263 + this.seed * 974634211;
    h = (h ^ (h >> 13)) * 1274126177;
    h = h ^ (h >> 16);
    return (h >>> 0) / 4294967295;
  }

  /** Smooth value noise in [0, 1] */
  noise2D(x: number, z: number): number {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const fx = x - ix;
    const fz = z - iz;
    const sx = fx * fx * (3 - 2 * fx);
    const sz = fz * fz * (3 - 2 * fz);

    const a = this.hash(ix, iz);
    const b = this.hash(ix + 1, iz);
    const c = this.hash(ix, iz + 1);
    const d = this.hash(ix + 1, iz + 1);

    return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
  }

  /** Fractal Brownian motion in [0, 1] */
  fbm(x: number, z: number, octaves = 4): number {
    let amp = 0.5;
    let freq = 1;
    let sum = 0;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += this.noise2D(x * freq, z * freq) * amp;
      norm += amp;
      amp *= 0.5;
      freq *= 2.1;
    }
    return sum / norm;
  }

  /** Deterministic 0..1 random for a world cell (trees, rocks, lanterns) */
  cellRandom(x: number, z: number, salt = 0): number {
    return this.hash(x * 7 + salt * 131, z * 13 - salt * 57);
  }
}
