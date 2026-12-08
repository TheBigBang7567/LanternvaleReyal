import { AudioBank } from './AudioBank';

/**
 * Game audio: plays the real Kenney CC0 samples in /assets/audio, and falls
 * back to the tiny WebAudio synth if a sample is missing or blocked.
 */
export class Sound {
  private ctx: AudioContext | null = null;
  readonly bank = new AudioBank();
  private footstepTimer = 0;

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

  // ---- synth fallback -----------------------------------------------------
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

  // ---- samples ------------------------------------------------------------
  private static SLASH = ['rpg/knifeSlice.ogg', 'rpg/knifeSlice2.ogg', 'rpg/drawKnife1.ogg'];
  // NOTE: the Kenney impact pack that survived the download only ships the
  // Generic/Metal families - these lists point at files that really exist.
  private static HIT = [
    'impact/impactGeneric_light_000.ogg',
    'impact/impactGeneric_light_001.ogg',
    'impact/impactGeneric_light_002.ogg',
  ];
  private static HEAVY = [
    'impact/impactMetal_heavy_000.ogg',
    'impact/impactMetal_heavy_001.ogg',
    'impact/impactMetal_heavy_002.ogg',
  ];
  private static HURT = ['impact/impactGeneric_light_003.ogg', 'impact/impactGeneric_light_004.ogg'];
  private static SLAM = ['impact/impactMetal_heavy_003.ogg', 'impact/impactMetal_heavy_004.ogg'];
  private static GATE = ['rpg/doorOpen_1.ogg', 'rpg/creak1.ogg'];
  private static CHEST = ['rpg/handleCoins.ogg', 'rpg/bookFlip1.ogg'];
  private static CLOTH = ['rpg/cloth1.ogg', 'rpg/clothBelt.ogg', 'rpg/dropLeather.ogg'];
  private static PICKUP = ['rpg/handleCoins.ogg', 'rpg/metalClick.ogg'];
  private static GRASS = ['impact/footstep_grass_000.ogg', 'impact/footstep_grass_001.ogg', 'impact/footstep_grass_002.ogg'];
  private static WOOD = ['impact/footstep_wood_000.ogg', 'impact/footstep_wood_001.ogg'];

  swing() {
    if (this.bank.playOne(Sound.SLASH, 0.45, 0.12)) return;
    this.tone(600, 0.12, 'sine', 0.08, 180);
  }

  hit() {
    if (this.bank.playOne(Sound.HIT, 0.6)) return;
    this.tone(180, 0.1, 'square', 0.12, 70);
  }

  heavyHit() {
    if (this.bank.playOne(Sound.HEAVY, 0.85)) return;
    this.tone(120, 0.22, 'square', 0.16, 45);
  }

  hurt() {
    if (this.bank.playOne(Sound.HURT, 0.7)) return;
    this.tone(220, 0.18, 'sawtooth', 0.12, 90);
  }

  dash() {
    if (this.bank.playOne(Sound.CLOTH, 0.5, 0.15)) return;
    this.tone(300, 0.16, 'sine', 0.07, 700);
  }

  jump() {
    if (this.bank.playOne(Sound.CLOTH, 0.32, 0.15)) return;
    this.tone(280, 0.12, 'sine', 0.05, 420);
  }

  pickup() {
    if (this.bank.playOne(Sound.PICKUP, 0.6)) return;
    this.tone(880, 0.09, 'sine', 0.09);
  }

  death() {
    this.bank.playOne(Sound.HURT, 0.9, 0.25);
    this.tone(400, 0.5, 'sawtooth', 0.12, 60);
  }

  /** Portcullis grinding up or slamming down. */
  gate(opening = true) {
    if (this.bank.play(Sound.GATE[0], opening ? 0.5 : 0.65, opening ? 0.85 : 0.6)) return;
    this.tone(opening ? 120 : 80, 0.5, 'sawtooth', 0.1, 60);
  }

  /** Treasure chest creaking open, coins spilling. */
  chest() {
    if (this.bank.playOne(Sound.CHEST, 0.75, 0.1)) return;
    this.tone(660, 0.12, 'sine', 0.09, 990);
  }

  /** Orc Brute ground slam. */
  slam() {
    if (this.bank.playOne(Sound.SLAM, 0.95, 0.1)) return;
    this.tone(70, 0.4, 'square', 0.18, 35);
  }

  /** Blade-on-blade parry clang. */
  parry() {
    if (this.bank.play('impact/impactMetal_light_000.ogg', 0.85, 1.45)) {
      this.tone(1400, 0.16, 'triangle', 0.05, 900);
      return;
    }
    this.tone(1200, 0.2, 'square', 0.1, 700);
  }

  /** Guard absorbed a hit (dull metal thud). */
  block() {
    if (this.bank.play('impact/impactMetal_light_002.ogg', 0.6, 0.85)) return;
    this.tone(220, 0.14, 'square', 0.09, 120);
  }

  /** Dash through an attack: airy whoosh + shimmer. */
  perfectDodge() {
    if (this.bank.play('rpg/cloth1.ogg', 0.5, 1.35)) {
      this.tone(900, 0.22, 'sine', 0.06, 1600);
      return;
    }
    this.tone(900, 0.22, 'sine', 0.08, 1500);
  }

  bossRoar() {
    this.tone(90, 0.7, 'sawtooth', 0.16, 55);
    this.tone(140, 0.7, 'square', 0.1, 70);
  }

  // ---- dungeon ambience ---------------------------------------------------
  private drone: { gain: GainNode } | null = null;

  /** 0 = surface, 1 = deep underground. Crossfades a low drone. */
  setAmbience(level: number) {
    if (!this.ctx) return;
    if (!this.drone) {
      try {
        const gain = this.ctx.createGain();
        gain.gain.value = 0;
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 260;
        const low = this.ctx.createOscillator();
        low.type = 'sine';
        low.frequency.value = 55;
        const fifth = this.ctx.createOscillator();
        fifth.type = 'triangle';
        fifth.frequency.value = 82.5;
        low.connect(filter);
        fifth.connect(filter);
        filter.connect(gain).connect(this.ctx.destination);
        low.start();
        fifth.start();
        this.drone = { gain };
      } catch {
        return;
      }
    }
    const target = Math.max(0, Math.min(1, level)) * 0.055;
    this.drone.gain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.5);
  }

  /** Occasional creak / settling stone while underground. */
  ambientCreak() {
    this.bank.playOne(['rpg/creak1.ogg', 'rpg/creak2.ogg'], 0.3, 0.2);
  }

  /** Called every frame; plays a footstep sample on a stride interval. */
  footsteps(dt: number, movingSpeed: number, onGround: boolean) {
    if (!onGround || movingSpeed < 2.5) {
      this.footstepTimer = 0;
      return;
    }
    this.footstepTimer -= dt;
    if (this.footstepTimer <= 0) {
      this.footstepTimer = Math.max(0.18, 5.2 / movingSpeed);
      this.bank.playOne(Math.random() < 0.75 ? Sound.GRASS : Sound.WOOD, 0.28, 0.14);
    }
  }
}
