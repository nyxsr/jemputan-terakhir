#!/usr/bin/env node
/**
 * Fetch + simplify the OSM snapshot for JEMPUTAN TERAKHIR (central Bandung).
 * Output: public/data/city.json — roads & buildings in local meters.
 * Run once (needs network); the result is committed so the game stays self-contained.
 *   pnpm fetch-osm
 */
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'data', 'city.json');

const BBOX = { south: -6.9255, west: 107.598, north: -6.888, east: 107.623 };
const CENTER = { lat: (BBOX.south + BBOX.north) / 2, lon: (BBOX.west + BBOX.east) / 2 };
const M_PER_DEG_LAT = 110574;
const M_PER_DEG_LON = 111320 * Math.cos((CENTER.lat * Math.PI) / 180);

const ENDPOINTS = [
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.openstreetmap.ru/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.osm.jp/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];

const bboxStr = `${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east}`;
// Single combined query — one request instead of two keeps us under rate limits.
const ALL_Q = `[out:json][timeout:240];(way["highway"](${bboxStr});way["building"](${bboxStr}););out geom;`;

// Road kinds we keep for driving/world. Footways etc. are dropped (not drivable, visual noise).
const DRIVE = new Set([
  'motorway', 'motorway_link', 'trunk', 'trunk_link',
  'primary', 'primary_link', 'secondary', 'secondary_link',
  'tertiary', 'tertiary_link', 'unclassified', 'residential',
  'living_street', 'service',
]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function toLocal(lat, lon) {
  const x = (lon - CENTER.lon) * M_PER_DEG_LON;
  const z = (CENTER.lat - lat) * M_PER_DEG_LAT; // +z = south, -z = north (three.js forward)
  return [Math.round(x * 100) / 100, Math.round(z * 100) / 100];
}

async function fetchJson(query, label) {
  for (const url of ENDPOINTS) {
    const waits = [0, 45_000, 90_000, 120_000];
    for (let attempt = 0; attempt < waits.length; attempt++) {
      if (waits[attempt] > 0) await sleep(waits[attempt]);
      let res = null;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `data=${encodeURIComponent(query)}`,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (!Array.isArray(json.elements) || json.elements.length === 0) {
          throw new Error('empty result (mirror may not serve this region)');
        }
        console.log(`  ${label}: OK via ${url} (${json.elements.length} elements)`);
        return json;
      } catch (e) {
        console.warn(`  ${label}: ${url} → ${e.message} (attempt ${attempt + 1}/4)`);
        const retryAfter = Number(res?.headers?.get('retry-after'));
        const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(120_000, (retryAfter + 2) * 1000)
          : 0;
        if (waitMs > 0) await sleep(waitMs);
      }
    }
  }
  throw new Error(`All Overpass endpoints failed for ${label}`);
}

function hash01(id) {
  let h = (id | 0) * 2654435761;
  h ^= h >>> 13;
  h = Math.imul(h, 1274126177) >>> 0;
  return (h % 10000) / 10000;
}

function decimate(pts, minStep) {
  if (pts.length <= 2) return pts;
  const out = [pts[0]];
  let last = pts[0];
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const dx = p[0] - last[0];
    const dz = p[1] - last[1];
    if (Math.hypot(dx, dz) >= minStep) {
      out.push(p);
      last = p;
    }
  }
  const end = pts[pts.length - 1];
  const dx = end[0] - last[0];
  const dz = end[1] - last[1];
  if (Math.hypot(dx, dz) > minStep * 0.5) out.push(end);
  return out;
}

function ringLength(ring) {
  let L = 0;
  for (let i = 1; i < ring.length; i++) {
    L += Math.hypot(ring[i][0] - ring[i - 1][0], ring[i][1] - ring[i - 1][1]);
  }
  return L;
}

function processRoads(json) {
  const roads = [];
  for (const el of json.elements) {
    if (el.type !== 'way' || !Array.isArray(el.geometry)) continue;
    const kind = el.tags?.highway;
    if (!kind || !DRIVE.has(kind)) continue;
    const raw = el.geometry.filter((g) => g && Number.isFinite(g.lat) && Number.isFinite(g.lon)).map((g) => toLocal(g.lat, g.lon));
    if (raw.length < 2) continue;
    const pts = decimate(raw, 3);
    if (pts.length < 2) continue;
    roads.push({
      i: el.id,
      n: el.tags?.name ?? '',
      k: kind,
      o: el.tags?.oneway === 'yes' ? 1 : 0,
      p: pts,
    });
  }
  return roads;
}

function processBuildings(json) {
  const buildings = [];
  const pushRing = (ring, id, tags) => {
    if (ring.length < 4) return; // need >=4 incl. closing point
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      ring.push([first[0], first[1]]);
    }
    if (ringLength(ring) < 12) return; // skip sheds
    let pts = decimate(ring.slice(0, -1), 1.5);
    if (pts.length > 40) {
      const step = Math.ceil(pts.length / 40);
      pts = pts.filter((_, i) => i % step === 0);
    }
    if (pts.length < 3) return;
    const levels = parseFloat(tags?.['building:levels']);
    const h = Number.isFinite(levels)
      ? Math.min(48, Math.max(3.5, levels * 3.1))
      : 4 + hash01(id) * 10;
    buildings.push({ p: pts.map(([x, z]) => [Math.round(x * 100) / 100, Math.round(z * 100) / 100]), h: Math.round(h * 10) / 10 });
  };
  for (const el of json.elements) {
    if (el.type === 'way' && Array.isArray(el.geometry)) {
      if (!el.tags?.building) continue;
      const ring = el.geometry.filter((g) => g && Number.isFinite(g.lat)).map((g) => toLocal(g.lat, g.lon));
      pushRing(ring, el.id, el.tags);
    } else if (el.type === 'relation' && Array.isArray(el.members)) {
      const outer = el.members.find((m) => m.role === 'outer' && Array.isArray(m.geometry));
      if (!outer || !el.tags?.building) continue;
      const ring = outer.geometry.filter((g) => g && Number.isFinite(g.lat)).map((g) => toLocal(g.lat, g.lon));
      pushRing(ring, el.id, el.tags);
    }
  }
  return buildings;
}

console.log('Fetching OSM snapshot for central Bandung…');
const allJson = await fetchJson(ALL_Q, 'roads+buildings');
const roads = processRoads(allJson);
console.log(`  roads kept: ${roads.length}`);
const buildings = processBuildings(allJson);
console.log(`  buildings kept: ${buildings.length}`);

const payload = {
  meta: {
    bbox: BBOX,
    center: CENTER,
    mPerDegLat: M_PER_DEG_LAT,
    mPerDegLon: M_PER_DEG_LON,
    source: 'OpenStreetMap (Overpass API)',
    fetchedAt: new Date().toISOString(),
  },
  roads,
  buildings,
};

mkdirSync(dirname(OUT), { recursive: true });
const text = JSON.stringify(payload);
writeFileSync(OUT, text);
const kb = Math.round(statSync(OUT).size / 1024);
console.log(`Wrote ${OUT} (${kb} KB raw).`);
