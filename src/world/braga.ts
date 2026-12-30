import * as THREE from 'three';
import type { RoadData } from '../types';

export const BRAGA_PENDEK_WAY = 359307915;

interface FacadeStyle {
  wall: number;
  trim: number;
  shop: number;
  height?: number;
  landmark?: 'merdeka' | 'museum' | 'majestic' | 'devries';
}

const SHOPFRONTS: FacadeStyle[] = [
  { wall: 0xb6a78c, trim: 0xd4c4a7, shop: 0x354f46 },
  { wall: 0x9caaa1, trim: 0xd0cfb3, shop: 0x333e48 },
  { wall: 0xb8947b, trim: 0xcfbba0, shop: 0x5a3535 },
  { wall: 0xa5917c, trim: 0xc7ba9f, shop: 0x554631 },
  { wall: 0xb3ada0, trim: 0xd3c8b5, shop: 0x303735 },
];

// First footprint vertex in the bundled Bandung OSM snapshot. If a footprint
// moves in a later snapshot, an unmatched landmark keeps the city's normal mesh.
const LANDMARKS = new Map<string, FacadeStyle>([
  ['-149.92,1531.43', { landmark: 'merdeka', height: 10.8, wall: 0xdedbd0, trim: 0xf0e9d8, shop: 0x3e505b }],
  ['-109.38,1554.64', { landmark: 'museum', height: 9.4, wall: 0xd2cec0, trim: 0xeee4ce, shop: 0x394a4f }],
  ['-105.9,1539.36', { landmark: 'majestic', height: 8.2, wall: 0xddd7c4, trim: 0xf0e7ce, shop: 0x373433 }],
  ['-112.32,1631.17', { landmark: 'devries', height: 7.4, wall: 0xd2bda0, trim: 0xefe0c4, shop: 0x3b4743 }],
]);

interface Edge {
  x: number;
  z: number;
  dx: number;
  dz: number;
  length: number;
}

function edgesOf(ring: number[][]): Edge[] {
  return ring.flatMap(([x, z], i) => {
    const [nextX, nextZ] = ring[(i + 1) % ring.length];
    const length = Math.hypot(nextX - x, nextZ - z);
    return length < 0.05 ? [] : [{ x, z, dx: (nextX - x) / length, dz: (nextZ - z) / length, length }];
  });
}

function facesRoad(edge: Edge, road: RoadData): boolean {
  if (edge.length < 2.8) return false;
  const mx = edge.x + edge.dx * edge.length / 2;
  const mz = edge.z + edge.dz * edge.length / 2;
  for (let i = 1; i < road.p.length; i++) {
    const [x, z] = road.p[i - 1];
    const [nextX, nextZ] = road.p[i];
    const dx = nextX - x, dz = nextZ - z;
    const t = ((mx - x) * dx + (mz - z) * dz) / (dx * dx + dz * dz);
    if (t < 0 || t > 1) continue;
    const acrossX = x + dx * t - mx;
    const acrossZ = z + dz * t - mz;
    const distance = Math.hypot(acrossX, acrossZ);
    if (distance <= 19 && acrossX * edge.dz - acrossZ * edge.dx > distance * 0.78) return true;
  }
  return false;
}

function landmarkFront(edge: Edge, landmark: NonNullable<FacadeStyle['landmark']>, road: RoadData): boolean {
  if (edge.length < 3) return false;
  if (landmark === 'devries') return edge.dx > 0.85 || edge.dz > 0.85;
  if (landmark === 'majestic') return edge.dz > 0.85;
  return edge.dx < -0.85 || facesRoad(edge, road);
}

export interface BragaBuilding {
  height: number;
  wall: number;
  edges: Edge[];
  fronts: Edge[];
  style: FacadeStyle;
  storefront: number;
}

export function bragaBuilding(road: RoadData, ring: number[][], first: number[], height: number): BragaBuilding | undefined {
  if (!ring.some(([x, z]) => x >= -165 && x <= 0 && z >= 1429 && z <= 1669)) return;
  const edges = edgesOf(ring);
  const landmarkStyle = LANDMARKS.get(first.join(','));
  const fronts = edges.filter((edge) => landmarkStyle?.landmark
    ? landmarkFront(edge, landmarkStyle.landmark, road)
    : facesRoad(edge, road));
  if (!fronts.length) return;
  const palette = Math.abs(Math.round(first[0] * 11 + first[1] * 7)) % SHOPFRONTS.length;
  const style = landmarkStyle ?? SHOPFRONTS[palette];
  return {
    height: style.height ?? THREE.MathUtils.clamp(height, 4.8, 10.5),
    wall: style.wall, edges, fronts, style, storefront: palette,
  };
}

type AddPart = (geometry: THREE.BufferGeometry, color: number) => void;
export type BragaSign = { label: string; width: number; height: number; x: number; y: number; z: number; yaw: number };

/** Flat-shaded architectural pieces are batched into the existing city cell. */
export function detailBragaBuilding(building: BragaBuilding, add: AddPart, signs: BragaSign[]): void {
  const { fronts, height, style } = building;
  const main = fronts.reduce((a, b) => a.length >= b.length ? a : b);
  for (const edge of building.edges) {
    if (edge.length < 1.2) continue;
    const { x, z, dx, dz, length } = edge;
    const yaw = Math.atan2(-dz, dx);
    const box = (along: number, y: number, out: number, w: number, h: number, depth: number, color: number): void => {
      const shape = new THREE.BoxGeometry(w, h, depth);
      shape.rotateY(yaw);
      shape.translate(x + dx * along + dz * out, y, z + dz * along - dx * out);
      add(shape, color);
    };
    const sign = (label: string, y: number, width: number, signHeight: number, outset = 0.23): void => {
      signs.push({
        label, width, height: signHeight, y,
        x: x + dx * length / 2 + dz * outset,
        z: z + dz * length / 2 - dx * outset,
        yaw: yaw + Math.PI,
      });
    };

    const mid = length / 2;
    const rail = (y: number, h: number, depth: number, color = style.trim): void => {
      box(mid, y, 0, length, h, depth, color);
    };
    rail(0.39, 0.78, 0.18, 0x68685e);
    rail(height - 0.32, 0.22, 0.34);
    rail(height - 0.61, 0.10, 0.24);
    if (!fronts.includes(edge)) {
      if (length > 3) rail(3.45, 0.18, 0.23);
      continue;
    }

    if (style.landmark === 'majestic') {
      rail(3.48, 0.55, 0.66);
      rail(6.7, 0.16, 0.27);
      rail(7.03, 0.13, 0.27);
      rail(7.33, 0.12, 0.27);
      for (const offset of [-0.34, -0.16, 0.16, 0.34]) {
        box(mid + length * offset, 1.84, 0.12, 0.47, 3.35, 0.45, 0x675c4e);
        box(mid + length * offset, 3.1, 0.19, 0.68, 0.48, 0.50, 0x99917c);
      }
      box(mid, 1.43, 0.045, length * 0.27, 2.6, 0.12, 0x2a2420);
      box(mid, 3.54, 0.30, 1.5, 0.62, 0.5, 0x8c7865);
      for (const offset of [-0.43, 0.43]) box(mid + offset, 3.65, 0.59, 0.24, 0.22, 0.20, 0x554637);
      const roof = new THREE.CylinderGeometry(2.6, 2.6, 16, 3, 1);
      roof.rotateZ(Math.PI / 2);
      roof.rotateY(Math.PI / 2);
      roof.scale(1.9, 0.64, 1);
      roof.rotateY(yaw);
      roof.translate(x + mid * dx - 12 * dz, height + 0.22, z + mid * dz + 12 * dx);
      add(roof, 0x675145);
      sign('DE MAJESTIC', 4.7, length * 0.7, 0.85);
      continue;
    }

    const isHeritage = style.landmark !== undefined;
    const bays = Math.max(1, Math.round(length / (isHeritage ? 3.25 : 3.6)));
    const bay = length / bays;
    rail(3.45, 0.28, 0.33);
    for (let i = 0; i < bays; i++) {
      const u = bay * (i + 0.5);
      // Deep-looking glazing and mullions sit inside the rhythm of the pilasters.
      box(u, 1.83, 0.025, bay * 0.69, 2.55, 0.10, style.shop);
      box(u, 1.9, 0.09, bay * 0.57, 1.95, 0.10, i % 3 === 0 ? 0x74604b : 0x303b3d);
      box(u, 1.9, 0.16, 0.09, 1.95, 0.12, style.trim);
      box(u, 2.55, 0.16, bay * 0.57, 0.07, 0.12, style.trim);
      box(bay * i + 0.09, 1.92, 0.15, 0.23, 3.46, 0.37, style.trim);
      if (!isHeritage && height > 6) box(u, 3.77, 0.11, bay * 0.74, 0.41, 0.24, style.shop);
      const rows = height > 9.7 ? 2 : height > 5.65 ? 1 : 0;
      for (let row = 0; row < rows; row++) {
        const y = rows === 1 ? (3.3 + height) * 0.5 : 5.2 + row * 2.48;
        const opening = Math.min(2.0, height - 3.95);
        box(u, y, 0.04, bay * 0.56, opening, 0.18, style.trim);
        box(u, y, 0.105, bay * 0.46, opening - 0.18, 0.14, 0x29383d);
        box(u, y - opening / 2, 0.16, bay * 0.59, 0.13, 0.30, style.trim);
        box(u, y, 0.20, 0.06, opening - 0.18, 0.09, style.trim);
      }
    }

    if (!isHeritage && edge === main) {
      const label = ['KEDAI KOPI', '', 'TOKO BUKU', '', 'TOKO KUE'][building.storefront];
      if (label && length >= 5.5) {
        box(mid, 3.09, 0.34, Math.min(5.3, length * 0.84), 0.20, 0.79, style.shop);
        sign(label, 3.52, Math.min(4, length * 0.62), 0.39);
      }
    }
    if (style.landmark === 'devries') {
      rail(6.88, 0.42, 0.51);
      for (let i = 1; i < bays; i++) box(i * bay, 2.12, 0.35, 0.34, 3.77, 0.49, style.trim);
      if (edge === main) {
        // The tower marks the east end of the north-facing colonnade.
        const tower = Math.max(length - 4.65, mid);
        const towerWidth = 4.65;
        box(tower, height + 1.45, -2.3, towerWidth, 3.15, 4.85, style.wall);
        box(tower, height + 2.95, -2.3, towerWidth + 0.45, 0.30, 5.25, style.trim);
        box(tower, height + 1.4, 0.14, 1.18, 1.35, 0.10, 0x354041);
        const roof = new THREE.CylinderGeometry(0.25, 1, 2.25, 4, 1);
        roof.rotateY(Math.PI / 4);
        roof.scale(3.6, 1, 3.72);
        roof.rotateY(yaw);
        roof.translate(x + tower * dx - 2.3 * dz, height + 4.15, z + tower * dz + 2.3 * dx);
        add(roof, 0x633e33);
        sign('DE VRIES', 3.85, 5.3, 0.58);
      }
    } else if (edge === main && isHeritage) {
      rail(height - 1.05, 0.17, 0.28);
      if (style.landmark === 'merdeka') {
        box(mid, 3.55, 0.33, Math.min(13.5, length * 0.55), 0.35, 1.14, style.trim);
        sign('GEDUNG MERDEKA', 8.8, Math.min(10, length * 0.6), 0.79);
      } else {
        sign('MUSEUM KONFERENSI ASIA AFRIKA', 7.73, Math.min(10, length * 0.77), 0.55);
      }
    }
  }
}

const STREET_FURNITURE = [
  { distance: 22, side: 1, bench: false },
  { distance: 43, side: -1, bench: true },
  { distance: 71, side: 1, bench: false },
  { distance: 94, side: -1, bench: true },
  { distance: 115, side: 1, bench: false },
  { distance: 137, side: -1, bench: true },
  { distance: 164, side: 1, bench: false },
];

export function furnishBraga(
  road: RoadData, halfWidth: number, curbHeight: number,
  place: (x: number, z: number, ring: number[][]) => boolean, add: AddPart,
): void {
  let start = 0;
  for (let i = 1; i < road.p.length; i++) {
    const [x0, z0] = road.p[i - 1];
    const [x1, z1] = road.p[i];
    const length = Math.hypot(x1 - x0, z1 - z0);
    if (length < 0.05) continue;
    const dx = (x1 - x0) / length;
    const dz = (z1 - z0) / length;
    const yaw = Math.atan2(-dz, dx);
    for (const { distance, side, bench } of STREET_FURNITURE) {
      const along = distance - start;
      if (along < 0 || along >= length) continue;
      const edge = halfWidth + 1.55;
      const x = x0 + dx * along + dz * edge * side;
      const z = z0 + dz * along - dx * edge * side;
      const width = bench ? 1.95 : 0.92;
      const depth = bench ? 0.45 : 0.73;
      const ring = [[-width, -depth], [width, -depth], [width, depth], [-width, depth]]
        .map(([u, v]) => [x + (dx * u + dz * v) / 2, z + (dz * u - dx * v) / 2]);
      if (!place(x, z, ring)) continue;
      const box = (u: number, y: number, v: number, w: number, h: number, d: number, color: number): void => {
        const geo = new THREE.BoxGeometry(w, h, d);
        geo.rotateY(yaw).translate(x + dx * u + dz * v, curbHeight + y, z + dz * u - dx * v);
        add(geo, color);
      };
      if (bench) {
        for (const u of [-0.67, 0.67]) box(u, 0.21, 0, 0.11, 0.42, 0.41, 0x383a38);
        box(0, 0.46, 0, width, 0.08, depth, 0x765b3e);
        box(0, 0.73, 0.19 * side, width, 0.23, 0.07, 0x9a704a);
      } else {
        box(0, 0.22, 0, width - 0.11, 0.44, depth - 0.11, 0x60564b);
        box(0, 0.43, 0, width, 0.10, depth, 0x897b69);
        const leaves = new THREE.DodecahedronGeometry(0.34);
        leaves.scale(1.14, 0.66, 0.92).translate(x, curbHeight + 0.58, z);
        add(leaves, 0x46603b);
      }
    }
    start += length;
  }
}

/** Staggered and worn andesite blocks. A four-metre tile follows the road UVs. */
export function makeBragaPaving(): THREE.DataTexture {
  const size = 128;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const row = Math.floor(y / 8);
    for (let x = 0; x < size; x++) {
      const shifted = (x + (row % 2) * 8) % size;
      const block = Math.floor(shifted / 16);
      const mortar = shifted % 16 === 0 || y % 8 === 0;
      const grain = ((x * 43 ^ y * 79 ^ x * y * 3) % 13) - 6;
      const tone = (mortar ? 102 : 153 + (block * 19 + row * 29) % 32) + grain;
      const i = (y * size + x) * 4;
      pixels[i] = tone;
      pixels[i + 1] = tone - 3;
      pixels[i + 2] = tone - 8;
      pixels[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

export function makeBragaSigns(signs: BragaSign[]): THREE.Mesh | undefined {
  if (!signs.length || typeof document === 'undefined') return;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = signs.length * 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const vertices: number[] = [];
  const uv: number[] = [];
  for (const [i, sign] of signs.entries()) {
    const y = i * 64;
    ctx.fillStyle = '#36382f';
    ctx.fillRect(2, y + 3, 508, 58);
    ctx.strokeStyle = '#a28d62';
    ctx.strokeRect(8, y + 8, 496, 48);
    ctx.font = 'bold 39px Georgia, serif';
    ctx.fillStyle = '#e7d7ac';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(sign.label, 256, y + 33, 474);

    const dx = Math.cos(sign.yaw) * sign.width / 2;
    const dz = -Math.sin(sign.yaw) * sign.width / 2;
    const bottom = sign.y - sign.height / 2;
    const top = sign.y + sign.height / 2;
    const left = [sign.x - dx, bottom, sign.z - dz];
    const right = [sign.x + dx, bottom, sign.z + dz];
    const upperLeft = [left[0], top, left[2]];
    const upperRight = [right[0], top, right[2]];
    vertices.push(...left, ...right, ...upperRight, ...left, ...upperRight, ...upperLeft);
    const v0 = 1 - (i + 1) / signs.length;
    const v1 = 1 - i / signs.length;
    uv.push(0, v0, 1, v0, 1, v1, 0, v0, 1, v1, 0, v1);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map, alphaTest: 0.5, color: 0xaca894 }));
}
