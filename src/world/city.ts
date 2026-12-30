import { applyFacadeTrims, StreetLightBake } from '../render/cityLighting';
import { CityOcclusion } from './occlusion';
import { addSpatialMesh, renderCell } from './spatial';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BuildingData, CityData, RoadData } from '../types';
import { applyDetailLayer, makeAsphalt, makeConcrete, makeDetailTexture, makeFacadeNormal, makeRoofTiles } from '../render/textures';
import { applyRoadDisplacement, type RoadDisplacement } from '../render/displace';
import { buildProps, type PropsContext } from './props';
import { buildSimReady, type SimReadyWorld } from './simready';
import { worldBounds, type WorldBounds } from '../geo';
import { BRAGA_PENDEK_WAY, bragaBuilding, detailBragaBuilding, furnishBraga, makeBragaPaving, makeBragaSigns, type BragaSign } from './braga';

const ROAD_WIDTH: Record<string, number> = {
  motorway: 10, motorway_link: 6, trunk: 9, trunk_link: 6,
  primary: 8, primary_link: 5.5, secondary: 7.2, secondary_link: 5,
  tertiary: 6.4, tertiary_link: 4.5, unclassified: 5.6,
  residential: 5.6, living_street: 5, service: 3.6,
};

/** Half road width in meters for a highway kind (used by puddle placement). */
export function roadHalfWidth(kind: string): number {
  return (ROAD_WIDTH[kind] ?? 5) / 2;
}

const DASHED = new Set(['primary', 'secondary', 'tertiary']);
const EDGE_LINES = new Set(['primary', 'secondary', 'tertiary', 'residential']);
const LAMPED = new Set(['primary', 'secondary', 'tertiary', 'residential']);
const COLLIDE_CELL = 16;
const NAME_CELL = 30;
export const CURB_H = 0.12;      // sidewalk slab height above the asphalt
export const SIDEWALK_W = 2.2;   // sidewalk width per side

// --- facade detail (windows / roofline / shopfronts) ---
const FLOOR_H = 3.2;            // facade texture: one floor row per cell
const COL_W = 3.0;              // one window column per cell
const TILE_W = COL_W * 4;       // facade texture tile = 4 columns × 4 floors
const TILE_H = FLOOR_H * 4;
const WIN_CY = 1.4;             // lit-window center height inside its floor row (m)
const WIN_HW = 0.56;
const WIN_HH = 0.6;
const PARAPET_H = 0.45;
const MAX_LIT_WINDOWS = 60;     // per building
const ROAD_CELL = 24;

const FACADE_PALETTE = [0x8a8274, 0x877d62, 0x939186, 0x7e8794, 0x79847a, 0x8d7a6c, 0x8a7f6a, 0x948a78];
// mostly warm home light; cool TV-blue / pale green as rare accents
const WIN_COLORS = [0xffdcae, 0xffd2a0, 0xffe8c8, 0xf2c194, 0xffdcae, 0xffd2a0, 0xbcd2ea, 0xcfe3d4];
const AWNING_COLORS = [0x8a3a34, 0x3a6a4e, 0x8a7a3a, 0x3e4a5e, 0x6a6a62];
const SIGN_COLORS = [0xff6a55, 0x58d8a8, 0x64c0ff, 0xffcf6a, 0xe8e8f0];

interface RingCollider {
  ring: number[][];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface Lamp {
  x: number;
  z: number;
  on: boolean;
  flicker: boolean;
}

interface ShopPractical {
  position: THREE.Vector3;
  color: THREE.Color;
  flicker: boolean;
}

interface GeoBucket { pos: number[]; nor: number[]; col: number[] }
interface WallBucket extends GeoBucket { uv: number[]; idx: number[] }
interface BasicBucket { pos: number[]; col: number[]; rnd?: number[] }
interface SidewalkStrip {
  x: number;
  z: number;
  dx: number;
  dz: number;
  length: number;
  halfWidth: number;
}

type RoadSeg = [number, number, number, number, number, number]; // x0,z0,x1,z1,halfWidth,roadId

/** Feature switches wired to URL params (bisect pattern) from main.ts. */
export interface CityOptions {
  sidewalks?: boolean;    // default true — raised, rideable sidewalk slabs
  props?: boolean;        // default true — instanced trees / litter / kios / roof extras
  displacement?: boolean; // default true — vertex-shader road bumps + breathing boost
  emissiveFx?: boolean;   // default true — flickering windows/signs, lit kios signs
  simready?: boolean;     // default true — NVIDIA SimReady props (kerucut, kardus, motor parkir, floodlight)
  spatial?: boolean;
  occlusion?: boolean;
  braga?: boolean;
  nodyn?: boolean;        // default false — &nodyn: matikan fisika massa prop simready
  onSimKnock?: (intensity01: number) => void; // prop simready ketabrak (audio)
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

function segmentDistanceSq(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSq = dx * dx + dz * dz;
  const along = lengthSq === 0 ? 0 : THREE.MathUtils.clamp(((px - ax) * dx + (pz - az) * dz) / lengthSq, 0, 1);
  return (px - (ax + dx * along)) ** 2 + (pz - (az + dz * along)) ** 2;
}

function srgb(hex: number, shade = 1): THREE.Color {
  return new THREE.Color(hex).convertSRGBToLinear().multiplyScalar(shade);
}

function pushTri(s: GeoBucket, a: number[], b: number[], c: number[], nx: number, ny: number, nz: number, col: THREE.Color): void {
  s.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  for (let i = 0; i < 3; i++) {
    s.nor.push(nx, ny, nz);
    s.col.push(col.r, col.g, col.b);
  }
}

/** Vertical quad with verts [start-bottom, end-bottom, end-top, start-top]; normal faces sideways. */
function pushQuadSide(s: GeoBucket, v: number[][], nx: number, ny: number, nz: number, col: THREE.Color): void {
  pushTri(s, v[0], v[2], v[1], nx, ny, nz, col);
  pushTri(s, v[0], v[3], v[2], nx, ny, nz, col);
}

/** Horizontal quad facing up, verts ordered around the perimeter. */
function pushQuadUp(s: GeoBucket, v: number[][], col: THREE.Color): void {
  pushTri(s, v[0], v[1], v[2], 0, 1, 0, col);
  pushTri(s, v[0], v[2], v[3], 0, 1, 0, col);
}

/** Flat unlit quad (light pools), verts around the perimeter. */
function pushQuadFlat(b: BasicBucket, v: number[][], col: THREE.Color): void {
  b.pos.push(...v[0], ...v[1], ...v[2], ...v[0], ...v[2], ...v[3]);
  for (let i = 0; i < 6; i++) b.col.push(col.r, col.g, col.b);
}

function pushGeom(s: GeoBucket, g: THREE.BufferGeometry, col: THREE.Color): void {
  const ng = g.index ? g.toNonIndexed() : g;
  const pos = ng.getAttribute('position');
  const nor = ng.getAttribute('normal');
  for (let i = 0; i < pos.count; i++) {
    s.pos.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    s.nor.push(nor ? nor.getX(i) : 0, nor ? nor.getY(i) : 1, nor ? nor.getZ(i) : 0);
    s.col.push(col.r, col.g, col.b);
  }
  if (ng !== g) ng.dispose();
  g.dispose();
}

/** Unlit window/sign quad centered at (cx,cz) on a wall whose outward normal is (nx,nz). */
function pushLitQuad(lit: BasicBucket, cx: number, cz: number, dx: number, dz: number, nx: number, nz: number,
  hw: number, yc: number, hh: number, off: number, col: THREE.Color, rand?: number): void {
  const ox = cx + nx * off;
  const oz = cz + nz * off;
  const ax = dx * hw;
  const az = dz * hw;
  const a0 = [ox - ax, yc - hh, oz - az];
  const b0 = [ox + ax, yc - hh, oz + az];
  const b1 = [ox + ax, yc + hh, oz + az];
  const a1 = [ox - ax, yc + hh, oz - az];
  lit.pos.push(...a0, ...b1, ...b0, ...a0, ...a1, ...b1);
  for (let i = 0; i < 6; i++) lit.col.push(col.r, col.g, col.b);
  if (lit.rnd && rand !== undefined) {
    for (let i = 0; i < 6; i++) lit.rnd.push(rand);
  }
}

/** Procedural window-grid facade texture: 4×4 cells, one window per cell. */
function makeFacadeTexture(): THREE.Texture {
  const CELL = 64;
  const N = 256;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = N;
    canvas.height = N;
    const ctx = canvas.getContext('2d')!;
    for (let cy = 0; cy < 4; cy++) {
      for (let cx = 0; cx < 4; cx++) {
        drawFacadeCell(ctx, cx * CELL, cy * CELL, CELL, cx, cy);
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    return tex;
  } catch {
    // headless (node/test) fallback: plain wall with one dark glass cell
    const W = 32;
    const data = new Uint8Array(W * W * 4);
    for (let y = 0; y < W; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const win = x > 9 && x < 22 && y > 7 && y < 21;
        data[i] = data[i + 1] = win ? 30 : 200;
        data[i + 2] = win ? 38 : 195;
        data[i + 3] = 255;
      }
    }
    const tex = new THREE.DataTexture(data, W, W);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    return tex;
  }
}

function drawFacadeCell(ctx: CanvasRenderingContext2D, x0: number, y0: number, S: number, ci: number, ri: number): void {
  const r = hash01(ci * 127 + ri * 397 + 7);
  const base = 196 + Math.floor(hash01(ci * 13 + ri * 71) * 18) - 9;
  ctx.fillStyle = `rgb(${base},${base - 3},${base - 10})`;
  ctx.fillRect(x0, y0, S, S);
  // grime streaks
  ctx.fillStyle = 'rgba(0,0,0,0.08)';
  const stains = 1 + Math.floor(hash01(ci * 29 + ri * 53) * 3);
  for (let q = 0; q < stains; q++) {
    const sx = x0 + hash01(ci * 61 + ri * 83 + q) * (S - 14);
    const sw = 3 + hash01(ci * 47 + q) * 9;
    ctx.fillRect(sx, y0 + S * 0.45, sw, S * 0.55);
  }
  // floor slab line + subtle top highlight
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fillRect(x0, y0 + S - 3, S, 3);
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  ctx.fillRect(x0, y0, S, 1);

  // window opening
  const wx = x0 + 19;
  const wy = y0 + 14;
  const ww = 26;
  const wh = 28;
  ctx.fillStyle = '#7e7a70';
  ctx.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);
  ctx.fillStyle = '#5c584e';
  ctx.fillRect(wx - 3, wy + wh, ww + 6, 4);
  ctx.fillStyle = '#a9a49a';
  ctx.fillRect(wx - 4, wy + wh + 1, ww + 8, 3);
  if (r > 0.9) {
    // metal shutter
    ctx.fillStyle = '#5e5a52';
    ctx.fillRect(wx, wy, ww, wh);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    for (let yy = wy + 3; yy < wy + wh; yy += 4) ctx.fillRect(wx, yy, ww, 2);
  } else {
    const curt = r < 0.18;
    const broken = r >= 0.46 && r < 0.52;
    ctx.fillStyle = curt ? '#3a4450' : broken ? '#10151b' : '#222a33';
    ctx.fillRect(wx, wy, ww, wh);
    ctx.fillStyle = 'rgba(140,160,190,0.16)';
    ctx.fillRect(wx, wy, ww, 7);
    if (curt) {
      ctx.fillStyle = 'rgba(20,24,30,0.5)';
      for (let xx = wx + 3; xx < wx + ww; xx += 5) ctx.fillRect(xx, wy + 4, 2, wh - 8);
    }
    if (broken) {
      ctx.strokeStyle = 'rgba(190,200,210,0.35)';
      ctx.beginPath();
      ctx.moveTo(wx + 4, wy + 3);
      ctx.lineTo(wx + ww - 6, wy + wh - 4);
      ctx.stroke();
    }
    if (r >= 0.3 && r < 0.46) {
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.fillRect(wx + ww / 2 - 1, wy, 2, wh);
    }
  }
  if (r >= 0.18 && r < 0.3) {
    // AC unit below the window
    ctx.fillStyle = '#6d6d66';
    ctx.fillRect(wx + 3, wy + wh + 4, 18, 9);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    for (let xx = wx + 5; xx < wx + 19; xx += 4) ctx.fillRect(xx, wy + wh + 6, 2, 5);
  }
  if (r >= 0.52 && r < 0.62) {
    // balcony rail
    ctx.fillStyle = 'rgba(30,32,36,0.85)';
    for (let yy = wy + wh + 3; yy < wy + wh + 12; yy += 3) ctx.fillRect(wx - 4, yy, ww + 8, 1.4);
    ctx.fillRect(wx - 4, wy + wh + 2, 1.6, 10);
    ctx.fillRect(wx + ww + 2.4, wy + wh + 2, 1.6, 10);
  }
}

/** Per-building wall tint, sRGB palette converted to linear for vertex colors. */
function facadeTint(seed: number): [number, number, number] {
  const c = new THREE.Color();
  const h = hash01(seed * 3 + 1);
  if (h < 0.05) c.setHex(0x3f3a34);       // abandoned, near-black
  else if (h < 0.09) c.setHex(0x3d4644);  // shuttered dark block
  else c.setHex(FACADE_PALETTE[Math.floor(hash01(seed * 11 + 3) * FACADE_PALETTE.length) % FACADE_PALETTE.length]);
  c.convertSRGBToLinear();
  c.multiplyScalar(0.78 + hash01(seed * 13 + 9) * 0.4);
  return [c.r, c.g, c.b];
}

export class City {
  readonly bounds: WorldBounds;
  readonly group = new THREE.Group();
  private readonly lamps: Lamp[] = [];
  private readonly staticBake: StreetLightBake;
  private readonly bragaRoad: RoadData | undefined;
  private bakedLighting = false;
  private readonly occlusion = new CityOcclusion();
  private readonly occlusionMeshes: THREE.Mesh[] = [];
  private readonly lampHash = new Map<string, number[]>();
  private readonly lampDistances: number[] = [];
  private readonly lampSelection: Lamp[] = [];
  private readonly colliders: Map<string, RingCollider[]> = new Map();
  private readonly nameHash = new Map<string, { name: string; x: number; z: number }[]>();
  private readonly dynLights: THREE.PointLight[] = [];
  private readonly shopPracticals = new Map<string, ShopPractical[]>();
  private readonly sodium = new THREE.Color(0xffb35c);
  private activeShop?: ShopPractical;
  private readonly roadHash = new Map<string, RoadSeg[]>();
  private readonly sidewalkHash = new Map<string, SidewalkStrip[]>();
  private facadeTex: THREE.Texture | null = null;
  private asphalt: ReturnType<typeof makeAsphalt> | null = null;
  private concrete: ReturnType<typeof makeConcrete> | null = null;
  private sidewalkTex: ReturnType<typeof makeConcrete> | null = null;
  private roofTiles: ReturnType<typeof makeRoofTiles> | null = null;
  private detailTex: THREE.Texture | null = null;
  private readonly roadDisplacements: RoadDisplacement[] = [];
  private readonly flickerTime = { value: 0 };
  readonly roofSpots: { x: number; z: number; y: number }[] = [];
  props: { group: THREE.Group; update(time: number): void } | null = null;
  private simReady: SimReadyWorld | null = null;
  private readonly tmpColor = new THREE.Color();
  private lightTimer = 0;
  private flickerPhase = 0;

  constructor(private readonly data: CityData, private readonly opts: CityOptions = {}, defer = false) {
    this.bounds = worldBounds(data.meta);
    this.staticBake = new StreetLightBake(this.bounds);
    this.bragaRoad = opts.braga === false ? undefined : data.roads.find((r) => r.i === BRAGA_PENDEK_WAY);
    if (!defer) {
      const work = this.generate();
      while (!work.next().done) { /* synchronous entry for tools and tests */ }
    }
  }

  static async create(data: CityData, opts: CityOptions = {}): Promise<City> {
    const city = new City(data, opts, true);
    let started = performance.now();
    const work = city.generate();
    while (!work.next().done) {
      if (performance.now() - started < 14) continue;
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      started = performance.now();
    }
    return city;
  }

  private *generate(): Generator<void> {
    this.buildGround();
    this.buildRoadHash();
    this.buildRoads();
    yield;
    if (this.opts.sidewalks !== false) this.buildSidewalks();
    yield;
    yield* this.buildBuildings();
    this.buildLamps();
    yield;
    if (this.opts.props !== false) this.buildProps();
    if (this.bragaRoad && this.opts.sidewalks !== false && this.opts.props !== false) {
      this.buildBragaFurniture(this.bragaRoad);
    }
    if (this.opts.occlusion === true && this.opts.spatial !== false) {
      this.group.traverse((object) => {
        if (!(object instanceof THREE.Mesh) || object.castShadow) return;
        const mesh = object;
        if (mesh instanceof THREE.InstancedMesh) mesh.computeBoundingBox();
        else mesh.geometry.computeBoundingBox();
        this.occlusionMeshes.push(mesh);
      });
    }
    for (let i = 0; i < 4; i++) {
      const l = new THREE.PointLight(0xffb35c, 0, 44, 1.8);
      this.group.add(l);
      this.dynLights.push(l);
    }
  }

  attachOcclusion(scene: THREE.Scene): void {
    if (!this.occlusionMeshes.length) return;
    scene.onBeforeRender = (_renderer, _scene, camera) => this.occlusion.begin(camera, this.occlusionMeshes);
    scene.onAfterRender = () => this.occlusion.end();
  }

  setBakedLighting(enabled: boolean): void {
    this.staticBake.setEnabled(enabled, this.lamps);
    this.bakedLighting = enabled;
    this.lightTimer = 0;
    // Reserve only two dynamic slots when the steady lamps are baked.
    for (let i = 0; i < this.dynLights.length; i++) this.dynLights[i].visible = !enabled || i < 2;
  }

  private getAsphalt(): ReturnType<typeof makeAsphalt> {
    if (!this.asphalt) this.asphalt = makeAsphalt();
    return this.asphalt;
  }

  private getConcrete(): ReturnType<typeof makeConcrete> {
    if (!this.concrete) this.concrete = makeConcrete();
    return this.concrete;
  }

  /** Own texture instance: the ground plane retunes repeat on the shared one. */
  private getSidewalkTex(): ReturnType<typeof makeConcrete> {
    if (!this.sidewalkTex) this.sidewalkTex = makeConcrete();
    return this.sidewalkTex;
  }

  private getRoofTiles(): ReturnType<typeof makeRoofTiles> {
    if (!this.roofTiles) this.roofTiles = makeRoofTiles();
    return this.roofTiles;
  }

  private getDetailTex(): THREE.Texture {
    if (!this.detailTex) this.detailTex = makeDetailTexture();
    return this.detailTex;
  }

  private buildGround(): void {
    const g = new THREE.PlaneGeometry(3400, 3400);
    g.rotateX(-Math.PI / 2);
    const concrete = this.getConcrete();
    concrete.map.repeat.set(850, 850);
    concrete.normalMap.repeat.set(850, 850);
    concrete.roughnessMap.repeat.set(850, 850);
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({
      color: 0x8e9298,
      map: concrete.map,
      normalMap: concrete.normalMap,
      roughnessMap: concrete.roughnessMap,
      roughness: 1.0,
      metalness: 0.02,
    }));
    applyDetailLayer(mesh.material, this.getDetailTex(), 9, 0.15);
    this.staticBake.apply(mesh.material);
    mesh.receiveShadow = true;
    mesh.position.y = 0;
    this.group.add(mesh);
  }

  private addStaticMesh(mesh: THREE.Mesh, padding = 0): void {
    if (this.opts.spatial !== false) addSpatialMesh(this.group, mesh, padding);
    else this.group.add(mesh);
  }

  private buildRoads(): void {
    const roadVertices = () => ({ pos: [] as number[], col: [] as number[], nor: [] as number[], uv: [] as number[] });
    const asphaltVertices = roadVertices();
    const bragaVertices = roadVertices();
    const dashPos: number[] = [];
    const dashCol: number[] = [];
    const edgePos: number[] = [];
    const edgeCol: number[] = [];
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
      const paved = r === this.bragaRoad;
      const { pos, col, nor, uv } = paved ? bragaVertices : asphaltVertices;
      const w = ROAD_WIDTH[r.k] ?? 5;
      const shade = 0.9 + hash01(r.i) * 0.2;
      const cr = 0.33 * shade;
      const cg = 0.325 * shade;
      const cb = 0.32 * shade;
      const dashColor: [number, number, number] = [0.62, 0.58, 0.30];
      let acc = 0;
      let s = 0; // cumulative length along the polyline, in meters

      for (let i = 1; i < r.p.length; i++) {
        const [x0, z0] = r.p[i - 1];
        const [x1, z1] = r.p[i];
        const len = Math.hypot(x1 - x0, z1 - z0);
        if (len < 0.05) continue;
        const dx = (x1 - x0) / len;
        const dz = (z1 - z0) / len;
        const nx = -dz * (w / 2);
        const nz = dx * (w / 2);
        const u0 = s / 4;
        const u1 = (s + len) / 4;
        const v0 = 0;
        const v1 = w / 4;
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
        // uv ribbon: u along the road, v across it (4 m asphalt tile)
        uv.push(u0, v1, u0, v0, u1, v1, u0, v0, u1, v0, u1, v1);

        s += len;

        // sample street names along the polyline
        acc += len;
        if (acc > 12) {
          acc = 0;
          addSample((x0 + x1) / 2, (z0 + z1) / 2, r.n);
        }

        if (!paved && DASHED.has(r.k)) {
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

        // continuous white edge lines near the kerb (seperti referensi foto)
        if (!paved && EDGE_LINES.has(r.k)) {
          const lw = 0.09;
          const eo = w / 2 - 0.38;
          for (const side of [1, -1]) {
            const ax = -dz * (eo - lw) * side;
            const az = dx * (eo - lw) * side;
            const bx = -dz * (eo + lw) * side;
            const bz = dx * (eo + lw) * side;
            edgePos.push(
              x0 + ax, 0.07, z0 + az,
              x0 + bx, 0.07, z0 + bz,
              x1 + ax, 0.07, z1 + az,
              x0 + bx, 0.07, z0 + bz,
              x1 + bx, 0.07, z1 + bz,
              x1 + ax, 0.07, z1 + az,
            );
            for (let k = 0; k < 6; k++) edgeCol.push(0.58, 0.56, 0.46);
          }
        }
      }
    }

    const roadGeometry = ({ pos, col, nor, uv }: ReturnType<typeof roadVertices>): THREE.BufferGeometry => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      return geometry;
    };
    const asphalt = this.getAsphalt();
    const road = new THREE.Mesh(roadGeometry(asphaltVertices), new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: asphalt.map,
      normalMap: asphalt.normalMap,
      roughnessMap: asphalt.roughnessMap,
      roughness: 1.0,
      metalness: 0.0,
      normalScale: new THREE.Vector2(1.0, 1.0),
    }));
    const roadMat = road.material as THREE.MeshStandardMaterial;
    applyDetailLayer(roadMat, this.getDetailTex(), 26, 0.2);
    if (this.opts.displacement !== false) this.roadDisplacements.push(applyRoadDisplacement(roadMat));
    this.staticBake.apply(roadMat);
    road.receiveShadow = true;
    this.addStaticMesh(road, 1);
    if (bragaVertices.pos.length) {
      const paving = makeBragaPaving();
      const material = new THREE.MeshStandardMaterial({
        vertexColors: true, map: paving, bumpMap: paving, bumpScale: 0.075, roughness: 0.87,
      });
      if (this.opts.displacement !== false) this.roadDisplacements.push(applyRoadDisplacement(material));
      this.staticBake.apply(material);
      const braga = new THREE.Mesh(roadGeometry(bragaVertices), material);
      braga.receiveShadow = true;
      this.addStaticMesh(braga);
    }

    if (dashPos.length > 0) {
      const gd = new THREE.BufferGeometry();
      gd.setAttribute('position', new THREE.Float32BufferAttribute(dashPos, 3));
      gd.setAttribute('color', new THREE.Float32BufferAttribute(dashCol, 3));
      gd.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(dashPos.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
      this.addStaticMesh(new THREE.Mesh(gd, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.0 })));
    }
    if (edgePos.length > 0) {
      const ge = new THREE.BufferGeometry();
      ge.setAttribute('position', new THREE.Float32BufferAttribute(edgePos, 3));
      ge.setAttribute('color', new THREE.Float32BufferAttribute(edgeCol, 3));
      ge.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(edgePos.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
      this.addStaticMesh(new THREE.Mesh(ge, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.0 })));
    }
  }

  /**
   * Raised sidewalk slabs on both sides of every road, built from short
   * chunks so intersections get curb cuts. Index each rendered strip so the
   * rider can follow the same surface without hitting an invisible curb.
   */
  private buildSidewalks(): void {
    const tex = this.getSidewalkTex();
    interface Slab { pos: number[]; nor: number[]; col: number[]; uv: number[] }
    const top: Slab = { pos: [], nor: [], col: [], uv: [] };
    const face: Slab = { pos: [], nor: [], col: [], uv: [] };
    const quad = (
      out: Slab,
      a: number[], b: number[], c: number[], d: number[],
      uva: number[], uvb: number[], uvc: number[], uvd: number[],
      nx: number, ny: number, nz: number, col: [number, number, number], reverse: boolean,
    ): void => {
      const verts = reverse ? [a, c, b, a, d, c] : [a, b, c, a, c, d];
      const uvs = reverse ? [uva, uvc, uvb, uva, uvd, uvc] : [uva, uvb, uvc, uva, uvc, uvd];
      for (let i = 0; i < 6; i++) {
        out.pos.push(verts[i][0], verts[i][1], verts[i][2]);
        out.nor.push(nx, ny, nz);
        out.col.push(col[0], col[1], col[2]);
        out.uv.push(uvs[i][0], uvs[i][1]);
      }
    };
    for (const r of this.data.roads) {
      const w = ROAD_WIDTH[r.k] ?? 5;
      const hw = w / 2;
      const shade = 0.72 + hash01(r.i * 5 + 3) * 0.3;
      const col: [number, number, number] = r === this.bragaRoad
        ? [0.66 * shade, 0.58 * shade, 0.46 * shade]
        : [0.5 * shade, 0.5 * shade, 0.53 * shade];
      let s = 0;
      for (let i = 1; i < r.p.length; i++) {
        const [x0, z0] = r.p[i - 1];
        const [x1, z1] = r.p[i];
        const len = Math.hypot(x1 - x0, z1 - z0);
        if (len < 0.05) continue;
        const dx = (x1 - x0) / len;
        const dz = (z1 - z0) / len;
        const chunks = Math.max(1, Math.ceil(len / 2.4));
        const cl = len / chunks;
        for (let ch = 0; ch < chunks; ch++) {
          const d0 = ch * cl;
          const d1 = (ch + 1) * cl;
          const mx = x0 + dx * ((d0 + d1) / 2);
          const mz = z0 + dz * ((d0 + d1) / 2);
          if (this.gapToOtherRoad(mx, mz, r.i) < 1.0) continue; // curb cut at intersections
          const ax = x0 + dx * d0, az = z0 + dz * d0;
          const bx = x0 + dx * d1, bz = z0 + dz * d1;
          const strip = { x: ax, z: az, dx, dz, length: cl, halfWidth: hw };
          const padX = Math.abs(dz) * (hw + SIDEWALK_W);
          const padZ = Math.abs(dx) * (hw + SIDEWALK_W);
          for (let cx = Math.floor((Math.min(ax, bx) - padX) / ROAD_CELL); cx <= Math.floor((Math.max(ax, bx) + padX) / ROAD_CELL); cx++) {
            for (let cz = Math.floor((Math.min(az, bz) - padZ) / ROAD_CELL); cz <= Math.floor((Math.max(az, bz) + padZ) / ROAD_CELL); cz++) {
              const key = `${cx},${cz}`;
              const strips = this.sidewalkHash.get(key);
              if (strips) strips.push(strip);
              else this.sidewalkHash.set(key, [strip]);
            }
          }
          const uA = (s + d0) / 2.2;
          const uB = (s + d1) / 2.2;
          for (const side of [1, -1]) {
            const ix0 = ax - dz * hw * side, iz0 = az + dx * hw * side;
            const ix1 = bx - dz * hw * side, iz1 = bz + dx * hw * side;
            const ox0 = ax - dz * (hw + SIDEWALK_W) * side, oz0 = az + dx * (hw + SIDEWALK_W) * side;
            const ox1 = bx - dz * (hw + SIDEWALK_W) * side, oz1 = bz + dx * (hw + SIDEWALK_W) * side;
            const vI = hw / 2.2;
            const vO = (hw + SIDEWALK_W) / 2.2;
            quad(top,
              [ix0, CURB_H, iz0], [ix1, CURB_H, iz1], [ox1, CURB_H, oz1], [ox0, CURB_H, oz0],
              [uA, vI], [uB, vI], [uB, vO], [uA, vO],
              0, 1, 0, col, side > 0);
            if (r === this.bragaRoad) {
              const guide = (x: number, z: number, offset: number): number[] =>
                [x - dz * offset * side, CURB_H + 0.006, z + dx * offset * side];
              quad(top,
                guide(ix0, iz0, 0.58), guide(ix1, iz1, 0.58), guide(ix1, iz1, 0.83), guide(ix0, iz0, 0.83),
                [uA, 0], [uB, 0], [uB, 0.1], [uA, 0.1], 0, 1, 0, [0.84, 0.59, 0.19], side > 0);
            }
            const fc = col[0] * 0.85;
            quad(face,
              [ix0, 0, iz0], [ix1, 0, iz1], [ix1, CURB_H, iz1], [ix0, CURB_H, iz0],
              [uA, 0], [uB, 0], [uB, CURB_H / 0.6], [uA, CURB_H / 0.6],
              dz * side, 0, -dx * side, [fc, fc, fc * 1.03], side > 0);
          }
        }
        s += len;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...top.pos, ...face.pos], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([...top.nor, ...face.nor], 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute([...top.col, ...face.col], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([...top.uv, ...face.uv], 2));
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: tex.map,
      normalMap: tex.normalMap,
      roughnessMap: tex.roughnessMap,
      roughness: 1.0,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    applyDetailLayer(mat, this.getDetailTex(), 18, 0.13);
    this.staticBake.apply(mat);
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    this.addStaticMesh(mesh);
  }

  /** Clearance from (x,z) to the nearest road this build doesn't own. */
  private gapToOtherRoad(x: number, z: number, excludeRoad: number): number {
    let best = Infinity;
    const cx = Math.floor(x / ROAD_CELL);
    const cz = Math.floor(z / ROAD_CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = this.roadHash.get(`${cx + dx},${cz + dz}`);
        if (!list) continue;
        for (const [x0, z0, x1, z1, hw, idx] of list) {
          if (idx === excludeRoad) continue;
          const d = Math.sqrt(segmentDistanceSq(x, z, x0, z0, x1, z1)) - hw;
          if (d < best) best = d;
        }
      }
    }
    return best;
  }

  /** Nearest road centerline distance + half width (null when far from any road). */
  roadProbe(x: number, z: number, excludeRoad = -1): { d: number; hw: number } | null {
    let best = Infinity;
    let bestHw = 0;
    const cx = Math.floor(x / ROAD_CELL);
    const cz = Math.floor(z / ROAD_CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = this.roadHash.get(`${cx + dx},${cz + dz}`);
        if (!list) continue;
        for (const [x0, z0, x1, z1, hw, idx] of list) {
          if (idx === excludeRoad) continue;
          const d = segmentDistanceSq(x, z, x0, z0, x1, z1);
          if (d < best) {
            best = d;
            bestHw = hw;
          }
        }
      }
    }
    return best === Infinity ? null : { d: Math.sqrt(best), hw: bestHw };
  }

  groundHeightAt(x: number, z: number): number {
    const strips = this.sidewalkHash.get(`${Math.floor(x / ROAD_CELL)},${Math.floor(z / ROAD_CELL)}`);
    if (!strips) return 0;
    for (const strip of strips) {
      const px = x - strip.x;
      const pz = z - strip.z;
      const along = px * strip.dx + pz * strip.dz;
      if (along < 0 || along > strip.length) continue;
      const across = Math.abs(pz * strip.dx - px * strip.dz);
      if (across >= strip.halfWidth && across <= strip.halfWidth + SIDEWALK_W) return CURB_H;
    }
    return 0;
  }

  private *buildBuildings(): Generator<void> {
    const makeCell = () => ({
      wall: { pos: [], nor: [], col: [], uv: [], idx: [] } as WallBucket,
      solid: { pos: [], nor: [], col: [] } as GeoBucket,
      lit: { pos: [], col: [] } as BasicBucket,
      flick: { pos: [], col: [], rnd: [] } as BasicBucket,
      roof: { pos: [], nor: [], col: [], uv: [], idx: [] } as WallBucket,
      pool: { pos: [], col: [] } as BasicBucket,
    });
    const cells = new Map<string, ReturnType<typeof makeCell>>();
    const signs: BragaSign[] = [];
    let processed = 0;
    for (const b of this.data.buildings) {
      if (++processed % 128 === 0) yield;
      const p = b.p;
      if (p.length < 3 || b.h < 2.5) continue;
      let area2 = 0;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let i = 0; i < p.length; i++) {
        const a = p[i];
        const c = p[(i + 1) % p.length];
        area2 += a[0] * c[1] - c[0] * a[1];
        if (a[0] < minX) minX = a[0];
        if (a[0] > maxX) maxX = a[0];
        if (a[1] < minZ) minZ = a[1];
        if (a[1] > maxZ) maxZ = a[1];
      }
      // shoelace-positive ring so the outward normal of edge A→B is (dz, -dx)
      const ring = area2 < 0 ? [...p].reverse() : p;
      const braga = this.bragaRoad && bragaBuilding(this.bragaRoad, ring, p[0], b.h);
      if (this.opts.occlusion === true && this.opts.spatial !== false) this.occlusion.addWalls(ring, braga?.height ?? b.h);
      const key = this.opts.spatial === false ? '' : renderCell((minX + maxX) / 2, (minZ + maxZ) / 2);
      let cell = cells.get(key);
      if (!cell) cells.set(key, cell = makeCell());
      const { wall, solid, lit, flick, roof, pool } = cell;
      if (braga) {
        const { height } = braga;
        const paint = new THREE.Color(braga.wall);
        for (const { x, z, dx, dz, length } of braga.edges) {
          const x1 = x + dx * length, z1 = z + dz * length;
          pushQuadSide(solid, [[x, 0, z], [x1, 0, z1], [x1, height, z1], [x, height, z]], dz, 0, -dx, paint);
        }
        this.pushRoof(ring, height, [paint.r, paint.g, paint.b], solid, roof);
        detailBragaBuilding(braga, (geometry, hex) => pushGeom(solid, geometry, this.tmpColor.setHex(hex)), signs);
        this.addCollider(b);
        continue;
      }
      const seed = this.buildingSeed(b);
      const tint = facadeTint(seed);
      const uOff = hash01(seed * 17 + 2) * TILE_W;
      this.pushWalls(ring, b.h, tint, seed, uOff, wall, lit, flick);
      this.pushRoof(ring, b.h, tint, solid, roof);
      this.pushRoofClutter(ring, minX, maxX, minZ, maxZ, b.h, seed, solid);
      this.pushShopfronts(ring, b.h, seed, solid, lit, flick, pool);
      this.addCollider(b);
    }

    if (!cells.size) return;
    const tiles = this.getRoofTiles();
    const materials = {
      wall: new THREE.MeshStandardMaterial({
        vertexColors: true, map: this.getFacadeTex(), normalMap: makeFacadeNormal(),
        roughness: 0.92, normalScale: new THREE.Vector2(0.9, 0.9),
      }),
      solid: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.04 }),
      roof: new THREE.MeshStandardMaterial({
        vertexColors: true, map: tiles.map, normalMap: tiles.normalMap,
        roughnessMap: tiles.roughnessMap, roughness: 0.95,
        normalScale: new THREE.Vector2(1.1, 1.1),
      }),
      lit: new THREE.MeshBasicMaterial({ vertexColors: true }),
      flick: this.makeFlickerMaterial(),
      pool: new THREE.MeshBasicMaterial({
        vertexColors: true, transparent: true, opacity: 0.15,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }),
    };
    applyFacadeTrims(materials.solid);
    this.staticBake.apply(materials.wall);
    this.staticBake.apply(materials.solid);
    for (const cell of cells.values()) {
      if (++processed % 8 === 0) yield;
      for (const kind of ['wall', 'solid', 'roof', 'lit', 'flick', 'pool'] as const) {
        const bucket = cell[kind];
        if (!bucket.pos.length) continue;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(bucket.pos, 3));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(bucket.col, 3));
        if ('nor' in bucket) geo.setAttribute('normal', new THREE.Float32BufferAttribute(bucket.nor, 3));
        if ('uv' in bucket) geo.setAttribute('uv', new THREE.Float32BufferAttribute(bucket.uv, 2));
        if (kind === 'wall') geo.setIndex(cell.wall.idx);
        if (kind === 'flick') geo.setAttribute('aRand', new THREE.Float32BufferAttribute(cell.flick.rnd!, 1));
        const mesh = new THREE.Mesh(geo, materials[kind]);
        mesh.castShadow = mesh.receiveShadow = kind === 'wall' || kind === 'solid' || kind === 'roof';
        if (kind === 'flick') mesh.renderOrder = 1;
        this.group.add(mesh);
      }
    }
    const signMesh = makeBragaSigns(signs);
    if (signMesh) this.addStaticMesh(signMesh);
  }

  private buildingSeed(b: BuildingData): number {
    return Math.round((b.p[0][0] * 7 + b.p[0][1] * 13 + b.h * 29) * 100);
  }

  private getFacadeTex(): THREE.Texture {
    if (!this.facadeTex) this.facadeTex = makeFacadeTexture();
    return this.facadeTex;
  }

  /**
   * Unlit HDR quads that flicker: per-vertex `aRand < 0.5` = TV-blue wobble,
   * otherwise neon signs with occasional dropouts. Time shared by all quads.
   */
  private makeFlickerMaterial(): THREE.MeshBasicMaterial {
    const m = new THREE.MeshBasicMaterial({ vertexColors: true });
    const time = this.flickerTime;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = time;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aRand;\nvarying float vRand;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRand = aRand;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying float vRand;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          {
            float isTV = step(0.5, fract(vRand * 13.7));
            float tv = 0.60 + 0.40 * (0.5 + 0.5 * sin(uTime * 15.0 + vRand * 91.0) * sin(uTime * 23.7 + vRand * 47.0));
            float drop = step(0.16, 0.5 + 0.5 * sin(uTime * 21.0 + vRand * 57.0) * sin(uTime * 3.1 + vRand * 9.0));
            diffuseColor.rgb *= mix(0.25 + 0.75 * drop, tv, isTV);
          }`,
        );
    };
    m.customProgramCacheKey = () => 'flicker-lit';
    return m;
  }

  /** Textured wall quads with a window grid; sparse lit windows locked to the same grid. */
  private pushWalls(ring: number[][], h: number, tint: [number, number, number], seed: number, uOff: number,
    wall: GeoBucket & { uv: number[]; idx: number[] }, lit: BasicBucket, flick: BasicBucket): void {
    const dead = hash01(seed * 3 + 11) < 0.14; // fully dark buildings: nobody is awake in there
    let litProb = dead ? 0 : 0.1 + hash01(seed * 23 + 5) * 0.16;
    if (!dead && h > 15) litProb = Math.min(0.3, litProb + 0.05);
    let litCount = 0;
    let s = 0;
    for (let i = 0; i < ring.length; i++) {
      const [x0, z0] = ring[i];
      const [x1, z1] = ring[(i + 1) % ring.length];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.05) continue;
      const dx = (x1 - x0) / len;
      const dz = (z1 - z0) / len;
      const nx = dz;
      const nz = -dx;
      const base = wall.pos.length / 3;
      wall.pos.push(x0, 0, z0, x1, 0, z1, x1, h, z1, x0, h, z0);
      for (let k = 0; k < 4; k++) {
        wall.nor.push(nx, 0, nz);
        wall.col.push(tint[0], tint[1], tint[2]);
      }
      const u0 = (s + uOff) / TILE_W;
      wall.uv.push(u0, 0, u0 + len / TILE_W, 0, u0 + len / TILE_W, h / TILE_H, u0, h / TILE_H);
      wall.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);

      if (litProb > 0) {
        for (let k = 0; (k + 0.5) * COL_W <= len - 1.1; k++) {
          const sc = (k + 0.5) * COL_W;
          const cx = x0 + dx * sc;
          const cz = z0 + dz * sc;
          for (let f = 0; f < 16; f++) {
            const yc = f * FLOOR_H + WIN_CY;
            if (yc - WIN_HH < 0.5 || yc + WIN_HH > h - 0.2) break;
            if (litCount >= MAX_LIT_WINDOWS) break;
            if (hash01(seed * 31 + i * 733 + k * 97 + f * 41 + 13) >= litProb) continue;
            litCount++;
            if (this.opts.emissiveFx !== false && hash01(seed * 43 + k * 29 + f * 61) < 0.13) {
              // TV-lit rooms: cool blue, wobbling in the flicker material
              const tvCol = this.tmpColor.setHex(0xbcd2ea).convertSRGBToLinear()
                .multiplyScalar(1.35 + hash01(seed + k * 7 + f) * 0.65);
              pushLitQuad(flick, cx, cz, dx, dz, nx, nz, WIN_HW, yc, WIN_HH, 0.07, tvCol, hash01(seed + k * 3 + f) * 0.5);
            } else {
              const col = this.tmpColor.setHex(WIN_COLORS[Math.floor(hash01(seed + k * 17 + f * 3 + i) * WIN_COLORS.length) % WIN_COLORS.length])
                .convertSRGBToLinear()
                .multiplyScalar((0.45 + hash01(seed + k * 7 + f) * 0.35) * 2.3); // HDR: feeds bloom
              pushLitQuad(lit, cx, cz, dx, dz, nx, nz, WIN_HW, yc, WIN_HH, 0.07, col);
            }
          }
        }
      }
      s += len;
    }
  }

  /** Roof cap (earcut, correct for concave footprints) + parapet band on every edge. */
  private pushRoof(ring: number[][], h: number, tint: [number, number, number], solid: GeoBucket,
    roof: GeoBucket & { uv: number[] }): void {
    // Reuse Three's roof triangulation and write directly into the shared cell
    // buffers instead of constructing and transforming a temporary mesh.
    const points = ring.map(([x, z]) => new THREE.Vector2(x, -z));
    if (!THREE.ShapeUtils.isClockWise(points)) points.reverse();
    const rc = this.tmpColor.setRGB(tint[0], tint[1], tint[2]).multiplyScalar(0.62);
    for (const face of THREE.ShapeUtils.triangulateShape(points, [])) {
      for (const index of face) {
        const point = points[index];
        roof.pos.push(point.x, h + 0.02, -point.y);
        roof.nor.push(0, 1, 0);
        roof.col.push(rc.r, rc.g, rc.b);
        roof.uv.push(point.x * 0.55, point.y * 0.55);
      }
    }
    const off = 0.14;
    const ph = h >= 15 ? PARAPET_H + 0.15 : PARAPET_H;
    const bandCol = new THREE.Color(tint[0], tint[1], tint[2]).multiplyScalar(0.9);
    for (let i = 0; i < ring.length; i++) {
      const [x0, z0] = ring[i];
      const [x1, z1] = ring[(i + 1) % ring.length];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.05) continue;
      const dx = (x1 - x0) / len;
      const dz = (z1 - z0) / len;
      const nx = dz * off;
      const nz = -dx * off;
      pushQuadSide(solid, [
        [x0 + nx, h, z0 + nz], [x1 + nx, h, z1 + nz],
        [x1 + nx, h + ph, z1 + nz], [x0 + nx, h + ph, z0 + nz],
      ], dz, 0, -dx, bandCol);
      pushQuadUp(solid, [
        [x0, h + ph, z0], [x1, h + ph, z1],
        [x1 + nx, h + ph, z1 + nz], [x0 + nx, h + ph, z0 + nz],
      ], bandCol);
    }
  }

  /** Rooftop clutter: stair penthouse, water tank on legs, antenna, AC condensers. */
  private pushRoofClutter(ring: number[][], minX: number, maxX: number, minZ: number, maxZ: number,
    h: number, seed: number, solid: GeoBucket): void {
    const fw = maxX - minX;
    const fd = maxZ - minZ;
    if (fw < 2 || fd < 2) return;
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const y = h + 0.05;
    if (fw >= 3.2 && fd >= 3.2) {
      // candidate spot for instanced roof props (satellite dish, bamboo pole)
      this.roofSpots.push({
        x: cx + (hash01(seed * 5 + 1) - 0.5) * fw * 0.5,
        z: cz + (hash01(seed * 7 + 2) - 0.5) * fd * 0.5,
        y,
      });
    }
    const dark = new THREE.Color(0x1f242a).convertSRGBToLinear();
    if (h >= 9 && hash01(seed * 101 + 7) < 0.4) {
      const w = fw * (0.22 + hash01(seed * 13) * 0.18);
      const d = fd * (0.22 + hash01(seed * 29) * 0.18);
      const g = new THREE.BoxGeometry(w, 2.5, d);
      g.translate(cx + (hash01(seed * 31) - 0.5) * (fw - w) * 0.7, y + 1.22, cz + (hash01(seed * 37) - 0.5) * (fd - d) * 0.7);
      pushGeom(solid, g, new THREE.Color(0x6a6458).convertSRGBToLinear().multiplyScalar(0.8));
    }
    if (h >= 5 && fw * fd >= 50 && hash01(seed * 57 + 3) < 0.22) {
      let tx = cx + (hash01(seed * 71) - 0.5) * fw * 0.4;
      let tz = cz + (hash01(seed * 73) - 0.5) * fd * 0.4;
      if (!pointInRing(ring, tx, tz)) {
        tx = cx;
        tz = cz;
      }
      const legH = 0.9;
      const b1 = new THREE.BoxGeometry(1.1, legH, 0.12);
      b1.translate(tx, y + legH / 2, tz);
      pushGeom(solid, b1, dark);
      const b2 = new THREE.BoxGeometry(0.12, legH, 1.1);
      b2.translate(tx, y + legH / 2, tz);
      pushGeom(solid, b2, dark);
      const tank = new THREE.CylinderGeometry(0.8, 0.85, 1.5, 7);
      tank.translate(tx, y + legH + 0.78, tz);
      pushGeom(solid, tank, new THREE.Color(0x2a3440).convertSRGBToLinear().multiplyScalar(1.2));
    }
    if (hash01(seed * 77 + 17) < 0.18) {
      const alen = 2.2 + hash01(seed * 79) * 2.2;
      let ax = cx + (hash01(seed * 83) - 0.5) * fw * 0.5;
      let az = cz + (hash01(seed * 89) - 0.5) * fd * 0.5;
      if (!pointInRing(ring, ax, az)) {
        ax = cx;
        az = cz;
      }
      const ant = new THREE.CylinderGeometry(0.03, 0.05, alen, 4);
      ant.translate(ax, y + alen / 2, az);
      pushGeom(solid, ant, dark);
      const cross = new THREE.BoxGeometry(0.5, 0.05, 0.05);
      cross.translate(ax, y + alen - 0.5, az);
      pushGeom(solid, cross, dark);
    }
    const acCount = hash01(seed * 97 + 23) < 0.45 ? (hash01(seed * 99) < 0.4 ? 2 : 1) : 0;
    for (let q = 0; q < acCount; q++) {
      let ax = cx + (hash01(seed * (103 + q * 7)) - 0.5) * fw * 0.55;
      let az = cz + (hash01(seed * (109 + q * 11)) - 0.5) * fd * 0.55;
      if (!pointInRing(ring, ax, az)) {
        ax = cx;
        az = cz;
      }
      const g = new THREE.BoxGeometry(0.82, 0.55, 0.3);
      g.translate(ax, y + 0.28, az);
      pushGeom(solid, g, new THREE.Color(0x4a4d4c).convertSRGBToLinear());
    }
  }

  /** Street-level shopfronts on road-facing edges: shutters, awnings, signs, glow, light pools. */
  private pushShopfronts(ring: number[][], h: number, seed: number, solid: GeoBucket, lit: BasicBucket,
    flick: BasicBucket, pool: BasicBucket): void {
    if (h < 3.4) return;
    let bays = 0;
    for (let i = 0; i < ring.length && bays < 2; i++) {
      const [x0, z0] = ring[i];
      const [x1, z1] = ring[(i + 1) % ring.length];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 4.5) continue;
      const mx = (x0 + x1) / 2;
      const mz = (z0 + z1) / 2;
      if (this.streetDist(mx, mz) > 8) continue;
      if (hash01(seed * 211 + i * 53) < 0.28) continue; // some walls stay plain
      const dx = (x1 - x0) / len;
      const dz = (z1 - z0) / len;
      const nx = dz;
      const nz = -dx;
      const stops = len > 10 ? [0.3, 0.7] : [0.5];
      for (const t of stops) {
        if (bays >= 2) break;
        bays++;
        const sc = len * t;
        const bx = x0 + dx * sc;
        const bz = z0 + dz * sc;
        const tIdx = Math.round(sc * 10);
        // shutter / shop door
        const shutCol = new THREE.Color(0x17151a).convertSRGBToLinear();
        pushQuadSide(solid, [
          [bx - dx * 0.7 + nx * 0.05, 0.1, bz - dz * 0.7 + nz * 0.05],
          [bx + dx * 0.7 + nx * 0.05, 0.1, bz + dz * 0.7 + nz * 0.05],
          [bx + dx * 0.7 + nx * 0.05, 2.4, bz + dz * 0.7 + nz * 0.05],
          [bx - dx * 0.7 + nx * 0.05, 2.4, bz - dz * 0.7 + nz * 0.05],
        ], nx, 0, nz, shutCol);
        // lit shop interior
        if (hash01(seed * 307 + i * 91 + tIdx) < 0.38) {
          pushLitQuad(lit, bx, bz, dx, dz, nx, nz, 0.58, 1.2, 1.0, 0.07, srgb(0xffca8a, 1.6));
        }
        const aw = Math.min(2.6, len - 1.2);
        if (aw >= 1.6 && h >= 3.6) {
          // slanted awning + valance
          const half = aw / 2;
          const col = srgb(AWNING_COLORS[Math.floor(hash01(seed * 401 + i * 13 + tIdx) * AWNING_COLORS.length) % AWNING_COLORS.length], 0.75);
          const w0 = [bx - dx * half + nx * 0.12, 2.5, bz - dz * half + nz * 0.12];
          const w1 = [bx + dx * half + nx * 0.12, 2.5, bz + dz * half + nz * 0.12];
          const o1 = [bx + dx * half + nx * 1.28, 2.14, bz + dz * half + nz * 1.28];
          const o0 = [bx - dx * half + nx * 1.28, 2.14, bz - dz * half + nz * 1.28];
          const an = Math.hypot(nx, 0.36, nz);
          pushQuadSide(solid, [w0, w1, o1, o0], nx / an, 0.36 / an, nz / an, col);
          pushQuadSide(solid, [o0, o1, [o1[0], 1.82, o1[2]], [o0[0], 1.82, o0[2]]], nx, 0, nz, col.clone().multiplyScalar(0.7));
          // neon sign above
          if (h >= 3.8 && hash01(seed * 419 + i * 17 + tIdx) < 0.42) {
            const shw = Math.min(half + 0.7, len / 2 - 0.7);
            const signCol = srgb(SIGN_COLORS[Math.floor(hash01(seed * 431 + tIdx + i) * SIGN_COLORS.length) % SIGN_COLORS.length], 2.6);
            const dying = this.opts.emissiveFx !== false && hash01(seed * 433 + tIdx + i) < 0.3;
            if (this.opts.emissiveFx !== false) {
              this.addShopPractical(bx + nx * 0.42, 3.18, bz + nz * 0.42, signCol, dying);
            }
            if (dying) {
              // dying neon: occasional dropouts (aRand ≥ 0.5 → neon style)
              pushLitQuad(flick, bx, bz, dx, dz, nx, nz, shw, 3.35, 0.26, 0.1,
                signCol, 0.5 + hash01(seed * 443 + tIdx) * 0.5);
            } else {
              pushLitQuad(lit, bx, bz, dx, dz, nx, nz, shw, 3.35, 0.26, 0.1, signCol);
            }
            // a lit sign always casts light on the pavement below it
            const pcx = bx + nx * 1.5;
            const pcz = bz + nz * 1.5;
            pushQuadFlat(pool, [
              [pcx - dx * 1.2 - nx * 1.4, 0.06, pcz - dz * 1.2 - nz * 1.4],
              [pcx + dx * 1.2 - nx * 1.4, 0.06, pcz + dz * 1.2 - nz * 1.4],
              [pcx + dx * 1.2 + nx * 1.4, 0.06, pcz + dz * 1.2 + nz * 1.4],
              [pcx - dx * 1.2 + nx * 1.4, 0.06, pcz - dz * 1.2 + nz * 1.4],
            ], signCol.clone().multiplyScalar(0.14));
          } else if (hash01(seed * 523 + tIdx * 3 + i) < 0.35) {
            // no sign: only some interiors spill a pool
            const pcx = bx + nx * 1.5;
            const pcz = bz + nz * 1.5;
            pushQuadFlat(pool, [
              [pcx - dx * 1.1 - nx * 1.3, 0.06, pcz - dz * 1.1 - nz * 1.3],
              [pcx + dx * 1.1 - nx * 1.3, 0.06, pcz + dz * 1.1 - nz * 1.3],
              [pcx + dx * 1.1 + nx * 1.3, 0.06, pcz + dz * 1.1 + nz * 1.3],
              [pcx - dx * 1.1 + nx * 1.3, 0.06, pcz - dz * 1.1 + nz * 1.3],
            ], srgb(0x8a7442, 1));
          }
        }
      }
    }
  }

  private buildRoadHash(): void {
    for (const r of this.data.roads) {
      const hw = (ROAD_WIDTH[r.k] ?? 5) / 2;
      const p = r.p;
      for (let i = 1; i < p.length; i++) {
        const [x0, z0] = p[i - 1];
        const [x1, z1] = p[i];
        const seg: RoadSeg = [x0, z0, x1, z1, hw, r.i];
        const cx0 = Math.floor(Math.min(x0, x1) / ROAD_CELL);
        const cx1 = Math.floor(Math.max(x0, x1) / ROAD_CELL);
        const cz0 = Math.floor(Math.min(z0, z1) / ROAD_CELL);
        const cz1 = Math.floor(Math.max(z0, z1) / ROAD_CELL);
        for (let cx = cx0; cx <= cx1; cx++) {
          for (let cz = cz0; cz <= cz1; cz++) {
            const k = `${cx},${cz}`;
            const list = this.roadHash.get(k);
            if (list) list.push(seg);
            else this.roadHash.set(k, [seg]);
          }
        }
      }
    }
  }

  /** Distance from (x,z) to the nearest road segment (approximate, 3×3 cells). */
  private streetDist(x: number, z: number): number {
    let best = Infinity;
    const cx = Math.floor(x / ROAD_CELL);
    const cz = Math.floor(z / ROAD_CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = this.roadHash.get(`${cx + dx},${cz + dz}`);
        if (!list) continue;
        for (const [x0, z0, x1, z1] of list) {
          const [qx, qz] = closestOnSeg(x, z, x0, z0, x1, z1);
          const d = Math.hypot(x - qx, z - qz);
          if (d < best) best = d;
        }
      }
    }
    return best;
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
    this.addRingCollider(b.p, minX, maxX, minZ, maxZ);
  }

  /** Register a polygon collider (building footprint or kios rect) in the spatial hash. */
  private addRingCollider(ring: number[][], minX: number, maxX: number, minZ: number, maxZ: number): void {
    const col: RingCollider = { ring, minX, maxX, minZ, maxZ };
    for (let cx = Math.floor(minX / COLLIDE_CELL); cx <= Math.floor(maxX / COLLIDE_CELL); cx++) {
      for (let cz = Math.floor(minZ / COLLIDE_CELL); cz <= Math.floor(maxZ / COLLIDE_CELL); cz++) {
        const k = `${cx},${cz}`;
        const list = this.colliders.get(k);
        if (list) list.push(col);
        else this.colliders.set(k, [col]);
      }
    }
  }

  /** Instanced street props: trees, curb litter, kios stalls, rooftop extras. */
  private buildProps(): void {
    const ctx: PropsContext = {
      rand: (n) => hash01(Math.round(Math.abs(n)) * 7919 + 17),
      curbH: CURB_H,
      sidewalkW: SIDEWALK_W,
      roadProbe: (x, z, exclude) => this.roadProbe(x, z, exclude),
      addRectCollider: (ring, minX, maxX, minZ, maxZ) => this.addRingCollider(ring, minX, maxX, minZ, maxZ),
      roofSpots: this.roofSpots,
      addPractical: (x, y, z, rgb) => this.addShopPractical(x, y, z, new THREE.Color(...rgb), false),
      lamps: this.lamps,
      emissiveFx: this.opts.emissiveFx !== false,
      spatial: this.opts.spatial,
      skipKiosRoad: this.bragaRoad?.i,
    };
    this.props = buildProps(this.data.roads, ctx);
    this.group.add(this.props.group);
    if (this.opts.simready !== false) {
      this.simReady = buildSimReady(this.data.roads, {
        rand: (n) => hash01(Math.round(Math.abs(n)) * 104729 + 31),
        curbH: CURB_H,
        sidewalkW: SIDEWALK_W,
        roadProbe: (x, z, exclude) => this.roadProbe(x, z, exclude),
        addRectCollider: (ring, minX, maxX, minZ, maxZ) => this.addRingCollider(ring, minX, maxX, minZ, maxZ),
        lamps: this.lamps,
        emissiveFx: this.opts.emissiveFx !== false,
        spatial: this.opts.spatial,
      }, {
        dyn: this.opts.nodyn !== true,
        onKnock: this.opts.onSimKnock,
      });
      this.group.add(this.simReady.group);
    }
  }

  private buildBragaFurniture(road: RoadData): void {
    const solid: GeoBucket = { pos: [], nor: [], col: [] };
    furnishBraga(road, roadHalfWidth(road.k), CURB_H, (x, z, ring) => {
      if (this.gapToOtherRoad(x, z, road.i) < 1.2 || this.collide(x, z, 1.1)) return false;
      if (this.lamps.some((lamp) => Math.hypot(lamp.x - x, lamp.z - z) < 1.4)) return false;
      const xs = ring.map(([px]) => px);
      const zs = ring.map(([, pz]) => pz);
      this.addRingCollider(ring, Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs));
      return true;
    }, (geometry, hex) => pushGeom(solid, geometry, this.tmpColor.setHex(hex)));
    if (!solid.pos.length) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(solid.pos, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(solid.nor, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(solid.col, 3));
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
    this.staticBake.apply(material);
    const furniture = new THREE.Mesh(geometry, material);
    furniture.castShadow = furniture.receiveShadow = true;
    this.addStaticMesh(furniture);
  }

  private buildLamps(): void {
    const poleGeos: THREE.BufferGeometry[] = [];
    const headGeos: THREE.BufferGeometry[] = [];
    const poolGeos: THREE.BufferGeometry[] = [];

    for (const r of this.data.roads) {
      if (!LAMPED.has(r.k)) continue;
      const heritage = r === this.bragaRoad;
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
          const on = heritage || hash01(r.i * 131 + i * 17 + Math.round(acc)) < 0.3;
          const flicker = on && !heritage && hash01(r.i * 977 + Math.round(lx)) < 0.045;
          const idx = this.lamps.length;
          this.lamps.push({ x: px, z: pz, on, flicker });
          const ck = `${Math.floor(px / 40)},${Math.floor(pz / 40)}`;
          const list = this.lampHash.get(ck);
          if (list) list.push(idx);
          else this.lampHash.set(ck, [idx]);

          const pole = new THREE.BoxGeometry(heritage ? 0.19 : 0.14, heritage ? 4.55 : 5.4, heritage ? 0.19 : 0.14);
          pole.translate(px, heritage ? 2.275 : 2.7, pz);
          poleGeos.push(pole.toNonIndexed());
          const hx = heritage ? px : px - Math.sign(ox) * 0.75;
          const hz = heritage ? pz : pz - Math.sign(oz) * 0.75;
          if (heritage) {
            const base = new THREE.BoxGeometry(0.32, 0.88, 0.32);
            base.translate(px, 0.52, pz);
            poleGeos.push(base.toNonIndexed());
            const cap = new THREE.CylinderGeometry(0.06, 0.34, 0.23, 4);
            cap.rotateY(Math.PI / 4).translate(px, 4.76, pz);
            poleGeos.push(cap.toNonIndexed());
          }
          if (on) {
            const head = heritage ? new THREE.CylinderGeometry(0.23, 0.14, 0.36, 4)
              : new THREE.BoxGeometry(0.55, 0.14, 0.28);
            head.translate(hx, heritage ? 4.46 : 5.32, hz);
            headGeos.push(head.toNonIndexed());
            if (!heritage) {
              const pool = new THREE.CircleGeometry(5.2, 14);
              pool.rotateX(-Math.PI / 2);
              pool.translate(hx, 0.08, hz);
              poolGeos.push(pool.toNonIndexed());
            }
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
      if (merged) {
        const poles = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.55, metalness: 0.6 }));
        poles.castShadow = true;
        this.addStaticMesh(poles);
      }
    }
    if (headGeos.length) {
      const merged = mergeGeometries(headGeos, false);
      headGeos.forEach((g) => g.dispose());
      if (merged) {
        // HDR emissive: lamp heads exceed 1.0 so HDR bloom picks them up
        // sodium-vapor amber, HDR so bloom catches it
        const heads = new THREE.Mesh(merged, new THREE.MeshBasicMaterial({ color: new THREE.Color(3.0, 1.9, 0.72) }));
        heads.renderOrder = 1;
        this.addStaticMesh(heads);
      }
    }
    if (poolGeos.length) {
      const merged = mergeGeometries(poolGeos, false);
      poolGeos.forEach((g) => g.dispose());
      if (merged) {
        this.addStaticMesh(new THREE.Mesh(
          merged,
          new THREE.MeshBasicMaterial({
            color: 0xd99a4a, transparent: true, opacity: 0.30,
            blending: THREE.AdditiveBlending, depthWrite: false,
          }),
        ));
      }
    }
  }

  /** Collision against buildings; returns the push vector to apply. */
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

  private addShopPractical(x: number, y: number, z: number, color: THREE.Color, flicker: boolean): void {
    const key = `${Math.floor(x / 16)},${Math.floor(z / 16)}`;
    const source = { position: new THREE.Vector3(x, y, z), color: color.clone(), flicker };
    const existing = this.shopPracticals.get(key);
    if (existing) existing.push(source);
    else this.shopPracticals.set(key, [source]);
  }

  private findShopPractical(x: number, z: number): ShopPractical | undefined {
    let best: ShopPractical | undefined;
    let limit = 13 ** 2;
    const cx = Math.floor(x / 16);
    const cz = Math.floor(z / 16);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const source of this.shopPracticals.get(`${cx + dx},${cz + dz}`) ?? []) {
          const distance = (source.position.x - x) ** 2 + (source.position.z - z) ** 2;
          if (distance >= limit) continue;
          best = source;
          limit = distance;
        }
      }
    }
    return best;
  }

  /** Assign the pooled point lights to the nearest working street lamps. */
  update(dt: number, px: number, pz: number, vx = 0, vz = 0): void {
    this.lightTimer -= dt;
    this.flickerPhase += dt * 30;
    this.flickerTime.value += dt;
    if (this.props) this.props.update(this.flickerTime.value);
    this.simReady?.update(dt, px, pz, vx, vz, this.flickerTime.value);
    const slots = this.bakedLighting ? 2 : this.dynLights.length;
    const shopLight = this.dynLights[slots - 1];
    if (this.activeShop) {
      const time = this.flickerTime.value;
      const flicker = this.activeShop.flicker && Math.sin(time * 21) * Math.sin(time * 47) < -0.25;
      shopLight.intensity = flicker ? 0.4 : 5.7;
    }
    if (this.lightTimer > 0) return;
    this.lightTimer = 0.4;

    this.activeShop = this.findShopPractical(px, pz);
    const near = this.selectLamps(px, pz, slots - Number(Boolean(this.activeShop)), true);
    for (let i = 0; i < this.dynLights.length; i++) {
      const light = this.dynLights[i];
      if (this.activeShop && light === shopLight) {
        light.position.copy(this.activeShop.position);
        light.color.copy(this.activeShop.color);
        light.distance = 11;
        light.intensity = 5.7;
        continue;
      }
      const sel = near[i];
      if (!sel) {
        light.intensity = 0;
        continue;
      }
      light.position.set(sel.x, 5.2, sel.z);
      light.color.copy(this.sodium);
      light.distance = 44;
      let intensity = 135;
      if (sel.flicker) {
        const f = Math.sin(this.flickerPhase * (0.7 + (sel.x % 1))) * Math.sin(this.flickerPhase * 2.3);
        intensity = f > -0.2 ? 135 : 2;
      }
      light.intensity = intensity;
    }
  }

  /** "Breathing road" boost during mid-ride anomaly events (fogBoost pattern). */
  setDisplacementBoost(boost: number, time: number): void {
    for (const displacement of this.roadDisplacements) displacement.setBoost(boost, time);
  }

  nearestWorkSite(x: number, z: number): { x: number; z: number } | undefined {
    return this.simReady?.nearestWorkSite(x, z);
  }

  /** kembalikan prop simready dinamis (kerucut/kardus/karung) ke posisi awal */
  resetSimReady(): void {
    this.simReady?.reset();
  }

  /** Pooled view for the volumetric glow pass, consumed before the next update. */
  nearbyLamps(x: number, z: number, max = 12): Lamp[] {
    return this.selectLamps(x, z, max, false);
  }

  private selectLamps(x: number, z: number, max: number, dynamicOnly: boolean): Lamp[] {
    const cx = Math.floor(x / 40);
    const cz = Math.floor(z / 40);
    const near = this.lampSelection;
    const distances = this.lampDistances;
    near.length = distances.length = 0;
    if (max <= 0) return near;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = this.lampHash.get(`${cx + dx},${cz + dz}`);
        if (!list) continue;
        for (const idx of list) {
          const lamp = this.lamps[idx];
          if (dynamicOnly && (!lamp.on || (this.bakedLighting && !lamp.flicker))) continue;
          const distance = (lamp.x - x) ** 2 + (lamp.z - z) ** 2;
          if (near.length >= max && distance >= distances[max - 1]) continue;
          let slot = Math.min(near.length, max - 1);
          while (slot > 0 && distance < distances[slot - 1]) {
            distances[slot] = distances[slot - 1];
            near[slot] = near[slot - 1];
            slot--;
          }
          distances[slot] = distance;
          near[slot] = lamp;
        }
      }
    }
    return near;
  }
}
