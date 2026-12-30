import { describe, expect, it } from 'vitest';
import { buildSimReady, computeKnock, stepKnock, type SimReadyContext } from './simready';
import type { RoadData } from '../types';

/** hash deterministik sederhana untuk test */
const stubRand = (n: number): number => {
  const h = Math.imul(Math.abs(Math.round(n)) + 7, 7919) >>> 0;
  return (h % 10000) / 10000;
};

function stubCtx(rings: number[][][]): SimReadyContext {
  return {
    rand: stubRand,
    curbH: 0.15,
    sidewalkW: 2.4,
    roadProbe: () => ({ d: 3.6, hw: 2.8 }), // selalu di dalam band trotoar, jauh dari jalan lain
    addRectCollider: (ring) => rings.push(ring),
    lamps: [{ x: 5, z: 0 }],
    emissiveFx: true,
  };
}

/** jalan lurus sepanjang `len` meter */
function longRoad(len: number, i = 1): RoadData {
  const p: number[][] = [];
  for (let x = 0; x <= len; x += 10) p.push([x, 0]);
  return { i, n: 'Jl. Test', k: 'residential', o: 0, p };
}

describe('computeKnock (fisika massa knock-away)', () => {
  it('impulse membesar dengan kecepatan (∝ speed01)', () => {
    const slow = computeKnock(0.05, 1, 0, 1, 0, 0.5);
    const fast = computeKnock(1.0, 1, 0, 1, 0, 0.5);
    const mag = (k: { vx: number; vz: number }) => Math.hypot(k.vx, k.vz);
    expect(mag(fast)).toBeGreaterThan(mag(slow));
    expect(mag(slow)).toBeGreaterThan(0.5);
  });

  it('arah impulse condong ke arah gerak motor', () => {
    const k = computeKnock(0.8, 1, 0, 0, 1, 0.5); // motor menuju +x, prop di samping
    expect(k.vx).toBeGreaterThan(k.vz);
    expect(k.vy).toBeGreaterThan(0); // selalu ada hop
  });

  it('komponen radial mendorong menjauh dari motor', () => {
    // motor menuju +z; prop di belakang (radial -z) harus mendapat dorongan
    // lebih kecil ke +z dibanding prop di depan (radial +z)
    const behind = computeKnock(0.6, 0, 1, 0, -1, 0.1);
    const ahead = computeKnock(0.6, 0, 1, 0, 1, 0.1);
    expect(behind.vz).toBeLessThan(ahead.vz);
  });
});

describe('stepKnock (integrasi knock-away)', () => {
  it('settle dalam langkah terbatas, tilt maksimal ≤ tipTilt, posisi finite', () => {
    const k = computeKnock(1.0, 1, 0, 0, 1, 0.5);
    k.tiltV = (Math.PI / 2 * 0.9) * (2.2 + 1.0 * 3.5);
    let settled = false;
    let steps = 0;
    const tipTilt = Math.PI / 2 * 0.9;
    while (steps < 600 && !settled) {
      settled = stepKnock(k, 1 / 30, tipTilt);
      expect(k.tilt).toBeLessThanOrEqual(tipTilt + 1e-9);
      expect(Number.isFinite(k.x + k.z + k.tilt)).toBe(true);
      steps++;
    }
    expect(settled).toBe(true);
    expect(k.tilt).toBeGreaterThanOrEqual(tipTilt * 0.95); // rebah penuh dan tetap rebah
    expect(k.vx + k.vz).toBe(0); // kecepatan nol saat settle
  });

  it('kondisi diam tetap diam (settled langsung)', () => {
    const k = computeKnock(0, 1, 0, 1, 0, 0.5);
    k.vx = 0;
    k.vz = 0;
    k.vy = 0;
    expect(stepKnock(k, 0.016, 1.4)).toBe(true);
  });
});

describe('buildSimReady (penempatan deterministik)', () => {
  const road = longRoad(600);

  it('menghasilkan collider untuk prop statis, sama persis antar build', () => {
    const ringsA: number[][][] = [];
    const ringsB: number[][][] = [];
    const a = buildSimReady([road], stubCtx(ringsA), { dyn: true });
    buildSimReady([road], stubCtx(ringsB), { dyn: true });
    expect(ringsA.length).toBeGreaterThan(0);
    expect(ringsA).toEqual(ringsB); // deterministik (hash-seeded)
    expect(a.debugDyn().length).toBeGreaterThan(0);
  });

  it('prop dinamis ter-knock saat motor menabrak, lalu reset ke posisi semula', () => {
    const rings: number[][][] = [];
    const world = buildSimReady([road], stubCtx(rings), { dyn: true });
    const dyn = world.debugDyn().filter((d) => d.phase === 'idle');
    expect(dyn.length).toBeGreaterThan(0);
    const d = dyn[0];

    // motor menutupi prop, melaju cepat ke arah prop
    let knocked = false;
    for (let i = 0; i < 30 && !knocked; i++) {
      world.update(1 / 60, d.x, d.z, 10, 0, i / 60);
      knocked = world.debugDyn().some((s) => s.phase !== 'idle');
    }
    expect(knocked).toBe(true);

    // meluruh sampai settle
    for (let i = 0; i < 600; i++) world.update(1 / 30, -9999, -9999, 0, 0, i / 30);
    const after = world.debugDyn();
    expect(after.every((s) => s.phase !== 'fly')).toBe(true);
    const moved = after.some((s) => Math.hypot(s.x - s.homeX, s.z - s.homeZ) > 0.05);
    expect(moved).toBe(true);

    // reset malam: semua kembali ke home
    world.reset();
    const reset = world.debugDyn();
    for (const s of reset) {
      expect(s.phase).toBe('idle');
      expect(Math.hypot(s.x - s.homeX, s.z - s.homeZ)).toBeLessThan(1e-6);
    }
  });

  it('&nodyn: fisika massa mati — tidak ada yang ter-knock', () => {
    const world = buildSimReady([road], stubCtx([]), { dyn: false });
    const dyn = world.debugDyn().filter((d) => d.phase === 'idle');
    for (let i = 0; i < 30; i++) {
      const d = dyn[0];
      world.update(1 / 60, d.x, d.z, 13, 0, i / 60);
    }
    expect(world.debugDyn().every((s) => s.phase === 'idle')).toBe(true);
  });
});
