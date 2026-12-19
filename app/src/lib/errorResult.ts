// Turns any thrown value into the plain error shape resolvers return.
// Raw upstream bodies and stack traces never leave this function (design e2, i).
import { isAppError } from '../contracts/errors';
import type { ResolverError } from '../contracts/resolverApi';

export function toResolverError(e: unknown): ResolverError {
  if (isAppError(e)) {
    const error: ResolverError['error'] = {
      code: e.code,
      message: e.message,
      retryable: e.retryable,
    };
    if (e.retryAfterSec !== undefined) error.retryAfterSec = e.retryAfterSec;
    return { error };
  }
  return {
    error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.', retryable: true },
  };
}

export function isResolverError(v: unknown): v is ResolverError {
  return typeof v === 'object' && v !== null && 'error' in v;
}
