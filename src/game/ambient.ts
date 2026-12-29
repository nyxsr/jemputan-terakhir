import * as THREE from 'three';
import type { AudioSynth } from '../audio/synth';
import type { Rng } from '../rng';

/**
 * Ambient horror that is independent of orders: rare distant sounds and one
 * silhouette that appears at the roadside and is gone when you get close.
 * Never lethal, never explained.
 */
export class Ambient {
  private silhouette: THREE.Group | null = null;
  private silhouetteAge = 0;
  private silhouetteSpawned = false;
  private screamTimer = 60;

  constructor(
    private readonly scene: THREE.Object3D,
    private readonly audio: AudioSynth,
    private readonly rng: Rng,
  ) {
    this.screamTimer = 60 + this.rng() * 120;
  }

  maybeSpawnSilhouette(px: number, pz: number, yaw: number, distFromSpawn: number): void {
    if (this.silhouetteSpawned || distFromSpawn < 240) return;
    this.silhouetteSpawned = true;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const side = this.rng() < 0.5 ? 1 : -1;
    const x = px + fx * 70 - fz * 8 * side;
    const z = pz + fz * 70 + fx * 8 * side;
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: 0x000000, fog: false });
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.95, 0.26), mat);
    torso.position.y = 1.25;
    g.add(torso);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.26, 0.22), mat);
    head.position.y = 1.88;
    g.add(head);
    for (const sx of [-0.14, 0.14]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.85, 0.18), mat);
      leg.position.set(sx, 0.42, 0);
      g.add(leg);
    }
    g.position.set(x, 0, z);
    this.scene.add(g);
    this.silhouette = g;
    this.silhouetteAge = 0;
    this.audio.droneSet(0.25);
  }

  update(dt: number, px: number, pz: number): void {
    this.screamTimer -= dt;
    if (this.screamTimer <= 0) {
      this.screamTimer = 90 + this.rng() * 160;
      this.audio.distantScream();
    }
    if (this.silhouette) {
      this.silhouetteAge += dt;
      const d = Math.hypot(this.silhouette.position.x - px, this.silhouette.position.z - pz);
      if (d < 26 || this.silhouetteAge > 25) {
        this.scene.remove(this.silhouette);
        this.silhouette = null;
        this.audio.droneSet(0);
      }
    }
  }

  reset(): void {
    if (this.silhouette) {
      this.scene.remove(this.silhouette);
      this.silhouette = null;
    }
    this.silhouetteSpawned = false;
    this.audio.droneSet(0);
  }
}
