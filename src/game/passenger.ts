import * as THREE from 'three';
import { SSS_ANOMALY, SSS_NORMAL, applySkinSSS } from '../render/sss';
import { applyPassengerLighting } from '../render/passengerLighting';
import type { ArchId } from '../types';
import { type Rng, pick } from '../rng';
import { faceDepth, hairSculpt, headSculpt, jacketSculpt, joinParts, oval, sculptNormal } from './passengerModel';
import { addScareExpression } from './passengerScare';

export type PassengerLook = 'normal' | 'faceless' | 'silhouette' | 'reversed' | 'tall' | 'subtle';

export function passengerLook(arch: ArchId | null): PassengerLook {
  switch (arch) {
    case 'faceless':
    case 'silhouette':
    case 'reversed':
    case 'tall':
    case 'subtle':
      return arch;
    default:
      return 'normal';
  }
}

const SKINS = [0xc49a7d, 0xb78864, 0xd2a88a, 0x9f7053, 0xd8ac8c, 0xc49f7c];
const HAIRS = [0x18141a, 0x2b211c, 0x14161a, 0x34251e, 0x3f3029, 0x292523];
const JACKETS = [0x344353, 0x4c404a, 0x345247, 0x554733, 0x533a27, 0x434754, 0x543241];
const HELMETS = [0x7e353d, 0x344d75, 0x394b3b, 0x50576b];
const BASE_HEAD_Y = 1.58;

export class PassengerRig {
  readonly group = new THREE.Group();
  readonly yawOffset: number;
  readonly skinColor: number;
  readonly hairColor: number;
  private readonly head = new THREE.Group();
  private readonly headWidth: number;
  private readonly torso = new THREE.Group();
  private readonly breathes: boolean;
  private readonly materials: THREE.Material[] = [];
  private readonly cameraLocal = new THREE.Vector3();
  private readonly faceDetails = new THREE.Group();
  private rideTellTime: number | null = null;
  private t = 0;

  constructor(readonly look: PassengerLook, rng: Rng) {
    const blank = look === 'faceless';
    const silhouette = look === 'silhouette';
    this.yawOffset = look === 'reversed' ? Math.PI : 0;
    this.breathes = look !== 'faceless' && look !== 'tall' && look !== 'silhouette';
    const chosenSkin = pick(rng, SKINS);
    this.skinColor = blank ? 0xc6c0af : chosenSkin;
    this.hairColor = pick(rng, HAIRS);

    const black = new THREE.MeshBasicMaterial({ color: 0x000000, fog: false });
    this.materials.push(black);
    const material = (config: THREE.MeshStandardMaterialParameters, skin = false): THREE.Material => {
      if (silhouette) return black;
      const mat = new THREE.MeshStandardMaterial(config);
      if (skin) applySkinSSS(mat, look === 'normal' ? SSS_NORMAL : SSS_ANOMALY);
      applyPassengerLighting(mat);
      this.materials.push(mat);
      return mat;
    };
    const jacketColor = pick(rng, JACKETS);
    const skin = material({ color: this.skinColor, roughness: blank ? 0.48 : 0.67, normalMap: sculptNormal(blank ? 'blank' : 'skin') }, true);
    const hair = material({ color: this.hairColor, roughness: 0.67, normalMap: sculptNormal('hair') });
    const fabric = sculptNormal('fabric');
    const jacket = material({ color: blank ? 0x43434a : jacketColor, roughness: 0.91, normalMap: fabric });
    const denim = material({ color: 0x242b36, roughness: 0.94, normalMap: fabric });
    const trim = material({ color: 0x171c23, roughness: 0.82 });
    const add = (parent: THREE.Group, mat: THREE.Material, ...parts: THREE.BufferGeometry[]): void => {
      parent.add(new THREE.Mesh(parts.length === 1 ? parts[0] : joinParts(parts), mat));
    };

    this.torso.position.set(0, 1.16, -0.02);
    add(this.torso, jacket, jacketSculpt());
    add(this.torso, trim,
      new THREE.TorusGeometry(0.067, 0.015, 6, 16).rotateX(Math.PI / 2).scale(1.08, 0.9, 1).translate(0, 0.241, -0.003),
      new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(0, -0.165, -0.108),
        new THREE.Vector3(0, 0.034, -0.154),
        new THREE.Vector3(0, 0.244, -0.070),
      ), 10, 0.004, 5, false),
      new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(-0.148, 0.062, -0.104),
        new THREE.Vector3(-0.108, 0.053, -0.133),
        new THREE.Vector3(-0.061, 0.049, -0.139),
      ), 8, 0.0025, 5, false));
    this.group.add(this.torso);

    this.head.position.y = BASE_HEAD_Y;
    this.group.add(this.head);
    const headWidth = this.headWidth = 0.100 + rng() * 0.014;
    add(this.head, skin, this.headGeometry(32));
    this.head.children[0].name = 'passenger-face';
    add(this.head, hair, hairSculpt(headWidth, (rng() - 0.5) * 0.36));
    this.faceDetails.name = 'passenger-face-details';
    this.head.add(this.faceDetails);

    if (!blank && !silhouette) {
      const eyeWhite = material({ color: 0xa8a19a, roughness: 0.32 });
      const eyeDark = material({ color: 0x181615, roughness: 0.46 });
      const lip = material({ color: new THREE.Color(this.skinColor).multiply(new THREE.Color(0xb5837e)), roughness: 0.67 });
      const eyes: THREE.BufferGeometry[] = [];
      const detail: THREE.BufferGeometry[] = [];
      const lids: THREE.BufferGeometry[] = [];
      for (const side of [-1, 1]) {
        const x = side * headWidth * 0.42;
        const y = 0.017;
        const slant = side * -0.14;
        const z = faceDepth(x, y, headWidth) - 0.0018;
        const tilt = side * -0.40;
        eyes.push(oval(0.0185, look === 'subtle' ? 0.0078 : 0.0064, 0.0068, 16)
          .rotateZ(slant).rotateY(tilt).translate(x, y, z));
        detail.push(
          oval(0.0078, 0.007, 0.0035).translate(x - side * 0.001, y, z - 0.005),
          oval(0.022, 0.0029, 0.004).rotateZ(slant).rotateY(tilt)
            .translate(x, y + 0.017, faceDepth(x, y + 0.017, headWidth) - 0.0015),
          oval(0.0042, 0.0016, 0.003).translate(side * 0.009, -0.033, faceDepth(side * 0.009, -0.033, headWidth)));
        lids.push(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(x - 0.017, y, faceDepth(x - 0.017, y, headWidth) - 0.0018),
          new THREE.Vector3(x, y + 0.014, z - 0.0055),
          new THREE.Vector3(x + 0.017, y, faceDepth(x + 0.017, y, headWidth) - 0.0018),
        ), 9, 0.0019, 5, false));
      }
      add(this.faceDetails, eyeWhite, ...eyes);
      add(this.faceDetails, eyeDark, ...detail);
      const mouthY = -0.059;
      const mouthZ = faceDepth(0, mouthY, headWidth);
      add(this.faceDetails, lip, ...lids,
        oval(0.026, 0.0042, 0.0045, 16).translate(0, mouthY, mouthZ + 0.0007));
      add(this.faceDetails, eyeDark, new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(-0.023, mouthY + 0.001, faceDepth(-0.023, mouthY, headWidth)),
        new THREE.Vector3(0, mouthY - 0.001, mouthZ - 0.007),
        new THREE.Vector3(0.023, mouthY + 0.001, faceDepth(0.023, mouthY, headWidth)),
      ), 12, 0.0009, 5, false));
    }

    if (look === 'normal' && rng() < 0.5) {
      const helmet = material({ color: pick(rng, HELMETS), roughness: 0.32, metalness: 0.14, normalMap: sculptNormal('helmet') });
      add(this.head, helmet, new THREE.SphereGeometry(1, 24, 13, 0, Math.PI * 2, 0, 1.78).scale(0.128, 0.137, 0.13).translate(0, 0.023, 0.012));
      add(this.head, trim, new THREE.TorusGeometry(0.124, 0.006, 6, 24).rotateX(Math.PI / 2).scale(1, 1, 1.04).translate(0, -0.004, 0.012));
    }

    const sleeves: THREE.BufferGeometry[] = [];
    const legs: THREE.BufferGeometry[] = [];
    const shoes: THREE.BufferGeometry[] = [];
    const hands = [oval(0.046, 0.075, 0.045).translate(0, 1.424, 0)];
    for (const side of [-1, 1]) {
      sleeves.push(
        oval(0.061, 0.155, 0.064).rotateZ(side * 0.18).rotateX(-0.74).translate(side * 0.205, 1.196, 0.028),
        oval(0.050, 0.133, 0.051).rotateX(-0.55).translate(side * 0.225, 1.044, 0.158));
      hands.push(
        oval(0.038, 0.051, 0.033).rotateX(-0.46).translate(side * 0.215, 0.943, 0.224),
        oval(0.016, 0.029, 0.017).rotateZ(side * 0.28).translate(side * 0.185, 0.952, 0.224));
      legs.push(
        oval(0.086, 0.224, 0.086).rotateX(-1.18).translate(side * 0.122, 0.766, 0.14),
        oval(0.069, 0.200, 0.072).rotateX(-0.20).translate(side * 0.13, 0.429, 0.30));
      shoes.push(oval(0.070, 0.057, 0.127).translate(side * 0.13, 0.195, 0.349));
    }
    add(this.group, jacket, ...sleeves);
    add(this.group, skin, ...hands);
    add(this.group, denim, ...legs);
    add(this.group, trim, ...shoes);

    if (look === 'tall') {
      this.group.scale.set(0.92, 1.24, 0.92);
      this.head.rotation.x = 0.18;
    }
    if (look === 'subtle') this.head.rotation.z = 0.14;
    this.group.visible = false;
  }

  scarePortrait(twin = false): { group: THREE.Group; height: number; release(): void } {
    const portrait = this.group.clone();
    portrait.visible = true;
    portrait.position.set(0, 0, 0);
    portrait.rotation.set(0, 0, 0);
    portrait.traverse((part) => part.layers.set(0));
    const face = portrait.getObjectByName('passenger-face') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    const head = face.parent!;
    portrait.getObjectByName(this.faceDetails.name)!.visible = false;
    const sculpt = this.headGeometry(112, true);
    face.geometry = sculpt;
    const releaseExpression = addScareExpression(head, face, this.headWidth, this.look, twin);
    return {
      group: portrait,
      height: this.look === 'tall' ? 1.91 : 1.54,
      release: () => {
        sculpt.dispose();
        releaseExpression();
      },
    };
  }

  private headGeometry(segments: number, dense = false): THREE.BufferGeometry {
    const width = this.headWidth;
    return joinParts([
      headSculpt(this.look === 'faceless', width, segments, dense),
      oval(0.021, 0.035, 0.019).rotateZ(-0.18).translate(-width + 0.003, -0.011, 0.005),
      oval(0.021, 0.035, 0.019).rotateZ(0.18).translate(width - 0.003, -0.011, 0.005),
    ]);
  }

  dispose(): void {
    this.group.removeFromParent();
    this.group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    for (const material of this.materials) material.dispose();
  }

  queueRideTell(): void {
    // The gesture starts after a short stretch of motion and only plays once per passenger.
    this.rideTellTime ??= -0.65;
  }

  update(dt: number, escalate: number, camWorld: THREE.Vector3, faceTracking: boolean, moving = false): void {
    this.t += dt;
    if (this.breathes) {
      this.torso.scale.y = 1 + Math.sin(this.t * 2.3) * 0.025;
      this.head.position.y = BASE_HEAD_Y + Math.sin(this.t * 2.3 + 0.5) * 0.008;
    }
    this.torso.position.z = -0.02 - escalate * 0.16;
    this.torso.rotation.x = escalate * 0.25;
    if (this.look === 'faceless') {
      this.head.scale.setScalar(1 + escalate * 0.25);
      if (faceTracking) {
        this.head.lookAt(camWorld);
        this.head.rotateY(Math.PI);
      }
    }
    if (this.look === 'subtle') {
      if (faceTracking) {
        this.group.worldToLocal(this.cameraLocal.copy(camWorld));
        const yaw = Math.atan2(-this.cameraLocal.x, -this.cameraLocal.z);
        this.head.rotation.y += (yaw * 0.15 - this.head.rotation.y) * Math.min(1, dt * 0.8);
      }
    }
    if (this.look === 'normal' || this.look === 'subtle') {
      let tilt = 0;
      if (this.rideTellTime !== null) {
        if (moving || this.rideTellTime > 0) this.rideTellTime = Math.min(0.86, this.rideTellTime + dt);
        const time = this.rideTellTime;
        tilt = THREE.MathUtils.smoothstep(time, 0, 0.2) * (1 - THREE.MathUtils.smoothstep(time, 0.46, 0.86));
      }
      const restTilt = this.look === 'subtle' ? 0.14 + escalate * 0.2 : 0;
      this.head.rotation.z = restTilt + tilt * 0.26;
      this.head.rotation.x = tilt * -0.09;
    }
  }
}
