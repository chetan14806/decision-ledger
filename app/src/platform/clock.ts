// The only real clock in the app: core and services take a Clock (design e3).
import type { Clock } from '../contracts/ports';

export const systemClock: Clock = {
  now: () => Math.floor(Date.now() / 1000),
  nowMs: () => Date.now(),
};
