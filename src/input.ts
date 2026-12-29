export class Input {
  private readonly keys = new Set<string>();
  private tabFlag = false;
  private escFlag = false;
  private fHoldTime = 0;

  attach(): void {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Tab') e.preventDefault();
      if (e.code === 'Space' && !e.repeat) e.preventDefault();
      if (e.code === 'Tab' && !e.repeat) this.tabFlag = true;
      if (e.code === 'Escape' && !e.repeat) this.escFlag = true;
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
    window.addEventListener('blur', () => this.keys.clear());
  }

  isDown(code: string): boolean {
    return this.keys.has(code);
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
