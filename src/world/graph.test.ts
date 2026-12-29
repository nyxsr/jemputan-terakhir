import { describe, expect, it } from 'vitest';
import { buildGraph, routePath, snapNode } from './graph';
import type { RoadData } from '../types';

function hStreet(name: string, z: number, oneway = false): RoadData {
  return { i: z + 1000, n: name, k: 'residential', o: oneway ? 1 : 0, p: [[-1500, z], [0, z], [1500, z]] };
}

function vStreet(name: string, x: number): RoadData {
  return { i: x + 5000, n: name, k: 'residential', o: 0, p: [[x, -1500], [x, 0], [x, 1500]] };
}

const roads = [
  hStreet('Jalan Merdeka', -700),
  hStreet('Jalan Braga', 0),
  hStreet('Jalan Asia Afrika', 700),
  vStreet('Jalan Dipatiukur', -700),
  vStreet('Jalan Sumur Bandung', 0),
  vStreet('Jalan Cihampelas', 700),
];

describe('road graph', () => {
  const g = buildGraph(roads);

  it('merges intersections into shared nodes', () => {
    // 3 horizontal + 3 vertical lines = 9 intersections + endpoints
    expect(g.nodes.length).toBeGreaterThan(9);
    const center = snapNode(g, 0, 0, 5);
    expect(center).not.toBeNull();
    expect(g.nodes[center!].edges.length).toBe(4);
  });

  it('routes between corners', () => {
    const a = snapNode(g, -1500, -1500, 10)!;
    const b = snapNode(g, 1500, 1500, 10)!;
    const path = routePath(g, a, b);
    expect(path).not.toBeNull();
    expect(path![0]).toBe(a);
    expect(path![path!.length - 1]).toBe(b);
  });

  it('respects one-way streets', () => {
    const oneway: RoadData[] = [
      { i: 9901, n: 'One Way', k: 'residential', o: 1, p: [[0, 0], [100, 0], [200, 0]] },
    ];
    const og = buildGraph(oneway);
    const a = snapNode(og, 0, 0, 5)!;
    const b = snapNode(og, 200, 0, 5)!;
    expect(routePath(og, a, b)).not.toBeNull();
    expect(routePath(og, b, a)).toBeNull();
  });

  it('snaps nearby points to the network', () => {
    const s = snapNode(g, 12, -8, 30);
    expect(s).not.toBeNull();
    expect(Math.hypot(g.nodes[s!].x - 12, g.nodes[s!].z + 8)).toBeLessThan(30);
  });
});
