import * as THREE from 'three';

export interface BikeHead {
  group: THREE.Group;
  /** the glowing ojol-app screen on the phone holder (multiply via .color) */
  phoneScreenMat: THREE.MeshBasicMaterial;
  /** redraw the analog speedometer face with the current km/h */
  drawSpeedo: (kmh: number) => void;
}

/**
 * Scooter-style (matic) head assembly modeled after a typical Indonesian
 * ojol bike: wide wing-shaped handlebar panel, big central analog
 * speedometer (live needle), mirrors mounted at the panel ends, brake
 * levers at the grips, dark front body with round cap + red accents,
 * and a phone holder clamped near the LEFT mirror with a glowing
 * ojol-app screen (the DOM phone UI stays bottom-right — this is the
 * diegetic device living in the world).
 */
export function buildBikeHead(mirrorTexture: THREE.Texture): BikeHead {
  const group = new THREE.Group();

  const matPanel = new THREE.MeshLambertMaterial({ color: 0x2e3238 });
  const matPanelTop = new THREE.MeshLambertMaterial({ color: 0x41464e });
  const matBody = new THREE.MeshLambertMaterial({ color: 0x15171a });
  const matRed = new THREE.MeshLambertMaterial({ color: 0x8a1a20 });
  const matDark = new THREE.MeshLambertMaterial({ color: 0x101216 });
  const matGrip = new THREE.MeshLambertMaterial({ color: 0x191c22 });
  const matHousing = new THREE.MeshLambertMaterial({ color: 0x14161a });
  const matLens = new THREE.MeshBasicMaterial({ color: 0xfff3d8 });
  const matSignal = new THREE.MeshBasicMaterial({ color: 0xd98a1f });
  const matCap = new THREE.MeshLambertMaterial({ color: 0x8a8f96 });
  const matSticker = new THREE.MeshLambertMaterial({ color: 0xd9c98a });
  const matMirrorRim = new THREE.MeshLambertMaterial({ color: 0x4a4f57 });
  const matPhone = new THREE.MeshLambertMaterial({ color: 0x0d0f14 });
  const matMount = new THREE.MeshLambertMaterial({ color: 0x232830 });

  // ---- grips + brake levers (scooter bar ends visible either side of the panel) ----
  for (const sx of [-1, 1]) {
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.11, 10), matGrip);
    grip.rotation.z = Math.PI / 2;
    grip.position.set(sx * 0.29, 1.06, -0.52);
    group.add(grip);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.012, 10), matDark);
    cap.rotation.z = Math.PI / 2;
    cap.position.set(sx * 0.345, 1.06, -0.52);
    group.add(cap);
    // lever blade angling forward-down from near the grip
    const lever = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.008, 0.11), matDark);
    lever.position.set(sx * 0.2, 1.07, -0.6);
    lever.rotation.set(0.12, sx * -0.28, 0);
    group.add(lever);
  }

  // ---- wing-shaped handlebar panel (cover stang) ----
  const shape = new THREE.Shape();
  shape.moveTo(-0.34, -0.06);
  shape.lineTo(-0.3, 0.02);
  shape.lineTo(-0.1, 0.06);
  shape.lineTo(0.1, 0.06);
  shape.lineTo(0.3, 0.02);
  shape.lineTo(0.34, -0.06);
  shape.lineTo(0.2, -0.11);
  shape.lineTo(-0.2, -0.11);
  shape.closePath();
  const panelGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.028, bevelEnabled: false });
  panelGeo.rotateX(-Math.PI / 2);
  const panel = new THREE.Mesh(panelGeo, matPanel);
  panel.position.set(0, 1.13, -0.6);
  panel.rotation.x = 0.15;
  group.add(panel);
  // lighter top inset plate (the two-tone cover)
  const panelTop = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.008, 0.1), matPanelTop);
  panelTop.position.set(0, 1.148, -0.625);
  panelTop.rotation.x = 0.15;
  group.add(panelTop);
  // red end caps on the panel (accent, seperti referensi)
  for (const sx of [-1, 1]) {
    const endCap = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.1), matRed);
    endCap.position.set(sx * 0.325, 1.125, -0.62);
    endCap.rotation.x = 0.15;
    group.add(endCap);
  }

  // ---- central analog speedometer (live needle) ----
  const clusterHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.088, 0.05, 18), matHousing);
  clusterHousing.rotation.x = Math.PI / 2;
  clusterHousing.position.set(0, 1.25, -0.71);
  group.add(clusterHousing);

  const speedoCanvas = document.createElement('canvas');
  speedoCanvas.width = 64;
  speedoCanvas.height = 64;
  const sctx = speedoCanvas.getContext('2d')!;
  const speedoTex = new THREE.CanvasTexture(speedoCanvas);
  speedoTex.colorSpace = THREE.SRGBColorSpace;
  speedoTex.magFilter = THREE.NearestFilter;

  const drawSpeedo = (kmh: number): void => {
    const cx = 32;
    const cy = 32;
    sctx.fillStyle = '#101216';
    sctx.fillRect(0, 0, 64, 64);
    sctx.fillStyle = '#ece7da';
    sctx.beginPath();
    sctx.arc(cx, cy, 22, 0, Math.PI * 2);
    sctx.fill();
    // ticks every 30° from 135° to 405°
    sctx.strokeStyle = '#22262c';
    sctx.lineWidth = 1.5;
    for (let i = 0; i <= 9; i++) {
      const a = ((135 + i * 30) * Math.PI) / 180;
      sctx.beginPath();
      sctx.moveTo(cx + Math.cos(a) * 17, cy + Math.sin(a) * 17);
      sctx.lineTo(cx + Math.cos(a) * 20, cy + Math.sin(a) * 20);
      sctx.stroke();
    }
    // digital window
    sctx.fillStyle = '#0c1210';
    sctx.fillRect(cx - 9, cy + 6, 18, 10);
    sctx.fillStyle = '#2fbf71';
    sctx.font = '7px monospace';
    sctx.textAlign = 'center';
    sctx.fillText(String(Math.round(kmh)).padStart(2, '0'), cx, cy + 13.5);
    // needle: 0 km/h at 135°, 80 km/h at 405° (=45°)
    const na = ((135 + Math.min(80, kmh) / 80 * 270) * Math.PI) / 180;
    sctx.strokeStyle = '#c22a2a';
    sctx.lineWidth = 2.4;
    sctx.beginPath();
    sctx.moveTo(cx - Math.cos(na) * 3, cy - Math.sin(na) * 3);
    sctx.lineTo(cx + Math.cos(na) * 15, cy + Math.sin(na) * 15);
    sctx.stroke();
    sctx.fillStyle = '#22262c';
    sctx.beginPath();
    sctx.arc(cx, cy, 2.4, 0, Math.PI * 2);
    sctx.fill();
    speedoTex.needsUpdate = true;
  };
  drawSpeedo(0);

  const clusterFace = new THREE.Mesh(new THREE.CircleGeometry(0.06, 20), new THREE.MeshBasicMaterial({ map: speedoTex }));
  clusterFace.position.set(0, 1.252, -0.685);
  clusterFace.rotation.x = -0.2;
  group.add(clusterFace);

  // ---- mirrors mounted at the panel ends ----
  for (const sx of [-1, 1]) {
    const base = new THREE.Vector3(sx * 0.32, 1.17, -0.58);
    const headPos = new THREE.Vector3(sx * 0.38, 1.3, -0.54);
    const dir = headPos.clone().sub(base);
    const stalk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.009, 0.009, dir.length(), 8),
      matDark,
    );
    stalk.position.copy(base).addScaledVector(dir, 0.5);
    stalk.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    group.add(stalk);

    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.125, 0.015), matHousing);
    housing.position.set(headPos.x, headPos.y, headPos.z - 0.01);
    housing.rotation.set(-0.15, sx * -0.32, sx * -0.16);
    group.add(housing);
    const rim = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.13, 0.006), matMirrorRim);
    rim.position.set(headPos.x, headPos.y, headPos.z - 0.014);
    rim.rotation.set(-0.15, sx * -0.32, sx * -0.16);
    group.add(rim);

    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(0.2, 0.12),
      new THREE.MeshBasicMaterial({ map: mirrorTexture }),
    );
    glass.position.copy(headPos);
    glass.rotation.set(-0.15, sx * -0.32, sx * -0.16);
    group.add(glass);
  }

  // ---- phone holder near the LEFT mirror ----
  const clamp = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.009, 8, 16), matMount);
  clamp.rotation.y = Math.PI / 2;
  clamp.position.set(-0.22, 1.14, -0.63);
  group.add(clamp);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.16, 0.02), matMount);
  arm.position.set(-0.245, 1.22, -0.615);
  arm.rotation.set(-0.15, 0, 0);
  group.add(arm);

  const phoneRig = new THREE.Group();
  phoneRig.position.set(-0.24, 1.31, -0.585);
  phoneRig.rotation.set(-0.38, 0.2, 0);
  const cradle = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.165, 0.01), matMount);
  phoneRig.add(cradle);
  const phoneBody = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.15, 0.012), matPhone);
  phoneBody.position.z = 0.008;
  phoneRig.add(phoneBody);

  // glowing ojol-app screen — tiny pixelated canvas texture
  const cnv = document.createElement('canvas');
  cnv.width = 64;
  cnv.height = 96;
  const ctx = cnv.getContext('2d')!;
  const drawPhoneScreen = (): void => {
    ctx.fillStyle = '#0a1016';
    ctx.fillRect(0, 0, 64, 96);
    ctx.fillStyle = '#37d67a';
    ctx.fillRect(0, 0, 64, 11);
    ctx.fillStyle = '#dfffe9';
    ctx.beginPath();
    ctx.arc(9, 5.5, 2.4, 0, Math.PI * 2);
    ctx.fill();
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
  };
  drawPhoneScreen();

  const phoneTex = new THREE.CanvasTexture(cnv);
  phoneTex.colorSpace = THREE.SRGBColorSpace;
  phoneTex.magFilter = THREE.NearestFilter;
  const phoneScreenMat = new THREE.MeshBasicMaterial({ map: phoneTex, color: 0x8a8a8a });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.064, 0.132), phoneScreenMat);
  screen.position.z = 0.0155;
  phoneRig.add(screen);
  group.add(phoneRig);

  // ---- dark front body with round cap, sticker, red accents, headlight ----
  const frontBody = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.12), matBody);
  frontBody.position.set(0, 0.92, -0.8);
  group.add(frontBody);
  const roundCap = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.022, 16), matCap);
  roundCap.rotation.x = Math.PI / 2;
  roundCap.position.set(0, 0.95, -0.735);
  group.add(roundCap);
  const capRing = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.008, 16), matDark);
  capRing.rotation.x = Math.PI / 2;
  capRing.position.set(0, 0.95, -0.728);
  group.add(capRing);
  for (const sx of [-1, 1]) {
    const accent = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.28, 0.1), matRed);
    accent.position.set(sx * 0.15, 0.92, -0.79);
    group.add(accent);
  }
  const sticker = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.05, 0.005), matSticker);
  sticker.position.set(0.11, 1.02, -0.745);
  sticker.rotation.y = -0.16;
  group.add(sticker);

  const lens = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, 0.02), matLens);
  lens.position.set(0, 0.78, -0.865);
  group.add(lens);
  for (const sx of [-1, 1]) {
    const signal = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 0.02), matSignal);
    signal.position.set(sx * 0.13, 0.72, -0.855);
    group.add(signal);
  }

  // ---- inner top wing panel (dark shape silhouetted against the sky) ----
  const topWing = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.18, 0.02), matBody);
  topWing.position.set(0, 1.38, -0.82);
  topWing.rotation.x = -0.55;
  group.add(topWing);

  return { group, phoneScreenMat, drawSpeedo };
}
