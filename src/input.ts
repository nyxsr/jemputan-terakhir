export class Input {
  private readonly keys = new Set<string>();
  private readonly forced = new Set<string>();
  private tabFlag = false;
  private escFlag = false;
  private fHoldTime = 0;

  attach(isPlaying = () => true): void {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Tab' && isPlaying()) {
        e.preventDefault();
        if (!e.repeat) this.tabFlag = true;
      }
      if (e.code === 'Space' && !e.repeat && isPlaying()) e.preventDefault();
      if (e.code === 'Escape' && !e.repeat) this.escFlag = true;
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
    window.addEventListener('blur', () => this.keys.clear());
  }

  isDown(code: string): boolean {
    return this.keys.has(code) || this.forced.has(code);
  }

  /** dev helper: hold a key without a keyboard (headless screenshots) */
  force(code: string): void {
    this.forced.add(code);
  }

  consumeTab(): boolean {
    const v = this.tabFlag;
    this.tabFlag = false;
    return v;
  }

  consumeEsc(): boolean {
    const v = this.escFlag;
    this.escFlag = false;
    return v;
  }

  /** Call each frame with dt; returns hold duration of F in seconds (0 when released). */
  updateFHold(dt: number): number {
    if (this.isDown('KeyF')) this.fHoldTime += dt;
    else this.fHoldTime = 0;
    return this.fHoldTime;
  }

  resetFHold(): void {
    this.fHoldTime = 0;
  }
}
