// Owner: WP5 (query + issue resolver). Manifest function `issue-resolver`.
// The issue key comes only from the extension context and the viewer only from context.accountId.
// Payloads never carry either (design d3, e5, i).
import Resolver from '@forge/resolver';
import { AppError } from '../contracts/errors';
import type { ResolverApi } from '../contracts/resolverApi';
import type { QueryService } from '../contracts/services';
import { LIMITS } from '../config/limits';
import { isNeedsAuthError, toResolverError } from '../lib/errorResult';
import { createInstallCache } from '../lib/installCache';
import { log } from '../lib/log';
import { validateEmptyPayload, validateIssueKey } from '../lib/validate';
import { createCorpusProvider } from '../services/corpus';
import { createQueryService } from '../services/query';

type Result = ResolverApi['getIssueDecisions']['result'] | ReturnType<typeof toResolverError>;

interface InvokeArgs {
  payload: unknown;
  context?: { accountId?: unknown; extension?: { issue?: { key?: unknown } } };
}

/**
 * Builds the resolver around a QueryService provider. The provider is a function so a failure to
 * build the real service (platform adapters) becomes a plain error result instead of a crash.
 */
export function createIssueResolver(
  getService: (context?: unknown) => Pick<QueryService, 'decisionsForIssue'> | Promise<Pick<QueryService, 'decisionsForIssue'>>,
  nowMs: () => number = Date.now,
) {
  const resolver = new Resolver();

  resolver.define('getIssueDecisions', async ({ payload, context }: InvokeArgs): Promise<Result> => {
    const t0 = nowMs();
    try {
      validateEmptyPayload(payload);
      // Key from the extension context only: the payload is data the browser controls.
      const issueKey = validateIssueKey(context?.extension?.issue?.key, 'issue key');
      const accountId = context?.accountId;
      if (typeof accountId !== 'string' || accountId.length === 0) {
        throw new AppError('FORBIDDEN', 'Could not identify the signed-in user.', false);
      }
      const service = await getService(context); // the context names the installation, so caches are never shared
      const result = await service.decisionsForIssue(
        { accountId, surface: 'jira-resolver', deadlineAt: t0 + LIMITS.resolverDeadlineMs },
        issueKey,
      );
      return result;
    } catch (e) {
      if (isNeedsAuthError(e)) {
        // Let it escape: the platform then shows the user the "Allow access" prompt.
        log('issue_resolver_error', { code: 'NEEDS_AUTHENTICATION', ms: nowMs() - t0 });
        throw e;
      }
      const out = toResolverError(e);
      log('issue_resolver_error', { code: out.error.code, ms: nowMs() - t0 });
      return out;
    }
  });

  return resolver.getDefinitions();
}

/** Real adapters for the UI: 8 s calls, 2 retries. The platform module loads on first use, not at import time. */
async function buildService(): Promise<QueryService> {
  const { createPlatform } = await import('../platform');
  const p = createPlatform('ui');
  return createQueryService({
    confluence: p.confluence,
    jira: p.jira,
    store: p.store,
    gate: p.gate,
    queue: p.queue,
    clock: p.clock,
    corpus: createCorpusProvider({ store: p.store }), // keeps its cache while the function instance is warm
    log,
  });
}

// One service (and corpus cache) per installation, not per function instance.
export const handler = createIssueResolver(createInstallCache(buildService));
