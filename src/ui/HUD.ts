/** DOM HUD: HP/stamina bars, combo counter, boss bar, toasts, damage flash. */
export class HUD {
  private hpFill = document.getElementById('hp-fill')!;
  private stFill = document.getElementById('st-fill')!;
  private shardCount = document.getElementById('shard-count')!;
  private comboEl = document.getElementById('combo')!;
  private comboNum = document.getElementById('combo-num')!;
  private bossBar = document.getElementById('boss-bar')!;
  private bossFill = document.getElementById('boss-fill')!;
  private toastEl = document.getElementById('toast')!;
  private vignette = document.getElementById('damage-vignette')!;
  private guardCue = document.getElementById('guard-cue')!;
  private guardCueText = document.getElementById('guard-cue-text')!;
  private toastTimer = 0;
  private comboTimer = 0;
  combo = 0;

  show() {
    document.getElementById('hud')!.classList.remove('hidden');
  }

  setShards(n: number) {
    this.shardCount.textContent = String(n);
  }

  registerHit() {
    this.combo++;
    this.comboTimer = 2.5;
    this.comboNum.textContent = String(this.combo);
    this.comboEl.classList.remove('hidden');
    this.comboEl.classList.remove('pop');
    void this.comboEl.offsetWidth; // restart animation
    this.comboEl.classList.add('pop');
  }

  showBoss(name: string) {
    document.getElementById('boss-name')!.textContent = name;
    this.bossBar.classList.remove('hidden');
  }

  hideBoss() {
    this.bossBar.classList.add('hidden');
  }

  setBossHp(frac: number) {
    this.bossFill.style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`;
  }

  toast(text: string, duration = 3) {
    this.toastEl.textContent = text;
    this.toastEl.style.opacity = '1';
    this.toastTimer = duration;
  }

  /**
   * Reflect the guard state in the HUD: hidden when not guarding, "GUARD" while
   * held, "PARRY!" while the perfect-parry window is open.
   */
  setGuardState(state: 'none' | 'guard' | 'parry') {
    if (state === 'none') {
      this.guardCue.classList.add('hidden');
      return;
    }
    this.guardCue.classList.remove('hidden');
    this.guardCueText.textContent = state === 'parry' ? 'PARRY!' : 'GUARD';
    this.guardCue.classList.toggle('parry', state === 'parry');
  }

  damageFlash() {
    this.vignette.style.opacity = '1';
    setTimeout(() => (this.vignette.style.opacity = '0'), 160);
  }

  update(dt: number, hp: number, maxHp: number, stamina: number, maxStamina: number) {
    this.hpFill.style.width = `${(hp / maxHp) * 100}%`;
    this.stFill.style.width = `${(stamina / maxStamina) * 100}%`;
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) {
        this.combo = 0;
        this.comboEl.classList.add('hidden');
      }
    }
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.style.opacity = '0';
    }
  }
}
