// Owner: WP8 (admin + sample data). Manifest function `admin-resolver`, used only by the Confluence settings page
// (`confluence:globalSettings`), which Confluence shows to site admins only. That is why this is the one place
// that may return scan counts, errors and heartbeats (H3). The register resolver never does.
import Resolver from '@forge/resolver';
import type { JiraPort, Store } from '../contracts/ports';
import type { ResolverApi } from '../contracts/resolverApi';
import type { ScanService } from '../contracts/services';
import type { AdminStatus } from '../contracts/types';
import { toResolverError } from '../lib/errorResult';
import { log } from '../lib/log';
import { validateCreateSample, validateEmptyPayload } from '../lib/validate';
import { RECONCILE_KEY, createIndexingServices, type ReconcileState } from '../services/reconcile';
import { SampleService } from '../services/sample';
import { extract } from './indexConsumer';

type Out<K extends keyof ResolverApi> = ResolverApi[K]['result'] | ReturnType<typeof toResolverError>;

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
export function createAdminResolver(getDeps: () => AdminDeps | Promise<AdminDeps>) {
  const resolver = new Resolver();

  resolver.define('getAdminStatus', async ({ payload }: { payload: unknown }): Promise<Out<'getAdminStatus'>> => {
    try {
      validateEmptyPayload(payload);
      return await readAdminStatus(await getDeps());
    } catch (e) {
      return toResolverError(e);
    }
  });

  // Rescan: the scan service applies the staleness rule (a running scan with a fresh heartbeat is left alone).
  resolver.define('rescan', async ({ payload }: { payload: unknown }): Promise<Out<'rescan'>> => {
    try {
      validateEmptyPayload(payload);
      const r = await (await getDeps()).scan.start('manual');
      return r.reason ? { started: r.started, reason: r.reason } : { started: r.started };
    } catch (e) {
      return toResolverError(e);
    }
  });

  resolver.define('listSampleTargets', async ({ payload }: { payload: unknown }): Promise<Out<'listSampleTargets'>> => {
    try {
      validateEmptyPayload(payload);
      return await (await getDeps()).sample.targets();
    } catch (e) {
      return toResolverError(e);
    }
  });

  resolver.define('createSampleData', async ({ payload }: { payload: unknown }): Promise<Out<'createSampleData'>> => {
    try {
      const input = validateCreateSample(payload);
      return await (await getDeps()).sample.create(input);
    } catch (e) {
      log('sample_error', { code: (e as { code?: string }).code ?? 'INTERNAL' });
      return toResolverError(e);
    }
  });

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

let built: Promise<AdminDeps> | undefined;

function realDeps(): Promise<AdminDeps> {
  built ??= buildDeps().catch((e: unknown) => {
    built = undefined; // let a later invocation try again
    throw e;
  });
  return built;
}

export const handler = createAdminResolver(realDeps);
