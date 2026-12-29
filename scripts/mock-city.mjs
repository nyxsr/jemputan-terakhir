#!/usr/bin/env node
/**
 * Generate a synthetic Bandung-ish grid city for offline dev/testing.
 * Same JSON shape as the real OSM snapshot (public/data/city.json).
 *   node scripts/mock-city.mjs
 * The real snapshot from `pnpm fetch-osm` overwrites this file.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'data', 'city.json');

const BBOX = { south: -6.9255, west: 107.598, north: -6.888, east: 107.623 };
const CENTER = { lat: (BBOX.south + BBOX.north) / 2, lon: (BBOX.west + BBOX.east) / 2 };
const M_PER_DEG_LAT = 110574;
const M_PER_DEG_LON = 111320 * Math.cos((CENTER.lat * Math.PI) / 180);

let seed = 12345;
const rnd = () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const H_NAMES = ['Jalan Braga', 'Jalan Asia Afrika', 'Jalan Dipatiukur', 'Jalan Merdeka', 'Jalan Cihampelas', 'Jalan Sumur Bandung', 'Jalan Riau', 'Jalan Dago'];
const V_NAMES = ['Jalan Cihampelas', 'Jalan Ir. H. Juanda', 'Jalan Lombok', 'Jalan Pos Pengumben', 'Jalan Kebon Jukut', 'Jalan Otista', 'Jalan Abdurahman', 'Jalan Cikutra'];
const HALF = 900; // meters half-size
const STEP = 150;

const roads = [];
const gridLines = [];
for (let c = -HALF; c <= HALF; c += STEP) {
  gridLines.push(c);
}
for (let i = 0; i < gridLines.length; i++) {
  const c = gridLines[i];
  const kind = i % 3 === 0 ? 'secondary' : 'residential';
  // interior vertices at every crossing so the routing graph gets real intersections
  const hp = gridLines.map((x) => [x, c]);
  const vp = gridLines.map((z) => [c, z]);
  roads.push({ i: 1000 + i, n: H_NAMES[i % H_NAMES.length], k: kind, o: 0, p: hp });
  roads.push({ i: 2000 + i, n: V_NAMES[i % V_NAMES.length], k: kind, o: 0, p: vp });
}

const buildings = [];
for (let bi = 0; bi < gridLines.length - 1; bi++) {
  for (let bj = 0; bj < gridLines.length - 1; bj++) {
    const x0 = gridLines[bi] + 14;
    const x1 = gridLines[bi + 1] - 14;
    const z0 = gridLines[bj] + 14;
    const z1 = gridLines[bj + 1] - 14;
    if (x1 - x0 < 30 || z1 - z0 < 30) continue;
    const n = 2 + Math.floor(rnd() * 3);
    for (let k = 0; k < n; k++) {
      const w = 18 + rnd() * (x1 - x0 - 24);
      const d = 16 + rnd() * (z1 - z0 - 24);
      const px = x0 + rnd() * (x1 - x0 - w);
      const pz = z0 + rnd() * (z1 - z0 - d);
      buildings.push({
        p: [[px, pz], [px + w, pz], [px + w, pz + d], [px, pz + d]],
        h: Math.round((4 + rnd() * 16) * 10) / 10,
      });
    }
  }
}

mkdirSync(dirname(OUT), { recursive: true });
const payload = {
  meta: {
    bbox: BBOX,
    center: CENTER,
    mPerDegLat: M_PER_DEG_LAT,
    mPerDegLon: M_PER_DEG_LON,
    source: 'synthetic mock grid (dev only)',
    fetchedAt: new Date().toISOString(),
  },
  roads,
  buildings,
};
writeFileSync(OUT, JSON.stringify(payload));
console.log(`Mock city: ${roads.length} roads, ${buildings.length} buildings → ${OUT}`);
