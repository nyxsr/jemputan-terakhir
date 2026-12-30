#!/usr/bin/env node
/**
 * fetch-simready.mjs — unduh aset NVIDIA SimReady (CC-BY-4.0) yang terpilih
 * dari https://huggingface.co/datasets/nvidia/simready-assets, lalu konversi
 * ke GLB ringkas untuk web via scripts/simready_usd2glb.py (usd-core + Pillow
 * dijalankan dengan `uv run --with`).
 *
 * Yang diunduh per aset (cache di .simready-cache/, di-gitignore):
 *   - root stage  : simready_usd/sm_*_01.usda|.usd
 *   - payloads    : simready_usd/payloads/**  (.usda/.usd/.mdl — tanpa fisika)
 *   - tekstur     : simready_usd/Textures/**  (.png)
 *   - lisensi     : .metadata/LICENSE.txt
 * Yang buang: .thumbs, variants fisika (Physics/MuJoCo/Newton/PhysX/runnables),
 * source_assets, JSON packaging.
 *
 * Hasil akhir: public/assets/simready/<name>/model.glb (+ LICENSE.txt).
 *
 * Pemakaian:
 *   node scripts/fetch-simready.mjs            # unduh + konversi semua
 *   node scripts/fetch-simready.mjs --no-dl    # konversi ulang dari cache saja
 */

import { spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import https from 'node:https';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const REPO = 'nvidia/simready-assets';
const BASE = `https://huggingface.co/datasets/${REPO}`;
const API = `https://huggingface.co/api/datasets/${REPO}`;
const CACHE = '.simready-cache';
const OUT = 'public/assets/simready';

/**
 * Kurasi tema "street junk Bandung malam" (kesepakatan desain 2026-12-30).
 * tex: max tekstur (px). heavy: boleh 512 kalau total size membengkak.
 * fallback: kandidat cadangan kalau folder utama gagal (konversi/download).
 */
const ASSETS = [
  { folder: 'construction_trafficCone_18inch_a01', name: 'traffic-cone', tex: 512, tris: 4000, dyn: true },
  { folder: 'cleaning_garbageBag_b01', name: 'garbage-bag', tex: 512, tris: 5000, dyn: true },
  { folder: 'box_cardboard_open_a01', name: 'cardboard-box', tex: 512, tris: 3000, dyn: true },
  { folder: 'pallet_wood_recycled_a05', name: 'pallet', tex: 1024, tris: 9000, dyn: false },
  { folder: 'furniture_stool_woodenOld_b01', name: 'wooden-stool', tex: 1024, tris: 12000, dyn: false },
  { folder: 'drum_plastic_blue_a01', name: 'blue-drum', tex: 1024, tris: 12000, dyn: false },
  { folder: 'grocery_rice_sack_a01', name: 'rice-sack', tex: 1024, tris: 12000, dyn: false, checkUnbranded: true },
  { folder: 'vehicle_scooter_white_a01', name: 'scooter', tex: 1024, tris: 35000, heavy: true, dyn: false },
  {
    folder: 'lighting_taskLight_tripodFlood_a01', name: 'floodlight', tex: 512, tris: 60000, heavy: true, dyn: false,
    fallback: { folder: 'lighting_taskLight_portableWork_a01', tex: 512, tris: 60000 },
  },
];

const KEEP_DIR = [/^simready_usd\/payloads\//, /^simready_usd\/Textures\//];
const KEEP_ROOT = /^simready_usd\/sm_.+_01\.(usda|usd)$/;
const KEEP_FILE = /^\.metadata\/LICENSE\.txt$/;
const KEEP_EXT = /\.(usda|usd|mdl|png|txt)$/;
const SKIP_DIR = /\.thumbs\/|\/\.metadata\//; // thumbnail HF — buang
const SKIP_EXT = /\.(json)$/;

function wanted(relPath) {
  if (SKIP_DIR.test(relPath) || SKIP_EXT.test(relPath)) return false;
  if (KEEP_ROOT.test(relPath) || KEEP_FILE.test(relPath)) return true;
  if (!KEEP_EXT.test(relPath)) return false;
  return KEEP_DIR.some((re) => re.test(relPath));
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'user-agent': 'ojek-horror-fetch' } }, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`HTTP ${res.statusCode} untuk ${url}`));
        return;
      }
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => resolve(JSON.parse(buf)));
    }).on('error', reject);
  });
}

function download(url, dest, tries = 3) {
  return new Promise((resolve, reject) => {
    const attempt = (currentUrl, hop, n) => {
      const file = createWriteStream(dest);
      const req = https.get(currentUrl, { headers: { 'user-agent': 'ojek-horror-fetch' } }, (res) => {
        if (res.statusCode === 301 || res.statusCode === 302 || res.statusCode === 303 || res.statusCode === 307 || res.statusCode === 308) {
          const loc = res.headers.location;
          res.resume(); // buang body redirect
          file.close(() => {
            if (!loc || hop >= 6) {
              reject(new Error(`redirect berlebihan untuk ${url}`));
              return;
            }
            attempt(new URL(loc, currentUrl).toString(), hop + 1, n);
          });
          return;
        }
        if (res.statusCode === 429) {
          // rate-limited HF: tunggu dengan backoff eksponensial
          res.resume();
          file.close(() => {
            if (n < tries) setTimeout(() => attempt(currentUrl, hop, n + 1), 4000 * 2 ** (n - 1));
            else reject(new Error(`HTTP 429 rate-limited untuk ${url}`));
          });
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          file.close(() => { if (n < tries) attempt(currentUrl, hop, n + 1); else reject(new Error(`HTTP ${res.statusCode} untuk ${url}`)); });
          return;
        }
        res.pipe(file);
        file.on('finish', () => file.close(resolve));
        file.on('error', () => { file.close(); if (n < tries) attempt(currentUrl, hop, n + 1); else reject(new Error(`write error ${url}`)); });
      });
      req.on('error', () => { file.close(); if (n < tries) attempt(currentUrl, hop, n + 1); else reject(new Error(`network error ${url}`)); });
    };
    attempt(url, 0, 1);
  });
}

async function listAsset(folder) {
  const files = [];
  let cursor = null;
  for (;;) {
    const url = `${API}/tree/main/${encodeURIComponent(folder)}?recursive=true&expand=false${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const page = await fetchJson(url);
    for (const e of page) if (e.type === 'file') files.push({ path: e.path, size: e.size });
    if (page.length >= 1000) {
      // halaman penuh → cari cursor dari entri terakhir (API HF: pagination via Link header tak terlihat di sini; urutkan pakai path terakhir)
      cursor = page[page.length - 1].path;
    } else break;
  }
  return files;
}

async function fetchAsset(folder) {
  const list = await listAsset(folder);
  const keep = list.filter((f) => wanted(f.path.slice(folder.length + 1)));
  let bytes = 0;
  let done = 0;
  const queue = keep.filter((f) => {
    const dest = path.join(CACHE, f.path);
    return !existsSync(dest) || statSync(dest).size !== f.size;
  });
  console.log(`[${folder}] ${keep.length} file (${(keep.reduce((s, f) => s + f.size, 0) / 1e6).toFixed(1)} MB), unduh ${queue.length}`);
  const workers = Array.from({ length: 3 }, async () => {
    for (;;) {
      const f = queue.shift();
      if (!f) return;
      const dest = path.join(CACHE, f.path);
      mkdirSync(path.dirname(dest), { recursive: true });
      // resolve/main → 302 ke CDN; https.get tidak mengikuti redirect otomatis
      await download(`${BASE}/resolve/main/${f.path}`, dest);
      await sleep(120); // throttle: hindari rate-limit HF
      bytes += f.size;
      done++;
      if (done % 10 === 0) console.log(`[${folder}] ${done}/${keep.length}`);
    }
  });
  await Promise.all(workers);
  return keep;
}

async function convert(asset, texOverride) {
  const outDir = path.join(OUT, asset.name);
  mkdirSync(outDir, { recursive: true });
  const src = path.join(CACHE, asset.folder, 'simready_usd');
  const root = listRootStage(src);
  if (!root) throw new Error(`root stage tidak ditemukan di ${src}`);
  const tex = texOverride ?? asset.tex;
  const r = spawnSync('uv', [
    'run', '--python', '3.12', '--with', 'usd-core', '--with', 'pillow', '--with', 'numpy', '--with', 'pymeshlab',
    'python', 'scripts/simready_usd2glb.py', root, path.join(outDir, 'model.glb'),
    String(tex), String(asset.tris ?? 50000),
  ], {
    stdio: 'inherit',
    // sandbox bisa membuat ~/.cache read-only — simpan cache uv & python di workspace
    env: {
      ...process.env,
      UV_CACHE_DIR: path.resolve('.simready-cache/.uv-cache'),
      UV_PYTHON_INSTALL_DIR: path.resolve('.simready-cache/.uv-python'),
    },
  });
  if (r.status !== 0) throw new Error(`konversi gagal untuk ${asset.name} (exit ${r.status})`);
  const lic = path.join(CACHE, asset.folder, '.metadata', 'LICENSE.txt');
  if (existsSync(lic)) await writeFile(path.join(outDir, 'LICENSE.txt'), await readFile(lic));
  const size = statSync(path.join(outDir, 'model.glb')).size;
  console.log(`[${asset.name}] GLB ${(size / 1e6).toFixed(2)} MB → ${outDir}`);
  return size;
}

function listRootStage(dir) {
  // root disimpan sebagai simready_usd/sm_*_01.usda|.usd
  for (const f of readdirSync(dir)) {
    if (/^sm_.+_01\.(usda|usd)$/.test(f)) return path.join(dir, f);
  }
  return null;
}

async function main() {
  const noDl = process.argv.includes('--no-dl');
  mkdirSync(CACHE, { recursive: true });
  mkdirSync(OUT, { recursive: true });
  let total = 0;
  for (const asset of ASSETS) {
    let folder = asset.folder;
    let tex = asset.tex;
    try {
      if (!noDl) await fetchAsset(folder);
      total += await convert({ ...asset, folder }, tex);
    } catch (err) {
      if (asset.fallback) {
        console.warn(`⚠ ${folder} gagal (${err.message}); coba fallback ${asset.fallback.folder}`);
        try {
          if (!noDl) await fetchAsset(asset.fallback.folder);
          folder = asset.fallback.folder;
          tex = asset.fallback.tex;
          total += await convert({ ...asset, folder }, tex);
          continue;
        } catch (err2) {
          console.warn(`⚠ fallback juga gagal: ${err2.message}`);
        }
      }
      console.error(`✗ ${asset.name}: ${err.message}`);
    }
  }
  console.log(`\nTotal hasil: ${(total / 1e6).toFixed(2)} MB (budget 15 MB)`);
  if (total > 15e6) console.warn('⚠ melewati budget 15 MB — pertimbangkan tex 512 untuk aset heavy');
}

main().catch((e) => { console.error(e); process.exit(1); });
