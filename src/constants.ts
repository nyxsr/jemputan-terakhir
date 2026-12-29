import type { ArchId } from './types';

// ---- global shift tuning ----
export const NIGHT = {
  lives: 3,
  ratingStart: 4.5,
  popupCountdownSec: 15,
  betweenOrdersSec: 3.5,
  starePatienceNormalSec: 4.0,
  starePatienceAnomSec: 2.5,
  forceDropHoldSec: 0.8,
} as const;

// ---- per-night config: kurva kesulitan 5 malam ----
export interface NightCfg {
  orderCount: number;
  anomalySlots: number;
  quota: number;
  clockStartMin: number;
  pool: ArchId[];
  finalRide: boolean;
}

const POOL_N1: ArchId[] = ['faceless', 'deadchat', 'creepydest', 'goldfare'];

export const NIGHTS: Record<number, NightCfg> = {
  1: {
    orderCount: 6, anomalySlots: 2, quota: 100_000, clockStartMin: 72,
    pool: POOL_N1, finalRide: false,
  },
  2: {
    orderCount: 6, anomalySlots: 3, quota: 120_000, clockStartMin: 70,
    pool: [...POOL_N1, 'mirrorshade', 'reversed', 'silhouette'], finalRide: false,
  },
  3: {
    orderCount: 7, anomalySlots: 3, quota: 140_000, clockStartMin: 68,
    pool: [...POOL_N1, 'mirrorshade', 'reversed', 'silhouette', 'tall', 'knownname', 'noreflection'],
    finalRide: false,
  },
  4: {
    orderCount: 7, anomalySlots: 4, quota: 160_000, clockStartMin: 66,
    pool: ['faceless', 'deadchat', 'creepydest', 'goldfare', 'mirrorshade', 'reversed', 'tall', 'knownname', 'noreflection', 'silhouette', 'twin', 'subtle'],
    finalRide: false,
  },
  5: {
    orderCount: 8, anomalySlots: 4, quota: 180_000, clockStartMin: 64,
    pool: ['faceless', 'deadchat', 'creepydest', 'goldfare', 'mirrorshade', 'reversed', 'tall', 'knownname', 'noreflection', 'silhouette', 'twin', 'subtle'],
    finalRide: true,
  },
};

export const NIGHT_COUNT = 5;

export const ECO = {
  fareBase: 8_000,
  farePerKm: 4_200,
  tipChance: 0.35,
  tipMax: 5_000,
  rejectNormalPenalty: 3_000, // denda tolak orderan normal
  rejectNormalScore: -30,
  cancelPenalty: 1_000, // cancel setelah accept, sebelum jemput
  lateRatingDrop: 0.2,
  forceDropRatingDrop: 0.2,
  forceDropNormalRatingDrop: 0.25,
  scareRatingDrop: 0.5,
  deliverRatingUp: 0.05,
  rejectAnomRatingUp: 0.03,
} as const;

export const SCORE = {
  deliverNormal: 50,
  rejectAnom: 100,
  cancelAnom: 100,
  forceDropAnom: 60,
  rejectNormal: -30,
} as const;

export const PLAYER = {
  maxSpeed: 13.5, // m/s ≈ 48 km/h
  maxReverse: -3,
  accel: 5.5,
  brakeDecel: 11,
  dragBase: 0.6,
  dragQuad: 0.12,
  steerMax: 2.1, // rad/s at speed
  steerLow: 0.35,
  leanMax: 0.5,
  camHeight: 1.52,
  collideRadius: 0.9,
  pickupRadius: 8,
  stopSpeed: 1.2,
} as const;

export const COLORS = {
  accent: 0x37d67a,
  danger: 0xe5484d,
  beacon: 0x37d67a,
} as const;
