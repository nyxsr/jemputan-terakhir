import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CityOcclusion } from './occlusion';
import { pointProximity, splitTriangles } from './spatial';

describe('spatial scene batching', () => {
  it('keeps triangles and UVs intact when a triangle crosses a cell boundary', () => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([
      -2, 0, 0, 4, 0, 0, 2, 0, 4,
      160, 0, 0, 162, 0, 0, 161, 0, 4,
    ], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1], 2));
    const cells = splitTriangles(geo);
    expect(cells).toHaveLength(2);
    expect(Array.from(cells[0].getAttribute('position').array)).toEqual([-2, 0, 0, 4, 0, 0, 2, 0, 4]);
    expect(Array.from(cells[1].getAttribute('uv').array)).toEqual([1, 0, 1, 1, 0, 1]);
  });

  it('checks proximity across positive and negative cell boundaries', () => {
    const near = pointProximity([{ x: -8.2, z: 7.8 }, { x: 8.2, z: 8.1 }]);
    expect(near(-7.8, 8.2, 0.6)).toBe(true);
    expect(near(7.9, 7.9, 0.4)).toBe(true);
    expect(near(-7.8, 8.2, 0.5)).toBe(false);
  });

  it('restores fully occluded objects per camera and preserves shadows and partial visibility', () => {
    const occlusion = new CityOcclusion();
    occlusion.addWalls([[-10, -8], [10, -8], [10, 0], [-10, 0]], 7);
    const makeMesh = (x: number, y: number, castsShadow = false) => {
      const box = new THREE.BoxGeometry(2, 2, 2);
      box.computeBoundingBox();
      const mesh = new THREE.Mesh(box);
      mesh.position.set(x, y, -12);
      mesh.castShadow = castsShadow;
      mesh.updateMatrixWorld();
      return mesh;
    };
    const hidden = makeMesh(0, 2);
    const exposed = makeMesh(0, 24);
    const shadow = makeMesh(0, 2, true);
    const camera = new THREE.PerspectiveCamera(100, 1, 0.1, 100);
    camera.position.set(0, 2, 4);
    camera.updateMatrixWorld();
    occlusion.begin(camera, [hidden, exposed, shadow]);
    expect(hidden.visible).toBe(false);
    expect(exposed.visible).toBe(true);
    expect(shadow.visible).toBe(true);
    camera.position.set(0, -2, 4);
    camera.updateMatrixWorld();
    occlusion.begin(camera, [hidden, exposed, shadow]);
    expect(hidden.visible).toBe(true);
  });
});
