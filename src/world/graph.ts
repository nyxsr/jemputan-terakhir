import type { RoadData, Vec2 } from '../types';

export interface GEdge {
  to: number;
  w: number;
}

export interface GNode {
  x: number;
  z: number;
  edges: GEdge[];
  name: string;
  kind: string;
}

export interface RoadGraph {
  nodes: GNode[];
  /** spatial hash: cell key -> node indices */
  hash: Map<string, number[]>;
}

const DRIVE = new Set([
  'motorway', 'motorway_link', 'trunk', 'trunk_link',
  'primary', 'primary_link', 'secondary', 'secondary_link',
  'tertiary', 'tertiary_link', 'unclassified', 'residential',
  'living_street', 'service',
]);

const CELL = 40;

function cellKey(x: number, z: number): string {
  return `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
}

function weightOf(kind: string): number {
  if (kind === 'primary') return 0.85;
  if (kind === 'secondary' || kind === 'tertiary') return 0.95;
  if (kind.includes('link')) return 1.15;
  if (kind === 'service') return 1.3;
  return 1;
}

export function isDrivable(kind: string): boolean {
  return DRIVE.has(kind);
}

export function buildGraph(roads: RoadData[]): RoadGraph {
  const nodes: GNode[] = [];
  const keyMap = new Map<string, number>();
  const hash = new Map<string, number[]>();
  const nodeKey = (x: number, z: number) => `${Math.round(x * 4)}|${Math.round(z * 4)}`;

  const getNode = (x: number, z: number, name: string): number => {
    const k = nodeKey(x, z);
    const existing = keyMap.get(k);
    if (existing !== undefined) {
      const n = nodes[existing];
      if (!n.name && name) n.name = name;
      return existing;
    }
    const idx = nodes.length;
    nodes.push({ x, z, edges: [], name, kind: '' });
    keyMap.set(k, idx);
    const ck = cellKey(x, z);
    const list = hash.get(ck);
    if (list) list.push(idx);
    else hash.set(ck, [idx]);
    return idx;
  };

  for (const r of roads) {
    if (!DRIVE.has(r.k)) continue;
    for (let i = 1; i < r.p.length; i++) {
      const [x0, z0] = r.p[i - 1];
      const [x1, z1] = r.p[i];
      const a = getNode(x0, z0, r.n);
      const b = getNode(x1, z1, r.n);
      if (a === b) continue;
      const d = Math.hypot(x1 - x0, z1 - z0);
      if (d < 0.3) continue;
      const w = d * weightOf(r.k);
      nodes[a].edges.push({ to: b, w });
      if (!r.o) nodes[b].edges.push({ to: a, w });
    }
  }
  return { nodes, hash };
}

export function snapNode(g: RoadGraph, x: number, z: number, maxDist = 45): number | null {
  const cx = Math.floor(x / CELL);
  const cz = Math.floor(z / CELL);
  let best = -1;
  let bestD = maxDist * maxDist;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      const list = g.hash.get(`${cx + dx},${cz + dz}`);
      if (!list) continue;
      for (const idx of list) {
        const n = g.nodes[idx];
        const d = (n.x - x) * (n.x - x) + (n.z - z) * (n.z - z);
        if (d < bestD) {
          bestD = d;
          best = idx;
        }
      }
    }
  }
  return best < 0 ? null : best;
}

/** A* over the road graph; returns node indices from->to, or null when unreachable. */
export function routePath(g: RoadGraph, from: number, to: number): number[] | null {
  if (from === to) return [from];
  const n = g.nodes.length;
  const gScore = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const goal = g.nodes[to];
  const hEst = (i: number) => Math.hypot(g.nodes[i].x - goal.x, g.nodes[i].z - goal.z);

  gScore[from] = 0;
  // binary min-heap of [fScore, nodeIdx]
  const heap: number[][] = [];
  const push = (f: number, i: number) => {
    heap.push([f, i]);
    let c = heap.length - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (heap[p][0] <= heap[c][0]) break;
      [heap[p], heap[c]] = [heap[c], heap[p]];
      c = p;
    }
  };
  const pop = (): number[] | undefined => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length > 0 && last) {
      heap[0] = last;
      let p = 0;
      for (;;) {
        const l = p * 2 + 1;
        const r = l + 1;
        let s = p;
        if (l < heap.length && heap[l][0] < heap[s][0]) s = l;
        if (r < heap.length && heap[r][0] < heap[s][0]) s = r;
        if (s === p) break;
        [heap[p], heap[s]] = [heap[s], heap[p]];
        p = s;
      }
    }
    return top;
  };

  push(hEst(from), from);
  while (heap.length > 0) {
    const cur = pop();
    if (!cur) break;
    const i = cur[1];
    if (closed[i]) continue;
    closed[i] = 1;
    if (i === to) break;
    for (const e of g.nodes[i].edges) {
      if (closed[e.to]) continue;
      const cand = gScore[i] + e.w;
      if (cand < gScore[e.to]) {
        gScore[e.to] = cand;
        prev[e.to] = i;
        push(cand + hEst(e.to), e.to);
      }
    }
  }
  if (!closed[to]) return null;
  const path: number[] = [to];
  let c = to;
  while (c !== from) {
    c = prev[c];
    if (c < 0) return null;
    path.push(c);
  }
  return path.reverse();
}

export function pathPoints(g: RoadGraph, path: number[]): Vec2[] {
  return path.map((i) => ({ x: g.nodes[i].x, z: g.nodes[i].z }));
}

export function polyLength(pts: Vec2[]): number {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  return L;
}
