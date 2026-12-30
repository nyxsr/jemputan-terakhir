import type { Bike } from '../player/bike';
import type { Vec2 } from '../types';

/** Drives the same OSM road and camera turns on machines with different FPS. */
export class NightBenchmark {
  private segment = 0;
  private offset = 0;
  private meters = 0;

  constructor(private readonly route: readonly Vec2[]) {}

  get distance(): number { return this.meters; }

  advance(bike: Bike, dt: number): void {
    const speed = 12;
    const step = speed * dt;
    let remaining = this.offset + step;
    while (this.segment < this.route.length - 1) {
      const a = this.route[this.segment];
      const b = this.route[this.segment + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (remaining < length) {
        const t = remaining / length;
        bike.pos.set(a.x + dx * t, 0, a.z + dz * t);
        bike.yaw = Math.atan2(-dx, -dz);
        bike.speed = speed;
        this.offset = remaining;
        this.meters += step;
        return;
      }
      remaining -= length;
      this.segment++;
    }
    bike.speed = 0;
  }
}
