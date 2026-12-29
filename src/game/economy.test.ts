import { describe, expect, it } from 'vitest';
import { ECO, NIGHT, SCORE } from '../constants';
import { Wallet } from './economy';

describe('wallet', () => {
  it('pays for a normal delivery', () => {
    const w = new Wallet();
    w.deliverNormal(20_000, 4_000);
    expect(w.money).toBe(24_000);
    expect(w.score).toBe(SCORE.deliverNormal + 40);
    expect(w.rating).toBeCloseTo(NIGHT.ratingStart + ECO.deliverRatingUp, 5);
  });

  it('penalises rejecting a normal order', () => {
    const w = new Wallet();
    const before = w.money;
    w.rejectNormal();
    expect(w.money).toBe(before - ECO.rejectNormalPenalty);
    expect(w.score).toBe(SCORE.rejectNormal);
    expect(w.lives).toBe(NIGHT.lives);
  });

  it('rewards avoiding anomalies', () => {
    const w = new Wallet();
    w.rejectAnomaly();
    expect(w.score).toBe(SCORE.rejectAnom);
    w.cancel(true);
    expect(w.score).toBe(SCORE.rejectAnom + SCORE.cancelAnom);
  });

  it('loses a life and clamps rating on a scare', () => {
    const w = new Wallet();
    w.rating = 1.2;
    w.scare();
    expect(w.lives).toBe(NIGHT.lives - 1);
    expect(w.rating).toBe(1);
  });

  it('force drop on anomaly gives score but costs rating', () => {
    const w = new Wallet();
    w.forceDrop(true);
    expect(w.score).toBe(SCORE.forceDropAnom);
    expect(w.rating).toBeCloseTo(NIGHT.ratingStart - ECO.forceDropRatingDrop, 5);
  });
});
