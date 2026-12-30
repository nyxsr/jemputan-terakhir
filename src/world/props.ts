import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applyFacadeTrims } from '../render/cityLighting';
import { pointProximity, addSpatialInstances, addSpatialMesh } from './spatial';
import * as THREE from 'three';
import type { RoadData } from '../types';

/**
 * Procedural prop scattering via InstancedMesh — everything the OSM snapshot
 * doesn't describe but a Bandung night street needs: street trees (with wind
 * sway in the vertex shader), rooftop satellite dishes & bamboo poles, curb
 * litter, and kios/warung stalls standing on the new sidewalks (each with a
 * ring collider, an HDR shop sign and a light pool when it is lit).
 *
 * Placement is deterministic (hash-seeded), skips intersections and street
 * lamps, and never touches gameplay: kios live behind the (already collidable)
 * curb; their colliders are a second line of defence.
 */

export interface PropsContext {
  /** deterministic hash → [0,1) */
  rand(n: number): number;
  curbH: number;
  sidewalkW: number;
  /** distance from (x,z) to the nearest road centerline (and its half width) */
  roadProbe(x: number, z: number, excludeRoad: number): { d: number; hw: number } | null;
  addRectCollider(ring: number[][], minX: number, maxX: number, minZ: number, maxZ: number): void;
  roofSpots: { x: number; z: number; y: number }[];
  addPractical(x: number, y: number, z: number, color: [number, number, number]): void;
  lamps: { x: number; z: number }[];
  emissiveFx: boolean;
  spatial?: boolean;
  skipKiosRoad?: number;
}

interface Xform {
  x: number;
  y: number;
  z: number;
  rotY?: number;
  rotX?: number;
  rotZ?: number;
  s?: number;
  sy?: number;
}

const TREE_GREENS = [0x22301e, 0x1d2a1c, 0x26331e, 0x2a3320, 0x4a3a1e];
const KIOS_BODIES = [0x3a4438, 0x4a4038, 0x35424e, 0x463a30, 0x3d3d42, 0x50403a];
const KIOS_SIGNS = [
  [1.9, 1.25, 0.42],   // warm white
  [2.4, 0.85, 0.30],   // warm amber
  [0.35, 1.75, 1.10],  // pale green
  [1.90, 0.42, 0.36],  // warm red
  [1.60, 1.10, 0.50],  // sodium
];
const DEBRIS_TINTS = [0x8a8a86, 0x9a948a, 0x6a6a64, 0xa89a78, 0x5a5f62];

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, xforms: Xform[],
  tints?: (number | number[])[]): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, xforms.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const col = new THREE.Color();
  for (let i = 0; i < xforms.length; i++) {
    const xf = xforms[i];
    e.set(xf.rotX ?? 0, xf.rotY ?? 0, xf.rotZ ?? 0);
    q.setFromEuler(e);
    p.set(xf.x, xf.y, xf.z);
    const sc = xf.s ?? 1;
    s.set(sc, xf.sy ?? sc, sc);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
    if (tints) {
      const t = tints[i % tints.length];
      if (Array.isArray(t)) col.setRGB(t[0], t[1], t[2]); // linear HDR triplet (lit signs)
      else col.setHex(t).convertSRGBToLinear();
      mesh.setColorAt(i, col);
    }
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.frustumCulled = false;
  return mesh;
}

export function buildProps(roads: RoadData[], ctx: PropsContext): { group: THREE.Group; update(time: number): void } {
  const group = new THREE.Group();
  const { rand, curbH, sidewalkW } = ctx;
  const addInstances = (mesh: THREE.InstancedMesh, padding = 0): void => {
    if (ctx.spatial !== false) addSpatialInstances(group, mesh, padding);
    else group.add(mesh);
  };
  const nearLamp = pointProximity(ctx.lamps);

  // ---------- placement walks ----------
  const trees: Xform[] = [];
  const treeCanopies: Xform[] = [];
  const treeTints: number[] = [];
  const debris: [Xform[], Xform[], Xform[], Xform[]] = [[], [], [], []];
  const debrisTints: number[][] = [[], [], [], []];
  const kiosBody: Xform[] = [];
  const kiosSign: Xform[] = [];
  const kiosSignTint: number[][] = [];
  const kiosGlow: Xform[] = [];
  const pools: { x: number; z: number; r: number; col: [number, number, number] }[] = [];
  const dishes: Xform[] = [];
  const bamboos: Xform[] = [];
  let kioskCount = 0;

  for (const r of roads) {
    const widths: Record<string, number> = {
      motorway: 10, motorway_link: 6, trunk: 9, trunk_link: 6,
      primary: 8, primary_link: 5.5, secondary: 7.2, secondary_link: 5,
      tertiary: 6.4, tertiary_link: 4.5, unclassified: 5.6,
      residential: 5.6, living_street: 5, service: 3.6,
    };
    const hw = (widths[r.k] ?? 5) / 2;
    let acc = rand(r.i * 3 + 1) * 16;
    let side = rand(r.i * 7 + 2) < 0.5 ? 1 : -1;
    for (let i = 1; i < r.p.length; i++) {
      const [x0, z0] = r.p[i - 1];
      const [x1, z1] = r.p[i];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.05) continue;
      const dx = (x1 - x0) / len;
      const dz = (z1 - z0) / len;

      // trees & kios share one walk so they can dodge each other
      acc += len;
      while (acc >= 17) {
        acc -= 17;
        const t = Math.min(1, Math.max(0, 1 - acc / len));
        const px = x0 + (x1 - x0) * t;
        const pz = z0 + (z1 - z0) * t;
        side = -side;
        const off = hw + sidewalkW * (0.52 + rand(r.i + i * 31 + trees.length) * 0.2);
        const tx = px - dz * off * side;
        const tz = pz + dx * off * side;
        const probe = ctx.roadProbe(tx, tz, r.i);
        if (!probe || probe.d > probe.hw + 2.0) continue; // too deep in a block or on another road
        if (probe.d < probe.hw + 0.5) continue;           // drifted into the carriageway
        if (nearLamp(tx, tz, 2.6)) continue;
        // tree or kios? kios prefer long straight stretches near shop walls
        const wantKios = rand(r.i * 101 + i * 57 + trees.length * 3) < 0.30;
        if (wantKios) {
          const yaw = Math.atan2(dz * side, -dx * side);
          const inX = dz * side;
          const inZ = -dx * side;
          const kx = px - dz * (hw + sidewalkW * 0.60) * side;
          const kz = pz + dx * (hw + sidewalkW * 0.60) * side;
          const probeK = ctx.roadProbe(kx, kz, r.i);
          if (!probeK || probeK.d < probeK.hw + 0.4 || probeK.d > probeK.hw + sidewalkW + 0.4) continue;
          if (nearLamp(kx, kz, 3.0)) continue;
          kioskCount++;
          if (r.i === ctx.skipKiosRoad) continue;
          kiosBody.push({ x: kx, y: curbH, z: kz, rotY: yaw, s: 1 });
          const lit = ctx.emissiveFx && rand(r.i * 211 + i * 13 + kioskCount * 7) < 0.55;
          if (lit) {
            const c = KIOS_SIGNS[Math.floor(rand(r.i * 307 + kioskCount * 11) * KIOS_SIGNS.length) % KIOS_SIGNS.length];
            const boost = 1.5 + rand(r.i * 401 + kioskCount) * 1.3;
            kiosSign.push({ x: kx, y: curbH, z: kz, rotY: yaw, s: 1 });
            kiosSignTint.push([c[0] * boost, c[1] * boost, c[2] * boost]);
            kiosGlow.push({ x: kx, y: curbH, z: kz, rotY: yaw, s: 1 });
            ctx.addPractical(kx + inX * 0.75, curbH + 2.1, kz + inZ * 0.75, [c[0], c[1], c[2]]);
            // light pool on the sidewalk in front of the stall
            const pr = 1.7;
            pools.push({
              x: kx + inX * 1.25,
              z: kz + inZ * 1.25,
              r: pr,
              col: [c[0] * 0.16, c[1] * 0.16, c[2] * 0.16],
            });
          } else {
            kiosSign.push({ x: kx, y: curbH, z: kz, rotY: yaw, s: 1 });
            kiosSignTint.push([0.05, 0.05, 0.06]);
          }
          // collider: rotated rect (half extents 0.98 × 0.68) as a 4-corner ring
          const c = Math.cos(yaw);
          const sn = Math.sin(yaw);
          const corners: number[][] = [];
          let mnX = Infinity;
          let mxX = -Infinity;
          let mnZ = Infinity;
          let mxZ = -Infinity;
          for (const [lx, lz] of [[-0.98, -0.68], [0.98, -0.68], [0.98, 0.68], [-0.98, 0.68]]) {
            const wx = kx + lx * c - lz * sn;
            const wz = kz + lx * sn + lz * c;
            corners.push([wx, wz]);
            if (wx < mnX) mnX = wx;
            if (wx > mxX) mxX = wx;
            if (wz < mnZ) mnZ = wz;
            if (wz > mxZ) mxZ = wz;
          }
          ctx.addRectCollider(corners, mnX, mxX, mnZ, mxZ);
        } else {
          const sc = 0.85 + rand(r.i * 53 + i * 17 + trees.length) * 0.75;
          trees.push({ x: tx, y: curbH, z: tz, rotY: rand(trees.length * 91 + r.i) * 6.28, s: sc });
          treeCanopies.push({
            x: tx, y: curbH, z: tz,
            rotY: rand(treeCanopies.length * 13 + r.i) * 6.28,
            s: sc * (1.0 + rand(treeCanopies.length * 7) * 0.45),
            sy: sc * (0.8 + rand(treeCanopies.length * 5) * 0.5),
          });
          const tintIdx = rand(r.i * 61 + trees.length * 5) < 0.08 ? 4 : Math.floor(rand(trees.length * 3) * 4) % 4;
          treeTints.push(TREE_GREENS[tintIdx]);
        }
      }

      // Scatter on each curb, with short clusters of lighter debris and leaves.
      for (let d = rand(r.i + i * 193) * 8; d < len; d += 9.5 + rand(r.i * 13 + d | 0) * 8) {
        const t = d / len;
        const px = x0 + dx * t * len;
        const pz = z0 + dz * t * len;
        const seed = (r.i * 101 + i * 307 + d * 19) | 0;
        const ds = rand(seed + 1);
        const side2 = rand(seed + 2) < 0.5 ? 1 : -1;
        const lat = hw + sidewalkW * (0.19 + rand(seed + 3) * 0.3);
        const dxp = px - dz * lat * side2;
        const dzp = pz + dx * lat * side2;
        const probe = ctx.roadProbe(dxp, dzp, -1);
        if (!probe || probe.d < probe.hw + 0.23 || probe.d > probe.hw + sidewalkW - 0.20) continue;
        const kind = Math.floor(ds * 4);
        const tint = DEBRIS_TINTS[Math.floor(ds * 31) % DEBRIS_TINTS.length];
        const y = curbH + 0.012;
        if (kind === 0) {
          debris[0].push({ x: dxp, y: y + 0.035, z: dzp, rotY: ds * 6.28, rotZ: Math.PI / 2, s: 1 });
        } else if (kind === 1) {
          debris[1].push({ x: dxp, y: y + 0.045, z: dzp, rotY: ds * 6.28, s: 1 });
        } else if (kind === 2) {
          debris[2].push({ x: dxp, y: y + 0.01, z: dzp, rotY: ds * 6.28, s: 1 });
        } else {
          debris[3].push({ x: dxp, y, z: dzp, rotY: ds * 6.28, s: 0.75 + ds * 0.65 });
        }
        debrisTints[kind].push(tint);
      }
    }
  }

  // rooftop extras from spots collected during building construction
  for (let i = 0; i < ctx.roofSpots.length; i++) {
    const sp = ctx.roofSpots[i];
    const rr = rand(i * 41 + 7);
    if (rr < 0.05) { // rare: most roofs already carry merged clutter
      dishes.push({
        x: sp.x + (rand(i * 43) - 0.5) * 1.2,
        y: sp.y,
        z: sp.z + (rand(i * 47) - 0.5) * 1.2,
        rotY: rand(i * 51) * 6.28,
        rotX: -0.5 - rand(i * 53) * 0.4,
        s: 0.8 + rand(i * 59) * 0.7,
      });
    } else if (rr < 0.09) {
      bamboos.push({
        x: sp.x + (rand(i * 61) - 0.5) * 1.4,
        y: sp.y,
        z: sp.z + (rand(i * 67) - 0.5) * 1.4,
        rotY: rand(i * 71) * 6.28,
        rotZ: 0.12 + rand(i * 73) * 0.2,
        s: 1,
      });
    }
  }

  // ---------- meshes ----------
  const swayUniform = { value: 0 };

  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x2a2018, roughness: 1, metalness: 0 });
  const canopyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  canopyMat.onBeforeCompile = (sh) => {
    sh.uniforms.uSway = swayUniform;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uSway;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          vec3 iP = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          float tip = max(position.y - 2.6, 0.0);
          transformed.x += sin(uSway * 1.15 + iP.x * 0.37 + iP.z * 0.29) * 0.05 * tip;
          transformed.z += cos(uSway * 0.83 + iP.z * 0.33 + iP.x * 0.21) * 0.04 * tip;
        }`,
      );
  };
  canopyMat.customProgramCacheKey = () => 'tree-sway';

  if (trees.length) {
    const trunkGeo = new THREE.CylinderGeometry(0.09, 0.17, 2.5, 5);
    trunkGeo.translate(0, 1.25, 0);
    const trunks = instanced(trunkGeo, trunkMat, trees);
    trunks.castShadow = true;
    addInstances(trunks);
    const canopyGeo = new THREE.IcosahedronGeometry(1.2, 1);
    canopyGeo.translate(0, 3.25, 0);
    const canopies = instanced(canopyGeo, canopyMat, treeCanopies, treeTints);
    canopies.castShadow = true;
    addInstances(canopies, 0.5);
  }

  if (kiosBody.length) {
    const kiosMat = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.94, metalness: 0.02,
    });
    applyFacadeTrims(kiosMat, true);
    const bodyGeo = new THREE.BoxGeometry(1.9, 1.9, 1.25).translate(0, 0.95, 0);
    const awningGeo = new THREE.BoxGeometry(2.05, 0.05, 0.95)
      .rotateX(-0.42).translate(0, 1.98, 0.66);
    const awningTint = new THREE.Color(0x5a4a3a);
    for (const [geo, fixed] of [[bodyGeo, false], [awningGeo, true]] as const) {
      const count = geo.getAttribute('position').count;
      const colors = new Float32Array(count * 3).fill(1);
      if (fixed) for (let i = 0; i < count; i++) awningTint.toArray(colors, i * 3);
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.setAttribute('aFixedTrimTint', new THREE.BufferAttribute(new Float32Array(count).fill(Number(fixed)), 1));
    }
    const kioskGeo = mergeGeometries([bodyGeo, awningGeo])!;
    bodyGeo.dispose();
    awningGeo.dispose();
    const kiosks = instanced(kioskGeo, kiosMat, kiosBody, KIOS_BODIES);
    kiosks.castShadow = kiosks.receiveShadow = true;
    addInstances(kiosks);

    const signMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const signGeo = new THREE.BoxGeometry(1.55, 0.4, 0.07);
    signGeo.translate(0, 2.3, 0.58);
    const signs = instanced(signGeo, signMat, kiosSign, kiosSignTint);
    signs.renderOrder = 1;
    addInstances(signs);

    if (kiosGlow.length) {
      // warm interior glow spilling from the stall front
      const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.05, 0.5), transparent: true, opacity: 0.85 });
      const glowGeo = new THREE.PlaneGeometry(1.5, 0.9);
      glowGeo.translate(0, 1.05, 0.64);
      addInstances(instanced(glowGeo, glowMat, kiosGlow));
    }
  }

  // kios + sign light pools: one merged additive mesh
  if (pools.length) {
    const pos: number[] = [];
    const col: number[] = [];
    for (const p of pools) {
      const seg = 14;
      for (let k = 0; k < seg; k++) {
        const a0 = (k / seg) * Math.PI * 2;
        const a1 = ((k + 1) / seg) * Math.PI * 2;
        pos.push(
          p.x, curbH + 0.02, p.z,
          p.x + Math.cos(a0) * p.r, curbH + 0.02, p.z + Math.sin(a0) * p.r,
          p.x + Math.cos(a1) * p.r, curbH + 0.02, p.z + Math.sin(a1) * p.r,
        );
        for (let q = 0; q < 3; q++) col.push(p.col[0] * Number(q === 0), p.col[1] * Number(q === 0), p.col[2] * Number(q === 0));
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 1, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    mesh.renderOrder = 2;
    if (ctx.spatial !== false) addSpatialMesh(group, mesh);
    else group.add(mesh);
  }

  if (debris.some((d) => d.length)) {
    const bottleGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.17, 6);
    const canGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.115, 7);
    const cardGeo = new THREE.BoxGeometry(0.34, 0.02, 0.27);
    const leaves = [[-0.11, -0.07], [0.04, -0.10], [0.09, 0.08], [-0.04, 0.13]].map(([x, z], i) =>
      new THREE.IcosahedronGeometry(1, 0).scale(0.072, 0.006, 0.026).rotateY(i * 1.93).translate(x, 0, z));
    const leavesGeo = mergeGeometries(leaves)!;
    for (const part of leaves) part.dispose();
    const mats = [
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.1 }),  // bottle: glossy
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0.6 }),  // can
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 }),                     // cardboard
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }),                   // leaf cluster
    ];
    for (let k = 0; k < 4; k++) {
      if (!debris[k].length) continue;
      addInstances(instanced([bottleGeo, canGeo, cardGeo, leavesGeo][k], mats[k], debris[k], debrisTints[k]));
    }
  }

  if (dishes.length) {
    const dishGeo = new THREE.SphereGeometry(0.5, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.42);
    dishGeo.translate(0, 0.28, 0);
    const dishesMesh = instanced(dishGeo, new THREE.MeshStandardMaterial({ color: 0x8a8f94, roughness: 0.6, metalness: 0.3 }), dishes);
    dishesMesh.castShadow = true;
    addInstances(dishesMesh);
  }
  if (bamboos.length) {
    const bambooGeo = new THREE.CylinderGeometry(0.022, 0.03, 3.6, 4);
    bambooGeo.translate(0, 1.8, 0);
    const bambooMesh = instanced(bambooGeo, new THREE.MeshStandardMaterial({ color: 0x9a8a5c, roughness: 0.9 }), bamboos);
    bambooMesh.castShadow = true;
    addInstances(bambooMesh);
  }

  return {
    group,
    update(time: number): void {
      swayUniform.value = time;
    },
  };
}
