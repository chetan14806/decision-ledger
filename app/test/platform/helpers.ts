// Shared test helpers for the platform adapters. No network, no @forge calls.
import type { ApiCaller, ApiRequest, ApiResult } from '../../src/platform/http';

/** A minimal Response lookalike, as @forge/api returns it. */
export function res(status: number, body?: unknown, headers: Record<string, string> = {}) {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    ok: status >= 200 && status < 300,
    statusText: '',
    headers: { get: (n: string) => lower[n.toLowerCase()] ?? null },
    text: async () => (body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body)),
    json: async () => body,
  };
}

export type Handler = (req: ApiRequest) => ApiResult | Promise<ApiResult>;

/** An ApiCaller that records requests and answers from a handler. */
export function fakeHttp(handler: Handler): ApiCaller & { calls: ApiRequest[] } {
  const calls: ApiRequest[] = [];
  const fn = (async (req: ApiRequest) => {
    calls.push(req);
    const r = await handler(req);
    if (!(r.status >= 200 && r.status < 300) && !req.accept?.includes(r.status)) {
      throw new Error(`fakeHttp: unexpected status ${r.status} for ${req.label}`);
    }
    return r;
  }) as ApiCaller & { calls: ApiRequest[] };
  fn.calls = calls;
  return fn;
}

export const ok = (json: unknown, status = 200): ApiResult => ({ status, json });
export const path = (req: ApiRequest): string => req.route.value;
