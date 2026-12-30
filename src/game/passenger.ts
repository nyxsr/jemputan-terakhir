import * as THREE from 'three';
import { SSS_ANOMALY, SSS_NORMAL, applySkinSSS } from '../render/sss';
import type { Rng } from '../rng';

export type PassengerLook =
  | 'normal'
  | 'faceless'
  | 'silhouette'
  | 'reversed'
  | 'tall'
  | 'subtle';

const SKINS = ['#c9a181', '#b98b66', '#d4a98c', '#a97757', '#e0b394', '#caa27e'];
const HAIRS = ['#191512', '#2a1d12', '#0f0f10', '#3a2a18', '#4a3520', '#26221e'];
const JACKETS = ['#2a3548', '#3a2f3e', '#24402f', '#463722', '#50321f', '#33383f', '#452030'];

interface FaceOpts {
  featureless?: boolean;
  stare?: boolean;
}

/** Painted face: skin, hair fringe, brows, eyes, nose, mouth — human at a glance. */
function makeFaceTexture(skin: string, hair: string, rng: Rng, opts: FaceOpts = {}): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d')!;
  const jitter = (): number => Math.floor(rng() * 3) - 1;

  // skin base with soft shading toward the chin
  g.fillStyle = opts.featureless ? '#d8d2c4' : skin;
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = 'rgba(0,0,0,0.10)';
  g.fillRect(0, 44, 64, 20);
  g.fillStyle = 'rgba(255,255,255,0.05)';
  g.fillRect(0, 0, 64, 10);

  // hair fringe + sideburns
  g.fillStyle = hair;
  g.fillRect(0, 0, 64, 9 + (Math.floor(rng() * 3)));
  g.fillRect(0, 0, 4, 24 + jitter());
  g.fillRect(60, 0, 4, 24 + jitter());

  if (!opts.featureless) {
    const eyeY = 27;
    // brows
    g.fillStyle = hair;
    g.fillRect(13 + jitter(), eyeY - 8, 13, 3);
    g.fillRect(38 + jitter(), eyeY - 8, 13, 3);
    // sclera
    g.fillStyle = '#efece2';
    g.beginPath();
    g.ellipse(20, eyeY, 5.4, 3.4, 0, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.ellipse(44, eyeY, 5.4, 3.4, 0, 0, Math.PI * 2);
    g.fill();
    // pupils (stare = dead-centered)
    g.fillStyle = '#191510';
    const px = opts.stare ? 0 : jitter() * 1.5;
    g.beginPath();
    g.arc(20 + px, eyeY, 2.6, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.arc(44 + px, eyeY, 2.6, 0, Math.PI * 2);
    g.fill();
    // nose shadow
    g.fillStyle = 'rgba(0,0,0,0.16)';
    g.fillRect(30, eyeY + 3, 5, 8);
    g.fillStyle = 'rgba(255,255,255,0.10)';
    g.fillRect(28, eyeY + 3, 2, 8);
    // mouth
    g.fillStyle = '#74403c';
    g.fillRect(23 + jitter(), 46, 18, 3);
    g.fillStyle = 'rgba(0,0,0,0.12)';
    g.fillRect(23 + jitter(), 49, 18, 2);
  } else {
    // featureless: an almost-invisible nose shadow — smooth, wrong, blank
    g.fillStyle = 'rgba(0,0,0,0.05)';
    g.fillRect(29, 26, 6, 12);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

/** Low-poly human sitting on a motorcycle pillion: jacket, arms on knees, bent legs, painted face. */
export class PassengerRig {
  readonly group = new THREE.Group();
  /** seat yaw offset (anomaly #3 sits facing BACKWARD) */
  readonly yawOffset: number = 0;

  private readonly head: THREE.Mesh;
  private readonly torso: THREE.Mesh;
  private readonly look: PassengerLook;
  private readonly breathes: boolean;
  private readonly baseHeadY: number;
  private t = 0;

  constructor(look: PassengerLook, rng: Rng) {
    this.look = look;
    this.breathes = !(look === 'faceless' || look === 'tall' || look === 'silhouette');

    // shared palette from the SAME rng → twin orders get identical people
    const skin = SKINS[Math.floor(rng() * SKINS.length) % SKINS.length];
    const hair = HAIRS[Math.floor(rng() * HAIRS.length) % HAIRS.length];
    const jacket = JACKETS[Math.floor(rng() * JACKETS.length) % JACKETS.length];
    const pants = '#1d2330';

    const sss = look === 'normal' ? SSS_NORMAL : SSS_ANOMALY;
    const mat = (c: string): THREE.Material => new THREE.MeshStandardMaterial({ color: c, roughness: 0.88, metalness: 0.0 });
    const skinMat = (c: string): THREE.MeshStandardMaterial => {
      const sm = new THREE.MeshStandardMaterial({ color: c, roughness: 0.72, metalness: 0.0 });
      applySkinSSS(sm, sss);
      return sm;
    };
    const black = (): THREE.Material => new THREE.MeshBasicMaterial({ color: 0x000000, fog: false });
    const m = look === 'silhouette' ? black : mat;

    // face texture (front = −z side of the head box)
    const faceOpts: FaceOpts = {
      featureless: look === 'faceless',
      stare: look === 'subtle',
    };
    const faceTex = makeFaceTexture(skin, hair, rng, faceOpts);
    const faceMat = new THREE.MeshBasicMaterial({ map: faceTex, color: 0xd8d8d8 });

    // ---- torso: chest + belly + collar (jacket) ----
    this.torso = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.36, 0.24), m(jacket));
    this.torso.position.y = 1.2;
    this.group.add(this.torso);
    const belly = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.22), m(jacket));
    belly.position.y = 0.96;
    this.group.add(belly);
    const collar = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.05, 0.2), m('#1a1e26'));
    collar.position.y = 1.39;
    this.group.add(collar);
    // zipper line
    const zipper = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.34, 0.008), m('#11141a'));
    zipper.position.set(0, 1.18, -0.125);
    this.group.add(zipper);

    // ---- head: skin sides, hair top/back, painted face front (−z) ----
    const headMats: THREE.Material[] = [
      look === 'silhouette' ? m(skin) : skinMat(skin), // +x (right cheek)
      look === 'silhouette' ? m(skin) : skinMat(skin), // −x
      m(hair),            // +y hair
      look === 'silhouette' ? m(skin) : skinMat(skin), // −y jaw
      m(hair),            // +z back of head
      look === 'silhouette' ? black() : faceMat, // −z FACE
    ];
    this.head = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.25, 0.22), headMats);
    this.baseHeadY = 1.58;
    this.head.position.y = this.baseHeadY;
    this.group.add(this.head);
    // neck
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 0.08), look === 'silhouette' ? m(skin) : skinMat(skin));
    neck.position.y = 1.42;
    this.group.add(neck);
    // ears
    for (const sx of [-0.105, 0.105]) {
      const ear = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.06, 0.04), look === 'silhouette' ? m(skin) : skinMat(skin));
      ear.position.set(sx, this.baseHeadY - 0.01, 0);
      this.head.add(ear);
    }

    // helmet on some NORMAL passengers (anomalies never wear one)
    if (look === 'normal' && rng() < 0.5) {
      const helmets = ['#8a2f2f', '#2f4f8a', '#274827', '#555f6e'];
      const helmet = new THREE.Mesh(
        new THREE.SphereGeometry(0.135, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.58),
        m(helmets[Math.floor(rng() * helmets.length)]),
      );
      helmet.position.y = 0.045;
      this.head.add(helmet);
    }

    // ---- arms: shoulder → elbow → hand resting near the rider's hip ----
    for (const sx of [-1, 1]) {
      const upper = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.26, 0.11), m(jacket));
      upper.position.set(sx * 0.22, 1.22, 0.02);
      upper.rotation.x = -1.05;
      this.group.add(upper);
      const fore = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.22, 0.09), m(jacket));
      fore.position.set(sx * 0.22, 1.08, 0.14);
      fore.rotation.x = -0.35;
      this.group.add(fore);
      const hand = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.075, 0.07), look === 'silhouette' ? m(skin) : skinMat(skin));
      hand.position.set(sx * 0.21, 0.94, 0.2);
      this.group.add(hand);
    }

    // ---- legs: thigh forward, shin down, shoes ----
    for (const sx of [-1, 1]) {
      const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.4, 0.17), m(pants));
      thigh.position.set(sx * 0.12, 0.76, 0.14);
      thigh.rotation.x = -1.3;
      this.group.add(thigh);
      const shin = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.36, 0.14), m(pants));
      shin.position.set(sx * 0.12, 0.42, 0.3);
      shin.rotation.x = -0.3;
      this.group.add(shin);
      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.08, 0.22), m('#14161a'));
      shoe.position.set(sx * 0.12, 0.14, 0.4);
      this.group.add(shoe);
    }

    // ---- look-specific tweaks ----
    if (look === 'reversed') this.yawOffset = Math.PI;
    if (look === 'tall') {
      this.group.scale.set(0.92, 1.3, 0.92); // elongated, pressed toward the sky
      this.head.rotation.x = 0.18; // hunched forward
    }
    if (look === 'subtle') this.head.rotation.z = 0.14; // slightly wrong tilt
    if (look === 'faceless') {
      // pale, desaturated presence
      this.torso.material = Array.isArray(this.torso.material)
        ? this.torso.material
        : new THREE.MeshLambertMaterial({ color: 0x3a3d45 });
    }
    this.group.visible = false;
  }

  /**
   * seated = parented logically behind the bike; escalate drives the creepy lean,
   * faceTracking turns the head toward the camera (anomalies only).
   * Humans breathe. Faceless/Tall/Silhouette never do — that stillness is the tell.
   */
  update(dt: number, escalate: number, camWorld: THREE.Vector3, faceTracking: boolean): void {
    this.t += dt;
    if (this.breathes) {
      this.torso.scale.y = 1 + Math.sin(this.t * 2.3) * 0.025;
      this.head.position.y = this.baseHeadY + Math.sin(this.t * 2.3 + 0.5) * 0.008;
    }
    // lean toward the driver as tension rises
    this.torso.position.z = -0.02 - escalate * 0.16;
    this.torso.rotation.x = escalate * 0.25;
    if (this.look === 'faceless') {
      const s = 1 + escalate * 0.25;
      this.head.scale.set(s, s, s);
      if (faceTracking) {
        this.head.lookAt(camWorld);
        this.head.rotateY(Math.PI);
      }
    }
    if (this.look === 'subtle') {
      this.head.rotation.z = 0.14 + escalate * 0.2;
      if (faceTracking) {
        // subtle turns only its eyes... approximated by the whole head, slowly
        const targetYaw = Math.atan2(camWorld.x - this.headWorldX(), camWorld.z - this.headWorldZ());
        this.head.rotation.y += (targetYaw * 0.15 - this.head.rotation.y) * Math.min(1, dt * 0.8);
      }
    }
  }

  private headWorldX(): number {
    return this.group.position.x;
  }
  private headWorldZ(): number {
    return this.group.position.z;
  }
}
