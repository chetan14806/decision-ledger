// PermissionGate (design d3, f8): show a decision only if the viewer can open its page. Fails closed.
//
// Primary check: Authorize API `authorize().onConfluenceContent(id).canRead()`, one call per page.
// Fallback for any page whose check errored: asUser `GET /wiki/api/v2/pages?id=...`, which lists only
// the pages the user can view. If both fail, `verified` is false and nothing unconfirmed is returned.
//
// Both routes act for the user who invoked the function (the platform decides who), so the
// `accountId` argument is used as a safety check: if the platform says another user is invoking,
// nothing is verified.
import { __getRuntime, assumeTrustedRoute, authorize, route } from '@forge/api';
import type { PermissionGate } from '../contracts/ports';
import { LIMITS } from '../config/limits';
import { withTimeout } from '../lib/deadline';
import { isNeedsAuthError } from '../lib/errorResult';
import { log } from '../lib/log';
import { ISSUE_KEY_RE } from '../lib/validate';
import type { ApiCaller } from './http';

const NUMERIC_ID_RE = /^\d{1,20}$/;
/** Authorize API calls in flight at once: 40 pages in about 4 rounds. */
const CHECK_CONCURRENCY = 10;
const CHECK_TIMEOUT_MS = 8_000;

export interface GateDeps {
  http: ApiCaller;
  maxPages?: number;
  checkTimeoutMs?: number;
}

/** True unless the platform names a different invoking user than the one we were asked about. */
function invokerMatches(accountId: string): boolean {
  try {
    const aaid = __getRuntime().aaid;
    return aaid === undefined || aaid === accountId;
  } catch {
    return true; // no runtime to ask: the checks below still run as the invoking user
  }
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++] as T;
      await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

export function createPermissionGate(deps: GateDeps): PermissionGate {
  const maxPages = deps.maxPages ?? LIMITS.gateMaxPages;
  const checkTimeoutMs = deps.checkTimeoutMs ?? CHECK_TIMEOUT_MS;

  async function canRead(id: string): Promise<boolean | undefined> {
    try {
      const check = authorize().onConfluenceContent(id).canRead;
      if (typeof check !== 'function') return undefined;
      const ok = await withTimeout(check(), checkTimeoutMs, 'gate.canRead');
      return typeof ok === 'boolean' ? ok : undefined;
    } catch (e) {
      if (isNeedsAuthError(e)) throw e; // consent missing: must reach the resolver, not be treated as doubt
      return undefined; // any error is doubt, never "no"
    }
  }

  return {
    async readablePages(accountId, pageIds) {
      const readable = new Set<string>();
      try {
        if (typeof accountId !== 'string' || accountId.length === 0 || !invokerMatches(accountId)) {
          return { readable, verified: false };
        }
        // Ids beyond the cap are simply not readable: nothing outside the checked set is ever returned.
        const ids = [...new Set(pageIds.filter((id) => NUMERIC_ID_RE.test(id)))].slice(0, maxPages);
        if (ids.length === 0) return { readable, verified: true };

        const doubtful: string[] = [];
        await mapLimit(ids, CHECK_CONCURRENCY, async (id) => {
          const ok = await canRead(id);
          if (ok === true) readable.add(id);
          else if (ok === undefined) doubtful.push(id);
        });
        if (doubtful.length === 0) {
          log('gate', { n: ids.length, ok: readable.size, fb: 0, verified: true });
          return { readable, verified: true };
        }

        try {
          const r = await deps.http({
            as: 'user',
            product: 'confluence',
            route: assumeTrustedRoute(`/wiki/api/v2/pages?id=${doubtful.join(',')}&status=current&limit=250`),
            label: 'gate.fallback',
          });
          const rows = typeof r.json === 'object' && r.json !== null ? (r.json as { results?: unknown }).results : undefined;
          const seen = new Set<string>();
          for (const row of Array.isArray(rows) ? rows : []) {
            const id = (row as { id?: unknown } | null)?.id;
            if (typeof id === 'string' || typeof id === 'number') seen.add(String(id));
          }
          for (const id of doubtful) if (seen.has(id)) readable.add(id);
          log('gate', { n: ids.length, ok: readable.size, fb: doubtful.length, verified: true });
          return { readable, verified: true };
        } catch (e) {
          if (isNeedsAuthError(e)) throw e;
          log('gate', { n: ids.length, ok: readable.size, fb: doubtful.length, verified: false });
          return { readable, verified: false };
        }
      } catch (e) {
        if (isNeedsAuthError(e)) {
          log('needs_authentication', { op: 'gate.readablePages' });
          throw e;
        }
        return { readable: new Set<string>(), verified: false };
      }
    },

    async canViewIssue(accountId, issueKey) {
      try {
        if (typeof accountId !== 'string' || accountId.length === 0 || !invokerMatches(accountId)) return false;
        if (typeof issueKey !== 'string' || !ISSUE_KEY_RE.test(issueKey)) return false;
        const qs = new URLSearchParams({ fields: 'summary' });
        const r = await deps.http({
          as: 'user',
          product: 'jira',
          route: route`/rest/api/3/issue/${issueKey}?${qs}`,
          label: 'gate.canViewIssue',
          accept: [401, 403, 404],
        });
        return r.status === 200;
      } catch (e) {
        if (isNeedsAuthError(e)) throw e;
        return false;
      }
    },
  };
}
