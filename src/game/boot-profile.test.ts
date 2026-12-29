import { describe, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { NIGHTS } from '../constants';
import { City } from '../world/city';
import { buildGraph, snapNode } from '../world/graph';
import { generateNight } from './orders';
export { generateNight } from './orders';
import { mulberry32 } from '../rng';
import type { CityData } from '../types';

const HERE = dirname(fileURLToPath(import.meta.url));

describe('boot profiling (node)', () => {
  it('times each boot step on the baked snapshot', () => {
    const t0 = Date.now();
    const data = JSON.parse(readFileSync(join(HERE, '..', '..', 'public', 'data', 'city.json'), 'utf-8')) as CityData;
    console.log('load', Date.now() - t0, 'ms');

    const t1 = Date.now();
    const scene = new THREE.Scene();
    const city = new City(data);
    scene.add(city.group);
    console.log('City build', Date.now() - t1, 'ms');

    const t2 = Date.now();
    const graph = buildGraph(data.roads);
    console.log('graph', Date.now() - t2, 'ms • nodes', graph.nodes.length);

    const snap = snapNode(graph, 0, 0, 150);
    console.log('snap', snap, Date.now() - t2, 'ms');

    const t3 = Date.now();
    const spawn = { x: graph.nodes[snap ?? 0].x, z: graph.nodes[snap ?? 0].z };
    const plans = generateNight(mulberry32(1234), graph, spawn, NIGHTS[1]);
    console.log('generateNight', Date.now() - t3, 'ms • plans', plans.length);
  }, 20000);
});
