// Owner: WP7 (register). Manifest function `register-resolver`.
// The viewer comes only from context.accountId (design d3); the payload carries filters, nothing else.
// `lookupIssue` is Plan B only (design d2) and is not defined here.
import Resolver from '@forge/resolver';
import { AppError } from '../contracts/errors';
import type { ResolverApi } from '../contracts/resolverApi';
import type { RegisterService } from '../contracts/services';
import { LIMITS } from '../config/limits';
import { isNeedsAuthError, toResolverError } from '../lib/errorResult';
import { createInstallCache } from '../lib/installCache';
import { log } from '../lib/log';
import { validateEmptyPayload, validateRegisterQuery } from '../lib/validate';
import { createCorpusProvider } from '../services/corpus';
import { createRegisterService, isIndexing } from '../services/register';

type ListResult = ResolverApi['listDecisions']['result'] | ReturnType<typeof toResolverError>;
type StateResult = ResolverApi['getIndexState']['result'] | ReturnType<typeof toResolverError>;

interface InvokeArgs {
  payload: unknown;
  context?: { accountId?: unknown };
}

/** What the resolver needs: the register service and the "is a scan running" check. */
export interface RegisterBackend {
  service: RegisterService;
  indexing(): Promise<boolean>;
}

/**
 * Builds the resolver around a backend provider. The provider is a function so a failure to build the
 * real adapters becomes a plain error result instead of a crash.
 */
export function createRegisterResolver(
  getBackend: (context?: unknown) => RegisterBackend | Promise<RegisterBackend>,
  nowMs: () => number = Date.now,
) {
  const resolver = new Resolver();

  function viewer(context: InvokeArgs['context']): string {
    const accountId = context?.accountId;
    if (typeof accountId !== 'string' || accountId.length === 0) {
      throw new AppError('FORBIDDEN', 'Could not identify the signed-in user.', false);
    }
    return accountId;
  }

  resolver.define('listDecisions', async ({ payload, context }: InvokeArgs): Promise<ListResult> => {
    const t0 = nowMs();
    try {
      const query = validateRegisterQuery(payload);
      const accountId = viewer(context);
      const { service } = await getBackend(context); // the context names the installation, so caches are never shared
      return await service.list(
        { accountId, surface: 'confluence-resolver', deadlineAt: t0 + LIMITS.resolverDeadlineMs },
        query,
      );
    } catch (e) {
      if (isNeedsAuthError(e)) {
        log('register_resolver_error', { fn: 'list', code: 'NEEDS_AUTHENTICATION', ms: nowMs() - t0 });
        throw e; // the platform shows the "Allow access" prompt
      }
      const out = toResolverError(e);
      log('register_resolver_error', { fn: 'list', code: out.error.code, ms: nowMs() - t0 });
      return out;
    }
  });

  resolver.define('getIndexState', async ({ payload, context }: InvokeArgs): Promise<StateResult> => {
    const t0 = nowMs();
    try {
      validateEmptyPayload(payload);
      viewer(context);
      const backend = await getBackend(context);
      // The answer is one boolean: no counts and no errors for non-admins (H3).
      return { indexing: await backend.indexing().catch(() => false) };
    } catch (e) {
      if (isNeedsAuthError(e)) {
        log('register_resolver_error', { fn: 'state', code: 'NEEDS_AUTHENTICATION', ms: nowMs() - t0 });
        throw e;
      }
      const out = toResolverError(e);
      log('register_resolver_error', { fn: 'state', code: out.error.code, ms: nowMs() - t0 });
      return out;
    }
  });

  return resolver.getDefinitions();
}

/** Real adapters for the UI: 8 s calls, 2 retries. The platform module loads on first use, not at import time. */
async function buildBackend(): Promise<RegisterBackend> {
  const { createPlatform } = await import('../platform');
  const p = createPlatform('ui');
  const service = createRegisterService({
    confluence: p.confluence,
    jira: p.jira,
    store: p.store,
    gate: p.gate,
    queue: p.queue,
    clock: p.clock,
    corpus: createCorpusProvider({ store: p.store }), // keeps its cache while the function instance is warm
    log,
  });
  return { service, indexing: () => isIndexing(p.store, p.clock) };
}

// One backend (corpus cache, space-list cache) per installation, not per function instance.
export const handler = createRegisterResolver(createInstallCache(buildBackend));
