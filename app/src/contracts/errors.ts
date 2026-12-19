// Error type used across layers (design e2). Raw upstream bodies never go into `message`.

export type ErrorCode =
  | 'BAD_INPUT'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'JIRA_NOT_CONNECTED'
  | 'RATE_LIMITED'
  | 'UPSTREAM_TIMEOUT'
  | 'UPSTREAM_ERROR'
  | 'PERMISSION_UNVERIFIED'
  | 'BUSY'
  | 'INTERNAL';

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly retryAfterSec?: number;

  constructor(code: ErrorCode, message: string, retryable = false, retryAfterSec?: number) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.retryable = retryable;
    if (retryAfterSec !== undefined) this.retryAfterSec = retryAfterSec;
  }
}

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}
