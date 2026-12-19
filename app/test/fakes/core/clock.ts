// Fake Clock: time only moves when a test says so.
import type { Clock } from '../../../src/contracts/ports';

export class FakeClock implements Clock {
  private ms: number;

  constructor(startMs = Date.UTC(2026, 11, 19, 6, 0, 0)) {
    this.ms = startMs;
  }

  now(): number {
    return Math.floor(this.ms / 1000);
  }

  nowMs(): number {
    return this.ms;
  }

  advanceMs(ms: number): void {
    this.ms += ms;
  }

  advanceSec(sec: number): void {
    this.ms += sec * 1000;
  }

  setMs(ms: number): void {
    this.ms = ms;
  }
}
