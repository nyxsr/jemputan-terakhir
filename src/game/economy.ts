import { ECO, NIGHT, SCORE } from '../constants';

export interface WalletState {
  money: number;
  score: number;
  rating: number;
  lives: number;
}

export class Wallet {
  money: number = 0;
  score: number = 0;
  rating: number = NIGHT.ratingStart;
  lives: number = NIGHT.lives;

  deliverNormal(fare: number, tip: number): void {
    this.money += fare + tip;
    this.score += SCORE.deliverNormal + Math.round(tip / 100);
    this.rating += ECO.deliverRatingUp;
    this.clamp();
  }

  rejectNormal(): void {
    this.money -= ECO.rejectNormalPenalty;
    this.score += SCORE.rejectNormal;
    this.rating -= 0.15;
    this.clamp();
  }

  rejectAnomaly(): void {
    this.score += SCORE.rejectAnom;
    this.rating += ECO.rejectAnomRatingUp;
    this.clamp();
  }

  cancel(isAnomaly: boolean): void {
    if (isAnomaly) {
      this.score += SCORE.cancelAnom;
    } else {
      this.money -= ECO.cancelPenalty;
      this.rating -= 0.08;
      this.score -= 10;
    }
    this.clamp();
  }

  latePenalty(): void {
    this.rating -= ECO.lateRatingDrop;
    this.clamp();
  }

  forceDrop(isAnomaly: boolean): void {
    if (isAnomaly) this.score += SCORE.forceDropAnom;
    this.rating -= isAnomaly ? ECO.forceDropRatingDrop : ECO.forceDropNormalRatingDrop;
    this.clamp();
  }

  scare(): void {
    this.lives -= 1;
    this.rating -= ECO.scareRatingDrop;
    this.clamp();
  }

  private clamp(): void {
    this.rating = Math.max(1, Math.min(5, this.rating));
  }

  snapshot(): WalletState {
    return { money: Math.round(this.money), score: this.score, rating: this.rating, lives: this.lives };
  }
}
