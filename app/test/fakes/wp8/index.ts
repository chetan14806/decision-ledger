// WP8 test harness: the sample-data service wired to the core fakes and the REAL extractor and indexer,
// with every port call recorded and one-shot failures that can be injected by method name and call number.
import { AppError } from '../../../src/contracts/errors';
import { LIMITS } from '../../../src/config/limits';
import { extractPage } from '../../../src/core/adf';
import type { AdminDeps } from '../../../src/handlers/adminResolver';
import { Indexer } from '../../../src/services/indexer';
import { Scanner } from '../../../src/services/scan';
import { SampleService, type SampleDeps } from '../../../src/services/sample';
import { FakeClock, FakeConfluence, FakeJira, FakeQueue, FakeStore } from '../core';

type Hook = (n: number) => void | Promise<void>;

/** Wraps an object so each method call is recorded as "<name>.<method>" and can run a hook (the n-th call). */
function recorded<T extends object>(target: T, name: string, calls: string[], hooks: Map<string, Hook>, counts: Map<string, number>): T {
  return new Proxy(target, {
    get(t, prop, receiver) {
      const value = Reflect.get(t, prop, receiver) as unknown;
      if (typeof value !== 'function' || typeof prop !== 'string') return value;
      return async (...args: unknown[]) => {
        const id = `${name}.${prop}`;
        calls.push(id);
        const n = (counts.get(id) ?? 0) + 1;
        counts.set(id, n);
        await hooks.get(id)?.(n);
        return (value as (...a: unknown[]) => unknown).apply(t, args);
      };
    },
  });
}

export interface SampleEnv {
  confluence: FakeConfluence;
  jira: FakeJira;
  store: FakeStore;
  clock: FakeClock;
  /** Every port call, in order, e.g. "jira.createIssue". */
  calls: string[];
  service: SampleService;
  /** Fails the n-th call (default: the next one) of `method` once with `error`. */
  failOn(method: string, error: Error, n?: number): void;
  /** Runs `fn` before the n-th call of `method` (to move the clock, for example). */
  before(method: string, fn: () => void, n?: number): void;
  /** Calls of `method` so far. */
  count(method: string): number;
  target: { spaceId: string; projectKey: string };
}

export function makeSampleEnv(opts: { budgetMs?: number } = {}): SampleEnv {
  const confluence = new FakeConfluence().addSpace({ id: '100', key: 'ENG', name: 'Engineering' });
  const jira = new FakeJira().addProject('SMP', 'Sample project');
  // The real adapter reads the Confluence page id out of a remote link's URL; the core fake does not.
  const remoteLinks = jira.remoteLinks.bind(jira);
  jira.remoteLinks = async (key) =>
    (await remoteLinks(key)).map((l) => {
      const id = /\/pages\/(\d+)/.exec(l.url)?.[1];
      return id ? { ...l, pageId: id } : l;
    });
  const store = new FakeStore();
  const clock = new FakeClock();
  const calls: string[] = [];
  const hooks = new Map<string, Hook>();
  const counts = new Map<string, number>();

  const rc = recorded(confluence, 'confluence', calls, hooks, counts);
  const rj = recorded(jira, 'jira', calls, hooks, counts);
  const indexer = recorded(
    new Indexer({ store, confluence, clock, extract: (adf, meta) => extractPage(adf, meta, LIMITS) }),
    'indexer',
    calls,
    hooks,
    counts,
  );
  const deps: SampleDeps = { store, confluence: rc, jira: rj, indexer, clock, ...(opts.budgetMs !== undefined ? { budgetMs: opts.budgetMs } : {}) };

  const at = (method: string, n: number | undefined, fn: Hook): void => {
    const target = (counts.get(method) ?? 0) + (n ?? 1);
    hooks.set(method, (k) => (k === target ? fn(k) : undefined));
  };

  return {
    confluence,
    jira,
    store,
    clock,
    calls,
    service: new SampleService(deps),
    failOn: (method, error, n) =>
      at(method, n, () => {
        throw error;
      }),
    before: (method, fn, n) => at(method, n, fn),
    count: (method) => counts.get(method) ?? 0,
    target: { spaceId: '100', projectKey: 'SMP' },
  };
}

export const upstreamDown = (): AppError => new AppError('UPSTREAM_ERROR', 'The service is not available.', true);

/** The admin resolver's dependencies over the same fakes, with the REAL scanner (so the staleness rule is the real one). */
export function makeAdminEnv(opts: { budgetMs?: number } = {}) {
  const env = makeSampleEnv(opts);
  const queue = new FakeQueue();
  const indexer = new Indexer({ store: env.store, confluence: env.confluence, clock: env.clock, extract: (adf, meta) => extractPage(adf, meta, LIMITS) });
  const scan = new Scanner({ store: env.store, confluence: env.confluence, queue, indexer, clock: env.clock, newRunId: () => `run-${queue.pushes.length + 1}` });
  const deps: AdminDeps = { scan, store: env.store, jira: env.jira, sample: env.service };
  return { ...env, queue, scan, deps };
}

/** Calls a resolver the way the platform does: payload in `call`, viewer in the runtime argument. */
export const callResolver = (h: unknown, functionKey: string, payload: unknown = {}) =>
  (h as (req: { call: { functionKey: string; payload?: unknown }; context: Record<string, unknown> }, rt?: unknown) => Promise<unknown>)(
    { call: { functionKey, payload }, context: {} },
    { principal: { accountId: 'admin-1' } },
  );
