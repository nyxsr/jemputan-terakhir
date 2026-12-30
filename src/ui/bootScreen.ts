export class BootScreen {
  private readonly screen = document.getElementById('boot-screen')!;
  private readonly status = document.getElementById('boot-status')!;
  private readonly percent = document.getElementById('boot-percent')!;
  private readonly progress = document.querySelector<HTMLProgressElement>('#boot-progress')!;
  private readonly retry = document.querySelector<HTMLButtonElement>('#boot-retry')!;

  update(percent: number, status: string): void {
    this.progress.value = percent;
    this.percent.textContent = `${percent}%`;
    this.status.textContent = status;
  }

  finish(): void {
    if (document.documentElement.hasAttribute('data-skip-boot-screen')) {
      this.screen.remove();
      return;
    }

    this.update(100, 'Siap berangkat');
    this.screen.inert = true;
    this.screen.addEventListener('animationend', () => this.screen.remove(), { once: true });
    this.screen.classList.add('boot-screen-complete');
  }

  fail(message: string): void {
    this.screen.classList.add('boot-screen-failed');
    this.status.textContent = message;
    this.retry.hidden = false;
    this.retry.addEventListener('click', () => location.reload(), { once: true });
    this.retry.focus();
  }
}
