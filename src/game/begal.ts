import * as THREE from 'three';
import type { Bike } from '../player/bike';
import type { Rng } from '../rng';
import type { Vec2 } from '../types';
import type { City } from '../world/city';
import { BegalModel } from './begalModel';

export const BEGAL_ESCAPE_DISTANCE = 55;
const CONTACT_DISTANCE = 1.55;
const SPAWN_DISTANCE = 20;
const PURSUIT_SPEED = 17.5;
const TRAIL_SPACING = 0.75;
const COLLISION_RADIUS = 0.48;

type Outcome = 'started' | 'escaped' | 'caught';

export class BegalChase {
  private model: BegalModel | null = null;
  private trail: Vec2[] = [];
  private timer = Infinity;
  private distance: number | null = null;
  private speed = 0;
  private readonly lastPlayer = new THREE.Vector2();

  constructor(private readonly scene: THREE.Scene, private readonly city: City) {}

  get gap(): number | null {
    return this.distance;
  }

  get engineSpeed(): number {
    return this.speed;
  }

  get activeModel(): BegalModel | null {
    return this.distance === null ? null : this.model;
  }

  reset(rng?: Rng, force = false): void {
    this.clear();
    this.timer = force ? 0 : rng ? 35 + 55 * rng() : Infinity;
  }

  clear(): void {
    this.model?.root.removeFromParent();
    this.distance = null;
    this.speed = 0;
    this.trail = [];
    this.timer = Infinity;
  }

  update(dt: number, bike: Bike, canStart: boolean): Outcome | undefined {
    if (this.distance === null && this.timer === Infinity) return;
    const player = bike.pos;
    const last = this.trail.at(-1);
    if (!last || Math.hypot(player.x - last.x, player.z - last.z) >= TRAIL_SPACING) {
      this.trail.push({ x: player.x, z: player.z });
    }

    const model = this.activeModel;
    if (!model) {
      if (this.trail.length > 64) this.trail.shift();
      if (!canStart || bike.speed < 7) return;
      this.timer -= dt;
      if (this.timer <= 12) {
        this.model ??= new BegalModel();
        this.model.load();
      }
      if (this.timer > 0 || !this.model?.ready) return;
      for (let i = this.trail.length - 2; i >= 0; i--) {
        const point = this.trail[i];
        const gap = Math.hypot(player.x - point.x, player.z - point.z);
        if (gap < SPAWN_DISTANCE) continue;
        if (gap > SPAWN_DISTANCE + 4) break;
        if (this.city.collide(point.x, point.z, COLLISION_RADIUS)) continue;
        const next = this.trail[i + 1];
        this.model.root.position.set(point.x, this.city.groundHeightAt(point.x, point.z), point.z);
        this.model.root.rotation.y = Math.atan2(point.x - next.x, point.z - next.z);
        this.model.body.rotation.z = 0;
        this.trail.splice(0, i + 1);
        this.scene.add(this.model.root);
        this.lastPlayer.set(player.x, player.z);
        this.distance = gap;
        this.speed = 13;
        return 'started';
      }
      return;
    }

    const { position, rotation } = model.root;
    const prevX = position.x;
    const prevZ = position.z;
    this.speed = Math.min(PURSUIT_SPEED, this.speed + 4.5 * dt);
    let remaining = this.speed * dt;
    let yaw = rotation.y;
    // The player's trail supplies waypoints through turns and narrow alleys.
    // Collision checks also cover any props or corners between sampled points.
    while (remaining > 0) {
      const next = this.trail[0] ?? player;
      const dx = next.x - position.x;
      const dz = next.z - position.z;
      const length = Math.hypot(dx, dz);
      if (length < 0.01) {
        if (!this.trail.length) break;
        this.trail.shift();
        continue;
      }
      const step = Math.min(remaining, length, COLLISION_RADIUS * 0.5);
      const x = position.x + dx * step / length;
      const z = position.z + dz * step / length;
      if (this.city.collide(x, z, COLLISION_RADIUS)) break;
      position.x = x;
      position.z = z;
      yaw = Math.atan2(-dx, -dz);
      remaining -= step;
    }

    const turn = Math.atan2(Math.sin(yaw - rotation.y), Math.cos(yaw - rotation.y));
    rotation.y += turn * Math.min(1, dt * 11);
    model.body.rotation.z = THREE.MathUtils.damp(model.body.rotation.z, THREE.MathUtils.clamp(turn, -0.32, 0.32), 6, dt);
    position.y = THREE.MathUtils.damp(position.y, this.city.groundHeightAt(position.x, position.z), 16, dt);

    // Compare the motion of both bikes to catch contact between rendered frames.
    const startX = this.lastPlayer.x - prevX;
    const startZ = this.lastPlayer.y - prevZ;
    const endX = player.x - position.x;
    const endZ = player.z - position.z;
    const deltaX = endX - startX;
    const deltaZ = endZ - startZ;
    const travelSq = deltaX ** 2 + deltaZ ** 2;
    const t = travelSq > 0 ? THREE.MathUtils.clamp(-(startX * deltaX + startZ * deltaZ) / travelSq, 0, 1) : 1;
    const gap = this.distance = Math.hypot(endX, endZ);
    if (Math.hypot(startX + t * deltaX, startZ + t * deltaZ) <= CONTACT_DISTANCE) {
      const midX = (THREE.MathUtils.lerp(this.lastPlayer.x, player.x, t) + THREE.MathUtils.lerp(prevX, position.x, t)) * 0.5;
      const midZ = (THREE.MathUtils.lerp(this.lastPlayer.y, player.z, t) + THREE.MathUtils.lerp(prevZ, position.z, t)) * 0.5;
      if (!this.city.collide(midX, midZ, 0.1)) return 'caught';
    }
    this.lastPlayer.set(player.x, player.z);
    if (gap >= BEGAL_ESCAPE_DISTANCE) {
      this.clear();
      return 'escaped';
    }
  }
}
