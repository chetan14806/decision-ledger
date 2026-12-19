// One place that calls Confluence and Jira through @forge/api (design g, h).
// Every call has its own timeout; 429 honours Retry-After; 5xx is retried a little in UI paths;
// raw upstream bodies never leave this file (only status codes and our own fixed messages do).
import { asApp, asUser, type RequestInit, type Route } from '@forge/api';
import { AppError } from '../contracts/errors';
import { withTimeout } from '../lib/deadline';
import { isNeedsAuthError } from '../lib/errorResult';
import { log } from '../lib/log';

export interface HttpProfile {
  /** Timeout for each single call (the whole attempt, body included). */
  timeoutMs: number;
  /** Extra attempts after a 429 or 5xx. Jobs use 0: the queue consumer retries via InvocationError. */
  retries: number;
  /** Longest pause we accept inside one request; a longer Retry-After becomes a RATE_LIMITED error. */
  maxRetryWaitMs: number;
}

/** Resolvers and actions: per-call 8 s, up to 2 retries (design g, h). */
export const UI_PROFILE: HttpProfile = { timeoutMs: 8_000, retries: 2, maxRetryWaitMs: 3_000 };
/** Queue consumers and scheduled jobs: per-call 20 s, no retries here. */
export const JOB_PROFILE: HttpProfile = { timeoutMs: 20_000, retries: 0, maxRetryWaitMs: 0 };

/** Used when a 429 has no usable Retry-After header (design g: "Retry-After or 60 s"). */
const DEFAULT_RETRY_AFTER_SEC = 60;
const BASE_BACKOFF_MS = 400;

export interface ApiRequest {
  as: 'app' | 'user';
  product: 'confluence' | 'jira';
  route: Route;
  method?: 'GET' | 'POST' | 'PUT';
  body?: unknown;
  /** Short fixed label for logs and error messages. Never put ids or content in it. */
  label: string;
  /** Non-2xx statuses the caller wants back as a result instead of an error (for example 404). */
  accept?: readonly number[];
}

export interface ApiResult {
  status: number;
  /** Parsed JSON body, or undefined when the body is empty or not JSON. */
  json: unknown;
}

export type ApiCaller = (req: ApiRequest) => Promise<ApiResult>;

export interface HttpDeps {
  sleep?: (ms: number) => Promise<void>;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Seconds from a Retry-After header: delta-seconds or an HTTP date. undefined when unusable. */
export function parseRetryAfter(value: string | null | undefined, nowMs: number = Date.now()): number | undefined {
  if (!value) return undefined;
  const v = value.trim();
  if (/^\d{1,6}$/.test(v)) return Number(v);
  if (!/[A-Za-z]/.test(v)) return undefined; // Date.parse accepts things like '-5'; an HTTP date has a weekday or month name
  const at = Date.parse(v);
  if (Number.isNaN(at)) return undefined;
  return Math.max(0, Math.ceil((at - nowMs) / 1000));
}

interface RawAttempt {
  status: number;
  retryAfterSec?: number;
  json: unknown;
}

function statusOf(e: unknown): number | undefined {
  if (typeof e === 'object' && e !== null && 'status' in e) {
    const s = (e as { status: unknown }).status;
    if (typeof s === 'number' && s >= 100 && s <= 599) return s;
  }
  return undefined;
}

function parseJson(text: string): unknown {
  if (text.length === 0) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function attempt(req: ApiRequest, timeoutMs: number): Promise<RawAttempt> {
  const ctrl = new AbortController();
  const api = req.as === 'app' ? asApp() : asUser();
  const send = (route: Route, init: RequestInit) =>
    req.product === 'confluence' ? api.requestConfluence(route, init) : api.requestJira(route, init);
  const init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal } = {
    method: req.method ?? 'GET',
    headers: { Accept: 'application/json' },
    signal: ctrl.signal,
  };
  if (req.body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(req.body);
  }
  try {
    return await withTimeout(
      (async () => {
        try {
          const res = await send(req.route, init);
          const text = await res.text();
          return {
            status: res.status,
            retryAfterSec: parseRetryAfter(res.headers?.get('retry-after')),
            json: parseJson(text),
          };
        } catch (e) {
          // The platform throws for some proxy-level failures; keep only the status code.
          const status = statusOf(e);
          if (status !== undefined) return { status, json: undefined };
          throw e;
        }
      })(),
      timeoutMs,
      req.label,
    );
  } catch (e) {
    ctrl.abort();
    if (e instanceof AppError) throw e;
    // The user has not allowed the app yet: pass it on untouched so the platform can show "Allow access".
    if (isNeedsAuthError(e)) {
      log('needs_authentication', { op: req.label });
      throw e;
    }
    // Network-level failure: the message may carry URLs, so it is dropped.
    throw new AppError('UPSTREAM_ERROR', `${req.label} failed`, true);
  }
}

function errorForStatus(label: string, status: number, retryAfterSec?: number): AppError {
  if (status === 429) return new AppError('RATE_LIMITED', `${label} was rate limited`, true, retryAfterSec ?? DEFAULT_RETRY_AFTER_SEC);
  if (status === 401 || status === 403) return new AppError('FORBIDDEN', `${label} was refused (${status})`, false);
  if (status === 404) return new AppError('NOT_FOUND', `${label} found nothing (404)`, false);
  if (status >= 500) return new AppError('UPSTREAM_ERROR', `${label} failed (${status})`, true, retryAfterSec);
  return new AppError('UPSTREAM_ERROR', `${label} failed (${status})`, false);
}

export function createApiCaller(profile: HttpProfile, deps: HttpDeps = {}): ApiCaller {
  const sleep = deps.sleep ?? realSleep;
  return async (req) => {
    for (let n = 0; ; n++) {
      const res = await attempt(req, profile.timeoutMs);
      if (res.status >= 200 && res.status < 300) return { status: res.status, json: res.json };
      if (req.accept?.includes(res.status)) return { status: res.status, json: res.json };

      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && n < profile.retries) {
        const waitMs =
          res.status === 429 && res.retryAfterSec !== undefined
            ? res.retryAfterSec * 1000
            : res.status === 429
              ? BASE_BACKOFF_MS * 2 ** n
              : (res.retryAfterSec ?? 0) * 1000 || BASE_BACKOFF_MS * 2 ** n;
        if (waitMs <= profile.maxRetryWaitMs) {
          log('http_retry', { op: req.label, status: res.status, n: n + 1, waitMs });
          await sleep(waitMs);
          continue;
        }
      }
      log('http_fail', { op: req.label, status: res.status });
      throw errorForStatus(req.label, res.status, res.retryAfterSec);
    }
  };
}
