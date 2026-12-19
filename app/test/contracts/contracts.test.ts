import { describe, expect, it } from 'vitest';
import { AppError, isAppError } from '../../src/contracts/errors';
import { TUNING } from '../../src/config/tuning';
import { LIMITS } from '../../src/config/limits';
import { toResolverError } from '../../src/lib/errorResult';

describe('AppError', () => {
  it('carries code, retryable and retryAfterSec', () => {
    const e = new AppError('RATE_LIMITED', 'slow down', true, 60);
    expect(isAppError(e)).toBe(true);
    expect(e).toMatchObject({ code: 'RATE_LIMITED', retryable: true, retryAfterSec: 60, message: 'slow down' });
  });
  it('omits retryAfterSec when not given', () => {
    expect(new AppError('BAD_INPUT', 'x').retryAfterSec).toBeUndefined();
    expect(new AppError('BAD_INPUT', 'x').retryable).toBe(false);
  });
});

describe('toResolverError', () => {
  it('maps AppError to a plain error shape', () => {
    expect(toResolverError(new AppError('BUSY', 'try later', true, 5))).toEqual({
      error: { code: 'BUSY', message: 'try later', retryable: true, retryAfterSec: 5 },
    });
  });
  it('hides the message of unknown errors (no upstream bodies or stacks)', () => {
    const r = toResolverError(new Error('upstream said: {"secret":"token-123"}'));
    expect(r.error.code).toBe('INTERNAL');
    expect(JSON.stringify(r)).not.toContain('token-123');
  });
});

describe('config', () => {
  it('has the design e8 values', () => {
    expect(LIMITS).toMatchObject({
      decisionText: 2000, maxDecisionsPerPage: 200, maxNodes: 200000, maxDepth: 100, maxBodyBytes: 8_000_000,
      backfillMaxPages: 5000, corpusCap: 2000, scanListLimit: 10, scanJobBudgetMs: 240000, linkedCap: 20, relatedCap: 5,
      gateMaxPages: 40, resolverDeadlineMs: 20000, actionDeadlineMs: 45000, scanStaleMin: 15, sampleStaleMin: 15,
    });
    expect(TUNING).toEqual({ suggestThreshold: 0.2, suggestMinShared: 2, suggestTopK: 3, findThreshold: 0.2, descTermsTopN: 20 });
  });
});
