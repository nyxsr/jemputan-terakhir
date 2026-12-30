import * as THREE from 'three';

interface Wall {
  x: number;
  z: number;
  dx: number;
  dz: number;
  length: number;
  height: number;
}

const CELL = 32;
const WALL_INSET = 0.3;
const SEARCH_CELLS = 1;
const MAX_WALLS = 12;
const key = (x: number, z: number) => `${x},${z}`;

export class CityOcclusion {
  private readonly grid = new Map<string, Wall[]>();
  private readonly candidates: Wall[] = [];
  private readonly changed: THREE.Mesh[] = [];
  private readonly bounds = new THREE.Box3();
  private readonly frustum = new THREE.Frustum();
  private readonly projection = new THREE.Matrix4();
  private readonly eye = new THREE.Vector3();

  addWalls(ring: number[][], height: number): void {
    if (height < 4) return;
    for (let i = 0; i < ring.length; i++) {
      const [x, z] = ring[i];
      const [endX, endZ] = ring[(i + 1) % ring.length];
      const length = Math.hypot(endX - x, endZ - z);
      if (length < 8) continue;
      const wall = { x, z, dx: (endX - x) / length, dz: (endZ - z) / length, length, height };
      for (let ix = Math.floor(Math.min(x, endX) / CELL); ix <= Math.floor(Math.max(x, endX) / CELL); ix++) {
        for (let iz = Math.floor(Math.min(z, endZ) / CELL); iz <= Math.floor(Math.max(z, endZ) / CELL); iz++) {
          const cell = key(ix, iz);
          let walls = this.grid.get(cell);
          if (!walls) this.grid.set(cell, walls = []);
          walls.push(wall);
        }
      }
    }
  }

  begin(camera: THREE.Camera, meshes: readonly THREE.Mesh[]): void {
    this.end();
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    // The reflected camera sees through a clipped plane. Its occluders need a
    // separate clip-space test, so it uses ordinary frustum culling.
    if (this.eye.y <= WALL_INSET || this.eye.y > 12) return;

    const { x, y, z } = this.eye;
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    this.candidates.length = 0;
    for (let ix = cx - SEARCH_CELLS; ix <= cx + SEARCH_CELLS; ix++) {
      for (let iz = cz - SEARCH_CELLS; iz <= cz + SEARCH_CELLS; iz++) {
        const walls = this.grid.get(key(ix, iz));
        if (!walls) continue;
        for (const wall of walls) {
          const outwardDistance = (x - wall.x) * wall.dz - (z - wall.z) * wall.dx;
          if (outwardDistance <= 0.5 || outwardDistance > 40 || y >= wall.height - WALL_INSET) continue;
          if (!this.candidates.includes(wall)) this.candidates.push(wall);
        }
      }
    }
    if (!this.candidates.length) return;
    this.candidates.sort((a, b) =>
      (x - a.x - a.dx * a.length / 2) ** 2 + (z - a.z - a.dz * a.length / 2) ** 2
      - (x - b.x - b.dx * b.length / 2) ** 2 - (z - b.z - b.dz * b.length / 2) ** 2);
    const wallCount = Math.min(this.candidates.length, MAX_WALLS);
    this.frustum.setFromProjectionMatrix(this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const mesh of meshes) {
      if (!mesh.visible || mesh.castShadow) continue;
      const local = mesh instanceof THREE.InstancedMesh ? mesh.boundingBox : mesh.geometry.boundingBox;
      if (!local) continue;
      this.bounds.copy(local).applyMatrix4(mesh.matrixWorld);
      if (!this.frustum.intersectsBox(this.bounds)) continue;
      for (let i = 0; i < wallCount; i++) {
        if (!this.covers(this.candidates[i], this.bounds)) continue;
        mesh.visible = false;
        this.changed.push(mesh);
        break;
      }
    }
  }

  end(): void {
    for (const mesh of this.changed) mesh.visible = true;
    this.changed.length = 0;
  }

  private covers(wall: Wall, bounds: THREE.Box3): boolean {
    const { x: eyeX, y: eyeY, z: eyeZ } = this.eye;
    const start = (eyeX - wall.x) * wall.dz - (eyeZ - wall.z) * wall.dx;
    // A single opaque face must intercept every corner. Its view cone is convex,
    // so the entire bounding box is hidden when all eight corners pass.
    for (let corner = 0; corner < 8; corner++) {
      const x = corner & 1 ? bounds.max.x : bounds.min.x;
      const y = corner & 2 ? bounds.max.y : bounds.min.y;
      const z = corner & 4 ? bounds.max.z : bounds.min.z;
      const end = (x - wall.x) * wall.dz - (z - wall.z) * wall.dx;
      if (end >= -WALL_INSET) return false;
      const t = start / (start - end);
      const hitHeight = eyeY + (y - eyeY) * t;
      if (hitHeight < WALL_INSET || hitHeight > wall.height - WALL_INSET) return false;
      const hitAlong = (eyeX + (x - eyeX) * t - wall.x) * wall.dx + (eyeZ + (z - eyeZ) * t - wall.z) * wall.dz;
      if (hitAlong < WALL_INSET || hitAlong > wall.length - WALL_INSET) return false;
    }
    return true;
  }
}
