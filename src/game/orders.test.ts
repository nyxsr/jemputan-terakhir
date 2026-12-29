import { describe, expect, it } from 'vitest';
import { NIGHTS } from '../constants';
import { mulberry32 } from '../rng';
import { buildGraph } from '../world/graph';
import type { RoadData } from '../types';
import { generateNight } from './orders';

function grid(): RoadData[] {
  const roads: RoadData[] = [];
  const lines = [-1400, -700, 0, 700, 1400];
  const names = ['Merdeka', 'Braga', 'Asia Afrika', 'Dipatiukur', 'Cihampelas'];
  lines.forEach((c, i) => {
    roads.push({ i: i + 1, n: `Jalan ${names[i]}`, k: 'residential', o: 0, p: [[-1400, c], [1400, c]] });
    roads.push({ i: i + 11, n: `Jalan ${names[i]} Utara`, k: 'secondary', o: 0, p: [[c, -1400], [c, 1400]] });
  });
  return roads;
}

describe('night generation', () => {
  const g = buildGraph(grid());
  const plans = generateNight(mulberry32(42), g, { x: 0, z: 0 }, NIGHTS[1]);
  const plans0 = plans;

  it('produces the full night deck', () => {
    expect(plans.length).toBe(NIGHTS[1].orderCount);
  });

  it('has the right anomaly count and all anomalies have a tell', () => {
    const anoms = plans.filter((p) => p.def.kind === 'anom');
    expect(anoms.length).toBe(NIGHTS[1].anomalySlots);
    for (const a of anoms) expect(a.def.tell).not.toBeNull();
  });

  it('routes every order with positive length and ETA', () => {
    for (const p of plans) {
      expect(p.routeToDest.length).toBeGreaterThan(1);
      expect(p.def.routeLenM).toBeGreaterThan(0);
      expect(p.def.etaSec).toBeGreaterThan(0);
    }
  });

  it('gold fare is absurd; noise fare is expensive but safe', () => {
    // anomaly slots are shuffled, so find a seed whose deck contains goldfare
    let gold = null;
    let plans = plans0;
    for (let seed = 0; seed < 80 && !gold; seed++) {
      const p = generateNight(mulberry32(seed), g, { x: 0, z: 0 }, NIGHTS[1]);
      gold = p.find((x) => x.def.arch === 'goldfare') ?? null;
      if (gold) plans = p;
    }
    const noise = plans.find((p) => p.def.noise);
    expect(gold).not.toBeNull();
    expect(noise).toBeDefined();
    expect(gold!.def.fare).toBeGreaterThan(50_000);
    expect(noise!.def.tell).toBeNull();
    expect(gold!.def.fare).toBeGreaterThan(noise!.def.fare);
  });

  it('is deterministic per seed', () => {
    const again = generateNight(mulberry32(42), g, { x: 0, z: 0 }, NIGHTS[1]);
    expect(again.map((p) => p.def.id + p.def.tpl)).toEqual(plans.map((p) => p.def.id + p.def.tpl));
  });

  it('night 5 deck ends with the forced final order', () => {
    const p5 = generateNight(mulberry32(9), g, { x: 0, z: 0 }, NIGHTS[5]);
    expect(p5.length).toBe(NIGHTS[5].orderCount);
    const last = p5[p5.length - 1];
    expect(last.def.final).toBe(true);
    expect(last.def.kind).toBe('anom');
    expect(last.def.etaSec).toBeGreaterThan(60);
  });

  it('anomalies always come from the night pool', () => {
    for (const n of [1, 2, 4, 5]) {
      const pool = new Set(NIGHTS[n].pool);
      const p = generateNight(mulberry32(n * 7), g, { x: 0, z: 0 }, NIGHTS[n]);
      for (const a of p.filter((x) => x.def.kind === 'anom')) {
        expect(pool.has(a.def.arch!)).toBe(true);
      }
    }
  });
});
