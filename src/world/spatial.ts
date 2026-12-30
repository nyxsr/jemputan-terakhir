import * as THREE from 'three';

export const RENDER_CELL = 160;

export function renderCell(x: number, z: number): string {
  return `${Math.floor(x / RENDER_CELL)},${Math.floor(z / RENDER_CELL)}`;
}

/** Split non-indexed static geometry without changing vertex order within a cell. */
export function splitTriangles(geometry: THREE.BufferGeometry): THREE.BufferGeometry[] {
  const position = geometry.getAttribute('position');
  if (geometry.index || position.count % 3 !== 0) throw new Error('Expected non-indexed triangles');
  const cells = new Map<string, number[]>();
  for (let corner = 0; corner < position.count; corner += 3) {
    const key = renderCell(
      (position.getX(corner) + position.getX(corner + 1) + position.getX(corner + 2)) / 3,
      (position.getZ(corner) + position.getZ(corner + 1) + position.getZ(corner + 2)) / 3,
    );
    let triangles = cells.get(key);
    if (!triangles) cells.set(key, triangles = []);
    triangles.push(corner);
  }
  return Array.from(cells.values(), (triangles) => {
    const cell = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(geometry.attributes)) {
      const width = attribute.itemSize;
      const values = new Float32Array(triangles.length * width * 3);
      for (let i = 0; i < triangles.length; i++) {
        const from = triangles[i] * width;
        for (let j = 0; j < width * 3; j++) values[i * width * 3 + j] = attribute.array[from + j];
      }
      cell.setAttribute(name, new THREE.BufferAttribute(values, width, attribute.normalized));
    }
    return cell;
  });
}

export function addSpatialMesh(group: THREE.Group, mesh: THREE.Mesh, padding = 0): void {
  for (const geometry of splitTriangles(mesh.geometry)) {
    const cell = new THREE.Mesh(geometry, mesh.material);
    cell.castShadow = mesh.castShadow;
    cell.receiveShadow = mesh.receiveShadow;
    cell.renderOrder = mesh.renderOrder;
    geometry.computeBoundingSphere();
    geometry.boundingSphere!.radius += padding;
    geometry.computeBoundingBox();
    geometry.boundingBox!.expandByScalar(padding);
    group.add(cell);
  }
  mesh.geometry.dispose();
}

export function addSpatialInstances(group: THREE.Group, source: THREE.InstancedMesh, padding = 0): void {
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  const cells = new Map<string, number[]>();
  for (let i = 0; i < source.count; i++) {
    source.getMatrixAt(i, matrix);
    const key = renderCell(matrix.elements[12], matrix.elements[14]);
    let instances = cells.get(key);
    if (!instances) cells.set(key, instances = []);
    instances.push(i);
  }
  for (const indices of cells.values()) {
    const mesh = new THREE.InstancedMesh(source.geometry, source.material, indices.length);
    mesh.name = source.name;
    mesh.castShadow = source.castShadow;
    mesh.receiveShadow = source.receiveShadow;
    mesh.renderOrder = source.renderOrder;
    for (let i = 0; i < indices.length; i++) {
      source.getMatrixAt(indices[i], matrix);
      mesh.setMatrixAt(i, matrix);
      if (source.instanceColor) {
        source.getColorAt(indices[i], color);
        mesh.setColorAt(i, color);
      }
    }
    mesh.computeBoundingSphere();
    mesh.boundingSphere!.radius += padding;
    mesh.computeBoundingBox();
    mesh.boundingBox!.expandByScalar(padding);
    group.add(mesh);
  }
  source.dispose();
}

/** Index deterministic prop placement queries without changing their results. */
export function pointProximity(points: readonly { x: number; z: number }[]): (x: number, z: number, radius: number) => boolean {
  const size = 8;
  const cells = new Map<string, { x: number; z: number }[]>();
  for (const point of points) {
    const key = `${Math.floor(point.x / size)},${Math.floor(point.z / size)}`;
    let list = cells.get(key);
    if (!list) cells.set(key, list = []);
    list.push(point);
  }
  return (x, z, radius) => {
    for (let ix = Math.floor((x - radius) / size); ix <= Math.floor((x + radius) / size); ix++) {
      for (let iz = Math.floor((z - radius) / size); iz <= Math.floor((z + radius) / size); iz++) {
        const list = cells.get(`${ix},${iz}`);
        if (!list) continue;
        for (const p of list) {
          if ((p.x - x) ** 2 + (p.z - z) ** 2 < radius ** 2) return true;
        }
      }
    }
    return false;
  };
}
