import { ECO, type NightCfg } from '../constants';
import { pick, randInt, type Rng } from '../rng';
import type { ArchId, OrderDef, Vec2 } from '../types';
import { pathPoints, polyLength, routePath, snapNode, type RoadGraph } from '../world/graph';
import { makeChatScript, type ChatScript } from './chatScripts';

export interface OrderPlan {
  def: OrderDef;
  routeToPickup: Vec2[];
  routeToDest: Vec2[];
  script: ChatScript;
}

function baseFare(distM: number, rng: Rng): number {
  const raw = ECO.fareBase + (distM / 1000) * ECO.farePerKm + randInt(rng, -1500, 1500);
  return Math.max(4_000, Math.round(raw / 500) * 500);
}

function streetOf(graph: RoadGraph, nodeIdx: number): string {
  const n = graph.nodes[nodeIdx];
  return n.name || '';
}

interface PickOpts {
  minDistFrom?: { x: number; z: number; d: number };
  degree?: number;
}

function pickNode(graph: RoadGraph, rng: Rng, opts: PickOpts = {}): number | null {
  const { nodes } = graph;
  const tries = 60;
  for (let t = 0; t < tries; t++) {
    const i = Math.floor(rng() * nodes.length);
    const n = nodes[i];
    if (n.edges.length < (opts.degree ?? 2)) continue;
    if (opts.minDistFrom) {
      const o = opts.minDistFrom;
      if (Math.hypot(n.x - o.x, n.z - o.z) < o.d) continue;
    }
    return i;
  }
  return null;
}

function tryRoute(graph: RoadGraph, a: number, b: number): Vec2[] | null {
  const path = routePath(graph, a, b);
  return path ? pathPoints(graph, path) : null;
}

const CUSTOMER_NAMES: Record<string, string[]> = {
  mama: ['Mama Sari', 'Bu Yanti', 'Bu Nia'],
  pekerja: ['Pak Agus', 'Mas Doni', 'Pak Hermawan'],
  mahasiswa: ['Dina', 'Rizky', 'Aulia'],
  bunga: ['Bu Ratih'],
  anom: ['Budi S.', 'Adi', 'Dewa', 'S. Nuraini', 'Rangga', 'Ibu Tuti'],
};

/**
 * Night deck generation from the per-night config: normal orders + N anomalies
 * drawn from the night's archetype pool (malam 5 menambahkan orderan terakhir
 * yang tidak bisa ditolak).
 */
export function generateNight(
  rng: Rng,
  graph: RoadGraph,
  spawn: Vec2,
  cfg: NightCfg,
  forceArch?: ArchId | null,
): OrderPlan[] {
  const archs: ArchId[] = [...cfg.pool];
  // deterministic shuffle
  for (let i = archs.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [archs[i], archs[j]] = [archs[j], archs[i]];
  }
  const chosenAnoms = archs.slice(0, cfg.anomalySlots);
  if (forceArch && !chosenAnoms.includes(forceArch)) {
    chosenAnoms[0] = forceArch;
  }

  const normalTpls = ['mama', 'pekerja', 'mahasiswa', 'bunga'];
  for (let i = normalTpls.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [normalTpls[i], normalTpls[j]] = [normalTpls[j], normalTpls[i]];
  }

  const normalCount = Math.max(1, cfg.orderCount - cfg.anomalySlots - (cfg.finalRide ? 1 : 0));
  const deck: { tpl: string; kind: 'normal' | 'anom'; arch: ArchId | null; final?: boolean }[] = [];
  for (let i = 0; i < normalCount; i++) {
    deck.push({ tpl: normalTpls[i % normalTpls.length], kind: 'normal', arch: null });
  }
  for (const a of chosenAnoms) {
    deck.push({ tpl: a, kind: 'anom', arch: a });
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  if (cfg.finalRide) {
    const finalArch = chosenAnoms[0];
    deck.push({ tpl: finalArch, kind: 'anom', arch: finalArch, final: true });
  }

  const plans: OrderPlan[] = [];
  let anchor = spawn; // successive pickups chain across the city
  for (let idx = 0; idx < deck.length; idx++) {
    const slot = deck[idx];
    const isFinal = !!slot.final;
    const pickupIdx = pickNode(graph, rng, {
      degree: 2,
      minDistFrom: { x: anchor.x, z: anchor.z, d: isFinal ? 650 : 500 },
    });
    if (pickupIdx === null) continue;
    const destIdx = pickNode(graph, rng, {
      degree: 2,
      minDistFrom: { x: graph.nodes[pickupIdx].x, z: graph.nodes[pickupIdx].z, d: isFinal ? 900 : 600 },
    });
    if (destIdx === null) continue;

    const routeToPickup = tryRoute(graph, snapNode(graph, anchor.x, anchor.z, 60) ?? pickupIdx, pickupIdx);
    const routeToDest = tryRoute(graph, pickupIdx, destIdx);
    if (!routeToDest || routeToDest.length < 2) continue;

    const routeLen = polyLength(routeToDest);
    const pn = graph.nodes[pickupIdx];
    const dn = graph.nodes[destIdx];
    const pickupStreet = streetOf(graph, pickupIdx) || 'titik jemput';
    const destStreet = streetOf(graph, destIdx) || 'gang tanpa nama';

    let fare = baseFare(routeLen, rng);
    let noise = false;
    if (slot.tpl === 'bunga') {
      fare = Math.round(fare * 3 / 1000) * 1000; // noise: expensive but SAFE
      noise = true;
    } else if (slot.tpl === 'goldfare') {
      fare = Math.round(fare * 9 / 1000) * 1000; // anomaly: absurd
    }

    const names = CUSTOMER_NAMES[slot.kind === 'anom' ? 'anom' : slot.tpl] ?? ['Penumpang'];
    const customer = pick(rng, names);

    const def: OrderDef = {
      id: `n${cfg.orderCount}-${idx}`,
      kind: slot.kind,
      arch: slot.arch,
      tpl: slot.tpl,
      customer,
      fare,
      pickupLabel: `${customer} • ${pickupStreet}`,
      destLabel: slot.arch === 'creepydest' ? 'TPU Cipaganti, gerbang belakang' : destStreet,
      pickup: { x: pn.x, z: pn.z },
      dest: { x: dn.x, z: dn.z },
      routeLenM: routeLen,
      etaSec: Math.round((routeLen / 8) * 1.15 + 45 + (isFinal ? 30 : 0)),
      tell: slot.arch === 'faceless' || slot.arch === 'mirrorshade' || slot.arch === 'reversed'
        || slot.arch === 'tall' || slot.arch === 'noreflection' || slot.arch === 'silhouette'
        || slot.arch === 'twin' ? 'physical'
        : slot.arch === 'deadchat' || slot.arch === 'knownname' || slot.arch === 'subtle' ? 'chat'
        : slot.arch === 'creepydest' ? 'dest'
        : slot.arch === 'goldfare' ? 'fare'
        : null,
      final: isFinal || undefined,
      noise,
    };
    plans.push({ def, routeToPickup: routeToPickup ?? routeToDest, routeToDest, script: makeChatScript(def) });
    anchor = { x: dn.x, z: dn.z };
  }
  return plans;
}

export function quotaMet(money: number, quota: number): boolean {
  return money >= quota;
}
