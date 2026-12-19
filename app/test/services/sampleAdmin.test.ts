// The admin resolver: status (scan, heartbeat, last event, last reconcile, Jira, sample), Rescan with the staleness
// rule, and the sample-data calls with validated payloads and plain errors.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '../../src/config/limits';
import type { AdminStatus } from '../../src/contracts/types';
import { createAdminResolver, readAdminStatus } from '../../src/handlers/adminResolver';
import { RECONCILE_KEY } from '../../src/services/reconcile';
import { SCAN_STATE_KEY } from '../../src/services/scan';
import { callResolver, makeAdminEnv } from '../fakes/wp8';

const ADMIN = async () => true;

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

const errorCode = (r: unknown) => (r as { error?: { code?: string } }).error?.code;

describe('getAdminStatus', () => {
  it('reports an idle, empty site', async () => {
    const env = makeAdminEnv();
    const s = (await callResolver(createAdminResolver(() => env.deps, ADMIN), 'getAdminStatus')) as AdminStatus;
    expect(s).toEqual({
      scan: { state: 'idle', pagesSeen: 0, decisions: 0, capped: false },
      jiraConnected: true,
      sample: { status: 'none', issues: {}, pages: {}, remoteLinkDone: false, links: [] },
    });
  });

  it('collects scan state, heartbeat, last event, last reconcile, Jira and sample state', async () => {
    const env = makeAdminEnv();
    const t = env.clock.nowMs();
    await env.store.kv.set(SCAN_STATE_KEY, {
      runId: 'r1', state: 'done', startedAt: t - 9000, heartbeatAt: t - 1000, finishedAt: t - 1000, batchNo: 3,
      pagesSeen: 120, decisions: 34, capped: true, lastError: 'UPSTREAM_ERROR',
    });
    await env.store.kv.set('status:lastEventAt', t - 5000);
    await env.store.kv.set(RECONCILE_KEY, { watermarkMs: t - 90_000, ranAtMs: t - 60_000 });
    env.jira.connected = false;
    await env.service.state();
    const s = await readAdminStatus(env.deps);
    expect(s.scan).toMatchObject({ state: 'done', pagesSeen: 120, decisions: 34, capped: true, heartbeatAt: t - 1000, finishedAt: t - 1000, lastError: 'UPSTREAM_ERROR' });
    expect(s.lastEventAt).toBe(t - 5000);
    expect(s.lastReconcileAt).toBe(t - 60_000); // ranAtMs, not the watermark
    expect(s.jiraConnected).toBe(false);
  });

  it('says "unknown" when the Jira check fails, and still answers', async () => {
    const env = makeAdminEnv();
    env.jira.failNext = new Error('down');
    const s = await readAdminStatus(env.deps);
    expect(s.jiraConnected).toBe('unknown');
  });

  it('shows sample progress after a run', async () => {
    const env = makeAdminEnv();
    await env.service.create(env.target);
    const s = await readAdminStatus(env.deps);
    expect(s.sample.status).toBe('done');
    expect(s.sample.links).toHaveLength(8);
    expect(JSON.stringify(s.sample)).not.toContain('projectKey'); // internal bookkeeping stays server-side
    expect(Object.keys(s.sample)).not.toContain('urls');
  });

  it('rejects any payload and never returns a raw error', async () => {
    const env = makeAdminEnv();
    const h = createAdminResolver(() => env.deps, ADMIN);
    expect(errorCode(await callResolver(h, 'getAdminStatus', { admin: true }))).toBe('BAD_INPUT');
    const broken = createAdminResolver(() => {
      throw new Error('KVS exploded with secret-abc');
    }, ADMIN);
    const r = (await callResolver(broken, 'getAdminStatus')) as { error: { code: string; message: string } };
    expect(r.error.code).toBe('INTERNAL');
    expect(JSON.stringify(r)).not.toContain('secret-abc');
  });
});

describe('rescan', () => {
  it('starts a manual scan, and refuses a second one while a healthy scan runs', async () => {
    const env = makeAdminEnv();
    const h = createAdminResolver(() => env.deps, ADMIN);
    expect(await callResolver(h, 'rescan')).toEqual({ started: true });
    expect(env.queue.jobs).toHaveLength(1);
    expect(env.queue.jobs[0]).toMatchObject({ kind: 'scan', batchNo: 0 });
    expect(await callResolver(h, 'rescan')).toEqual({ started: false, reason: 'ALREADY_RUNNING' });
    expect(env.queue.jobs).toHaveLength(1);
  });

  it('staleness: a scan whose heartbeat is older than scanStaleMin is superseded by a new run', async () => {
    const env = makeAdminEnv();
    const h = createAdminResolver(() => env.deps, ADMIN);
    await callResolver(h, 'rescan');
    const first = (await env.store.kv.get<{ runId: string }>(SCAN_STATE_KEY))?.runId;
    env.clock.advanceMs(LIMITS.scanStaleMin * 60_000 - 1000);
    expect(await callResolver(h, 'rescan')).toEqual({ started: false, reason: 'ALREADY_RUNNING' });
    env.clock.advanceMs(2000);
    expect(await callResolver(h, 'rescan')).toEqual({ started: true });
    const second = (await env.store.kv.get<{ runId: string }>(SCAN_STATE_KEY))?.runId;
    expect(second).not.toBe(first);
  });

  it('starts again after a finished or failed scan', async () => {
    const env = makeAdminEnv();
    const h = createAdminResolver(() => env.deps, ADMIN);
    await env.store.kv.set(SCAN_STATE_KEY, { runId: 'old', state: 'error', startedAt: 1, heartbeatAt: env.clock.nowMs(), batchNo: 0, pagesSeen: 0, decisions: 0, capped: false, lastError: 'X' });
    expect(await callResolver(h, 'rescan')).toEqual({ started: true });
  });

  it('turns a queue failure into a plain error and rejects payloads', async () => {
    const env = makeAdminEnv();
    const h = createAdminResolver(() => env.deps, ADMIN);
    env.queue.failNext = new Error('queue down: token=abc');
    const r = await callResolver(h, 'rescan');
    expect(errorCode(r)).toBe('INTERNAL');
    expect(JSON.stringify(r)).not.toContain('token=abc');
    expect(errorCode(await callResolver(h, 'rescan', { force: true }))).toBe('BAD_INPUT');
  });
});

describe('sample data through the resolver', () => {
  it('lists targets, validates the payload and creates the sample', async () => {
    const env = makeAdminEnv();
    const h = createAdminResolver(() => env.deps, ADMIN);
    expect(await callResolver(h, 'listSampleTargets')).toEqual({
      spaces: [{ id: '100', key: 'ENG', name: 'Engineering' }],
      projects: [{ key: 'SMP', name: 'Sample project' }],
    });
    for (const bad of [{}, { spaceId: 'x', projectKey: 'SMP' }, { spaceId: '100', projectKey: 'lower' }, { spaceId: '100', projectKey: 'SMP', extra: 1 }]) {
      expect(errorCode(await callResolver(h, 'createSampleData', bad))).toBe('BAD_INPUT');
    }
    expect(env.jira.createdIssues).toHaveLength(0);
    const s = (await callResolver(h, 'createSampleData', { spaceId: '100', projectKey: 'SMP' })) as { status: string; links: unknown[] };
    expect(s.status).toBe('done');
    expect(s.links).toHaveLength(8);
  });

  it('reports JIRA_NOT_CONNECTED for the targets and for create', async () => {
    const env = makeAdminEnv();
    env.jira.connected = false;
    const h = createAdminResolver(() => env.deps, ADMIN);
    expect(errorCode(await callResolver(h, 'listSampleTargets'))).toBe('JIRA_NOT_CONNECTED');
    expect(errorCode(await callResolver(h, 'createSampleData', { spaceId: '100', projectKey: 'SMP' }))).toBe('JIRA_NOT_CONNECTED');
  });

  it('returns Jira field names in the state, not as an error', async () => {
    const env = makeAdminEnv();
    const { JiraFieldError } = await import('../../src/platform/jira');
    env.failOn('jira.createIssue', new JiraFieldError(['customfield_10001']), 1);
    const h = createAdminResolver(() => env.deps, ADMIN);
    const s = (await callResolver(h, 'createSampleData', { spaceId: '100', projectKey: 'SMP' })) as { status: string; fieldErrors?: string[] };
    expect(s).toMatchObject({ status: 'error', fieldErrors: ['customfield_10001'] });
  });
});
