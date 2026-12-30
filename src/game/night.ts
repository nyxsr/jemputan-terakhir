import * as THREE from 'three';
import type { AudioSynth } from '../audio/synth';
import { ECO, NIGHT, NIGHTS, PLAYER, type NightCfg } from '../constants';
import { tellReveal, type ChatChoice, type ChatScene, type ChatStep } from './chatScripts';
import type { Ambient } from './ambient';
import { BegalChase, BEGAL_ESCAPE_DISTANCE } from './begal';
import { Wallet } from './economy';
import { generateNight, quotaMet, type OrderPlan } from './orders';
import { PassengerRig, passengerLook } from './passenger';
import { randInt, mulberry32, type Rng } from '../rng';
import type { Bike } from '../player/bike';
import type { Hud } from '../ui/hud';
import type { PhoneUI } from '../ui/phone';
import { playJumpscare, type ScareSubject } from '../ui/jumpscare';
import type { City } from '../world/city';
import type { RoadGraph } from '../world/graph';
import type { ArchId, OrderKind } from '../types';
import type { Vec2 } from '../types';

type Phase = 'popup' | 'toPickup' | 'boarding' | 'delivery' | 'dismounting' | 'resolved' | 'scared' | 'done';

export interface NightResult {
  ok: boolean;
  dead: boolean;
  caughtByBegal: boolean;
  ending: boolean;
  night: number;
  money: number;
  score: number;
  rating: number;
  delivered: number;
  rejectedAnoms: number;
  quota: number;
}

export interface NightDeps {
  scene: THREE.Scene;
  city: City;
  graph: RoadGraph;
  bike: Bike;
  hud: Hud;
  phone: PhoneUI;
  audio: AudioSynth;
  ambient: Ambient;
  spawn: Vec2;
  scarePortrait: (rig: ScareSubject, twin?: ScareSubject) => HTMLCanvasElement;
  begalMode: 'random' | 'force' | 'off';
  /** dev: force a specific anomaly archetype into the night deck */
  forceArch?: ArchId | null;
}

const CLOCK_RATE = 19; // game-minutes per real second

export class NightController {
  readonly wallet = new Wallet();
  finished = false;
  result: NightResult | null = null;

  get debugPhase(): Phase {
    return this.phase;
  }

  get debugState(): string {
    return `idx=${this.idx} plans=${this.plans.length} arch=${this.current()?.def.arch ?? 'normal'} phaseT=${this.phaseT.toFixed(2)} popupT=${this.popupT.toFixed(2)} clock=${this.clockMin.toFixed(1)} frames=${this.frames} dtSum=${this.dtSum.toFixed(2)}`;
  }

  /** dev helpers for headless screenshots */
  debugAccept(): void {
    this.acceptOrder();
  }

  get debugOrder(): { pickup: Vec2; dest: Vec2; kind: OrderKind; arch: ArchId | null; final: boolean } | null {
    const p = this.current();
    return p ? { pickup: p.def.pickup, dest: p.def.dest, kind: p.def.kind, arch: p.def.arch, final: p.def.final === true } : null;
  }

  debugReject(): void {
    this.rejectOrder();
    if (this.phase === 'resolved') this.phaseT = 0;
  }

  private dtSum = 0;
  private frames = 0;

  /** dev instrumentation */
  noteFrame(dt: number): void {
    this.dtSum += dt;
    this.frames += 1;
  }

  private plans: OrderPlan[] = [];
  private idx = -1;
  private phase: Phase = 'done';
  private phaseT = 0;
  private popupT = 0;
  private deadlineLeft = 0;
  private deadlineActive = false;
  private lateFlagged = false;
  private annoyedFlag = false;
  private stare = 0;
  private escalate = 0;
  private rig: PassengerRig | null = null;
  private boardingT = 0;
  private boardingFrom: Vec2 = { x: 0, z: 0 };
  private delivered = 0;
  private rejectedAnoms = 0;
  private clockMin: number = NIGHTS[1].clockStartMin;
  private chatQueue: ChatStep[] = [];
  private chatTimer = 0;
  private chatTick = 0;
  private chatTyping: Extract<ChatStep, { type: 'typing' }> | null = null;
  private pendingReplies: ChatChoice[] = [];
  private activeReplies: ChatChoice[] = [];
  private notice: { text: string; t: number } | null = null;
  private hintTimer = 0;
  private hintKey = '';
  private rng: Rng = mulberry32(Date.now() & 0x7fffffff);
  private streetTimer = 0;
  private streetName = '';
  private cfg: NightCfg = NIGHTS[1];
  private cfgN = 1;
  private rig2: PassengerRig | null = null;
  private eventTimer = 0;
  private fogTimer = 0;
  private fogBoostV = 0;
  private readonly begal: BegalChase;
  private caughtByBegal = false;

  get fatalScareActive(): boolean {
    return this.phase === 'scared' && this.caughtByBegal;
  }

  get begalGap(): number | null {
    return this.begal.gap;
  }

  get begalEngineSpeed(): number {
    return this.begal.engineSpeed;
  }

  /** extra fog density (m³) applied by main while mid-ride events run */
  get fogBoost(): number {
    return this.fogBoostV * 0.0024;
  }

  /** normalized 0..1 fog boost for the volumetric fog pass */
  get fogBoost01(): number {
    return this.fogBoostV;
  }

  /** passenger rigs currently in the scene (for motion-blur tracking) */
  collectPassengerRoots(roots: Set<THREE.Object3D>): void {
    if (this.rig) roots.add(this.rig.group);
    if (this.rig2) roots.add(this.rig2.group);
  }

  private readonly beacon: THREE.Group;
  private readonly beaconRing: THREE.Mesh;
  private readonly beaconColumn: THREE.Mesh;

  constructor(private readonly d: NightDeps) {
    this.begal = new BegalChase(d.scene, d.city);
    this.beacon = new THREE.Group();
    const colGeo = new THREE.CylinderGeometry(1.3, 1.3, 46, 12, 1, true);
    this.beaconColumn = new THREE.Mesh(colGeo, new THREE.MeshBasicMaterial({
      color: 0x37d67a, transparent: true, opacity: 0.1,
      blending: THREE.AdditiveBlending, depthTest: false, side: THREE.DoubleSide, fog: false,
    }));
    this.beaconColumn.position.y = 23;
    this.beaconColumn.renderOrder = 900;
    this.beaconRing = new THREE.Mesh(
      new THREE.RingGeometry(2.1, 3.1, 32),
      new THREE.MeshBasicMaterial({ color: 0x37d67a, transparent: true, opacity: 0.5, side: THREE.DoubleSide }),
    );
    this.beaconRing.rotation.x = -Math.PI / 2;
    this.beaconRing.position.y = 0.12;
    this.beacon.add(this.beaconColumn, this.beaconRing);
    this.beacon.visible = false;
    d.scene.add(this.beacon);

    this.d.phone.onReply((choice) => this.handleReply(choice));
  }

  // ---------- lifecycle ----------
  begin(night: number, seed?: number, retryAfterBegal = false): void {
    this.cfgN = Math.max(1, Math.min(5, Math.round(night)));
    this.cfg = NIGHTS[this.cfgN];
    const runSeed = seed ?? (Date.now() ^ Math.floor(Math.random() * 1e9)) & 0x7fffffff;
    this.rng = mulberry32(runSeed);
    this.begal.reset(this.d.begalMode === 'off' ? undefined : mulberry32(runSeed ^ 0x64ac75d3), this.d.begalMode === 'force');
    this.caughtByBegal = false;
    this.notice = null;
    if (retryAfterBegal) this.showNotice('Kamu tertangkap begal. Malam diulang.');
    Object.assign(this.wallet, { money: 0, score: 0, rating: NIGHT.ratingStart, lives: NIGHT.lives });
    this.plans = generateNight(this.rng, this.d.graph, this.d.spawn, this.cfg, this.d.forceArch);
    this.idx = -1;
    this.delivered = 0;
    this.rejectedAnoms = 0;
    this.clockMin = this.cfg.clockStartMin;
    this.eventTimer = 0;
    this.fogTimer = 0;
    this.fogBoostV = 0;
    this.finished = false;
    this.result = null;
    this.cleanupPassenger();
    this.hideBeacon();
    this.d.ambient.reset();
    this.toResolved(0.8);
  }

  private current(): OrderPlan | null {
    return this.idx >= 0 && this.idx < this.plans.length ? this.plans[this.idx] : null;
  }

  private toResolved(delay: number = NIGHT.betweenOrdersSec): void {
    this.stopChat();
    this.phase = 'resolved';
    this.phaseT = delay;
    this.deadlineActive = false;
    this.d.phone.setRoute(null, null, null);
    this.hideBeacon();
  }

  private nextOrder(): void {
    this.idx += 1;
    const plan = this.current();
    if (!plan) {
      this.finishNight();
      return;
    }
    this.phase = 'popup';
    this.popupT = NIGHT.popupCountdownSec;
    const distKm = Math.hypot(plan.def.pickup.x - this.d.bike.pos.x, plan.def.pickup.z - this.d.bike.pos.z) / 1000;
    this.d.phone.clearOrders();
    this.d.phone.showPopup(plan, distKm, {
      onAccept: () => this.acceptOrder(),
      onReject: () => this.rejectOrder(),
    });
    this.d.audio.notif();
  }

  private finishNight(ending = false): void {
    this.stopChat();
    this.phase = 'done';
    this.begal.clear();
    this.d.hud.prompt(null);
    const ok = ending || (quotaMet(this.wallet.money, this.cfg.quota) && this.wallet.lives > 0);
    this.result = {
      ok,
      ending,
      night: this.cfgN,
      dead: !ending && this.wallet.lives <= 0,
      caughtByBegal: this.caughtByBegal,
      money: Math.round(this.wallet.money),
      score: this.wallet.score,
      rating: this.wallet.rating,
      delivered: this.delivered,
      rejectedAnoms: this.rejectedAnoms,
      quota: this.cfg.quota,
    };
    this.finished = true;
  }

  // ---------- order actions ----------
  private acceptOrder(): void {
    const plan = this.current();
    if (!plan || this.phase !== 'popup') return;
    this.phase = 'toPickup';
    this.deadlineLeft = plan.def.etaSec;
    this.deadlineActive = true;
    this.lateFlagged = false;
    this.d.phone.clearChat();
    this.d.phone.showAccepted(plan.def, { onCancel: () => this.cancelOrder() });
    this.d.phone.setRoute(plan.routeToPickup, plan.def.pickup, null);
    this.setBeacon(plan.def.pickup);
    this.queueChat(plan.script.pickup);
    this.d.audio.notif();
  }

  private rejectOrder(): void {
    const plan = this.current();
    if (!plan || this.phase !== 'popup') return;
    if (plan.def.final) {
      // twist malam 5: orderan terakhir tidak bisa ditolak
      this.d.audio.whisper();
      this.showNotice('Pesanan tidak dapat ditolak. Sinyal hilang.');
      return;
    }
    const anom = plan.def.kind === 'anom';
    if (anom) {
      this.wallet.rejectAnomaly();
      this.rejectedAnoms += 1;
      this.showNotice(tellReveal(plan.def.tell ?? ''));
    } else {
      this.wallet.rejectNormal();
      this.showNotice(`Penumpang mara. −Rp ${ECO.rejectNormalPenalty.toLocaleString('id-ID')} • rating turun.`);
    }
    this.d.phone.clearOrders();
    this.toResolved();
  }

  private cancelOrder(): void {
    const plan = this.current();
    if (!plan || this.phase !== 'toPickup') return;
    const anom = plan.def.kind === 'anom';
    this.wallet.cancel(anom);
    if (anom) {
      this.rejectedAnoms += 1;
      this.showNotice(tellReveal(plan.def.tell ?? ''));
    } else {
      this.showNotice('Order dibatalkan. −Rp 1.000');
    }
    this.d.audio.droneSet(0);
    this.toResolved();
  }

  private forceDrop(): void {
    const plan = this.current();
    if (!plan || (this.phase !== 'delivery' && this.phase !== 'boarding')) return;
    const anom = plan.def.kind === 'anom';
    this.wallet.forceDrop(anom);
    if (anom) {
      this.rejectedAnoms += 1;
      this.showNotice(`${tellReveal(plan.def.tell ?? '')} (dia turun. tidak melihat kamu.)`);
    } else {
      this.showNotice('Kamu menurunkan penumpang di tepi jalan. Rating anjlok.');
    }
    this.d.audio.droneSet(0);
    this.cleanupPassenger();
    this.d.phone.setEtaLabel('');
    this.toResolved();
  }

  private deliver(): void {
    const plan = this.current();
    if (!plan) return;
    const anom = plan.def.kind === 'anom';
    this.stopChat();
    this.phase = 'dismounting';
    this.phaseT = 1.1;
    if (!anom) {
      const tip = this.rng() < ECO.tipChance ? randInt(this.rng, 1000, ECO.tipMax) : 0;
      this.wallet.deliverNormal(plan.def.fare, tip);
      this.delivered += 1;
      this.d.audio.chime();
      this.showNotice(`Tiba. +Rp ${(plan.def.fare + tip).toLocaleString('id-ID')}${tip > 0 ? ` (termasuk tip Rp ${tip.toLocaleString('id-ID')})` : ''}`);
    }
  }

  private async scareSequence(): Promise<void> {
    this.phase = 'scared';
    this.d.phone.close();
    const portrait = this.rig ? this.d.scarePortrait(this.rig, this.rig2 ?? undefined) : undefined;
    this.cleanupPassenger();
    await playJumpscare(this.d.audio, portrait);
    if (this.phase !== 'scared') return;
    this.wallet.scare();
    this.d.audio.droneSet(0);
    this.showNotice('Tanganmu gemetar. Uang tidak dibayar oleh hal seperti itu.');
    if (this.wallet.lives <= 0) {
      this.finishNight();
    } else {
      this.toResolved(4);
    }
  }

  private async begalScare(): Promise<void> {
    const attacker = this.begal.activeModel;
    if (!attacker) return;
    this.stopChat();
    this.phase = 'scared';
    this.caughtByBegal = true;
    this.wallet.lives = 0;
    this.d.bike.speed = 0;
    this.d.phone.close();
    this.d.phone.clearOrders();
    this.d.phone.clearChat();
    this.d.phone.setEtaLabel('');
    this.d.hud.prompt(null);
    this.hideBeacon();
    this.cleanupPassenger();
    this.d.ambient.reset();
    const portrait = this.d.scarePortrait(attacker);
    this.begal.clear();
    await playJumpscare(this.d.audio, portrait);
    this.finishNight();
  }

  // ---------- passenger helpers ----------
  private seatWorld(sideOff = 0, distance = 0.75): Vec2 {
    const yaw = this.d.bike.yaw;
    return {
      x: this.d.bike.pos.x + Math.sin(yaw) * distance + Math.cos(yaw) * sideOff,
      z: this.d.bike.pos.z + Math.cos(yaw) * distance - Math.sin(yaw) * sideOff,
    };
  }

  /** one random mid-ride event: whisper + fog + escalation (+ sometimes dead chat) */
  private rideEvent(): void {
    this.escalate = Math.min(1, this.escalate + 0.18);
    this.d.audio.droneSet(0.15 + this.escalate * 0.55);
    this.d.audio.whisper();
    this.fogTimer = 6;
    if (this.rng() < 0.3) this.chatQueue.push({ type: 'sys', text: '…' });
    if (this.hintKey !== 'drop') {
      this.hintTimer = 6;
      this.hintKey = 'drop';
    }
  }

  private startBoarding(): void {
    const plan = this.current();
    if (!plan) return;
    const look = passengerLook(plan.def.arch);
    const appearanceSeed = Math.floor(this.rng() * 0x100000000);
    this.rig = new PassengerRig(look, mulberry32(appearanceSeed));
    this.rig.group.position.set(plan.def.pickup.x, 0, plan.def.pickup.z);
    this.rig.group.visible = true;
    this.d.scene.add(this.rig.group);
    // #2 Bayangan di Spion: HANYA render di kaca spion (mirrorCam layer 1)
    if (plan.def.arch === 'mirrorshade') this.rig.group.traverse((o) => o.layers.set(1));
    // #9 Refleksi Hilang: HANYA render di kamera utama (main cam layer 2)
    if (plan.def.arch === 'noreflection') this.rig.group.traverse((o) => o.layers.set(2));
    // #8 Ganda: penumpang kedua menyusul ke kursi
    if (plan.def.arch === 'twin') {
      this.rig2 = new PassengerRig(look, mulberry32(appearanceSeed));
      this.rig2.group.position.set(plan.def.pickup.x + 0.3, 0, plan.def.pickup.z);
      this.rig2.group.visible = true;
      this.d.scene.add(this.rig2.group);
    }
    this.boardingFrom = { x: plan.def.pickup.x, z: plan.def.pickup.z };
    this.boardingT = 0;
    this.stopChat();
    this.phase = 'boarding';
    this.stare = 0;
    this.escalate = 0;
    this.eventTimer = 0;
  }

  private cleanupPassenger(): void {
    this.rig?.dispose();
    this.rig2?.dispose();
    this.rig = null;
    this.rig2 = null;
    this.stare = 0;
    this.escalate = 0;
  }

  // ---------- chat ----------
  private queueChat(scene: ChatScene): void {
    this.chatQueue.push(...scene.steps);
    this.pendingReplies = scene.choices;
  }

  private stopChat(): void {
    this.chatQueue.length = 0;
    this.chatTimer = 0;
    this.chatTick = 0;
    this.chatTyping = null;
    this.pendingReplies = [];
    this.activeReplies = [];
    this.d.phone.removeTyping();
    this.d.phone.consumeReplies();
  }

  private handleReply(choice: ChatChoice): void {
    if ((this.phase !== 'toPickup' && this.phase !== 'delivery') || !this.activeReplies.includes(choice)) return;
    this.activeReplies = [];
    this.d.phone.consumeReplies();
    this.d.phone.addMsg('you', choice.label);
    this.queueChat(choice.response);
  }

  private stepChat(dt: number): void {
    if (this.chatTimer > 0) {
      this.chatTimer -= dt;
      if (this.chatTimer > 0 && this.chatTyping && !this.chatTyping.silent) {
        this.chatTick -= dt;
        if (this.chatTick <= 0) {
          this.chatTick = 0.3;
          this.d.audio.typingTick();
        }
      }
      if (this.chatTimer > 0) return;
      if (this.chatTyping) {
        this.chatTyping = null;
        this.d.phone.removeTyping();
      }
    }

    const s = this.chatQueue.shift();
    if (!s) {
      if (this.pendingReplies.length > 0) {
        this.activeReplies = this.pendingReplies;
        this.pendingReplies = [];
        this.d.phone.offerReplies(this.activeReplies);
      }
      return;
    }
    if (s.type === 'msg') {
      this.d.phone.addMsg('cust', s.text);
      this.d.audio.chatBlip();
      this.chatTimer = Math.min(1.1, 0.25 + s.text.length * 0.013);
    } else if (s.type === 'sys') {
      this.d.phone.addSys(s.text);
      this.chatTimer = 1.4;
    } else if (s.type === 'typing') {
      this.d.phone.showTyping();
      this.chatTyping = s;
      this.chatTimer = s.dur;
      this.chatTick = 0.3;
    } else {
      this.chatTimer = s.dur;
    }
  }

  // ---------- world helpers ----------
  private setBeacon(p: Vec2): void {
    this.beacon.position.set(p.x, 0, p.z);
    this.beacon.visible = true;
  }

  private hideBeacon(): void {
    this.beacon.visible = false;
  }

  private showNotice(text: string): void {
    this.notice = { text, t: 4.5 };
  }

  private promptFor(): string | null {
    const gap = this.begal.gap;
    if (gap !== null) {
      return `<strong>DIKEJAR BEGAL</strong> · Jarak ${Math.floor(gap)} / ${BEGAL_ESCAPE_DISTANCE} m · <kbd>W</kbd> Gas!`;
    }
    if (this.notice) return this.notice.text;
    const plan = this.current();
    if (!plan) return null;
    const distPickup = Math.hypot(plan.def.pickup.x - this.d.bike.pos.x, plan.def.pickup.z - this.d.bike.pos.z);
    if (this.phase === 'toPickup' && distPickup < 45) return 'Berhenti di bulatan hijau untuk menjemput';
    if (this.phase === 'delivery') {
      if (this.hintTimer > 0 && this.hintKey === 'look') return 'Tahan <kbd>E</kbd> — lihat ke belakang • <kbd>Tab</kbd> ponsel';
      if (this.hintTimer > 0 && this.hintKey === 'drop') return 'Tahan <kbd>F</kbd> — turunkan paksa (ada penalti)';
    }
    return null;
  }

  // ---------- main update ----------
  update(dt: number, lookBackHeld: boolean, fHold: number): void {
    if (this.finished || this.fatalScareActive) return;
    this.clockMin += dt * CLOCK_RATE;
    // kabut mid-ride: naik saat event, turun perlahan setelahnya
    const fogTarget = this.fogTimer > 0 ? 1 : 0;
    this.fogBoostV += (fogTarget - this.fogBoostV) * Math.min(1, dt * 1.2);
    if (this.fogTimer > 0) this.fogTimer -= dt;
    const bike = this.d.bike;
    const plan = this.current();

    if (this.notice) {
      this.notice.t -= dt;
      if (this.notice.t <= 0) this.notice = null;
    }
    if (this.hintTimer > 0) this.hintTimer -= dt;

    const chase = this.begal.update(dt, bike,
      (this.phase === 'toPickup' || this.phase === 'delivery') && !plan?.def.final);
    if (chase === 'started') {
      this.d.audio.begalRev();
    } else if (chase === 'escaped') {
      this.showNotice('Kamu lolos dari begal.');
    } else if (chase === 'caught') {
      void this.begalScare();
      return;
    }

    switch (this.phase) {
      case 'popup': {
        this.popupT -= dt;
        this.d.phone.updatePopupCountdown(this.popupT / NIGHT.popupCountdownSec);
        if (this.popupT <= 0) {
          this.d.phone.clearOrders();
          this.toResolved();
        }
        break;
      }
      case 'toPickup': {
        this.stepChat(dt);
        this.tickDeadline(dt);
        if (plan) {
          const dist = Math.hypot(plan.def.pickup.x - bike.pos.x, plan.def.pickup.z - bike.pos.z);
          if (this.begal.gap === null && dist < PLAYER.pickupRadius && Math.abs(bike.speed) < PLAYER.stopSpeed) {
            this.startBoarding();
          }
        }
        break;
      }
      case 'boarding': {
        if (this.rig) {
          this.boardingT = Math.min(1, this.boardingT + dt / 1.5);
          const seat = this.seatWorld(0, this.rig.look === 'tall' ? 0.86 : 0.75);
          const seat2 = this.seatWorld(0.24, 0.89);
          const t = this.boardingT;
          this.rig.group.position.set(
            this.boardingFrom.x + (seat.x - this.boardingFrom.x) * t,
            bike.pos.y * t,
            this.boardingFrom.z + (seat.z - this.boardingFrom.z) * t,
          );
          this.rig.group.rotation.y = bike.yaw + this.rig.yawOffset;
          if (this.rig2) {
            this.rig2.group.position.set(
              this.boardingFrom.x + 0.3 + (seat2.x - this.boardingFrom.x - 0.3) * t,
              bike.pos.y * t,
              this.boardingFrom.z + (seat2.z - this.boardingFrom.z) * t,
            );
            this.rig2.group.rotation.y = bike.yaw + this.rig2.yawOffset;
          }
          if (t >= 1) {
            const p2 = this.current();
            if (p2) {
              this.phase = 'delivery';
              this.d.phone.revealDestination(p2.def);
              this.d.phone.setRoute(p2.routeToDest, null, p2.def.dest);
              this.setBeacon(p2.def.dest);
              this.queueChat(p2.script.ride);
              this.hintTimer = 6;
              this.hintKey = 'look';
              this.stare = 0;
              this.eventTimer = 5 + this.rng() * 6;
            }
          }
        }
        break;
      }
      case 'delivery': {
        this.stepChat(dt);
        this.tickDeadline(dt);
        if (this.hintTimer <= 0 && this.hintKey === 'look') {
          this.hintTimer = 6;
          this.hintKey = 'drop';
        }
        if (plan && this.rig) {
          // seat follows the bike
          const seat = this.seatWorld(0, this.rig.look === 'tall' ? 0.86 : 0.75);
          this.rig.group.position.set(seat.x, bike.pos.y, seat.z);
          this.rig.group.rotation.y = bike.yaw + this.rig.yawOffset;
          if (this.rig2) {
            const seat2 = this.seatWorld(0.24, 0.89);
            this.rig2.group.position.set(seat2.x, bike.pos.y, seat2.z);
            this.rig2.group.rotation.y = bike.yaw + this.rig2.yawOffset;
          }

          // staring pressure
          const anom = plan.def.kind === 'anom';
          const patience = anom ? NIGHT.starePatienceAnomSec : NIGHT.starePatienceNormalSec;
          if (lookBackHeld) this.stare += dt;
          else this.stare = Math.max(0, this.stare - dt * 2.5);
          if (this.stare > patience) {
            this.stare = 0;
            if (anom) {
              this.escalate = Math.min(1, this.escalate + 0.4);
              this.d.audio.droneSet(0.18 + this.escalate * 0.55);
              this.showNotice('Dia tahu kamu melihat.');
            } else if (!this.annoyedFlag) {
              this.annoyedFlag = true;
              this.wallet.rating -= 0.1;
              this.d.phone.addSys('penumpang merasa ditempel matamu. rating −');
            }
          }
          if (anom && this.escalate > 0) {
            this.escalate = Math.min(1, this.escalate + dt * 0.02); // slow boil
          }
          const moving = Math.abs(bike.speed) >= PLAYER.stopSpeed;

          // mid-ride events: bisikan, kabut menebal, eskalasi (anomali saja)
          if (anom) {
            this.eventTimer -= dt;
            if (this.eventTimer <= 0) {
              this.eventTimer = 8 + this.rng() * 9;
              this.rideEvent();
              if (plan.def.tell === 'chat') this.rig.queueRideTell();
            }
          }
          const camWorld = this.d.scene.position.clone().set(bike.pos.x, bike.pos.y + PLAYER.camHeight, bike.pos.z);
          this.rig.update(dt, this.escalate, camWorld, anom, moving);
          this.rig2?.update(dt, this.escalate * 0.8, camWorld, anom);

          // arrival
          const dist = Math.hypot(plan.def.dest.x - bike.pos.x, plan.def.dest.z - bike.pos.z);
          if (this.begal.gap === null && dist < PLAYER.pickupRadius && !moving) {
            this.deadlineActive = false;
            this.deliver();
          }
        }
        break;
      }
      case 'dismounting': {
        this.phaseT -= dt;
        const seatD = this.seatWorld();
        const seatD2 = this.seatWorld(0.24, 0.89);
        if (this.rig) {
          const yaw = bike.yaw;
          const t = 1 - Math.max(0, this.phaseT / 1.1);
          this.rig.group.position.set(
            seatD.x + Math.sin(yaw + Math.PI / 2) * 2.4 * t,
            0,
            seatD.z + Math.cos(yaw + Math.PI / 2) * 2.4 * t,
          );
        }
        if (this.rig2) {
          const yaw = bike.yaw;
          const t = 1 - Math.max(0, this.phaseT / 1.1);
          this.rig2.group.position.set(
            seatD2.x + Math.sin(yaw + Math.PI / 2 + 0.4) * 2.0 * t,
            0,
            seatD2.z + Math.cos(yaw + Math.PI / 2 + 0.4) * 2.0 * t,
          );
        }
        if (this.phaseT <= 0) {
          const wasAnom = plan ? plan.def.kind === 'anom' : false;
          if (wasAnom && !plan?.def.final) {
            void this.scareSequence();
          } else {
            this.cleanupPassenger();
            // Mengantar penumpang terakhir Malam 5 memicu ending.
            if (wasAnom) this.finishNight(true);
            else this.toResolved();
          }
        }
        break;
      }
      case 'resolved': {
        this.phaseT -= dt;
        if (this.phaseT <= 0 && this.begal.gap === null) this.nextOrder();
        break;
      }
      default:
        break;
    }

    // forced drop (hold F) — works once passenger is on
    if ((this.phase === 'delivery' || this.phase === 'boarding') && fHold > NIGHT.forceDropHoldSec) {
      this.forceDrop();
    }

    // ambient silhouette trigger
    const distSpawn = Math.hypot(bike.pos.x - this.d.spawn.x, bike.pos.z - this.d.spawn.z);
    this.d.ambient.maybeSpawnSilhouette(bike.pos.x, bike.pos.z, bike.yaw, distSpawn);
    this.d.ambient.update(dt, bike.pos.x, bike.pos.z);

    // street name (throttled)
    this.streetTimer -= dt;
    if (this.streetTimer <= 0) {
      this.streetTimer = 0.5;
      this.streetName = this.d.city.roadNameAt(bike.pos.x, bike.pos.z);
      this.d.phone.setMapStreet(this.streetName);
    }

    // HUD
    const snap = this.wallet.snapshot();
    this.d.hud.update({
      money: snap.money,
      quota: this.cfg.quota,
      score: snap.score,
      lives: snap.lives,
      rating: snap.rating,
      night: this.cfgN,
      clockMin: this.clockMin,
      street: this.streetName,
      deadlineSec: this.deadlineActive ? Math.max(0, this.deadlineLeft) : null,
    });
    const hh = Math.floor(this.clockMin / 60) % 24;
    const mm = Math.floor(this.clockMin % 60);
    this.d.phone.setTime(`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`);
    this.d.hud.prompt(this.promptFor());
  }

  private tickDeadline(dt: number): void {
    if (!this.deadlineActive) return;
    this.deadlineLeft -= dt;
    if (this.deadlineLeft <= 0 && !this.lateFlagged) {
      this.lateFlagged = true;
      this.wallet.latePenalty();
      this.d.phone.addSys('kamu telat. rating −');
    }
  }

  dispose(): void {
    this.stopChat();
    this.begal.clear();
    this.d.hud.prompt(null);
    this.cleanupPassenger();
    this.hideBeacon();
  }
}
