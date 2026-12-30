import * as THREE from 'three';

/**
 * Procedural PBR texture factory — albedo + roughness + Sobel-derived normal
 * maps generated on canvas (headless/test fallback: flat DataTextures).
 * Everything is authored in linear-ish greys; vertex colours / material colour
 * provide the tint so one set serves the whole merged city mesh.
 */

export interface PBRSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

function hash01(n: number): number {
  let h = (n | 0) * 2654435761;
  h ^= h >>> 13;
  h = Math.imul(h, 1274126177) >>> 0;
  return (h % 10000) / 10000;
}

/** Smooth value noise sampled on a canvas pixel grid (deterministic). */
function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash01(xi * 57 + yi * 131 + seed * 7919);
  const b = hash01((xi + 1) * 57 + yi * 131 + seed * 7919);
  const c = hash01(xi * 57 + (yi + 1) * 131 + seed * 7919);
  const d = hash01((xi + 1) * 57 + (yi + 1) * 131 + seed * 7919);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function finish(tex: THREE.Texture, srgb: boolean): THREE.Texture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 16;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Convert a height field to a tangent-space normal map (DataTexture, linear). */
function heightToNormal(height: Float32Array, size: number, strength: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const at = (x: number, y: number): number =>
    height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const dy = (at(x, y - 1) - at(x, y + 1)) * strength;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      data[i] = Math.round((dx * inv * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((dy * inv * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function fallbackSet(base: [number, number, number]): PBRSet {
  const data = new Uint8Array([base[0], base[1], base[2], 255]);
  const flat = new THREE.DataTexture(data, 1, 1);
  flat.needsUpdate = true;
  return { map: flat, normalMap: heightToNormal(new Float32Array(4).fill(0.5), 2, 1), roughnessMap: flat };
}

/**
 * Second tiling layer (micro detail): fine value-noise grain with speckle,
 * sampled at a much higher frequency than the base map so close-up surfaces
 * stay crisp. Linear (data) texture — multiplies albedo, never tinted.
 */
export function makeDetailTexture(): THREE.Texture {
  try {
    const S = 256;
    const data = new Uint8Array(S * S * 4);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const n = valueNoise(x / 3.1, y / 3.1, 61) * 0.55
          + valueNoise(x / 1.4, y / 1.4, 83) * 0.45;
        const g = Math.round(96 + n * 92);
        const i = (y * S + x) * 4;
        data[i] = g;
        data[i + 1] = g;
        data[i + 2] = g;
        data[i + 3] = 255;
      }
    }
    const tex = new THREE.DataTexture(data, S, S);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  } catch {
    const data = new Uint8Array([128, 128, 128, 255]);
    const tex = new THREE.DataTexture(data, 1, 1);
    tex.needsUpdate = true;
    return tex;
  }
}

/**
 * Inject a micro-detail albedo layer into a MeshStandardMaterial: the detail
 * texture is sampled at `scale` × the map UV and modulates diffuse color.
 * Cheap (one extra texture fetch) and keeps streets sharp near the camera.
 */
export function applyDetailLayer(mat: THREE.MeshStandardMaterial, tex: THREE.Texture, scale: number, strength: number): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.tDetail = { value: tex };
    shader.uniforms.uDetailScale = { value: scale };
    shader.uniforms.uDetailStrength = { value: strength };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tDetail;\nuniform float uDetailScale;\nuniform float uDetailStrength;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          float det = texture2D(tDetail, vMapUv * uDetailScale).r;
          diffuseColor.rgb *= mix(vec3(1.0), vec3(det * 2.1), uDetailStrength);
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'detail-layer';
}

/** Terracotta genteng (clay roof tiles): overlapping rows, weathered patches. */
export function makeRoofTiles(): PBRSet {
  try {
    const S = 512;
    const ROW = 32; // 16 tile rows per tile → row ≈ 0.11 m at a 1.8 m tile
    const canvas = document.createElement('canvas');
    canvas.width = S;
    canvas.height = S;
    const ctx = canvas.getContext('2d')!;
    const rough = document.createElement('canvas');
    rough.width = S;
    rough.height = S;
    const rctx = rough.getContext('2d')!;
    const height = new Float32Array(S * S);
    for (let y = 0; y < S; y++) {
      const row = Math.floor(y / ROW);
      const ty = (y % ROW) / ROW; // 0 = row top (exposed curve), 1 = overlapped by next row
      for (let x = 0; x < S; x++) {
        // convex tile cross-section: bright crest at row center
        const crest = Math.sin(ty * Math.PI);
        const wear = valueNoise(x / 9 + row * 13, y / 9, 71) * 0.5 + valueNoise(x / 2.6, y / 2.6, 91) * 0.5;
        const tint = 0.72 + wear * 0.5;
        const r = Math.round(118 * tint + crest * 26);
        const g = Math.round(66 * tint + crest * 14);
        const b = Math.round(48 * tint + crest * 9);
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(x, y, 1, 1);
        const rr = Math.round(120 + wear * 70 - crest * 26);
        rctx.fillStyle = `rgb(${rr},${rr},${rr})`;
        rctx.fillRect(x, y, 1, 1);
        height[y * S + x] = crest * 0.85 + wear * 0.15;
      }
    }
    // vertical joints between tiles every 64px (recessed + darker)
    for (let p = 0; p < S; p += 64) {
      for (let y = 0; y < S; y++) {
        ctx.fillStyle = 'rgba(26,16,10,0.8)';
        ctx.fillRect(p, y, 3, 1);
        rctx.fillStyle = 'rgba(90,60,50,0.7)';
        rctx.fillRect(p, y, 3, 1);
        height[y * S + ((p + 1) % S)] -= 0.4;
      }
    }
    // moss/damp blotches near row overlaps
    for (let i = 0; i < 26; i++) {
      const x = hash01(i * 37 + 3) * S;
      const y = (Math.floor(hash01(i * 53 + 7) * 16) + 0.7) * ROW;
      const r = 4 + hash01(i * 71) * 14;
      ctx.fillStyle = 'rgba(52,74,38,0.30)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      rctx.fillStyle = 'rgba(160,160,120,0.35)';
      rctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      rctx.fill();
    }
    return {
      map: finish(new THREE.CanvasTexture(canvas), true),
      normalMap: heightToNormal(height, S, 2.9),
      roughnessMap: finish(new THREE.CanvasTexture(rough), false),
    };
  } catch {
    return fallbackSet([118, 66, 48]);
  }
}

/** Wet night asphalt: aggregate speckle, tar patches, hairline cracks, oil stains. */
export function makeAsphalt(): PBRSet {
  try {
    const S = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = S;
    canvas.height = S;
    const ctx = canvas.getContext('2d')!;
    const rough = document.createElement('canvas');
    rough.width = S;
    rough.height = S;
    const rctx = rough.getContext('2d')!;
    const height = new Float32Array(S * S);

    // mottled base
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const n = valueNoise(x / 16, y / 16, 11) * 0.40
          + valueNoise(x / 4.5, y / 4.5, 29) * 0.35
          + valueNoise(x / 1.6, y / 1.6, 41) * 0.25;
        const g = 66 + n * 62;
        ctx.fillStyle = `rgb(${g | 0},${(g + 2) | 0},${(g + 5) | 0})`;
        ctx.fillRect(x, y, 1, 1);
        height[y * S + x] = n;
        const r = 150 + n * 80;
        rctx.fillStyle = `rgb(${r | 0},${r | 0},${r | 0})`;
        rctx.fillRect(x, y, 1, 1);
      }
    }
    // aggregate chips (bright speckle, slightly raised, a touch smoother)
    for (let i = 0; i < 9000; i++) {
      const x = hash01(i * 3 + 1) * S;
      const y = hash01(i * 7 + 5) * S;
      const s = 1 + hash01(i * 11 + 9) * 1.8;
      const g = 105 + hash01(i * 13) * 95;
      ctx.fillStyle = `rgb(${g | 0},${g | 0},${(g + 6) | 0})`;
      ctx.fillRect(x, y, s, s);
      height[Math.floor(y) * S + Math.floor(x)] += 0.24;
      rctx.fillStyle = 'rgb(150,150,150)';
      rctx.fillRect(x, y, s, s);
    }
    // tar repair patches (darker, smoother → wet sheen under lamps)
    for (let i = 0; i < 22; i++) {
      const x = hash01(i * 31 + 2) * S;
      const y = hash01(i * 37 + 4) * S;
      const w = 24 + hash01(i * 41) * 90;
      const h = 12 + hash01(i * 43) * 40;
      ctx.fillStyle = 'rgba(24,26,30,0.55)';
      ctx.beginPath();
      ctx.ellipse(x, y, w, h, hash01(i * 47) * 3.1, 0, Math.PI * 2);
      ctx.fill();
      rctx.fillStyle = 'rgba(70,70,70,0.75)';
      rctx.beginPath();
      rctx.ellipse(x, y, w, h, hash01(i * 47) * 3.1, 0, Math.PI * 2);
      rctx.fill();
    }
    // oil drips — very smooth (dark + low roughness)
    for (let i = 0; i < 60; i++) {
      const x = hash01(i * 53 + 7) * S;
      const y = hash01(i * 59 + 3) * S;
      const r = 3 + hash01(i * 61) * 8;
      ctx.fillStyle = 'rgba(12,13,16,0.5)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      rctx.fillStyle = 'rgba(38,38,38,0.85)';
      rctx.beginPath();
      rctx.arc(x, y, r, 0, Math.PI * 2);
      rctx.fill();
    }
    // hairline cracks (dark, recessed)
    for (let i = 0; i < 34; i++) {
      let x = hash01(i * 67 + 1) * S;
      let y = hash01(i * 71 + 2) * S;
      let a = hash01(i * 73) * Math.PI * 2;
      ctx.strokeStyle = 'rgba(10,10,12,0.7)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      const steps = 5 + Math.floor(hash01(i * 79) * 8);
      for (let s = 0; s < steps; s++) {
        a += (hash01(i * 83 + s) - 0.5) * 1.2;
        x += Math.cos(a) * 14;
        y += Math.sin(a) * 14;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
      for (let s = 0; s < steps; s++) {
        const cx = Math.floor(x - Math.cos(a) * 14 * s);
        const cy = Math.floor(y - Math.sin(a) * 14 * s);
        if (cx >= 0 && cx < S && cy >= 0 && cy < S) height[cy * S + cx] -= 0.22;
      }
    }
    return {
      map: finish(new THREE.CanvasTexture(canvas), true),
        normalMap: heightToNormal(height, S, 3.1),
      roughnessMap: finish(new THREE.CanvasTexture(rough), false),
    };
  } catch {
    return fallbackSet([64, 66, 70]);
  }
}

/** Old concrete: slab grid grooves, mottling, damp stains — for the ground plane. */
export function makeConcrete(): PBRSet {
  try {
    const S = 512;
    const canvas = document.createElement('canvas');
    canvas.width = S;
    canvas.height = S;
    const ctx = canvas.getContext('2d')!;
    const rough = document.createElement('canvas');
    rough.width = S;
    rough.height = S;
    const rctx = rough.getContext('2d')!;
    const height = new Float32Array(S * S);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const n = valueNoise(x / 14, y / 14, 5) * 0.65 + valueNoise(x / 3, y / 3, 23) * 0.35;
        const g = 96 + n * 52;
        ctx.fillStyle = `rgb(${g | 0},${(g - 2) | 0},${(g - 6) | 0})`;
        ctx.fillRect(x, y, 1, 1);
        height[y * S + x] = n * 0.7;
        const r = 185 + n * 50;
        rctx.fillStyle = `rgb(${r | 0},${r | 0},${r | 0})`;
        rctx.fillRect(x, y, 1, 1);
      }
    }
    // slab grooves every 128px (recessed, darker, smoother damp edges)
    const CELL = 128;
    for (let p = 0; p < S; p += CELL) {
      for (let q = 0; q < S; q++) {
        for (const [gx, gy] of [[p, q], [q, p]] as const) {
          ctx.fillStyle = 'rgba(30,30,32,0.8)';
          ctx.fillRect(gx, gy, 3, 2);
          rctx.fillStyle = 'rgba(120,120,120,0.6)';
          rctx.fillRect(gx, gy, 3, 2);
          height[gy * S + gx] -= 0.3;
        }
      }
    }
    // damp blotches
    for (let i = 0; i < 16; i++) {
      const x = hash01(i * 91 + 3) * S;
      const y = hash01(i * 97 + 5) * S;
      const r = 18 + hash01(i * 101) * 46;
      ctx.fillStyle = 'rgba(38,42,46,0.35)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      rctx.fillStyle = 'rgba(110,110,110,0.5)';
      rctx.beginPath();
      rctx.arc(x, y, r, 0, Math.PI * 2);
      rctx.fill();
    }
    return {
      map: finish(new THREE.CanvasTexture(canvas), true),
      normalMap: heightToNormal(height, S, 1.8),
      roughnessMap: finish(new THREE.CanvasTexture(rough), false),
    };
  } catch {
    return fallbackSet([70, 70, 72]);
  }
}

/**
 * Facade normal map matching makeFacadeTexture(): each 64px cell gets a
 * recessed window opening, protruding sill, floor-slab seams and a raised
 * AC box / balcony rail where the albedo draws them. 256px = 4×4 cells.
 */
export function makeFacadeNormal(): THREE.Texture {
  try {
    const S = 256;
    const CELL = 64;
    const height = new Float32Array(S * S);
    const set = (x: number, y: number, v: number): void => {
      const xx = ((x % S) + S) % S;
      const yy = ((y % S) + S) % S;
      height[yy * S + xx] = v;
    };
    for (let cy = 0; cy < 4; cy++) {
      for (let cx = 0; cx < 4; cx++) {
        const x0 = cx * CELL;
        const y0 = cy * CELL;
        const r = hash01(cx * 127 + cy * 397 + 7);
        // floor slab seam (bottom of cell)
        for (let y = y0 + CELL - 4; y < y0 + CELL; y++) {
          for (let x = x0; x < x0 + CELL; x++) set(x, y, 0.34);
        }
        // window opening: recessed with soft bevel
        const wx = x0 + 19;
        const wy = y0 + 14;
        const ww = 26;
        const wh = 28;
        for (let y = wy - 3; y < wy + wh + 3; y++) {
          for (let x = wx - 3; x < wx + ww + 3; x++) {
            const ex = Math.max(wx - x, x - (wx + ww - 1), 0);
            const ey = Math.max(wy - y, y - (wy + wh - 1), 0);
            const edge = Math.max(ex, ey);
            const depth = edge >= 3 ? 0.62 : edge >= 1 ? 0.5 - (3 - edge) * 0.045 : 0.3;
            set(x, y, depth);
          }
        }
        // sill under the window
        for (let y = wy + wh; y < wy + wh + 4; y++) {
          for (let x = wx - 4; x < wx + ww + 4; x++) set(x, y, 0.78);
        }
        // AC unit
        if (r >= 0.18 && r < 0.3) {
          for (let y = wy + wh + 4; y < wy + wh + 13; y++) {
            for (let x = wx + 3; x < wx + 21; x++) set(x, y, 0.68);
          }
        }
        // balcony rail
        if (r >= 0.52 && r < 0.62) {
          for (let y = wy + wh + 2; y < wy + wh + 13; y++) {
            const inRail = (y - (wy + wh + 2)) % 3 < 1.4 || x0 < 0; // slats + posts
            for (let x = wx - 4; x < wx + ww + 4; x++) {
              if (inRail || x < wx - 2 || x > wx + ww + 1) set(x, y, 0.72);
            }
          }
        }
      }
    }
    return heightToNormal(height, S, 3.2);
  } catch {
    return heightToNormal(new Float32Array(4).fill(0.5), 2, 1);
  }
}
