// Owner: WP9 (Rovo). Manifest functions `act-find-decisions`, `act-issue-decisions`, `act-check-conflicts`
// (one function per action, because Forge does not tell a shared handler which action called it).
// The caller is context.principal.accountId (design d3); `context.accountId` is absent in actions and
// `payload.context.accountId` is data, never authority. Inputs never authorise (R18).
// Every handler returns a well-formed ActionResult and never throws; raw upstream errors never reach the agent.
import type { ActionName, ActionResult } from '../contracts/actions';
import { isAppError } from '../contracts/errors';
import type { QueryService, ViewerCtx } from '../contracts/services';
import { LIMITS } from '../config/limits';
import { isNeedsAuthError } from '../lib/errorResult';
import { createInstallCache } from '../lib/installCache';
import { log } from '../lib/log';
import { extraActionKeys, FIND_INPUT_KEYS, ISSUE_INPUT_KEYS, validateFindDecisionsInput, validateIssueActionInput } from '../lib/validate';
import { MAX_ACTION_DECISIONS, errorResult, formatMatches } from '../services/actionFormat';
import { createCorpusProvider } from '../services/corpus';
import { createQueryService } from '../services/query';

/** What Forge passes as the second argument of an action function. */
interface ActionContext {
  principal?: { accountId?: string };
  /** Names the installation (design d3); only used to key caches, never to authorise. */
  installContext?: unknown;
  installation?: unknown;
}

type ActionService = Pick<QueryService, 'findDecisions' | 'decisionsForIssue' | 'conflictCandidates'>;

export interface ActionDeps {
  /** Built lazily so a failure to wire the real adapters becomes a plain error result. The context keys any cache. */
  service: (context?: unknown) => Promise<ActionService> | ActionService;
  /** Host of this Confluence site (L2). undefined = unknown: every page URL is then dropped. */
  siteHost: (context?: unknown) => Promise<string | undefined> | string | undefined;
  nowMs?: () => number;
}

const FIND_FETCH = 10; // ask for the maximum, so "more in the Decision Register" can be said honestly

function failure(name: ActionName, e: unknown): ActionResult {
  if (isAppError(e)) {
    log('action_error', { action: name, code: e.code });
    // Fixed texts: an AppError message may come from an adapter, and upstream bodies must not reach the agent.
    if (e.code === 'BAD_INPUT') return errorResult(`I could not use that input: ${e.message}.`, 'Ask the user to rephrase the request.');
    if (e.code === 'RATE_LIMITED') return errorResult('Atlassian is limiting requests right now. Please try again shortly.');
    if (e.code === 'UPSTREAM_TIMEOUT') return errorResult('The lookup took too long. Please try again.');
  } else {
    log('action_error', { action: name, code: 'INTERNAL' });
  }
  return errorResult('The lookup failed. Please try again.');
}

export function createActionHandlers(deps: ActionDeps) {
  const nowMs = deps.nowMs ?? Date.now;

  async function siteHost(context: ActionContext): Promise<string | undefined> {
    try {
      return await deps.siteHost(context);
    } catch {
      return undefined;
    }
  }

  async function run(name: ActionName, payload: unknown, context: ActionContext): Promise<ActionResult> {
    const t0 = nowMs();
    try {
      // Identity first, and only from the platform context.
      const accountId = context?.principal?.accountId;
      if (typeof accountId !== 'string' || accountId === '') {
        log('action_no_principal', { action: name });
        return errorResult('I could not tell who is asking, so I cannot look up decisions.');
      }
      const viewer = (): ViewerCtx => ({ accountId, surface: 'action', deadlineAt: t0 + LIMITS.actionDeadlineMs });
      const extra = extraActionKeys(payload, name === 'find-decisions' ? FIND_INPUT_KEYS : ISSUE_INPUT_KEYS);
      if (extra.length > 0) log('action_extra_keys', { action: name, keys: extra.join(',') });

      if (name === 'find-decisions') {
        const input = validateFindDecisionsInput(payload);
        const service = await deps.service(context);
        const { decisions, notices } = await service.findDecisions(viewer(), {
          topic: input.topic,
          ...(input.spaceKey ? { spaceKey: input.spaceKey } : {}),
          limit: FIND_FETCH,
        });
        const out = formatMatches({
          kind: 'topic', subject: input.topic, matches: decisions, notices, siteHost: await siteHost(context),
          limit: Math.min(input.limit, MAX_ACTION_DECISIONS),
        });
        log('action_done', { action: name, status: out.status, n: out.decisions.length, ms: nowMs() - t0 });
        return out;
      }

      const { issueKey } = validateIssueActionInput(payload);
      if (!issueKey) {
        return errorResult('Which work item do you mean? Give a key such as PROJ-123.', 'Ask the user for the work item key.');
      }
      const service = await deps.service(context);

      if (name === 'decisions-for-issue') {
        const r = await service.decisionsForIssue(viewer(), issueKey);
        const out = formatMatches({
          kind: 'issue', subject: issueKey, matches: [...r.linked, ...r.related, ...r.suggested],
          notices: r.notices, siteHost: await siteHost(context),
        });
        log('action_done', { action: name, status: out.status, n: out.decisions.length, ms: nowMs() - t0 });
        return out;
      }

      const c = await service.conflictCandidates(viewer(), issueKey);
      if (!c.issue) {
        // Not found, not visible to this user, or Jira not connected: the same words for all, so nothing leaks.
        const why = c.notices.map((n) => n.message).join(' ');
        return errorResult(
          `I could not read work item ${issueKey}. It may not exist, you may not have access, or Jira may not be connected, so I cannot check it for conflicts. ${why}`.trim(),
          'Tell the user the work item could not be read and ask them to check the key. Do not state anything about decisions or conflicts.',
        );
      }
      const out = formatMatches({
        kind: 'conflict', subject: issueKey, matches: c.candidates, notices: c.notices, siteHost: await siteHost(context),
        issue: c.issue,
      });
      log('action_done', { action: name, status: out.status, n: out.decisions.length, ms: nowMs() - t0 });
      return out;
    } catch (e) {
      if (isNeedsAuthError(e)) {
        // Rovo handles the consent prompt for actions, so the error must escape the function.
        log('action_error', { action: name, code: 'NEEDS_AUTHENTICATION' });
        throw e;
      }
      return failure(name, e);
    }
  }

  return {
    findDecisions: (payload: unknown, context: ActionContext) => run('find-decisions', payload, context),
    decisionsForIssue: (payload: unknown, context: ActionContext) => run('decisions-for-issue', payload, context),
    checkConflicts: (payload: unknown, context: ActionContext) => run('check-conflicts', payload, context),
  };
}

// ---- Real wiring -----------------------------------------------------------------------------

interface Wired {
  service: ActionService;
  siteHost: () => Promise<string | undefined>;
}

/** Real adapters (8 s calls, 2 retries). The platform module loads on first use, not at import time. */
async function buildWired(): Promise<Wired> {
  const { createPlatform } = await import('../platform');
  const p = createPlatform('ui');
  const service = createQueryService({
    confluence: p.confluence,
    jira: p.jira,
    store: p.store,
    gate: p.gate,
    queue: p.queue,
    clock: p.clock,
    corpus: createCorpusProvider({ store: p.store }), // keeps its cache while the function instance is warm
    log,
  });
  // The site host comes from Confluence itself (the host of its own page links), not from any input.
  let host: string | undefined;
  const siteHost = async () => {
    if (host) return host;
    const { pages } = await p.confluence.listPages({ limit: 1, withBody: false });
    host = pages[0]?.siteHost || undefined;
    return host;
  };
  return { service, siteHost };
}

// One wiring (service, corpus cache, site host) per installation, not per function instance (design d3: the
// action context carries `installContext`).
const wired = createInstallCache(buildWired);

const handlers = createActionHandlers({
  service: async (context) => (await wired(context)).service,
  siteHost: async (context) => (await wired(context)).siteHost(),
});

export const findDecisions = handlers.findDecisions;
export const decisionsForIssue = handlers.decisionsForIssue;
export const checkConflicts = handlers.checkConflicts;
