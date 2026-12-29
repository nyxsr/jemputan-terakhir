import type { RoadData, Vec2 } from '../types';
import type { WorldBounds } from '../geo';
import { isDrivable } from './graph';

const BG = '#0a0d12';
const MINOR = '#1c2129';
const MAJOR = '#2b3340';
const ROUTE = '#37d67a';
const PICKUP = '#e2b93b';

export type MapDetail = 'dom' | 'phone';

/**
 * Single source of truth for the navigation map. Paths live in world
 * coordinates (local meters) and are drawn through a canvas transform, so the
 * same data renders both to the DOM phone widget and the tiny 3D phone screen
 * on the handlebar holder.
 */
export class MiniMap {
  private readonly majorPath = new Path2D();
  private readonly minorPath = new Path2D();
  private routePath: Path2D | null = null;
  private pickup: Vec2 | null = null;
  private dest: Vec2 | null = null;
  private readonly worldW: number;
  private readonly worldH: number;

  constructor(private readonly bounds: WorldBounds, roads: RoadData[]) {
    this.worldW = bounds.maxX - bounds.minX;
    this.worldH = bounds.maxZ - bounds.minZ;
    for (const r of roads) {
      const path = isDrivable(r.k) ? this.majorPath : this.minorPath;
      r.p.forEach(([x, z], i) => {
        if (i === 0) path.moveTo(x, z);
        else path.lineTo(x, z);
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
        if (i === 0) p.moveTo(pt.x, pt.z);
        else p.lineTo(pt.x, pt.z);
      });
      this.routePath = p;
    }
  }

  private fit(W: number, H: number): { s: number; ox: number; oy: number } {
    const s = Math.min(W / this.worldW, H / this.worldH);
    const ox = (W - this.worldW * s) / 2 - this.bounds.minX * s;
    const oy = (H - this.worldH * s) / 2 - this.bounds.minZ * s;
    return { s, ox, oy };
  }

  render(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    player: { x: number; z: number; yaw: number },
    t: number,
    detail: MapDetail,
  ): void {
    const { s, ox, oy } = this.fit(W, H);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = detail === 'dom' ? BG : '#081009';
    ctx.fillRect(0, 0, W, H);

    // world-space layers through transform
    ctx.setTransform(s, 0, 0, s, ox, oy);
    ctx.lineWidth = (detail === 'dom' ? 1 : 0.45) / s;
    ctx.strokeStyle = detail === 'dom' ? MINOR : '#182420';
    ctx.stroke(this.minorPath);
    ctx.lineWidth = (detail === 'dom' ? 1.4 : 0.7) / s;
    ctx.strokeStyle = detail === 'dom' ? MAJOR : '#243a30';
    ctx.stroke(this.majorPath);
    if (this.routePath) {
      ctx.lineWidth = (detail === 'dom' ? 2.2 : 1.5) / s;
      ctx.strokeStyle = ROUTE;
      ctx.stroke(this.routePath);
    }

    // screen-space markers
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const px = (p: Vec2): { x: number; y: number } => ({ x: ox + p.x * s, y: oy + p.z * s });
    const pulse = Math.sin(t * 4) * (detail === 'dom' ? 1.2 : 0.5);
    const dot = (p: Vec2, color: string, r: number): void => {
      const q = px(p);
      ctx.beginPath();
      ctx.arc(q.x, q.y, r + pulse, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    };
    if (this.pickup) dot(this.pickup, PICKUP, detail === 'dom' ? 3.5 : 1.8);
    if (this.dest) dot(this.dest, ROUTE, detail === 'dom' ? 3.5 : 1.8);

    // player arrow
    const q = px(player);
    const r = detail === 'dom' ? 6 : 2.6;
    ctx.save();
    ctx.translate(q.x, q.y);
    ctx.rotate(-player.yaw);
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.lineTo(r * 0.73, r * 0.83);
    ctx.lineTo(0, r * 0.43);
    ctx.lineTo(-r * 0.73, r * 0.83);
    ctx.closePath();
    ctx.fillStyle = '#e8edf4';
    ctx.fill();
    ctx.restore();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
}
