import type { RoadData, Vec2 } from '../types';
import type { WorldBounds } from '../geo';
import { isDrivable } from './graph';

const BG = '#0a0d12';
const MINOR = '#1c2129';
const MAJOR = '#2b3340';
const ROUTE = '#37d67a';

export class MiniMap {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly scale: number;
  private readonly offX: number;
  private readonly offY: number;
  private readonly majorPath = new Path2D();
  private readonly minorPath = new Path2D();
  private routePath: Path2D | null = null;
  private pickup: Vec2 | null = null;
  private dest: Vec2 | null = null;

  constructor(private readonly canvas: HTMLCanvasElement, roads: RoadData[], bounds: WorldBounds) {
    const w = bounds.maxX - bounds.minX;
    const h = bounds.maxZ - bounds.minZ;
    this.scale = Math.min(canvas.width / w, canvas.height / h);
    this.offX = (canvas.width - w * this.scale) / 2 - bounds.minX * this.scale;
    this.offY = (canvas.height - h * this.scale) / 2 - bounds.minZ * this.scale;
    this.ctx = canvas.getContext('2d')!;

    for (const r of roads) {
      const path = isDrivable(r.k) ? this.majorPath : this.minorPath;
      r.p.forEach(([x, z], i) => {
        const px = this.offX + x * this.scale;
        const py = this.offY + z * this.scale;
        if (i === 0) path.moveTo(px, py);
        else path.lineTo(px, py);
      });
    }
  }

  setRoute(route: Vec2[] | null, pickup: Vec2 | null, dest: Vec2 | null): void {
    this.pickup = pickup;
    this.dest = dest;
    this.routePath = null;
    if (route && route.length > 1) {
      const p = new Path2D();
      route.forEach((pt, i) => {
        const px = this.offX + pt.x * this.scale;
        const py = this.offY + pt.z * this.scale;
        if (i === 0) p.moveTo(px, py);
        else p.lineTo(px, py);
      });
      this.routePath = p;
    }
  }

  draw(player: { x: number; z: number; yaw: number }, t: number): void {
    const { ctx, canvas } = this;
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.lineWidth = 1;
    ctx.strokeStyle = MINOR;
    ctx.stroke(this.minorPath);
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = MAJOR;
    ctx.stroke(this.majorPath);

    if (this.routePath) {
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = ROUTE;
      ctx.stroke(this.routePath);
    }

    const dot = (p: Vec2, color: string, r: number, pulse = 0) => {
      const px = this.offX + p.x * this.scale;
      const py = this.offY + p.z * this.scale;
      ctx.beginPath();
      ctx.arc(px, py, r + pulse, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    };
    if (this.pickup) dot(this.pickup, '#e2b93b', 3.5, Math.sin(t * 4) * 1.2);
    if (this.dest) dot(this.dest, ROUTE, 3.5, Math.sin(t * 4) * 1.2);

    // player arrow
    const px = this.offX + player.x * this.scale;
    const py = this.offY + player.z * this.scale;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-player.yaw);
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(4.4, 5);
    ctx.lineTo(0, 2.6);
    ctx.lineTo(-4.4, 5);
    ctx.closePath();
    ctx.fillStyle = '#e8edf4';
    ctx.fill();
    ctx.restore();
  }
}
