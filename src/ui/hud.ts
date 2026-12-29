export interface HudState {
  money: number;
  quota: number;
  score: number;
  lives: number;
  rating: number;
  night: number;
  clockMin: number;
  street: string;
  speedKmh: number;
  deadlineSec: number | null;
}

const rupiah = (n: number): string =>
  (n < 0 ? '-Rp ' : 'Rp ') + Math.abs(Math.round(n)).toLocaleString('id-ID');

export class Hud {
  private readonly moneyEl: HTMLElement;
  private readonly quotaFill: HTMLElement;
  private readonly scoreEl: HTMLElement;
  private readonly livesEl: HTMLElement;
  private readonly ratingEl: HTMLElement;
  private readonly clockEl: HTMLElement;
  private readonly deadlineEl: HTMLElement;
  private readonly streetEl: HTMLElement;
  private readonly speedEl: HTMLElement;
  private readonly promptEl: HTMLElement;

  constructor() {
    const hud = document.getElementById('hud')!;
    hud.innerHTML = `
      <div class="chip"><div class="lbl">Pendapatan / Kuota</div>
        <div class="val money" id="hudMoney"></div>
        <div class="quota-track"><div class="quota-fill" id="hudQuota"></div></div></div>
      <div class="chip"><div class="lbl">Skor</div><div class="val" id="hudScore"></div></div>
      <div class="chip"><span class="lives" id="hudLives"></span>
        <span class="stars" id="hudRating"></span></div>`;
    this.moneyEl = document.getElementById('hudMoney')!;
    this.quotaFill = document.getElementById('hudQuota')!;
    this.scoreEl = document.getElementById('hudScore')!;
    this.livesEl = document.getElementById('hudLives')!;
    this.ratingEl = document.getElementById('hudRating')!;

    const clock = document.createElement('div');
    clock.className = 'chip';
    clock.id = 'clockChip';
    clock.innerHTML = `<div class="lbl" id="hudNight">MALAM 1</div><div class="val" id="hudClock"></div>
      <div class="val bad hidden" id="hudDeadline" style="font-size:12px"></div>`;
    document.body.appendChild(clock);
    this.clockEl = document.getElementById('hudClock')!;
    this.deadlineEl = document.getElementById('hudDeadline')!;

    const street = document.createElement('div');
    street.className = 'street-chip';
    street.innerHTML = `<b id="hudStreet"></b><span class="kmh" id="hudSpeed"></span>`;
    document.body.appendChild(street);
    this.streetEl = document.getElementById('hudStreet')!;
    this.speedEl = document.getElementById('hudSpeed')!;
    this.promptEl = document.getElementById('prompt')!;
  }

  update(s: HudState): void {
    this.moneyEl.textContent = rupiah(s.money);
    this.quotaFill.style.width = `${Math.max(0, Math.min(100, (s.money / s.quota) * 100))}%`;
    this.scoreEl.textContent = String(s.score);
    this.livesEl.textContent = '❤'.repeat(Math.max(0, s.lives)) + '·'.repeat(Math.max(0, 3 - s.lives));
    this.ratingEl.textContent = `  ★${s.rating.toFixed(1)}`;
    const h = Math.floor(s.clockMin / 60) % 24;
    const m = Math.floor(s.clockMin % 60);
    this.clockEl.textContent = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    document.getElementById('hudNight')!.textContent = `MALAM ${s.night}`;
    if (s.deadlineSec !== null) {
      this.deadlineEl.classList.remove('hidden');
      this.deadlineEl.textContent = s.deadlineSec > 0
        ? `⚡ sisa ${Math.floor(s.deadlineSec / 60)}:${String(Math.floor(s.deadlineSec % 60)).padStart(2, '0')}`
        : '⚡ TERLAMBAT';
    } else {
      this.deadlineEl.classList.add('hidden');
    }
    this.streetEl.textContent = s.street || 'Jalan tidak dikenal';
    this.speedEl.textContent = `${Math.round(s.speedKmh)} km/j`;
  }

  prompt(text: string | null): void {
    if (text) {
      this.promptEl.innerHTML = text;
      this.promptEl.classList.add('show');
    } else {
      this.promptEl.classList.remove('show');
    }
  }
}
