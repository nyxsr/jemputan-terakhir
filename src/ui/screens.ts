export interface NightStats {
  money: number;
  quota: number;
  score: number;
  rating: number;
  delivered: number;
  rejectedAnoms: number;
}

interface GraphicsChoice {
  performance: boolean;
  onChange: (performance: boolean) => void;
}

export class Screens {
  private readonly root: HTMLElement;

  constructor() {
    this.root = document.getElementById('screens')!;
  }

  private clear(): void {
    this.root.innerHTML = '';
  }

  private screen(danger = false): HTMLDivElement {
    this.clear();
    const el = document.createElement('div');
    el.className = `screen${danger ? ' danger-screen' : ''}`;
    this.root.appendChild(el);
    return el;
  }

  hideAll(): void {
    this.clear();
  }

  showLoading(text: string): void {
    const el = this.screen();
    el.innerHTML = `<div class="panel"><div class="radio-line">${text}</div></div>`;
  }

  private graphicsControl(panel: HTMLElement, graphics: GraphicsChoice): void {
    const label = document.createElement('label');
    label.className = 'graphics-choice';
    const select = document.createElement('select');
    select.add(new Option('Default', 'default'));
    select.add(new Option('Performance', 'performance'));
    select.value = graphics.performance ? 'performance' : 'default';
    select.addEventListener('change', () => graphics.onChange(select.value === 'performance'));
    label.append('Grafis ', select);
    panel.appendChild(label);
  }

  showTitle(nights: { n: number; unlocked: boolean }[], best: number, onPick: (n: number) => void, graphics: GraphicsChoice): void {
    const el = this.screen();
    const panel = document.createElement('div');
    panel.className = 'panel';
    const nightButtons = nights
      .map(({ n, unlocked }) =>
        unlocked
          ? `<button class="btn primary" data-night="${n}" style="min-width:140px">MALAM ${n}</button>`
          : `<button class="btn" disabled style="min-width:140px">MALAM ${n} 🔒</button>`,
      )
      .join('');
    panel.innerHTML = `
      <h1 class="game-title">JEMPUTAN <span>TERAKHIR</span></h1>
      <div class="subtitle">simulasi ojol malam • bandung • jam 01:12</div>
      <div class="btn-row" style="max-width:600px;margin:14px auto">${nightButtons}</div>
      <div class="controls-help">
        <span><kbd>W</kbd>/<kbd>S</kbd></span><span>gas / rem & mundur</span>
        <span><kbd>A</kbd>/<kbd>D</kbd></span><span>belok</span>
        <span><kbd>Space</kbd></span><span>rem kuat</span>
        <span><kbd>E</kbd> (tahan)</span><span>menoleh ke belakang</span>
        <span><kbd>Tab</kbd></span><span>ponsel</span>
        <span><kbd>F</kbd> (tahan)</span><span>turunkan penumpang paksa</span>
        <span><kbd>Esc</kbd></span><span>jeda</span>
      </div>
      <p style="max-width:520px">Kumpulkan uang untuk pulang kampung. Terima orderan yang normal.
      Tolak yang tidak normal. Percaya chat-mu. Percaya kaca spion-mu.
      <br><b style="color:var(--warn)">Setiap anomali selalu meninggalkan satu tanda.</b></p>
      <div class="best-score">skor terbaik: ${best}</div>`;
    this.graphicsControl(panel, graphics);
    el.appendChild(panel);
    panel.querySelectorAll('button[data-night]').forEach((b) => {
      b.addEventListener('click', () => onPick(Number((b as HTMLElement).dataset.night)));
    });
  }

  showInterlude(lines: string[], onDone: () => void): void {
    const el = this.screen();
    const panel = document.createElement('div');
    panel.className = 'panel';
    panel.innerHTML = `<div id="interludeLines" style="text-align:left;min-height:180px"></div>
      <button class="btn" id="btnSkip">lanjut ▸</button>`;
    el.appendChild(panel);
    const target = panel.querySelector('#interludeLines')!;
    let li = 0;
    let ci = 0;
    let cancelled = false;
    const typeNext = (): void => {
      if (cancelled) return;
      if (li >= lines.length) {
        (panel.querySelector('#btnSkip') as HTMLElement).focus();
        return;
      }
      const line = lines[li];
      ci += 1;
      let el2 = target.children[li] as HTMLElement | undefined;
      if (!el2) {
        el2 = document.createElement('div');
        el2.className = line.startsWith('"') ? 'quote' : 'radio-line';
        el2.style.marginBottom = '10px';
        target.appendChild(el2);
      }
      el2.textContent = line.slice(0, ci);
      if (ci >= line.length) {
        li += 1;
        ci = 0;
        setTimeout(typeNext, 550);
      } else {
        setTimeout(typeNext, 18);
      }
    };
    typeNext();
    const done = (): void => {
      cancelled = true;
      onDone();
    };
    panel.querySelector('#btnSkip')!.addEventListener('click', done);
  }

  showNightEnd(
    night: number,
    stats: NightStats,
    ok: boolean,
    h: { onRetry: () => void; onTitle: () => void; onNext?: () => void },
  ): void {
    const el = this.screen();
    const panel = document.createElement('div');
    const nextBtn = ok && h.onNext
      ? `<button class="btn primary" id="btnNext">LANJUT MALAM ${night + 1}</button>`
      : '';
    panel.innerHTML = ok
      ? `<h2>MALAM ${night} SELESAI</h2>
         <p>Fajar menyingsing. Kamu masih bisa merasakan tanganmu gemetar di setang.</p>
         <div class="stats">pendapatan: <b>Rp ${stats.money.toLocaleString('id-ID')}</b> / kuota Rp ${stats.quota.toLocaleString('id-ID')}<br>
         skor: <b>${stats.score}</b> • rating: ${stats.rating.toFixed(1)}★<br>
         orderan sehat diantar: ${stats.delivered} • anomali dihindari: ${stats.rejectedAnoms}</div>
         <p style="color:var(--muted)">${h.onNext ? 'Malam berikutnya menanti — dan gelapnya lebih pandai bersembunyi.' : 'selesai.'}</p>`
      : `<h2>MALAM ${night} GAGAL</h2>
         <p>Kamu tidak akan bisa pulang kampung dengan uang segini.
         Besok malam kamu turun ke jalan lagi — seperti atau tidak.</p>
         <div class="stats">pendapatan: <b>Rp ${stats.money.toLocaleString('id-ID')}</b> / kuota Rp ${stats.quota.toLocaleString('id-ID')}<br>
         skor: <b>${stats.score}</b></div>`;
    const btns = document.createElement('div');
    btns.className = 'btn-row';
    btns.style.maxWidth = '460px';
    btns.innerHTML = `${nextBtn}<button class="btn" id="btnRetry">ULANGI</button>
      <button class="btn" id="btnTitle">JUDUL</button>`;
    panel.appendChild(btns);
    el.appendChild(panel);
    panel.querySelector('#btnRetry')!.addEventListener('click', () => h.onRetry());
    panel.querySelector('#btnTitle')!.addEventListener('click', () => h.onTitle());
    if (h.onNext) panel.querySelector('#btnNext')!.addEventListener('click', () => h.onNext!());
  }

  /** twist malam 5 — ending setelah mengantar penumpang terakhir */
  showEnding(h: { onTitle: () => void }): void {
    const el = this.screen();
    const panel = document.createElement('div');
    panel.className = 'panel';
    panel.innerHTML = `
      <h2>FAJAR. TERMINAL CISAYONG.</h2>
      <p>Kamu sampai. Uang cukup. Tiket pulang sudah di tangan.
      Di bus, kamu menutup mata untuk pertama kalinya sejak Senin.</p>
      <p>Di kaca jendela — pantulanmu tersenyum.<br>Padahal kamu tidak.</p>
      <p>…dan di kursi belakang pikapan, seseorang berbisik:<br>
      <b style="color:var(--accent)">"terima kasih sudah mengantarku pulang."</b></p>
      <h2 style="font-size:22px;margin-top:10px">JEMPUTAN TERAKHIR — TAMAT</h2>
      <button class="btn" id="btnEndTitle">KEMBALI KE JUDUL</button>`;
    el.appendChild(panel);
    panel.querySelector('#btnEndTitle')!.addEventListener('click', () => h.onTitle());
  }

  showGameOver(h: { onRetry: () => void }): void {
    const el = this.screen(true);
    const panel = document.createElement('div');
    panel.className = 'panel';
    panel.innerHTML = `
      <h2>KAMU TIDAK PULANG</h2>
      <p>Pagi itu, motor ditemukan parkir rapi di depan Indomaret Dipatiukur.
      Helm masih tergantung di spion. Penumpang terakhirmu tidak pernah terdaftar di aplikasi.</p>
      <button class="btn danger" id="btnRetry">COBA LAGI MALAM INI</button>`;
    el.appendChild(panel);
    panel.querySelector('#btnRetry')!.addEventListener('click', () => h.onRetry());
  }

  showPause(h: { onResume: () => void; onRestart: () => void; onTitle: () => void }, graphics: GraphicsChoice): void {
    const existing = document.getElementById('pauseScreen');
    if (existing) return;
    const el = document.createElement('div');
    el.className = 'screen';
    el.id = 'pauseScreen';
    el.style.background = 'rgba(4, 5, 8, 0.82)';
    el.innerHTML = `
      <div class="panel"><h2>JEDA</h2>
      <div class="btn-row" style="max-width:320px;margin:0 auto">
        <button class="btn primary" id="btnResume">LANJUT</button>
        <button class="btn" id="btnRestart">ULANGI</button>
        <button class="btn" id="btnToTitle">JUDUL</button>
      </div></div>`;
    this.graphicsControl(el.querySelector('.panel')!, graphics);
    this.root.appendChild(el);
    el.querySelector('#btnResume')!.addEventListener('click', () => { h.onResume(); });
    el.querySelector('#btnRestart')!.addEventListener('click', () => { h.onRestart(); });
    el.querySelector('#btnToTitle')!.addEventListener('click', () => { h.onTitle(); });
  }

  hidePause(): void {
    document.getElementById('pauseScreen')?.remove();
  }
}
