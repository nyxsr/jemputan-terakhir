import * as THREE from 'three';
import { pointProximity, renderCell } from './spatial';
import type { RoadData } from '../types';
import { CONE_FRAG, CONE_VERT } from '../render/volumetric';

/**
 * SimReady props — prop jalan asli NVIDIA SimReady (CC-BY-4.0) yang dikonversi
 * ke GLB oleh scripts/fetch-simready.mjs, di-instansiasi deterministik mengikuti
 * pola props.ts: kluster perbaikan jalan (kerucut + pallet + lampu sorot),
 * serakan trotoar (kardus, karung sampah, bangku tua, karung beras, drum air),
 * motor parkir di tepi trotoar.
 *
 * Tiga jenis punya "masa" (kesepakatan desain): kerucut, kardus, karung sampah
 * bisa ketabrak — knock-away fisika ringan tanpa engine (impulse ∝ kecepatan,
 * spin, tilt meluruh, hop kecil). Sisanya statis dengan collider ring.
 *
 * Floodlight tripod: sumber cahaya ke-4 (pengecualian sadar atas "kemurnian
 * cahaya") — PointLight dedikasi + kerucut volumetrik reuse shader lampu jalan
 * + light pool di aspal; flicker mengikuti toggle &noemissive, beam mengikuti
 * &nobeam, semuanya ikut &nosim.
 *
 * &nodyn  : matikan fisika massa (prop dinamis jadi statis murni)
 * &nosim  : matikan seluruh modul ini (via City opts)
 */

const BASE = `${import.meta.env.BASE_URL}assets/simready/`;

export interface SimReadyContext {
  /** deterministic hash → [0,1) */
  rand(n: number): number;
  curbH: number;
  sidewalkW: number;
  /** distance from (x,z) to the nearest road centerline (and its half width) */
  roadProbe(x: number, z: number, excludeRoad: number): { d: number; hw: number } | null;
  addRectCollider(ring: number[][], minX: number, maxX: number, minZ: number, maxZ: number): void;
  lamps: { x: number; z: number }[];
  emissiveFx: boolean;
  spatial?: boolean;
}

export interface SimReadyOptions {
  /** false = &nodyn : prop dinamis jadi statis (tanpa knock physics) */
  dyn: boolean;
  /** dipanggil saat prop ketabrak, argumen intensitas 0..1 (untuk audio) */
  onKnock?: (intensity01: number) => void;
}

interface AssetCfg {
  dyn?: boolean;
  radius: number;         // radius tumbukan untuk knock
  tipTilt?: number;       // sudut rebah saat settle (rad) — hanya prop dinamis
}

const CFG: Record<string, AssetCfg> = {
  'traffic-cone': { dyn: true, radius: 0.20, tipTilt: Math.PI / 2 * 0.90 },
  'garbage-bag': { dyn: true, radius: 0.34, tipTilt: 0.55 },
  'cardboard-box': { dyn: true, radius: 0.40, tipTilt: Math.PI / 2 * 0.82 },
  'pallet': { radius: 0.8 },
  'wooden-stool': { radius: 0.3 },
  'blue-drum': { radius: 0.38 },
  'rice-sack': { radius: 0.4 },
  'scooter': { radius: 0.9 },
  'floodlight': { radius: 0.5 },
};

interface Placement {
  x: number;
  y: number;
  z: number;
  rotY: number;
  rotZ: number;
  s: number;
}

interface AssetPart {
  mesh: THREE.InstancedMesh;
  local: THREE.Matrix4;
}

interface DynState {
  name: string;
  idx: number;
  home: Placement;
  x: number;
  z: number;
  y: number;
  vx: number;
  vz: number;
  vy: number;
  yaw: number;
  yawV: number;
  tilt: number;
  tiltV: number;
  phase: 'idle' | 'fly' | 'rest';
  batch: { parts: AssetPart[]; index: number } | undefined;
}

interface FloodSpot {
  x: number;
  z: number;
  yaw: number;
}

const ROAD_WIDTHS: Record<string, number> = {
  motorway: 10, motorway_link: 6, trunk: 9, trunk_link: 6,
  primary: 8, primary_link: 5.5, secondary: 7.2, secondary_link: 5,
  tertiary: 6.4, tertiary_link: 4.5, unclassified: 5.6,
  residential: 5.6, living_street: 5, service: 3.6,
};

const FLOODLIGHT_COLOR = new THREE.Color(1.35, 1.62, 1.28); // putih-kehijauan LED kerja
const KNOCK_COOLDOWN = 0.07;

/** kecepatan maks motor — dipakai skala impulse knock (sinkron constants.ts) */
const MAX_SPEED = 13.5;

export interface KnockState {
  x: number;
  z: number;
  y: number;
  vx: number;
  vz: number;
  vy: number;
  yaw: number;
  yawV: number;
  tilt: number;
  tiltV: number;
}

/** pure: impulse knock-away ∝ kecepatan motor (fisika massa custom, tanpa engine) */
export function computeKnock(
  speed01: number,
  dirX: number,
  dirZ: number,
  radialX: number,
  radialZ: number,
  jitter01: number,
): KnockState {
  const sp = Math.hypot(dirX, dirZ) || 1e-4;
  const mag = 1.8 + speed01 * 7.2;
  const rr = Math.hypot(radialX, radialZ) || 1e-4;
  const radial = 0.5 + speed01 * 1.5;
  return {
    x: 0, z: 0, y: 0,
    vx: (dirX / sp) * mag + (radialX / rr) * radial,
    vz: (dirZ / sp) * mag + (radialZ / rr) * radial,
    vy: 0.6 + speed01 * 2.2,
    yaw: 0,
    yawV: (jitter01 - 0.5) * 9 * (0.4 + speed01),
    tilt: 0,
    tiltV: 0, // diisi caller: tipTilt * (2.2 + speed01*3.5)
  };
}

/**
 * pure: integrasi satu langkah knock-away (gravitasi + gesekan + tilt meluruh).
 * Object yang rebah tetap rebah (overdamped — tanpa osilasi kembali tegak).
 * return true saat settle (di tanah, kecepatan rendah).
 */
export function stepKnock(s: KnockState, dt: number, tipTilt: number): boolean {
  s.vy -= 14 * dt;
  s.y += s.vy * dt;
  if (s.y <= 0) {
    s.y = 0;
    s.vy = -s.vy * 0.25;
    if (s.vy < 0.5) s.vy = 0;
  }
  s.x += s.vx * dt;
  s.z += s.vz * dt;
  const f = Math.exp(-dt * 4.2);
  s.vx *= f;
  s.vz *= f;
  s.yaw += s.yawV * dt;
  s.yawV *= Math.exp(-dt * 2.0);
  if (s.tiltV !== 0) {
    s.tilt += s.tiltV * dt;
    s.tiltV *= Math.exp(-dt * 2.6);
    if (s.tilt >= tipTilt) {
      s.tilt = tipTilt;
      s.tiltV = 0;
    } else if (s.tilt <= 0) {
      s.tilt = 0;
      s.tiltV = 0;
    }
  }
  const settled = s.y === 0
    && Math.abs(s.vx) + Math.abs(s.vz) < 0.08
    && Math.abs(s.tiltV) < 0.05;
  if (settled) {
    s.vx = 0;
    s.vz = 0;
    s.yawV = 0;
    s.tiltV = 0;
  }
  return settled;
}

export interface SimReadyWorld {
  group: THREE.Group;
  update(dt: number, px: number, pz: number, vx: number, vz: number, time: number): void;
  reset(): void;
  nearestWorkSite(x: number, z: number): { x: number; z: number } | undefined;
  /** test/inspeksi: state prop dinamis (knock-away) */
  debugDyn(): ReadonlyArray<{ x: number; z: number; y: number; phase: string; homeX: number; homeZ: number }>;
}

export function buildSimReady(roads: RoadData[], ctx: SimReadyContext, opts: SimReadyOptions): SimReadyWorld {
  const group = new THREE.Group();
  const { rand, curbH, sidewalkW } = ctx;
  const nearLamp = pointProximity(ctx.lamps);

  const placements = new Map<string, Placement[]>();
  const dynStates: DynState[] = [];
  const floods: FloodSpot[] = [];
  const place = (name: string, p: Omit<Placement, 'rotZ'> & { rotZ?: number }): Placement => {
    const list = placements.get(name) ?? [];
    const full: Placement = { rotZ: 0, ...p };
    list.push(full);
    placements.set(name, list);
    return full;
  };

  // ---------- penempatan (deterministik, stream rand sendiri) ----------
  for (const r of roads) {
    const hw = (ROAD_WIDTHS[r.k] ?? 5) / 2;
    let accWork = rand(r.i * 5 + 3) * 60;
    let accJunk = rand(r.i * 11 + 9) * 9;
    let accScoot = rand(r.i * 17 + 5) * 20;
    let accDrum = rand(r.i * 23 + 7) * 26;

    for (let i = 1; i < r.p.length; i++) {
      const [x0, z0] = r.p[i - 1];
      const [x1, z1] = r.p[i];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.05) continue;
      const dx = (x1 - x0) / len;
      const dz = (z1 - z0) / len;

      // --- kluster perbaikan jalan: kerucut + pallet + floodlight ---
      accWork += len;
      while (accWork >= 300) {
        accWork -= 300;
        const t = Math.min(1, Math.max(0, 1 - accWork / len));
        const px = x0 + (x1 - x0) * t;
        const pz = z0 + (z1 - z0) * t;
        const probe = ctx.roadProbe(px, pz, r.i);
        if (probe && probe.d < probe.hw + 0.6) continue; // persimpangan — jangan pasang
        const seed = r.i * 977 + i * 41 + Math.round(accWork * 13);
        const side = rand(seed * 2 + 1) < 0.5 ? 1 : -1;

        // kerucut memagari zona kerja di tepi jalan
        const nCone = 3 + Math.floor(rand(seed * 3 + 2) * 2);
        for (let c = 0; c < nCone; c++) {
          const along = (c / Math.max(nCone - 1, 1) - 0.5) * (3.5 + rand(seed + c * 7) * 4);
          const lat = hw * (0.35 + rand(seed + c * 13) * 0.5);
          const cxx = px + dx * along - dz * lat * side;
          const czz = pz + dz * along + dx * lat * side;
          const st = place('traffic-cone', {
            x: cxx, y: curbH - 0.02, z: czz,
            rotY: rand(seed + c * 29) * 6.28, s: 0.95 + rand(seed + c * 31) * 0.2,
          });
          dynStates.push({
            name: 'traffic-cone', idx: placements.get('traffic-cone')!.length - 1,
            home: st, x: cxx, z: czz, y: 0, vx: 0, vz: 0, vy: 0,
            yaw: st.rotY, yawV: 0, tilt: 0, tiltV: 0, phase: 'idle', batch: undefined,
          });
        }

        // pallet bekas di trotoar dekat zona kerja
        if (rand(seed * 5 + 3) < 0.5) {
          const off = hw + sidewalkW * (0.35 + rand(seed * 7) * 0.3);
          const wx = px - dz * off * side;
          const wz = pz + dx * off * side;
          const wp = ctx.roadProbe(wx, wz, r.i);
          if (wp && wp.d > wp.hw + 0.5 && wp.d < wp.hw + sidewalkW + 0.2 && !nearLamp(wx, wz, 1.8)) {
            const yaw = Math.atan2(dz * side, -dx * side) + (rand(seed * 11) - 0.5) * 0.5;
            place('pallet', {
              x: wx, y: curbH - 0.04, z: wz, rotY: yaw, rotZ: 0.1,
              s: 0.95 + rand(seed * 13) * 0.15,
            });
            addBoxCollider(ctx, wx, wz, yaw, 0.62, 0.42);
          }
        }

        // lampu sorot tripod (2–4 per kota) menghadap jalan
        if (floods.length < 4 && rand(seed * 17 + 9) < 0.5) {
          const off = hw + sidewalkW * (0.22 + rand(seed * 19) * 0.18);
          const fx = px - dz * off * side;
          const fz = pz + dx * off * side;
          const fp = ctx.roadProbe(fx, fz, r.i);
          if (fp && fp.d > fp.hw + 0.3 && fp.d < fp.hw + sidewalkW + 0.3) {
            const yaw = Math.atan2(-dz * side, dx * side); // menghadap jalan
            place('floodlight', { x: fx, y: curbH, z: fz, rotY: yaw, s: 1 });
            addBoxCollider(ctx, fx, fz, yaw, 0.42, 0.42);
            floods.push({ x: fx, z: fz, yaw });
          }
        }
      }

      // --- serakan trotoar: kardus / karung sampah / bangku / karung beras ---
      accJunk += len;
      while (accJunk >= 42) {
        accJunk -= 42;
        const t = Math.min(1, Math.max(0, 1 - accJunk / len));
        const px = x0 + (x1 - x0) * t;
        const pz = z0 + (z1 - z0) * t;
        if (rand(r.i * 131 + i * 7 + Math.round(accJunk * 31)) > 0.28) continue;
        const seed = r.i * 313 + i * 97 + Math.round(accJunk * 57);
        const side = rand(seed + 1) < 0.5 ? 1 : -1;
        const off = hw + sidewalkW * (0.15 + rand(seed + 2) * 0.75);
        const jx = px - dz * off * side + (rand(seed + 3) - 0.5) * 0.5;
        const jz = pz + dx * off * side + (rand(seed + 4) - 0.5) * 0.5;
        const jp = ctx.roadProbe(jx, jz, r.i);
        if (!jp || jp.d < jp.hw + 0.5 || jp.d > jp.hw + sidewalkW + 0.25) continue;
        if (nearLamp(jx, jz, 1.6)) continue;
        const pick = rand(seed + 5);
        const yaw = rand(seed + 6) * 6.28;
        const s = 0.85 + rand(seed + 7) * 0.4;
        if (pick < 0.40) {
          const st = place('cardboard-box', { x: jx, y: curbH - 0.01, z: jz, rotY: yaw, s });
          dynStates.push({
            name: 'cardboard-box', idx: placements.get('cardboard-box')!.length - 1,
            home: st, x: jx, z: jz, y: 0, vx: 0, vz: 0, vy: 0,
            yaw, yawV: 0, tilt: 0, tiltV: 0, phase: 'idle', batch: undefined,
          });
        } else if (pick < 0.70) {
          const st = place('garbage-bag', { x: jx, y: curbH - 0.01, z: jz, rotY: yaw, s });
          dynStates.push({
            name: 'garbage-bag', idx: placements.get('garbage-bag')!.length - 1,
            home: st, x: jx, z: jz, y: 0, vx: 0, vz: 0, vy: 0,
            yaw, yawV: 0, tilt: 0, tiltV: 0, phase: 'idle', batch: undefined,
          });
        } else if (pick < 0.85) {
          place('wooden-stool', { x: jx, y: curbH, z: jz, rotY: yaw, s });
          addBoxCollider(ctx, jx, jz, yaw, 0.26, 0.26);
        } else {
          place('rice-sack', { x: jx, y: curbH, z: jz, rotY: yaw, s: s * 1.1 });
          addBoxCollider(ctx, jx, jz, yaw, 0.36, 0.24);
        }
      }

      // --- motor parkir di tepi trotoar (hero prop Braga) ---
      accScoot += len;
      while (accScoot >= 150) {
        accScoot -= 150;
        const t = Math.min(1, Math.max(0, 1 - accScoot / len));
        const px = x0 + (x1 - x0) * t;
        const pz = z0 + (z1 - z0) * t;
        if (rand(r.i * 151 + i * 11 + Math.round(accScoot * 17)) > 0.07) continue;
        const seed = r.i * 701 + i * 53 + Math.round(accScoot * 23);
        const side = rand(seed + 1) < 0.5 ? 1 : -1;
        const off = hw + sidewalkW * (0.16 + rand(seed + 2) * 0.22);
        const sx = px - dz * off * side;
        const sz = pz + dx * off * side;
        const sp = ctx.roadProbe(sx, sz, r.i);
        if (!sp || sp.d < sp.hw + 0.35 || sp.d > sp.hw + sidewalkW + 0.1) continue;
        if (nearLamp(sx, sz, 2.2)) continue;
        const yaw = Math.atan2(dz * side, -dx * side) + (rand(seed + 3) < 0.5 ? 0 : Math.PI) + (rand(seed + 4) - 0.5) * 0.35;
        place('scooter', { x: sx, y: curbH, z: sz, rotY: yaw, s: 0.96 + rand(seed + 5) * 0.1 });
        addBoxCollider(ctx, sx, sz, yaw, 0.88, 0.38);
      }

      // --- drum air biru di sudut dinding ---
      accDrum += len;
      while (accDrum >= 95) {
        accDrum -= 95;
        const t = Math.min(1, Math.max(0, 1 - accDrum / len));
        const px = x0 + (x1 - x0) * t;
        const pz = z0 + (z1 - z0) * t;
        if (rand(r.i * 181 + i * 13 + Math.round(accDrum * 19)) > 0.12) continue;
        const seed = r.i * 853 + i * 67 + Math.round(accDrum * 11);
        const side = rand(seed + 1) < 0.5 ? 1 : -1;
        const off = hw + sidewalkW * (0.6 + rand(seed + 2) * 0.3);
        const dxr = px - dz * off * side;
        const dzr = pz + dx * off * side;
        const dp = ctx.roadProbe(dxr, dzr, r.i);
        if (!dp || dp.d < dp.hw + 0.5 || dp.d > dp.hw + sidewalkW + 0.1) continue;
        if (nearLamp(dxr, dzr, 1.4)) continue;
        place('blue-drum', { x: dxr, y: curbH, z: dzr, rotY: rand(seed + 3) * 6.28, s: 0.95 + rand(seed + 4) * 0.15 });
        addBoxCollider(ctx, dxr, dzr, 0, 0.34, 0.34);
      }
    }
  }

  // ---------- mount GLB (async; mesh muncul saat siap) ----------
  const tmpM = new THREE.Matrix4();
  const tmpQ = new THREE.Quaternion();
  const tmpE = new THREE.Euler();
  const tmpP = new THREE.Vector3();
  const tmpS = new THREE.Vector3();
  const tmpC = new THREE.Color();
  const instanceTransform = new THREE.Matrix4();

  const composeDyn = (d: DynState): void => {
    if (!d.batch) return;
    tmpE.set(d.tilt, d.yaw, 0, 'YXZ');
    tmpQ.setFromEuler(tmpE);
    tmpP.set(d.x, d.home.y + d.y, d.z);
    tmpS.setScalar(d.home.s);
    tmpM.compose(tmpP, tmpQ, tmpS);
    const { parts, index } = d.batch;
    for (const { mesh, local } of parts) {
      mesh.setMatrixAt(index, instanceTransform.multiplyMatrices(tmpM, local));
      mesh.instanceMatrix.addUpdateRange(index * 16, 16);
      mesh.instanceMatrix.needsUpdate = true;
      // The shadow or color pass that next sees this batch rebuilds its bounds.
      mesh.boundingSphere = null;
    }
  };

  const canLoad = typeof location !== 'undefined' && typeof fetch === 'function';
  if (canLoad && placements.size) {
    void import('three/examples/jsm/loaders/GLTFLoader.js').then(({ GLTFLoader }) => {
      const loader = new GLTFLoader();
      for (const [name, list] of placements) {
        if (!list.length) continue;
        const cells = new Map<string, number[]>();
        for (let i = 0; i < list.length; i++) {
          const { x, z } = list[i];
          const key = ctx.spatial === false ? '' : renderCell(x, z);
          let indices = cells.get(key);
          if (!indices) cells.set(key, indices = []);
          indices.push(i);
        }
        loader.load(`${BASE}${name}/model.glb`, (gltf) => {
          gltf.scene.updateMatrixWorld(true);
          const dynamic = CFG[name].dyn;
          const sources: THREE.Mesh[] = [];
          gltf.scene.traverse((object) => {
            if (!(object instanceof THREE.Mesh)) return;
            sources.push(object);
            const materials = Array.isArray(object.material) ? object.material : [object.material];
            for (const material of materials) {
              if (material instanceof THREE.MeshStandardMaterial) material.envMapIntensity = 0.3;
            }
          });
          const states = dynamic ? new Map(dynStates.filter((d) => d.name === name).map((d) => [d.idx, d])) : null;
          for (const indices of cells.values()) {
            const parts = sources.map((object): AssetPart => {
              const mesh = new THREE.InstancedMesh(object.geometry, object.material, indices.length);
              mesh.castShadow = mesh.receiveShadow = true;
              mesh.name = `sim-${name}`;
              mesh.frustumCulled = ctx.spatial !== false;
              if (dynamic) mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
              const local = object.matrixWorld;
              for (let i = 0; i < indices.length; i++) {
                const placement = indices[i];
                const p = list[placement];
                tmpE.set(p.rotZ, p.rotY, 0, 'YXZ');
                tmpQ.setFromEuler(tmpE);
                tmpP.set(p.x, p.y, p.z);
                tmpS.setScalar(p.s);
                mesh.setMatrixAt(i, tmpM.compose(tmpP, tmpQ, tmpS).multiply(local));
                const tint = 0.86 + rand(placement * 37 + name.length * 101) * 0.14;
                tmpC.setRGB(tint, tint, tint * (0.97 + rand(placement * 41) * 0.06));
                mesh.setColorAt(i, tmpC);
              }
              group.add(mesh);
              return { mesh, local };
            });
            if (!states) continue;
            for (let i = 0; i < indices.length; i++) {
              const state = states.get(indices[i]);
              if (!state) continue;
              state.batch = { parts, index: i };
              if (state.phase !== 'idle') composeDyn(state);
            }
          }
        }, undefined, (err) => console.warn(`[simready] gagal memuat ${name}:`, err));
      }
    }).catch((err) => console.warn('[simready] gagal memuat loader:', err));
  }

  // ---------- floodlight: lensa + light pool + kerucut + PointLight ----------
  const lensPos: number[] = [];
  const poolPos: number[] = [];
  const poolCol: number[] = [];
  for (const f of floods) {
    // lensa additive di kepala tripod (~1.5 m) — HDR agar bloom menangkapnya
    const hx = f.x + Math.sin(f.yaw) * 0.34;
    const hz = f.z + Math.cos(f.yaw) * 0.34;
    for (const [ox, oz] of [[-0.1, -0.08], [0.1, -0.08], [-0.1, 0.08], [0.1, 0.08]] as const) {
      lensPos.push(hx + ox, curbH + 1.42, hz + oz);
    }
    // light pool dingin di aspal menghadap arah sorot
    const px = f.x + Math.sin(f.yaw) * 2.2;
    const pz = f.z + Math.cos(f.yaw) * 2.2;
    const pr = 4.2;
    const seg = 14;
    for (let k = 0; k < seg; k++) {
      const a0 = (k / seg) * Math.PI * 2;
      const a1 = ((k + 1) / seg) * Math.PI * 2;
      poolPos.push(px, 0.02, pz, px + Math.cos(a0) * pr, 0.02, pz + Math.sin(a0) * pr, px + Math.cos(a1) * pr, 0.02, pz + Math.sin(a1) * pr);
      for (let q = 0; q < 3; q++) poolCol.push(0.30, 0.36, 0.26);
    }
  }
  if (lensPos.length) {
    const lensGeo = new THREE.BufferGeometry();
    lensGeo.setAttribute('position', new THREE.Float32BufferAttribute(lensPos, 3));
    const lens = new THREE.Mesh(lensGeo, new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.4, 2.9, 2.2), transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    lens.renderOrder = 3;
    group.add(lens);
  }
  if (poolPos.length) {
    const poolGeo = new THREE.BufferGeometry();
    poolGeo.setAttribute('position', new THREE.Float32BufferAttribute(poolPos, 3));
    poolGeo.setAttribute('color', new THREE.Float32BufferAttribute(poolCol, 3));
    const poolMesh = new THREE.Mesh(poolGeo, new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    poolMesh.renderOrder = 2;
    group.add(poolMesh);
  }

  // kerucut volumetrik reuse shader lampu jalan (volumetric.ts) — 2 pool
  const coneGeo = new THREE.CylinderGeometry(0.55, 3.4, 4.4, 12, 1, true);
  coneGeo.translate(0, -4.4 / 2, 0);
  const cones: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial }[] = [];
  for (let i = 0; i < 2; i++) {
    const mat = new THREE.ShaderMaterial({
      vertexShader: CONE_VERT,
      fragmentShader: CONE_FRAG,
      uniforms: {
        uColor: { value: FLOODLIGHT_COLOR.clone() },
        uTime: { value: 0 },
        uSeed: { value: i * 5.31 },
        uFlicker: { value: 0 },
        uIntensity: { value: 0.85 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(coneGeo, mat);
    mesh.visible = false;
    mesh.renderOrder = 6;
    group.add(mesh);
    cones.push({ mesh, mat });
  }

  const spotLights: THREE.PointLight[] = [];
  for (let i = 0; i < 2; i++) {
    const l = new THREE.PointLight(0xdfe8cc, 0, 30, 1.6);
    group.add(l);
    spotLights.push(l);
  }

  // ---------- update / knock / reset ----------
  let knockCooldown = 0;
  const knockDyn = (d: DynState, vx: number, vz: number, speed01: number): void => {
    const cfg = CFG[d.name];
    const dx = d.x - px0;
    const dz = d.z - pz0;
    const k = computeKnock(speed01, vx, vz, dx, dz, ctx.rand(d.idx * 17 + d.name.length * 91 + Math.round(d.yaw * 10)));
    d.vx = k.vx;
    d.vz = k.vz;
    d.vy = k.vy;
    d.yawV = k.yawV;
    d.tiltV = (cfg.tipTilt ?? 1) * (2.2 + speed01 * 3.5);
    d.phase = 'fly';
    if (knockCooldown <= 0) {
      knockCooldown = KNOCK_COOLDOWN;
      opts.onKnock?.(Math.min(1, 0.35 + speed01 * 0.65));
    }
  };

  let px0 = 0;
  let pz0 = 0;

  return {
    group,
    update(dt: number, px: number, pz: number, vx: number, vz: number, time: number): void {
      px0 = px;
      pz0 = pz;
      knockCooldown -= dt;
      const dynEnabled = opts.dyn;

      // tumbukan & integrasi dinamis — hanya instance yang sedang bergerak
      const bikeR = 0.62;
      for (const d of dynStates) {
        if (!dynEnabled) continue;
        const cfg = CFG[d.name];
        if (d.phase === 'fly') {
          // integrasi knock-away (pure stepKnock)
          const settled = stepKnock(d, dt, cfg.tipTilt ?? 1);
          if (settled) {
            d.tilt = (cfg.tipTilt ?? 1) * (0.9 + ctx.rand(d.idx * 7 + Math.round(d.x * 3)) * 0.1);
            d.phase = 'rest';
          }
          composeDyn(d);
        } else if (d.phase === 'idle') {
          // cek tumbukan motor (murah: jarak kuadrat)
          const rr = cfg.radius + bikeR;
          const ddx = d.x - px;
          const ddz = d.z - pz;
          if (ddx * ddx + ddz * ddz < rr * rr) {
            const speed01 = Math.min(1, Math.hypot(vx, vz) / MAX_SPEED);
            if (speed01 > 0.03) knockDyn(d, vx, vz, speed01);
          }
        }
      }

      // floodlight: 2 pool cahaya + kerucut ke lampu sorot terdekat
      let closest: FloodSpot | undefined;
      let second: FloodSpot | undefined;
      let closestD = 70 * 70;
      let secondD = closestD;
      for (const f of floods) {
        const d = (f.x - px) ** 2 + (f.z - pz) ** 2;
        if (d < closestD) {
          second = closest;
          secondD = closestD;
          closest = f;
          closestD = d;
        } else if (d < secondD) {
          second = f;
          secondD = d;
        }
      }
      const lit = ctx.emissiveFx;
      for (let i = 0; i < spotLights.length; i++) {
        const l = spotLights[i];
        const sel = lit ? (i === 0 ? closest : second) : undefined;
        if (!sel) {
          l.intensity = 0;
          continue;
        }
        const hx = sel.x + Math.sin(sel.yaw) * 0.34;
        const hz = sel.z + Math.cos(sel.yaw) * 0.34;
        l.position.set(hx, curbH + 1.42, hz);
        // flicker halus lampu kerja (teratur, bukan sodium flicker)
        l.intensity = 95 * (0.92 + 0.08 * Math.sin(time * 7.3 + i * 2.7));
      }
      for (let i = 0; i < cones.length; i++) {
        const c = cones[i];
        const sel = lit ? (i === 0 ? closest : second) : undefined;
        if (!sel) {
          c.mesh.visible = false;
          continue;
        }
        c.mesh.visible = true;
        c.mesh.position.set(sel.x + Math.sin(sel.yaw) * 0.34, curbH + 1.46, sel.z + Math.cos(sel.yaw) * 0.34);
        c.mesh.rotation.set(0, sel.yaw + Math.PI, 0.28); // condong ke arah sorot
        c.mat.uniforms.uTime.value = time;
      }
    },
    reset(): void {
      for (const d of dynStates) {
        d.x = d.home.x;
        d.z = d.home.z;
        d.y = 0;
        d.vx = 0;
        d.vz = 0;
        d.vy = 0;
        d.yaw = d.home.rotY;
        d.yawV = 0;
        d.tilt = 0;
        d.tiltV = 0;
        d.phase = 'idle';
        composeDyn(d);
      }
    },
    nearestWorkSite(x, z) {
      let best: Placement | undefined;
      let distance = Infinity;
      for (const cone of placements.get('traffic-cone') ?? []) {
        const d = (cone.x - x) ** 2 + (cone.z - z) ** 2;
        if (d < distance) {
          distance = d;
          best = cone;
        }
      }
      return best;
    },
    debugDyn() {
      return dynStates.map((d) => ({
        x: d.x, z: d.z, y: d.y, phase: d.phase, homeX: d.home.x, homeZ: d.home.z,
      }));
    },
  };
}

/** collider ring 4-sudut untuk kotak berputar yaw (pola props.ts kios) */
function addBoxCollider(
  ctx: SimReadyContext,
  cx: number,
  cz: number,
  yaw: number,
  hx: number,
  hz: number,
): void {
  const c = Math.cos(yaw);
  const sn = Math.sin(yaw);
  const corners: number[][] = [];
  let mnX = Infinity;
  let mxX = -Infinity;
  let mnZ = Infinity;
  let mxZ = -Infinity;
  for (const [lx, lz] of [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]]) {
    const wx = cx + lx * c - lz * sn;
    const wz = cz + lx * sn + lz * c;
    corners.push([wx, wz]);
    if (wx < mnX) mnX = wx;
    if (wx > mxX) mxX = wx;
    if (wz < mnZ) mnZ = wz;
    if (wz > mxZ) mxZ = wz;
  }
  ctx.addRectCollider(corners, mnX, mxX, mnZ, mxZ);
}
