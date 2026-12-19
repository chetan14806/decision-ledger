// Turns any thrown value into the plain error shape resolvers return.
// Raw upstream bodies and stack traces never leave this function (design e2, i).
import { isAppError } from '../contracts/errors';
import type { ResolverError } from '../contracts/resolverApi';

const NEEDS_AUTH = 'NEEDS_AUTHENTICATION_ERR';

/**
 * True for the error Forge throws from asUser() / authorize() when the user has not yet allowed the app to act
 * for them. It must escape the resolver function untouched: that is what makes the platform show the
 * "Allow access" prompt. Never log or return its message (it can carry URLs).
 */
export function isNeedsAuthError(e: unknown): boolean {
  if (typeof e === 'string') return e.includes(NEEDS_AUTH);
  if (typeof e !== 'object' || e === null) return false;
  const o = e as { code?: unknown; name?: unknown; message?: unknown };
  return o.code === NEEDS_AUTH || o.name === NEEDS_AUTH || (typeof o.message === 'string' && o.message.includes(NEEDS_AUTH));
}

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
