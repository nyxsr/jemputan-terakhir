import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const TAU = Math.PI * 2;
const BAKE_SIZE = 128;
const bakedNormals = new Map<Surface, THREE.DataTexture>();

type Surface = 'skin' | 'blank' | 'fabric' | 'hair' | 'helmet';

function relief(surface: Surface, u: number, v: number): number {
  const x = u * TAU;
  const y = v * TAU;
  switch (surface) {
    case 'skin':
    case 'blank': {
      const pores = Math.sin(57 * x + Math.sin(13 * y)) * Math.sin(45 * y - Math.cos(17 * x));
      return pores * (surface === 'blank' ? 0.000035 : 0.00011);
    }
    case 'fabric': {
      const weave = Math.sin(x * 54) * Math.sin(y * 52) * 0.00015;
      const folds = Math.sin(9 * y + 3 * Math.sin(x * 2)) * Math.sin(y * 0.5) ** 2;
      return weave + folds * 0.0018;
    }
    case 'hair':
      return Math.sin(54 * x + 4 * Math.sin(y * 2)) * Math.sin(y * 0.5) * 0.0005;
    case 'helmet':
      return Math.sin(x * 37 + y * 6) * Math.sin(y * 19) * 0.00005;
  }
}

/** Bake the differential of the dense sculpt's displacement field into tangent space. */
export function sculptNormal(surface: Surface): THREE.DataTexture {
  const cached = bakedNormals.get(surface);
  if (cached) return cached;

  const data = new Uint8Array(BAKE_SIZE * BAKE_SIZE * 4);
  const normal = new THREE.Vector3();
  const step = 1 / (BAKE_SIZE * 8);
  for (let row = 0; row < BAKE_SIZE; row++) {
    for (let col = 0; col < BAKE_SIZE; col++) {
      const u = (col + 0.5) / BAKE_SIZE;
      const v = (row + 0.5) / BAKE_SIZE;
      const du = relief(surface, u + step, v) - relief(surface, u - step, v);
      const dv = relief(surface, u, v + step) - relief(surface, u, v - step);
      normal.set(-du, -dv, step).normalize();
      const i = (row * BAKE_SIZE + col) * 4;
      data[i] = Math.round((normal.x * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((normal.y * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((normal.z * 0.5 + 0.5) * 255);
      data[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, BAKE_SIZE, BAKE_SIZE);
  texture.name = `Passenger ${surface} sculpt bake`;
  texture.generateMipmaps = true;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.wrapS = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  bakedNormals.set(surface, texture);
  return texture;
}

function lobe(x: number, y: number, cx: number, cy: number, wx: number, wy: number): number {
  return Math.exp(-(((x - cx) / wx) ** 2 + ((y - cy) / wy) ** 2));
}

function jawWidth(y: number): number {
  return 1 - 0.24 * THREE.MathUtils.smoothstep(-y, 0.18, 0.85);
}

function faceRelief(x: number, y: number, z: number, blank: boolean): number {
  const ax = Math.abs(x);
  const cheeks = lobe(ax, y, 0.55, -0.12, 0.24, 0.25) * 0.009;
  const eyes = lobe(ax, y, 0.42, 0.11, 0.25, 0.16) * -0.010;
  const bridge = lobe(x, y, 0, 0.04, 0.16, 0.45) * 0.012;
  const nose = lobe(x, y, 0, -0.19, 0.22, 0.18) * 0.022;
  const lips = lobe(x, y, 0, -0.43, 0.42, 0.16) * 0.008;
  const chin = lobe(x, y, 0, -0.76, 0.48, 0.26) * 0.010;
  const shape = blank ? cheeks * 0.25 + chin * 0.5 : cheeks + eyes + bridge + nose + lips + chin;
  return shape * THREE.MathUtils.smoothstep(-z, 0.1, 0.75);
}

/** Face surface in the head's local space, for seating the eyes and lips in the sculpt. */
export function faceDepth(x: number, y: number, width: number, blank = false): number {
  const sy = y / 0.132;
  const sx = x / (width * jawWidth(sy));
  const sz = -Math.sqrt(Math.max(0, 1 - sx ** 2 - sy ** 2));
  return sz * 0.104 - faceRelief(sx, sy, sz, blank);
}

export function headSculpt(blank: boolean, width: number, segments = 32, dense = false): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(1, segments, Math.round(segments * 0.75));
  const positions = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);
    const jaw = jawWidth(y);
    const contour = faceRelief(x, y, z, blank);
    const detail = dense ? relief(blank ? 'blank' : 'skin', uv.getX(i), uv.getY(i)) : 0;
    positions.setXYZ(i, x * (jaw * width + detail), y * (0.132 + detail), z * (0.104 + detail) - contour);
  }
  geometry.computeVertexNormals();
  return geometry;
}

export function jacketSculpt(): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(1, 28, 18);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const ring = Math.hypot(x, z);
    const chest = lobe(0, y, 0, 0.47, 1, 0.47);
    const fold = Math.sin(y * 20 + x * 5) * Math.abs(x) * 0.0035;
    const shoulder = 1 + chest * 0.19;
    const width = 0.189 * shoulder + fold;
    const depth = 0.134 + chest * 0.008 + fold;
    const profile = Math.pow(Math.max(ring, 0.00001), -0.3);
    position.setXYZ(i, x * width * profile, y * 0.265, z * depth * profile);
  }
  geometry.computeVertexNormals();
  return geometry;
}

export function hairSculpt(width: number, part: number): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(1, 28, 12, 0, TAU, 0, Math.PI * 0.65);
  const uv = geometry.getAttribute('uv');
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const phi = uv.getX(i) * TAU;
    const front = Math.max(0, -Math.sin(phi));
    const back = Math.max(0, Math.sin(phi));
    const edge = 1.48 - front * (0.43 - Math.cos(phi) * part) + back * 0.65;
    const theta = (1 - uv.getY(i)) * edge;
    const profile = Math.sin(theta);
    position.setXYZ(i,
      -Math.cos(phi) * profile * (width + 0.007),
      Math.cos(theta) * 0.141 + 0.008,
      Math.sin(phi) * profile * 0.110);
  }
  geometry.computeVertexNormals();
  return geometry;
}

export function oval(x: number, y: number, z: number, segments = 12): THREE.BufferGeometry {
  return new THREE.SphereGeometry(1, segments, Math.max(6, segments >> 1)).scale(x, y, z);
}

export function joinParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  return merged;
}
