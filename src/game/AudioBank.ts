/**
 * Fire-and-forget sample playback using HTMLAudio clones.
 * No engine coupling, no asset manager, survives rapid overlapping hits.
 */
export class AudioBank {
  private base = '/assets/audio/';
  private cache = new Map<string, HTMLAudioElement>();
  private failed = new Set<string>();
  volume = 0.55;

  private element(path: string): HTMLAudioElement | null {
    if (this.failed.has(path)) return null;
    let el = this.cache.get(path);
    if (!el) {
      try {
        el = new Audio(this.base + path);
        el.preload = 'auto';
        this.cache.set(path, el);
      } catch {
        this.failed.add(path);
        return null;
      }
    }
    return el;
  }

  /** Returns true when a sample was actually started. */
  play(path: string, volume = 1, rate = 1): boolean {
    const el = this.element(path);
    if (!el) return false;
    try {
      // clone so the same sample can overlap (hit + hit + hit)
      const node = el.cloneNode(true) as HTMLAudioElement;
      node.volume = Math.max(0, Math.min(1, this.volume * volume));
      node.playbackRate = Math.max(0.5, Math.min(2, rate));
      const result = node.play();
      if (result && typeof result.catch === 'function') result.catch(() => {});
      return true;
    } catch {
      return false;
    }
  }

  playOne(paths: string[], volume = 1, rateJitter = 0.08): boolean {
    if (paths.length === 0) return false;
    const path = paths[Math.floor(Math.random() * paths.length)];
    return this.play(path, volume, 1 + (Math.random() * 2 - 1) * rateJitter);
  }
}
