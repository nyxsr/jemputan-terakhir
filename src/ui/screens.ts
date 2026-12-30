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

interface NightIntro {
  night: number;
  day: string;
  time: string;
  radio: string;
  note: string;
  quota: number;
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

  private graphicsControl(panel: HTMLElement, graphics: GraphicsChoice): void {
    const label = document.createElement('label');
    label.className = 'graphics-choice';
    const select = document.createElement('select');
    select.add(new Option('Standar', 'default'));
    select.add(new Option('Performa', 'performance'));
    select.value = graphics.performance ? 'performance' : 'default';
    select.addEventListener('change', () => graphics.onChange(select.value === 'performance'));
    label.append('Grafis ', select);
    panel.appendChild(label);
  }

  showTitle(nights: { n: number; unlocked: boolean }[], best: number, onPick: (n: number) => void, graphics: GraphicsChoice): void {
    const el = this.screen();
    el.classList.add('front-screen', 'title-screen');
    const latest = nights.reduce((last, night) => night.unlocked ? night.n : last, 0);
    const nightButtons = nights
      .map(({ n, unlocked }) =>
        unlocked
          ? `<li><button type="button" class="night-choice${n === latest ? ' night-choice-current' : ''}" data-night="${n}">
              <span>Malam ${n}</span><small>Mulai <span aria-hidden="true">↗</span></small>
            </button></li>`
          : `<li class="night-locked"><span>Malam ${n}</span><small>Terkunci</small></li>`,
      )
      .join('');
    el.innerHTML = `
      <main class="title-layout" aria-labelledby="title-heading">
        <header class="title-hero">
          <p class="front-kicker">Bandung <span aria-hidden="true">/</span> Selepas tengah malam</p>
          <h1 class="game-title" id="title-heading" tabindex="-1">Jemputan<br /><span>Terakhir</span></h1>
          <p class="title-premise">Kamu narik ojol malam-malam buat ngumpulin ongkos pulang kampung. Baca chat sebelum terima order. Kalau ada yang janggal, mending lewatkan.</p>
        </header>
        <section class="night-select" aria-labelledby="night-select-heading">
          <h2 id="night-select-heading">Pilih malam</h2>
          <ul class="night-list">${nightButtons}</ul>
        </section>
        <footer class="title-footer">
          <details class="title-controls">
            <summary>Cara main</summary>
            <dl>
              <dt><kbd>W</kbd> / <kbd>S</kbd></dt><dd>Gas / rem dan mundur</dd>
              <dt><kbd>A</kbd> / <kbd>D</kbd></dt><dd>Belok kiri / kanan</dd>
              <dt><kbd>Spasi</kbd></dt><dd>Rem mendadak</dd>
              <dt><kbd>Tab</kbd></dt><dd>Buka atau tutup HP</dd>
              <dt>Tahan <kbd>E</kbd></dt><dd>Lihat ke belakang</dd>
              <dt>Tahan <kbd>F</kbd></dt><dd>Turunkan penumpang paksa</dd>
              <dt><kbd>Esc</kbd></dt><dd>Jeda</dd>
            </dl>
          </details>
          <div class="title-settings">
            <span class="best-score">Skor terbaik <b>${best.toLocaleString('id-ID')}</b></span>
          </div>
        </footer>
      </main>`;
    this.graphicsControl(el.querySelector('.title-settings')!, graphics);
    el.querySelectorAll<HTMLButtonElement>('button[data-night]').forEach((button) => {
      button.addEventListener('click', () => onPick(Number(button.dataset.night)));
    });
    el.querySelector<HTMLElement>('#title-heading')!.focus({ preventScroll: true });
  }

  showInterlude(intro: NightIntro, onStart: () => void, onBack: () => void): void {
    const el = this.screen();
    el.classList.add('front-screen', 'intro-screen');
    el.innerHTML = `
      <main class="intro-layout" aria-labelledby="intro-heading">
        <header>
          <p class="front-kicker">${intro.day} <span aria-hidden="true">/</span> <time datetime="${intro.time}">${intro.time} WIB</time></p>
          <h1 id="intro-heading" tabindex="-1">Malam ${intro.night}</h1>
        </header>
        <figure class="radio-dispatch">
          <figcaption>Radio Bandung</figcaption>
          <blockquote>“<span></span>”</blockquote>
        </figure>
        <p class="intro-note"></p>
        <div class="intro-target">
          <span>Target pendapatan</span>
          <strong>Rp ${intro.quota.toLocaleString('id-ID')}</strong>
        </div>
        <div class="intro-actions">
          <button type="button" class="front-start" id="btnSkip">Mulai narik <span aria-hidden="true">→</span></button>
          <button type="button" class="front-back">Kembali ke menu</button>
        </div>
      </main>`;
    el.querySelector('.radio-dispatch blockquote span')!.textContent = intro.radio;
    el.querySelector('.intro-note')!.textContent = intro.note;
    el.querySelector('#btnSkip')!.addEventListener('click', onStart, { once: true });
    el.querySelector('.front-back')!.addEventListener('click', onBack, { once: true });
    el.querySelector<HTMLElement>('#intro-heading')!.focus({ preventScroll: true });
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
