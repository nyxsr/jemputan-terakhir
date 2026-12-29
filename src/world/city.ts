import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BuildingData, CityData } from '../types';
import { worldBounds, type WorldBounds } from '../geo';

const ROAD_WIDTH: Record<string, number> = {
  motorway: 10, motorway_link: 6, trunk: 9, trunk_link: 6,
  primary: 8, primary_link: 5.5, secondary: 7.2, secondary_link: 5,
  tertiary: 6.4, tertiary_link: 4.5, unclassified: 5.6,
  residential: 5.6, living_street: 5, service: 3.6,
};

const DASHED = new Set(['primary', 'secondary', 'tertiary']);
const LAMPED = new Set(['primary', 'secondary', 'tertiary', 'residential']);
const COLLIDE_CELL = 16;
const NAME_CELL = 30;

interface RingCollider {
  ring: number[][];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface Lamp {
  x: number;
  z: number;
  on: boolean;
  flicker: boolean;
}

function hash01(n: number): number {
  let h = (n | 0) * 2654435761;
  h ^= h >>> 13;
  h = Math.imul(h, 1274126177) >>> 0;
  return (h % 10000) / 10000;
}

function pointInRing(ring: number[][], x: number, z: number): boolean {
  let inside = false;
  const n = ring.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i][0];
    const zi = ring[i][1];
    const xj = ring[j][0];
    const zj = ring[j][1];
    const intersects = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function closestOnSeg(px: number, pz: number, ax: number, az: number, bx: number, bz: number): [number, number] {
  const abx = bx - ax;
  const abz = bz - az;
  const len2 = abx * abx + abz * abz;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / len2));
  return [ax + abx * t, az + abz * t];
}

export class City {
  readonly bounds: WorldBounds;
  readonly group = new THREE.Group();
  private readonly lamps: Lamp[] = [];
  private readonly lampHash = new Map<string, number[]>();
  private readonly colliders: Map<string, RingCollider[]> = new Map();
  private readonly nameHash = new Map<string, { name: string; x: number; z: number }[]>();
  private readonly dynLights: THREE.PointLight[] = [];
  private lightTimer = 0;
  private flickerPhase = 0;

  constructor(private readonly data: CityData) {
    this.bounds = worldBounds(data.meta);
    this.buildGround();
    this.buildRoads();
    this.buildBuildings();
    this.buildLamps();
    this.buildSky();
    for (let i = 0; i < 4; i++) {
      const l = new THREE.PointLight(0xffd9a0, 0, 34, 1);
      this.group.add(l);
      this.dynLights.push(l);
    }
  }

  private buildGround(): void {
    const g = new THREE.PlaneGeometry(3400, 3400);
    g.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0x14161a }));
    mesh.position.y = 0;
    this.group.add(mesh);
  }

  private buildRoads(): void {
    const pos: number[] = [];
    const col: number[] = [];
    const nor: number[] = [];
    const dashPos: number[] = [];
    const dashCol: number[] = [];
    const nameHash = this.nameHash;

    const addSample = (x: number, z: number, name: string) => {
      if (!name) return;
      const ck = `${Math.floor(x / NAME_CELL)},${Math.floor(z / NAME_CELL)}`;
      const list = nameHash.get(ck);
      const entry = { name, x, z };
      if (list) list.push(entry);
      else nameHash.set(ck, [entry]);
    };

    for (const r of this.data.roads) {
      const w = ROAD_WIDTH[r.k] ?? 5;
      const shade = 0.9 + hash01(r.i) * 0.2;
      const cr = 0.17 * shade;
      const cg = 0.173 * shade;
      const cb = 0.183 * shade;
      const dashColor: [number, number, number] = [0.38, 0.35, 0.18];
      let acc = 0;

      for (let i = 1; i < r.p.length; i++) {
        const [x0, z0] = r.p[i - 1];
        const [x1, z1] = r.p[i];
        const len = Math.hypot(x1 - x0, z1 - z0);
        if (len < 0.05) continue;
        const dx = (x1 - x0) / len;
        const dz = (z1 - z0) / len;
        const nx = -dz * (w / 2);
        const nz = dx * (w / 2);
        // two triangles of the segment ribbon
        pos.push(
          x0 + nx, 0.05, z0 + nz,
          x0 - nx, 0.05, z0 - nz,
          x1 + nx, 0.05, z1 + nz,
          x0 - nx, 0.05, z0 - nz,
          x1 - nx, 0.05, z1 - nz,
          x1 + nx, 0.05, z1 + nz,
        );
        for (let k = 0; k < 6; k++) {
          col.push(cr, cg, cb);
          nor.push(0, 1, 0);
        }

        // sample street names along the polyline
        acc += len;
        if (acc > 12) {
          acc = 0;
          addSample((x0 + x1) / 2, (z0 + z1) / 2, r.n);
        }

        if (DASHED.has(r.k)) {
          for (let d = 0; d + 2.6 < len; d += 8) {
            const t0 = d / len;
            const t1 = (d + 2.6) / len;
            const mx0 = x0 + (x1 - x0) * t0;
            const mz0 = z0 + (z1 - z0) * t0;
            const mx1 = x0 + (x1 - x0) * t1;
            const mz1 = z0 + (z1 - z0) * t1;
            const dw = 0.16;
            const dnx = -dz * dw;
            const dnz = dx * dw;
            dashPos.push(
              mx0 + dnx, 0.07, mz0 + dnz,
              mx0 - dnx, 0.07, mz0 - dnz,
              mx1 + dnx, 0.07, mz1 + dnz,
              mx0 - dnx, 0.07, mz0 - dnz,
              mx1 - dnx, 0.07, mz1 - dnz,
              mx1 + dnx, 0.07, mz1 + dnz,
            );
            for (let k = 0; k < 6; k++) dashCol.push(...dashColor);
          }
        }
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    this.group.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true })));

    if (dashPos.length > 0) {
      const gd = new THREE.BufferGeometry();
      gd.setAttribute('position', new THREE.Float32BufferAttribute(dashPos, 3));
      gd.setAttribute('color', new THREE.Float32BufferAttribute(dashCol, 3));
      gd.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(dashPos.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
      this.group.add(new THREE.Mesh(gd, new THREE.MeshLambertMaterial({ vertexColors: true })));
    }
  }

  private buildBuildings(): void {
    const geos: THREE.BufferGeometry[] = [];
    const color = new THREE.Color();
    for (const b of this.data.buildings) {
      const geo = this.extrudeBuilding(b);
      if (!geo) continue;
      const h01 = hash01(this.buildingSeed(b));
      if (h01 < 0.08) color.setHSL(h01 < 0.04 ? 0.0 : 0.5, 0.35, 0.17);
      else color.setHSL(0.6, 0.18, 0.12 + h01 * 0.07);
      const count = geo.getAttribute('position').count;
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        colors[i * 3] = color.r;
        colors[i * 3 + 1] = color.g;
        colors[i * 3 + 2] = color.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const uv = geo.getAttribute('uv');
      if (uv) geo.deleteAttribute('uv');
      geos.push(geo);
      this.addCollider(b);
    }
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    this.group.add(mesh);
  }

  private buildingSeed(b: BuildingData): number {
    return Math.round((b.p[0][0] * 7 + b.p[0][1] * 13 + b.h * 29) * 100);
  }

  private extrudeBuilding(b: BuildingData): THREE.BufferGeometry | null {
    if (b.p.length < 3) return null;
    const pts = b.p.map(([x, z]) => new THREE.Vector2(x, -z));
    // ensure counter-clockwise winding so extruded walls face outward
    let area = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const c = pts[(i + 1) % pts.length];
      area += a.x * c.y - c.x * a.y;
    }
    if (area < 0) pts.reverse();
    const shape = new THREE.Shape(pts);
    let geo: THREE.ExtrudeGeometry;
    try {
      geo = new THREE.ExtrudeGeometry(shape, { depth: b.h, bevelEnabled: false, steps: 1, curveSegments: 1 });
    } catch {
      return null; // malformed ring — skip rather than break the build
    }
    geo.rotateX(-Math.PI / 2);
    return geo;
  }

  private addCollider(b: BuildingData): void {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [x, z] of b.p) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const col: RingCollider = { ring: b.p, minX, maxX, minZ, maxZ };
    for (let cx = Math.floor(minX / COLLIDE_CELL); cx <= Math.floor(maxX / COLLIDE_CELL); cx++) {
      for (let cz = Math.floor(minZ / COLLIDE_CELL); cz <= Math.floor(maxZ / COLLIDE_CELL); cz++) {
        const k = `${cx},${cz}`;
        const list = this.colliders.get(k);
        if (list) list.push(col);
        else this.colliders.set(k, [col]);
      }
    }
  }

  private buildLamps(): void {
    const poleGeos: THREE.BufferGeometry[] = [];
    const headGeos: THREE.BufferGeometry[] = [];
    const poolGeos: THREE.BufferGeometry[] = [];

    for (const r of this.data.roads) {
      if (!LAMPED.has(r.k)) continue;
      const w = ROAD_WIDTH[r.k] ?? 5.5;
      let acc = hash01(r.i) * 30;
      let side = hash01(r.i * 7) < 0.5 ? 1 : -1;
      for (let i = 1; i < r.p.length; i++) {
        const [x0, z0] = r.p[i - 1];
        const [x1, z1] = r.p[i];
        const len = Math.hypot(x1 - x0, z1 - z0);
        if (len < 0.05) continue;
        const dx = (x1 - x0) / len;
        const dz = (z1 - z0) / len;
        acc += len;
        while (acc >= 38) {
          acc -= 38;
          const t = Math.min(1, Math.max(0, 1 - acc / len));
          const lx = x0 + (x1 - x0) * t;
          const lz = z0 + (z1 - z0) * t;
          side = -side;
          const ox = -dz * (w / 2 + 1.1) * side;
          const oz = dx * (w / 2 + 1.1) * side;
          const px = lx + ox;
          const pz = lz + oz;
          const on = hash01(r.i * 131 + i * 17 + Math.round(acc)) < 0.3;
          const flicker = on && hash01(r.i * 977 + Math.round(lx)) < 0.045;
          const idx = this.lamps.length;
          this.lamps.push({ x: px, z: pz, on, flicker });
          const ck = `${Math.floor(px / 40)},${Math.floor(pz / 40)}`;
          const list = this.lampHash.get(ck);
          if (list) list.push(idx);
          else this.lampHash.set(ck, [idx]);

          const pole = new THREE.BoxGeometry(0.14, 5.4, 0.14);
          pole.translate(px, 2.7, pz);
          poleGeos.push(pole.toNonIndexed());
          const hx = px - Math.sign(ox) * 0.75;
          const hz = pz - Math.sign(oz) * 0.75;
          if (on) {
            const head = new THREE.BoxGeometry(0.55, 0.14, 0.28);
            head.translate(hx, 5.32, hz);
            headGeos.push(head.toNonIndexed());
            const pool = new THREE.CircleGeometry(5.2, 14);
            pool.rotateX(-Math.PI / 2);
            pool.translate(hx, 0.08, hz);
            poolGeos.push(pool.toNonIndexed());
          } else {
            const head = new THREE.BoxGeometry(0.55, 0.14, 0.28);
            head.translate(hx, 5.32, hz);
            poleGeos.push(head.toNonIndexed());
          }
        }
      }
    }

    if (poleGeos.length) {
      const merged = mergeGeometries(poleGeos, false);
      poleGeos.forEach((g) => g.dispose());
      if (merged) this.group.add(new THREE.Mesh(merged, new THREE.MeshLambertMaterial({ color: 0x14161a })));
    }
    if (headGeos.length) {
      const merged = mergeGeometries(headGeos, false);
      headGeos.forEach((g) => g.dispose());
      if (merged) this.group.add(new THREE.Mesh(merged, new THREE.MeshBasicMaterial({ color: 0xffd9a0 })));
    }
    if (poolGeos.length) {
      const merged = mergeGeometries(poolGeos, false);
      poolGeos.forEach((g) => g.dispose());
      if (merged) {
        this.group.add(new THREE.Mesh(
          merged,
          new THREE.MeshBasicMaterial({
            color: 0x9c7f46, transparent: true, opacity: 0.17,
            blending: THREE.AdditiveBlending, depthWrite: false,
          }),
        ));
      }
    }
  }

  private buildSky(): void {
    const starCount = 700;
    const pos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const az = Math.random() * Math.PI * 2;
      const el = Math.random() * Math.PI * 0.48;
      const r = 1300;
      pos[i * 3] = Math.cos(az) * Math.cos(el) * r;
      pos[i * 3 + 1] = Math.sin(el) * r + 40;
      pos[i * 3 + 2] = Math.sin(az) * Math.cos(el) * r;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const stars = new THREE.Points(g, new THREE.PointsMaterial({
      color: 0x9fb4d8, size: 1.8, sizeAttenuation: false, transparent: true, opacity: 0.65, fog: false,
    }));
    this.group.add(stars);

    const moon = new THREE.Mesh(
      new THREE.CircleGeometry(26, 24),
      new THREE.MeshBasicMaterial({ color: 0xdfe6ee, fog: false }),
    );
    moon.position.set(-360, 430, -980);
    moon.lookAt(0, 0, 0);
    this.group.add(moon);
  }

  /** Collision against building footprints; returns the push vector to apply. */
  collide(x: number, z: number, r: number): { px: number; pz: number } | null {
    const cx = Math.floor(x / COLLIDE_CELL);
    const cz = Math.floor(z / COLLIDE_CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = this.colliders.get(`${cx + dx},${cz + dz}`);
        if (!list) continue;
        for (const c of list) {
          if (x < c.minX - r || x > c.maxX + r || z < c.minZ - r || z > c.maxZ + r) continue;
          const inside = pointInRing(c.ring, x, z);
          let bestD = Infinity;
          let bx = 0;
          let bz = 0;
          const n = c.ring.length;
          for (let i = 0, j = n - 1; i < n; j = i++) {
            const [qx, qz] = closestOnSeg(x, z, c.ring[j][0], c.ring[j][1], c.ring[i][0], c.ring[i][1]);
            const d = Math.hypot(x - qx, z - qz);
            if (d < bestD) {
              bestD = d;
              bx = qx;
              bz = qz;
            }
          }
          if (inside) {
            const d = Math.max(bestD, 1e-4);
            const ux = (bx - x) / d;
            const uz = (bz - z) / d;
            return { px: bx + ux * r - x, pz: bz + uz * r - z };
          }
          if (bestD < r) {
            const ux = (x - bx) / Math.max(bestD, 1e-4);
            const uz = (z - bz) / Math.max(bestD, 1e-4);
            return { px: bx + ux * r - x, pz: bz + uz * r - z };
          }
        }
      }
    }
    return null;
  }

  roadNameAt(x: number, z: number, maxDist = 22): string {
    const cx = Math.floor(x / NAME_CELL);
    const cz = Math.floor(z / NAME_CELL);
    let best = '';
    let bestD = maxDist * maxDist;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = this.nameHash.get(`${cx + dx},${cz + dz}`);
        if (!list) continue;
        for (const s of list) {
          const d = (s.x - x) * (s.x - x) + (s.z - z) * (s.z - z);
          if (d < bestD) {
            bestD = d;
            best = s.name;
          }
        }
      }
    }
    return best;
  }

  /** Assign the pooled point lights to the nearest working street lamps. */
  update(dt: number, px: number, pz: number): void {
    this.lightTimer -= dt;
    this.flickerPhase += dt * 30;
    if (this.lightTimer > 0) return;
    this.lightTimer = 0.4;

    const cx = Math.floor(px / 40);
    const cz = Math.floor(pz / 40);
    const near: { l: Lamp; d: number }[] = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = this.lampHash.get(`${cx + dx},${cz + dz}`);
        if (!list) continue;
        for (const idx of list) {
          const l = this.lamps[idx];
          if (!l.on) continue;
          near.push({ l, d: (l.x - px) * (l.x - px) + (l.z - pz) * (l.z - pz) });
        }
      }
    }
    near.sort((a, b) => a.d - b.d);
    for (let i = 0; i < this.dynLights.length; i++) {
      const light = this.dynLights[i];
      const sel = near[i];
      if (!sel) {
        light.intensity = 0;
        continue;
      }
      light.position.set(sel.l.x, 5.2, sel.l.z);
      let intensity = 4.5;
      if (sel.l.flicker) {
        const f = Math.sin(this.flickerPhase * (0.7 + (sel.l.x % 1))) * Math.sin(this.flickerPhase * 2.3);
        intensity = f > -0.2 ? 4.5 : 0.15;
      }
      light.intensity = intensity;
    }
  }
}
