import * as THREE from 'three';
import type { Rng } from '../rng';
import { pick } from '../rng';

export type PassengerLook = 'normal' | 'faceless' | 'silhouette' | 'reversed' | 'tall' | 'subtle';

const CLOTHES = [0x2a3548, 0x3a2f3e, 0x24402f, 0x463722, 0x50321f, 0x3d3d47];
const HELMETS = [0x8a2f2f, 0x2f4f8a, 0x274827, 0x555f6e];

export class PassengerRig {
  readonly group = new THREE.Group();
  private readonly head: THREE.Object3D;
  private readonly torso: THREE.Mesh;
  private readonly look: PassengerLook;
  /** seat yaw offset (anomaly #3 sits facing BACKWARD) */
  readonly yawOffset: number = 0;

  constructor(look: PassengerLook, rng: Rng) {
    this.look = look;
    const black = () => new THREE.MeshBasicMaterial({ color: 0x000000, fog: false });
    const mat = (c: number) => (look === 'silhouette' ? black() : new THREE.MeshLambertMaterial({ color: c }));

    this.torso = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.52, 0.24), mat(pick(rng, CLOTHES)));
    this.torso.position.y = 1.16;
    this.group.add(this.torso);

    for (const sx of [-0.11, 0.11]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.4, 0.16), mat(0x1d2330));
      leg.position.set(sx, 0.58, 0.1);
      leg.rotation.x = -1.2;
      this.group.add(leg);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.36, 0.1), mat(pick(rng, CLOTHES)));
      arm.position.set(sx * 1.6, 1.18, 0.02);
      arm.rotation.x = -0.9;
      this.group.add(arm);
    }

    if (look === 'faceless') {
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.125, 10, 10), mat(0xd8d4c8));
      head.scale.set(0.9, 1.3, 0.9);
      head.position.y = 1.66;
      this.head = head;
      this.group.add(head);
    } else {
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.22, 0.19), mat(0xb98b66));
      head.position.y = 1.63;
      this.group.add(head);
      // eyes on the front face (-z is travel direction)
      if (look === 'normal') {
        for (const sx of [-0.045, 0.045]) {
          const eye = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.032, 0.01), black());
          eye.position.set(sx, 0.02, -0.1);
          head.add(eye);
        }
        if (rng() < 0.5) {
          const helmet = new THREE.Mesh(
            new THREE.SphereGeometry(0.125, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.55),
            mat(pick(rng, HELMETS)),
          );
          helmet.position.y = 0.05;
          head.add(helmet);
        }
      }
      this.head = head;
    }
    this.group.visible = false;
    if (look === 'reversed') this.yawOffset = Math.PI;
    if (look === 'tall') this.group.scale.y = 1.3;
    if (look === 'subtle') this.head.rotation.z = 0.16; // kepala sedikit miring — detail yang "salah"
  }

  /** seated = parented logically behind the bike; stare/escalate drive the creepy motion. */
  update(dt: number, escalate: number, camWorld: THREE.Vector3, faceTracking: boolean): void {
    void dt;
    // lean toward the driver as tension rises
    this.torso.position.z = -0.02 - escalate * 0.16;
    this.torso.rotation.x = escalate * 0.25;
    if (this.look === 'faceless') {
      const s = 1 + escalate * 0.3;
      this.head.scale.set(0.9 * s, 1.3 * s, 0.9 * s);
      if (faceTracking) {
        // the head is a child of a yaw-aligned group; aim it at the camera
        this.head.lookAt(camWorld);
        this.head.rotateY(Math.PI); // sphere "front" is arbitrary; keep silhouette facing us
      }
    }
  }
}
