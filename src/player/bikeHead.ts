import * as THREE from 'three';

export interface BikeHead {
  group: THREE.Group;
  /** the glowing ojol-app screen on the phone holder (multiply via .color) */
  phoneScreenMat: THREE.MeshBasicMaterial;
  /** local positions of the two mirror glasses (for bike.ts to keep in sync) */
  mirrorOffsets: { x: number; y: number; z: number; yaw: number; roll: number }[];
}

/**
 * Low-poly motorcycle head assembly seen from the rider seat:
 * handlebar + grips, front cowl with headlight lens & turn signals,
 * windshield, instrument cluster, mirror stalks + housings,
 * and a phone holder clamped near the LEFT mirror with a glowing
 * ojol-app screen (the DOM phone UI stays bottom-right; this is the
 * diegetic device living in the world).
 */
export function buildBikeHead(mirrorTexture: THREE.Texture): BikeHead {
  const group = new THREE.Group();

  const matBody = new THREE.MeshLambertMaterial({ color: 0x5a1626 }); // dark ojol-red cowl
  const matDark = new THREE.MeshLambertMaterial({ color: 0x101216 });
  const matGrip = new THREE.MeshLambertMaterial({ color: 0x191c22 });
  const matLens = new THREE.MeshBasicMaterial({ color: 0xfff3d8 });
  const matSignal = new THREE.MeshBasicMaterial({ color: 0xd98a1f });
  const matCluster = new THREE.MeshBasicMaterial({ color: 0x1e4750 });
  const matGlass = new THREE.MeshLambertMaterial({
    color: 0x0a1418, transparent: true, opacity: 0.35, side: THREE.DoubleSide,
  });
  const matPhone = new THREE.MeshLambertMaterial({ color: 0x0d0f14 });
  const matMount = new THREE.MeshLambertMaterial({ color: 0x232830 });

  // ---- handlebar + grips ----
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.62, 10), matDark);
  bar.rotation.z = Math.PI / 2;
  bar.position.set(0, 1.02, -0.62);
  group.add(bar);
  for (const sx of [-0.275, 0.275]) {
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.1, 10), matGrip);
    grip.rotation.z = Math.PI / 2;
    grip.position.set(sx, 1.02, -0.62);
    group.add(grip);
  }

  // ---- stem + front cowl ----
  const stem = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.26, 0.05), matDark);
  stem.position.set(0, 0.9, -0.68);
  stem.rotation.x = 0.35;
  group.add(stem);

  const cowl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.36), matBody);
  cowl.position.set(0, 0.9, -0.88);
  cowl.rotation.x = -0.15;
  group.add(cowl);

  const lens = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.02), matLens);
  lens.position.set(0, 0.97, -1.06);
  group.add(lens);
  for (const sx of [-0.14, 0.14]) {
    const signal = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 0.02), matSignal);
    signal.position.set(sx, 0.83, -1.03);
    group.add(signal);
  }

  // ---- windshield + instrument cluster ----
  const windshield = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.2), matGlass);
  windshield.position.set(0, 1.22, -0.74);
  windshield.rotation.x = -0.5;
  group.add(windshield);

  const cluster = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.055, 0.035), matDark);
  cluster.position.set(0, 1.16, -0.63);
  cluster.rotation.x = -0.45;
  group.add(cluster);
  const clusterScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.09, 0.03), matCluster);
  clusterScreen.position.set(0, 1.155, -0.613);
  clusterScreen.rotation.x = -0.45;
  group.add(clusterScreen);

  // ---- mirror stalks + housings + reflective glasses ----
  const mirrorOffsets: BikeHead['mirrorOffsets'] = [];
  const stalkMat = matDark;
  for (const sx of [-1, 1]) {
    const base = new THREE.Vector3(sx * 0.31, 1.03, -0.6);
    const headPos = new THREE.Vector3(sx * 0.34, 1.27, -0.47);
    const dir = headPos.clone().sub(base);
    const stalk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.008, 0.008, dir.length(), 8),
      stalkMat,
    );
    stalk.position.copy(base).addScaledVector(dir, 0.5);
    stalk.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    group.add(stalk);

    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.11, 0.02), matDark);
    housing.position.set(headPos.x, headPos.y, headPos.z - 0.012);
    housing.rotation.set(-0.18, sx * -0.28, sx * -0.22);
    group.add(housing);

    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(0.22, 0.13),
      new THREE.MeshBasicMaterial({ map: mirrorTexture }),
    );
    glass.position.copy(headPos);
    glass.rotation.set(-0.18, sx * -0.28, sx * -0.22);
    group.add(glass);

    mirrorOffsets.push({
      x: headPos.x, y: headPos.y, z: headPos.z,
      yaw: sx * -0.28, roll: sx * -0.22,
    });
  }

  // ---- phone holder near the LEFT mirror ----
  // clamp around the handlebar
  const clamp = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.009, 8, 16), matMount);
  clamp.rotation.y = Math.PI / 2;
  clamp.position.set(-0.24, 1.02, -0.6);
  group.add(clamp);
  // articulated arm rising from the clamp toward the cradle
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.2, 0.02), matMount);
  arm.position.set(-0.245, 1.15, -0.57);
  arm.rotation.set(-0.2, 0, 0);
  group.add(arm);

  // cradle + phone (tilted up-back toward the rider's eyes)
  const phoneRig = new THREE.Group();
  phoneRig.position.set(-0.24, 1.27, -0.54);
  phoneRig.rotation.set(-0.42, 0.22, 0);
  const cradle = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.165, 0.01), matMount);
  phoneRig.add(cradle);
  const phoneBody = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.15, 0.012), matPhone);
  phoneBody.position.z = 0.008;
  phoneRig.add(phoneBody);

  // glowing ojol-app screen — a tiny canvas texture, pixelated on purpose
  const cnv = document.createElement('canvas');
  cnv.width = 64;
  cnv.height = 96;
  const ctx = cnv.getContext('2d')!;
  ctx.fillStyle = '#0a1016';
  ctx.fillRect(0, 0, 64, 96);
  ctx.fillStyle = '#37d67a';
  ctx.fillRect(0, 0, 64, 11);
  ctx.fillStyle = '#dfffe9';
  ctx.beginPath();
  ctx.arc(9, 5.5, 2.4, 0, Math.PI * 2);
  ctx.fill();
  // faint street grid
  ctx.strokeStyle = '#1d2632';
  ctx.lineWidth = 2;
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(0, 20 + i * 18);
    ctx.lineTo(64, 26 + i * 18);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(10 + i * 16, 12);
    ctx.lineTo(6 + i * 16, 86);
    ctx.stroke();
  }
  // route + destination
  ctx.strokeStyle = '#37d67a';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(12, 78);
  ctx.lineTo(26, 54);
  ctx.lineTo(44, 60);
  ctx.lineTo(52, 34);
  ctx.stroke();
  ctx.fillStyle = '#e2b93b';
  ctx.beginPath();
  ctx.arc(52, 34, 3.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#101820';
  ctx.fillRect(0, 84, 64, 12);
  ctx.fillStyle = '#2fbf71';
  ctx.fillRect(6, 88, 30, 4);

  const tex = new THREE.CanvasTexture(cnv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  const phoneScreenMat = new THREE.MeshBasicMaterial({ map: tex, color: 0x8a8a8a });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.064, 0.132), phoneScreenMat);
  screen.position.z = 0.0155;
  phoneRig.add(screen);
  group.add(phoneRig);

  return { group, phoneScreenMat, mirrorOffsets };
}
