import type { CanvasTexture } from 'three';
import type { ChatChoice } from '../game/chatScripts';
import type { OrderPlan } from '../game/orders';
import type { OrderDef, Vec2 } from '../types';
import { MiniMap } from '../world/minimap';

const rupiah = (n: number): string => `Rp ${Math.round(n).toLocaleString('id-ID')}`;

interface PopupHandlers {
  onAccept: () => void;
  onReject: () => void;
}

interface AcceptedHandlers {
  onCancel: () => void;
}

export class PhoneUI {
  private readonly body: HTMLElement;
  private readonly chatList: HTMLElement;
  private readonly chatTab: HTMLButtonElement;
  private readonly replyGrid: HTMLElement;
  private readonly mapCanvas: HTMLCanvasElement;
  private miniMap: MiniMap | null = null;
  private domCtx: CanvasRenderingContext2D | null = null;
  private phoneCanvas: HTMLCanvasElement | null = null;
  private phoneCtx: CanvasRenderingContext2D | null = null;
  private phoneTex: CanvasTexture | null = null;
  private phoneFlip = 0;
  private popupEl: HTMLElement | null = null;
  private typingEl: HTMLElement | null = null;
  private replyHandler: ((choice: ChatChoice) => void) | null = null;
  /** dev/param helper: force one tab to stay active (e.g. '?maptab' screenshots) */
  stickyTab: 'order' | 'chat' | 'map' | null = null;

  constructor(private readonly root: HTMLElement) {
    root.innerHTML = `
      <div class="phone-head"><span class="logo">Ojol<b>Ku</b></span><span class="time" id="phoneTime"></span></div>
      <div class="phone-tabs">
        <button data-tab="order" class="active">PESANAN</button>
        <button data-tab="chat">CHAT</button>
        <button data-tab="map">PETA</button>
      </div>
      <div class="phone-body" id="phoneBody"></div>`;
    this.body = document.getElementById('phoneBody')!;
    this.body.innerHTML = `
      <div id="tab-order"></div>
      <div id="tab-chat" class="hidden">
        <div class="chat-list" id="chatList"></div>
        <div class="reply-grid" id="replyGrid"></div>
      </div>
      <div id="tab-map" class="hidden">
        <canvas id="miniMap" width="296" height="230"></canvas>
        <div class="map-meta"><span id="mapStreet">—</span><span id="mapEta"></span></div>
      </div>`;
    this.chatList = document.getElementById('chatList')!;
    this.chatTab = root.querySelector<HTMLButtonElement>('[data-tab="chat"]')!;
    this.replyGrid = document.getElementById('replyGrid')!;
    this.mapCanvas = document.getElementById('miniMap') as HTMLCanvasElement;

    root.querySelectorAll('.phone-tabs button').forEach((b) => {
      b.addEventListener('click', () => this.openTab((b as HTMLElement).dataset.tab as 'order' | 'chat' | 'map'));
    });
  }

  attachMap(miniMap: MiniMap): void {
    this.miniMap = miniMap;
    this.domCtx = this.mapCanvas.getContext('2d');
  }

  /** the diegetic phone on the handlebar holder — same map data, live */
  attachPhoneScreen(canvas: HTMLCanvasElement, tex: CanvasTexture): void {
    this.phoneCanvas = canvas;
    this.phoneCtx = canvas.getContext('2d');
    this.phoneTex = tex;
  }

  setRoute(route: Vec2[] | null, pickup: Vec2 | null, dest: Vec2 | null): void {
    this.miniMap?.setRoute(route, pickup, dest);
  }

  get mapCanvasEl(): HTMLCanvasElement {
    return this.mapCanvas;
  }

  private openTab(tab: 'order' | 'chat' | 'map'): void {
    const target = this.stickyTab ?? tab;
    void tab;
    this.root.querySelectorAll('.phone-tabs button').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.tab === target);
    });
    for (const t of ['order', 'chat', 'map'] as const) {
      document.getElementById(`tab-${t}`)!.classList.toggle('hidden', t !== target);
    }
    if (target === 'chat') this.readChat();
  }

  open(): void {
    this.root.classList.remove('hidden');
    if (this.chatTab.classList.contains('active')) this.readChat();
  }
  close(): void { this.root.classList.add('hidden'); }
  get isOpen(): boolean { return !this.root.classList.contains('hidden'); }
  toggle(): void { this.isOpen ? this.close() : this.open(); }
  focusTab(tab: 'order' | 'chat' | 'map'): void { this.open(); this.openTab(tab); }
  setTime(t: string): void {
    const el = document.getElementById('phoneTime');
    if (el) el.textContent = t;
  }

  // ---- Orders ----
  showPopup(plan: OrderPlan, distKm: number, h: PopupHandlers): void {
    const d = plan.def;
    const el = document.createElement('div');
    el.className = 'order-card';
    el.innerHTML = `
      <div class="row"><span class="cust">${d.customer}</span><span class="fare">${rupiah(d.fare)}</span></div>
      <div class="meta">jemput ±${distKm.toFixed(1)} km • dari posisimu</div>
      <div class="note">"${plan.def.kind === 'anom' && d.arch === 'goldfare' ? 'bayar dobel bang. jangan tanya.' : 'bang, jemput aku ya. jam segini susah cari ojek.'}"</div>
      <div class="btn-row">
        <button class="btn primary" id="pcAccept">TERIMA</button>
        <button class="btn danger" id="pcReject">TOLAK</button>
      </div>
      <div class="countdown"><i id="pcCount"></i></div>`;
    const tab = document.getElementById('tab-order')!;
    tab.innerHTML = '';
    tab.appendChild(el);
    this.popupEl = el;
    el.querySelector('#pcAccept')!.addEventListener('click', () => h.onAccept());
    el.querySelector('#pcReject')!.addEventListener('click', () => h.onReject());
    this.focusTab('order');
  }

  updatePopupCountdown(frac: number): void {
    const bar = this.popupEl?.querySelector('#pcCount') as HTMLElement | null;
    if (bar) bar.style.width = `${Math.max(0, frac * 100)}%`;
  }

  clearPopup(): void {
    this.popupEl = null;
    document.getElementById('tab-order')!.innerHTML = '';
  }

  showAccepted(d: OrderDef, h: AcceptedHandlers): void {
    const el = document.createElement('div');
    el.className = 'order-card';
    el.innerHTML = `
      <div class="row"><span class="cust">${d.customer}</span><span class="fare">${rupiah(d.fare)}</span></div>
      <div class="meta">menuju titik jemput: ${d.pickupLabel}</div>
      <div class="btn-row"><button class="btn danger" id="pcCancel">BATALKAN (−Rp 1.000)</button></div>`;
    document.getElementById('tab-order')!.innerHTML = '';
    document.getElementById('tab-order')!.appendChild(el);
    el.querySelector('#pcCancel')!.addEventListener('click', () => h.onCancel());
    this.focusTab('order');
  }

  revealDestination(d: OrderDef): void {
    const el = document.createElement('div');
    el.className = 'order-card';
    const weird = d.kind === 'anom';
    el.innerHTML = `
      <div class="row"><span class="cust">${d.customer}</span><span class="fare">${rupiah(d.fare)}</span></div>
      <div class="meta">penumpang sudah naik</div>
      <div class="dest-reveal ${weird ? 'weird' : ''}">Tujuan: ${d.destLabel}</div>
      <div class="meta" id="pcEta"></div>`;
    document.getElementById('tab-order')!.innerHTML = '';
    document.getElementById('tab-order')!.appendChild(el);
    this.focusTab('order');
  }

  clearOrders(): void {
    this.clearPopup();
  }

  setEtaLabel(text: string): void {
    const el = document.getElementById('pcEta');
    if (el) el.textContent = text;
    const mapEta = document.getElementById('mapEta');
    if (mapEta) mapEta.textContent = text;
  }

  setMapStreet(street: string): void {
    const el = document.getElementById('mapStreet');
    if (el) el.textContent = street || '—';
  }

  /** draws the DOM map widget (when open) and the diegetic 3D phone screen */
  updateMaps(player: { x: number; z: number; yaw: number }, t: number): void {
    if (this.miniMap && this.domCtx) {
      this.miniMap.render(this.domCtx, this.mapCanvas.width, this.mapCanvas.height, player, t, 'dom');
    }
    if (this.miniMap && this.phoneCtx && this.phoneCanvas) {
      this.phoneFlip ^= 1;
      if (this.phoneFlip === 0) {
        this.miniMap.render(this.phoneCtx, this.phoneCanvas.width, this.phoneCanvas.height, player, t, 'phone');
        // app identity bars over the map
        this.phoneCtx.fillStyle = '#37d67a';
        this.phoneCtx.fillRect(0, 0, this.phoneCanvas.width, 4);
        this.phoneCtx.fillStyle = '#101820';
        this.phoneCtx.fillRect(0, this.phoneCanvas.height - 8, this.phoneCanvas.width, 8);
        this.phoneCtx.fillStyle = '#2fbf71';
        this.phoneCtx.fillRect(4, this.phoneCanvas.height - 6, 24, 3);
        if (this.phoneTex) this.phoneTex.needsUpdate = true;
      }
    }
  }

  // ---- Chat ----
  clearChat(): void {
    this.removeTyping();
    this.chatList.replaceChildren();
    this.consumeReplies();
    this.setUnreadChat(false);
  }

  onReply(handler: (choice: ChatChoice) => void): void {
    this.replyHandler = handler;
  }

  offerReplies(choices: readonly ChatChoice[]): void {
    this.consumeReplies();
    for (const choice of choices) {
      const b = document.createElement('button');
      b.className = 'btn';
      b.textContent = choice.label;
      b.addEventListener('click', () => this.replyHandler?.(choice));
      this.replyGrid.appendChild(b);
    }
    this.scrollToLatest();
    this.markChatUpdate();
  }

  consumeReplies(): void {
    this.replyGrid.replaceChildren();
  }

  private markChatUpdate(): void {
    if (!this.isOpen || !this.chatTab.classList.contains('active')) this.setUnreadChat(true);
  }

  private readChat(): void {
    this.setUnreadChat(false);
    this.scrollToLatest();
  }

  private scrollToLatest(): void {
    this.chatList.scrollTop = this.chatList.scrollHeight;
  }

  private setUnreadChat(unread: boolean): void {
    this.chatTab.textContent = unread ? 'CHAT •' : 'CHAT';
    this.chatTab.setAttribute('aria-label', unread ? 'Chat, ada pembaruan' : 'Chat');
  }

  addMsg(from: 'cust' | 'you', text: string): void {
    this.removeTyping();
    const el = document.createElement('div');
    el.className = `msg ${from}`;
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = from === 'cust' ? 'PENUMPANG' : 'KAMU';
    el.append(who, text);
    this.chatList.appendChild(el);
    this.scrollToLatest();
    if (from === 'cust') this.markChatUpdate();
  }

  addSys(text: string): void {
    this.removeTyping();
    const el = document.createElement('div');
    el.className = 'chat-system';
    el.textContent = text;
    this.chatList.appendChild(el);
    this.scrollToLatest();
    this.markChatUpdate();
  }

  showTyping(): void {
    this.removeTyping();
    const el = document.createElement('div');
    el.className = 'typing';
    el.innerHTML = 'penumpang mengetik <i>.</i><i>.</i><i>.</i>';
    this.chatList.appendChild(el);
    this.typingEl = el;
    this.scrollToLatest();
  }

  removeTyping(): void {
    this.typingEl?.remove();
    this.typingEl = null;
  }
}
