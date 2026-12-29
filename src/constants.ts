// ---- Night 1 tuning (all numbers live here for easy balancing) ----
export const NIGHT = {
  orderCount: 6,
  anomalySlots: 2, // anomalies in the night-1 deck
  quota: 100_000, // rupiah needed to finish the night
  lives: 3,
  ratingStart: 4.5,
  clockStartMin: 72, // 01:12
  popupCountdownSec: 15,
  betweenOrdersSec: 3.5,
  starePatienceNormalSec: 4.0,
  starePatienceAnomSec: 2.5,
  forceDropHoldSec: 0.8,
} as const;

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
