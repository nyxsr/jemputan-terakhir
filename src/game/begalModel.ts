import * as THREE from 'three';
import { jacketSculpt, joinParts, oval, sculptNormal } from './passengerModel';
import type { ScarePortrait } from '../ui/jumpscare';

function limb(from: THREE.Vector3, to: THREE.Vector3, radius: number): THREE.BufferGeometry {
  const axis = to.clone().sub(from);
  const rotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.clone().normalize());
  const center = from.clone().lerp(to, 0.5);
  return new THREE.CapsuleGeometry(radius, Math.max(0, axis.length() - radius), 6, 12)
    .applyQuaternion(rotation).translate(center.x, center.y, center.z);
}

export class BegalModel {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  private readonly rider = new THREE.Group();
  private readonly helmet = new THREE.Group();
  private loading = false;
  ready = false;

  constructor() {
    this.root.add(this.body);
    const jacket = new THREE.MeshStandardMaterial({ color: 0x3c262b, roughness: 0.87, normalMap: sculptNormal('fabric') });
    const jeans = new THREE.MeshStandardMaterial({ color: 0x1e252c, roughness: 0.96 });
    const trim = new THREE.MeshStandardMaterial({ color: 0x161719, roughness: 0.8 });
    const shell = new THREE.MeshStandardMaterial({
      color: 0x27282b, roughness: 0.34, metalness: 0.24, normalMap: sculptNormal('helmet'),
    });
    const visor = new THREE.MeshStandardMaterial({ color: 0x55323b, metalness: 0.52, roughness: 0.2 });
    const stripe = new THREE.MeshStandardMaterial({ color: 0xd3a78a, roughness: 0.46 });
    const add = (parent: THREE.Group, material: THREE.Material, ...parts: THREE.BufferGeometry[]) => {
      const mesh = new THREE.Mesh(parts.length > 1 ? joinParts(parts) : parts[0], material);
      mesh.castShadow = true;
      parent.add(mesh);
    };

    add(this.rider, jacket, jacketSculpt().rotateX(-0.27).translate(0, 0.99, 0.2));
    add(this.rider, trim, oval(0.166, 0.09, 0.115).translate(0, 0.76, 0.27));
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Vector3(side * 0.17, 1.14, 0.14);
      const elbow = new THREE.Vector3(side * 0.25, 0.92, -0.02);
      const hand = new THREE.Vector3(side * 0.25, 0.93, -0.33);
      const hip = new THREE.Vector3(side * 0.11, 0.76, 0.25);
      const knee = new THREE.Vector3(side * 0.17, 0.52, -0.10);
      const ankle = new THREE.Vector3(side * 0.15, 0.29, 0.04);
      add(this.rider, jacket, limb(shoulder, elbow, 0.069), limb(elbow, hand, 0.053));
      add(this.rider, jeans, limb(hip, knee, 0.088), limb(knee, ankle, 0.061));
      add(this.rider, trim,
        oval(0.055, 0.044, 0.065).translate(hand.x, hand.y, hand.z),
        oval(0.064, 0.045, 0.112).translate(ankle.x, ankle.y, ankle.z - 0.075));
    }

    add(this.helmet, shell, oval(0.133, 0.15, 0.157, 40),
      oval(0.115, 0.062, 0.104, 32).translate(0, -0.091, -0.069));
    add(this.helmet, visor, new THREE.SphereGeometry(1, 32, 18, Math.PI * 1.13, Math.PI * 0.74, 1.13, 0.65)
      .scale(0.138, 0.142, 0.164));
    add(this.helmet, stripe, new THREE.SphereGeometry(1, 32, 14, Math.PI * 1.14, Math.PI * 0.72, 1.09, 0.06)
      .scale(0.138, 0.146, 0.164));
    this.helmet.position.set(0, 1.34, 0.094);
    this.rider.add(this.helmet);
    this.body.add(this.rider);

    const lens = new THREE.Mesh(oval(0.078, 0.042, 0.025), new THREE.MeshBasicMaterial({
      color: new THREE.Color(4.0, 3.6, 2.8),
    }));
    lens.position.set(0.012, 0.93, -0.493);
    this.body.add(lens);
    const light = new THREE.SpotLight(0xffe5c2, 160, 32, 0.29, 0.65, 1.4);
    light.position.copy(lens.position);
    light.target.position.set(0.012, 0.2, -12);
    this.body.add(light, light.target);
  }

  load(): void {
    if (this.loading) return;
    this.loading = true;
    void import('three/examples/jsm/loaders/GLTFLoader.js').then(async ({ GLTFLoader }) => {
      const { scene } = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}assets/simready/scooter/model.glb`);
      // The source scooter is Z-up and faces +X. The bikes here face -Z.
      scene.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(
        new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0),
      ));
      scene.position.y = 0.029;
      scene.traverse((part) => {
        if (part instanceof THREE.Mesh) part.castShadow = part.receiveShadow = true;
      });
      this.body.add(scene);
      this.ready = true;
    }).catch((error) => console.warn('[begal] gagal memuat motor:', error));
  }

  scarePortrait(): ScarePortrait {
    const group = this.rider.clone();
    group.position.z = -this.helmet.position.z;
    return { group, height: this.helmet.position.y, release() {} };
  }
}
