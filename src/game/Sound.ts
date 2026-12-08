/**
 * Tiny WebAudio synth — swing whooshes, hits, pickups. No audio assets needed.
 * AudioContext must be resumed after a user gesture (the Play button).
 */
export class Sound {
  private ctx: AudioContext | null = null;

  unlock() {
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext();
      } catch {
        this.ctx = null;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + dur);
  }

  swing() {
    this.tone(600, 0.12, 'sine', 0.08, 180);
  }
  hit() {
    this.tone(180, 0.1, 'square', 0.12, 70);
    this.tone(900, 0.06, 'sine', 0.06, 500);
  }
  heavyHit() {
    this.tone(120, 0.22, 'square', 0.16, 45);
    this.tone(500, 0.15, 'sawtooth', 0.08, 120);
  }
  hurt() {
    this.tone(220, 0.18, 'sawtooth', 0.12, 90);
  }
  dash() {
    this.tone(300, 0.16, 'sine', 0.07, 700);
  }
  jump() {
    this.tone(280, 0.12, 'sine', 0.05, 420);
  }
  pickup() {
    this.tone(880, 0.09, 'sine', 0.09);
    setTimeout(() => this.tone(1320, 0.12, 'sine', 0.09), 70);
  }
  death() {
    this.tone(400, 0.5, 'sawtooth', 0.12, 60);
  }
  bossRoar() {
    this.tone(90, 0.7, 'sawtooth', 0.16, 55);
    this.tone(140, 0.7, 'square', 0.1, 70);
  }
}
