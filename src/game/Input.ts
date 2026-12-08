/** Keyboard + mouse state. Game consumes the "pressed" edge flags each frame. */
export class Input {
  keys = new Set<string>();
  mouseDX = 0;
  mouseDY = 0;
  attackPressed = false; // light attack (LMB / J)
  heavyPressed = false; // heavy attack (RMB / K)
  jumpPressed = false;
  dashPressed = false;
  lockPressed = false; // target lock toggle (Tab / middle mouse)
  locked = false;

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'Space') this.jumpPressed = true;
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') this.dashPressed = true;
      if (e.code === 'KeyJ') this.attackPressed = true;
      if (e.code === 'KeyK') this.heavyPressed = true;
      if (e.code === 'Tab') {
        this.lockPressed = true;
        e.preventDefault();
      }
      if (e.code === 'Space') e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
    });
    document.addEventListener('mousemove', (e) => {
      // Pointer lock is the primary path. If a browser/iframe blocks pointer lock,
      // fall back to drag-to-look so the game is still playable.
      if (this.locked) {
        this.mouseDX += e.movementX;
        this.mouseDY += e.movementY;
        return;
      }
      if (e.buttons > 0 && e.target === this.canvas) {
        this.mouseDX += e.movementX;
        this.mouseDY += e.movementY;
      }
    });
    canvas.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      if (e.button === 0) this.attackPressed = true;
      if (e.button === 2) this.heavyPressed = true;
      if (e.button === 1) {
        this.lockPressed = true;
        e.preventDefault();
      }
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  isDown(code: string): boolean {
    return this.keys.has(code);
  }

  /** Guard is a hold, not an edge: F (or C for keyboard-only players). */
  get guardHeld(): boolean {
    return this.keys.has('KeyF') || this.keys.has('KeyC');
  }

  /** Target-lock toggle; consumed once per press. */
  consumeLock(): boolean {
    const pressed = this.lockPressed;
    this.lockPressed = false;
    return pressed;
  }

  /** Movement axes in camera space: x = strafe, z = forward */
  moveAxes(): { x: number; z: number } {
    let x = 0;
    let z = 0;
    if (this.isDown('KeyW') || this.isDown('ArrowUp')) z += 1;
    if (this.isDown('KeyS') || this.isDown('ArrowDown')) z -= 1;
    if (this.isDown('KeyA') || this.isDown('ArrowLeft')) x -= 1;
    if (this.isDown('KeyD') || this.isDown('ArrowRight')) x += 1;
    const len = Math.hypot(x, z);
    if (len > 0) {
      x /= len;
      z /= len;
    }
    return { x, z };
  }

  consumeMouse(): { dx: number; dy: number } {
    const d = { dx: this.mouseDX, dy: this.mouseDY };
    this.mouseDX = 0;
    this.mouseDY = 0;
    return d;
  }

  consumePresses() {
    const p = {
      attack: this.attackPressed,
      heavy: this.heavyPressed,
      jump: this.jumpPressed,
      dash: this.dashPressed,
    };
    this.attackPressed = false;
    this.heavyPressed = false;
    this.jumpPressed = false;
    this.dashPressed = false;
    return p;
  }

  lockPointer() {
    // Pointer lock can be rejected inside sandboxed iframes; never let that
    // throw/unhandled-reject — the drag-to-look fallback still works.
    try {
      const maybePromise = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {});
      }
    } catch {
      /* pointer lock unavailable */
    }
  }
}
