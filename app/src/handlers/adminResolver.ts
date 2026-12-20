// Owner: WP8 (admin + sample data). Manifest function `admin-resolver`, used only by the Confluence settings page
// (`confluence:globalSettings`), which Confluence shows to site admins only. That is why this is the one place
// that may return scan counts, errors and heartbeats (H3). The register resolver never does.
// Module visibility is not a security boundary (a caller can replay the bridge invoke), so every function also
// checks on the server that the caller is a Confluence administrator, and fails closed.
import { asUser, route } from '@forge/api';
import Resolver from '@forge/resolver';
import type { JiraPort, Store } from '../contracts/ports';
import type { ResolverApi } from '../contracts/resolverApi';
import type { ScanService } from '../contracts/services';
import type { AdminStatus } from '../contracts/types';
import { toResolverError } from '../lib/errorResult';
import { withTimeout } from '../lib/deadline';
import { createInstallCache } from '../lib/installCache';
import { log } from '../lib/log';
import { validateCreateSample, validateEmptyPayload } from '../lib/validate';
import { RECONCILE_KEY, createIndexingServices, type ReconcileState } from '../services/reconcile';
import { SampleService } from '../services/sample';
import { extract } from './indexConsumer';

/** Returned instead of any data or side effect when the caller is not a Confluence administrator. */
export interface ForbiddenResult {
  error: { code: 'FORBIDDEN'; message: string };
}

type Out<K extends keyof ResolverApi> = ResolverApi[K]['result'] | ReturnType<typeof toResolverError> | ForbiddenResult;

export const FORBIDDEN_MESSAGE = 'Only Confluence administrators can use this page.';
const forbidden = (): ForbiddenResult => ({ error: { code: 'FORBIDDEN', message: FORBIDDEN_MESSAGE } });

/** Answers "is the caller a Confluence administrator?". Throws only the consent error (see `isConsentError`). */
export type AdminCheck = () => Promise<boolean>;

/** Forge throws this when the user has not yet allowed the app to act for them; it must reach the platform. */
export function isConsentError(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  const o = e as { code?: unknown; name?: unknown; message?: unknown };
  const marker = 'NEEDS_AUTHENTICATION_ERR';
  return o.code === marker || o.name === marker || (typeof o.message === 'string' && o.message.includes(marker));
}

/**
 * The caller is an administrator when `/user/current?expand=operations` lists `administer` on `application`.
 * `fetchCurrentUser` is injected so tests use a fake; the real one is `fetchCurrentUserAsUser`.
 */
export function makeAdminCheck(fetchCurrentUser: () => Promise<{ status: number; json: unknown }>): AdminCheck {
  return async () => {
    try {
      const { status, json } = await fetchCurrentUser();
      if (status !== 200 || typeof json !== 'object' || json === null) return false;
      const ops = (json as { operations?: unknown }).operations;
      if (!Array.isArray(ops)) return false;
      return ops.some(
        (o) =>
          typeof o === 'object' && o !== null &&
          (o as { operation?: unknown }).operation === 'administer' &&
          (o as { targetType?: unknown }).targetType === 'application',
      );
    } catch (e) {
      if (isConsentError(e)) throw e;
      return false; // timeouts, network errors and odd shapes all fail closed
    }
  };
}

async function fetchCurrentUserAsUser(): Promise<{ status: number; json: unknown }> {
  return withTimeout(
    (async () => {
      const res = await asUser().requestConfluence(route`/wiki/rest/api/user/current?expand=operations`, {
        headers: { Accept: 'application/json' },
      });
      let json: unknown;
      try {
        json = JSON.parse(await res.text());
      } catch {
        json = undefined;
      }
      return { status: res.status, json };
    })(),
    8_000,
    'admin check',
  );
}

/** Real check: the caller's own permissions, not the app's. */
export const realAdminCheck: AdminCheck = makeAdminCheck(fetchCurrentUserAsUser);

/**
 * Runs `run` only for an administrator. One check per invocation (no cache across invocations: admin rights can be
 * taken away). Only the consent error escapes; every other failure of the check means "not an admin".
 */
async function asAdmin<T>(check: AdminCheck, run: () => Promise<T>): Promise<T | ForbiddenResult> {
  if (!(await check())) return forbidden();
  return run();
}

/** The page-event handler writes `status:lastEventAt` (epoch ms); see integration note W4-1. */
const LAST_EVENT_KEY = 'status:lastEventAt';

export interface AdminDeps {
  scan: Pick<ScanService, 'start' | 'status'>;
  store: Pick<Store, 'kv'>;
  jira: Pick<JiraPort, 'isConnected'>;
  sample: Pick<SampleService, 'state' | 'targets' | 'create'>;
}

/** Runs a read that may fail without failing the whole page: the admin page should show what it can. */
async function soft<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch {
    return undefined;
  }
}

export async function readAdminStatus(deps: AdminDeps): Promise<AdminStatus> {
  const [scan, lastEvent, reconcile, connected, sample] = await Promise.all([
    deps.scan.status(),
    soft(() => deps.store.kv.get<number>(LAST_EVENT_KEY)),
    soft(() => deps.store.kv.get<ReconcileState>(RECONCILE_KEY)),
    soft(() => deps.jira.isConnected()),
    deps.sample.state(),
  ]);
  const status: AdminStatus = { scan, jiraConnected: connected ?? 'unknown', sample };
  if (typeof lastEvent === 'number') status.lastEventAt = lastEvent;
  if (reconcile && typeof reconcile.ranAtMs === 'number') status.lastReconcileAt = reconcile.ranAtMs;
  return status;
}

/** Builds the resolver around a deps provider, so a failure to build the real adapters becomes a plain error result. */
export function createAdminResolver(getDeps: (context?: unknown) => AdminDeps | Promise<AdminDeps>, checkAdmin: AdminCheck) {
  const resolver = new Resolver();

  resolver.define('getAdminStatus', async ({ payload, context }: { payload: unknown; context?: unknown }): Promise<Out<'getAdminStatus'>> =>
    asAdmin(checkAdmin, async () => {
      try {
        validateEmptyPayload(payload);
        return await readAdminStatus(await getDeps(context));
      } catch (e) {
        return toResolverError(e);
      }
    }),
  );

  // Rescan: the scan service applies the staleness rule (a running scan with a fresh heartbeat is left alone).
  resolver.define('rescan', async ({ payload, context }: { payload: unknown; context?: unknown }): Promise<Out<'rescan'>> =>
    asAdmin(checkAdmin, async () => {
      try {
        validateEmptyPayload(payload);
        const r = await (await getDeps(context)).scan.start('manual');
        return r.reason ? { started: r.started, reason: r.reason } : { started: r.started };
      } catch (e) {
        return toResolverError(e);
      }
    }),
  );

  resolver.define('listSampleTargets', async ({ payload, context }: { payload: unknown; context?: unknown }): Promise<Out<'listSampleTargets'>> =>
    asAdmin(checkAdmin, async () => {
      try {
        validateEmptyPayload(payload);
        return await (await getDeps(context)).sample.targets();
      } catch (e) {
        return toResolverError(e);
      }
    }),
  );

  resolver.define('createSampleData', async ({ payload, context }: { payload: unknown; context?: unknown }): Promise<Out<'createSampleData'>> =>
    asAdmin(checkAdmin, async () => {
      try {
        const input = validateCreateSample(payload);
        return await (await getDeps(context)).sample.create(input);
      } catch (e) {
        log('sample_error', { code: (e as { code?: string }).code ?? 'INTERNAL' });
        return toResolverError(e);
      }
    }),
  );

  return resolver.getDefinitions();
}

/** Real adapters for the UI (8 s calls, 2 retries). The platform module loads on first use, not at import time. */
async function buildDeps(): Promise<AdminDeps> {
  const { createPlatform } = await import('../platform');
  const p = createPlatform('ui');
  const { indexer, scan } = createIndexingServices({
    store: p.store,
    confluence: p.confluence,
    queue: p.queue,
    jira: p.jira,
    clock: p.clock,
    extract,
    log,
  });
  const sample = new SampleService({ store: p.store, confluence: p.confluence, jira: p.jira, indexer, clock: p.clock, log });
  return { scan, store: p.store, jira: p.jira, sample };
}

// Keyed by installation like the other resolvers, so wired adapters are never shared between sites.
export const handler = createAdminResolver(createInstallCache(buildDeps), realAdminCheck);
