// Independent: edge rules from design f3 (min shared terms), f7 (register refill/paging under the gate), i (privacy:
// issue text never stored; logs carry no content or account ids), h (per-install caches), f10 (space must be the admin's).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInstallCache } from '../../src/lib/installCache';
import { SampleService } from '../../src/services/sample';
import { createActionHandlers } from '../../src/handlers/actions';
import { createIssueResolver } from '../../src/handlers/issueResolver';
import { createRegisterResolver } from '../../src/handlers/registerResolver';
import { isIndexing } from '../../src/services/register';
import { ACCOUNT_A, ACCOUNT_B, allText, decisions, doc, item, makeIssue, makeWorld, page, para, SITE } from './world';

afterEach(() => vi.restoreAllMocks());

describe('f3 shared-term minimums', () => {
  it('Suggested needs >= 2 shared terms: one rare shared word is not enough', async () => {
    const w = makeWorld();
    w.jira.addIssue(makeIssue({ key: 'PROJ-9', summary: 'Kubernetes' }));
    await w.publish(page('1', doc(decisions(item('k', 'Kubernetes clusters stay in one region')))));
    for (let i = 0; i < 10; i++) await w.publish(page(String(10 + i), doc(decisions(item('o', `Unrelated rule number ${i} about invoices and budgets`)))));
    w.gate.setReadable(ACCOUNT_A, Array.from({ length: 30 }, (_, i) => String(i)));
    const r = await w.query.decisionsForIssue(w.viewer(ACCOUNT_A), 'PROJ-9');
    expect(r.suggested).toEqual([]);
  });

  it('find-decisions: a topic of >= 4 terms needs >= 2 shared terms', async () => {
    const w = makeWorld();
    await w.publish(page('1', doc(decisions(item('k', 'Kubernetes clusters stay in one region')))));
    for (let i = 0; i < 10; i++) await w.publish(page(String(10 + i), doc(decisions(item('o', `Unrelated rule number ${i} about invoices and budgets`)))));
    w.gate.setReadable(ACCOUNT_A, Array.from({ length: 30 }, (_, i) => String(i)));
    const r = await w.query.findDecisions(w.viewer(ACCOUNT_A, 'action'), { topic: 'kubernetes quantum llama herding', limit: 5 });
    expect(r.decisions).toEqual([]);
    const one = await w.query.findDecisions(w.viewer(ACCOUNT_A, 'action'), { topic: 'kubernetes', limit: 5 });
    expect(one.decisions.map((m) => m.decision.pageId)).toEqual(['1']);
  });
});

describe('f7 register paging under the gate', () => {
  it('walking all cursors yields exactly the readable decisions when most are hidden', async () => {
    const w = makeWorld();
    for (let i = 1; i <= 120; i++) await w.publish(page(String(i), doc(decisions(item('a', `Decision ${i}`))), { versionCreatedAt: new Date(Date.UTC(2026, 0, 1) + i * 3_600_000).toISOString() }));
    const readable = ['3', '57', '58', '119'];
    w.gate.setReadable(ACCOUNT_B, readable);
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let n = 0; n < 60; n++) {
      const p = await w.register.list(w.viewer(ACCOUNT_B, 'confluence-resolver'), { tab: 'all', pageSize: 5, ...(cursor ? { cursor } : {}) });
      seen.push(...p.rows.map((r) => r.pageId));
      cursor = p.cursor;
      if (!cursor) break;
    }
    expect(seen.sort()).toEqual([...readable].sort());
  });

  it('gate batches in the register never exceed 40 page ids', async () => {
    const w = makeWorld();
    for (let i = 1; i <= 120; i++) await w.publish(page(String(i), doc(decisions(item('a', `Decision ${i}`)))));
    w.gate.setReadable(ACCOUNT_A, ['1']);
    await w.register.list(w.viewer(ACCOUNT_A, 'confluence-resolver'), { tab: 'all', pageSize: 50 });
    for (const c of w.gate.calls) expect(c.pageIds.length).toBeLessThanOrEqual(40);
  });

  it('regex-like or hostile text filters do not throw', async () => {
    const w = makeWorld();
    await w.publish(page('1', doc(decisions(item('a', 'Plain decision')))));
    w.gate.setReadable(ACCOUNT_A, ['1']);
    for (const t of ['.*(', '[a-z]+$', '\\', "' OR 1=1 --", '<script>alert(1)</script>', '\u0000']) {
      await expect(w.register.list(w.viewer(ACCOUNT_A, 'confluence-resolver'), { tab: 'all', pageSize: 10, text: t })).resolves.toBeDefined();
    }
  });
});

describe('i privacy: issue text is read live, never stored', () => {
  it('after panel, action and conflict calls nothing in storage contains the issue summary or description', async () => {
    const w = makeWorld();
    w.jira.addIssue(makeIssue({ key: 'PROJ-2', summary: 'Zebra-unique-summary tenant filter', descriptionText: 'Okapi-unique-description body' }));
    await w.publish(page('1', doc(decisions(item('a', 'PROJ-2 tenant filter decision')))));
    w.gate.setReadable(ACCOUNT_A, ['1']).setViewableIssues(ACCOUNT_A, ['PROJ-2']);
    await w.query.decisionsForIssue(w.viewer(ACCOUNT_A), 'PROJ-2');
    await w.query.conflictCandidates(w.viewer(ACCOUNT_A, 'action'), 'PROJ-2');
    const dump = JSON.stringify(Object.values(w.store as unknown as Record<string, unknown>).map((v) => (v instanceof Map ? [...v.entries()] : null)));
    expect(dump).toContain('tenant filter decision');
    expect(dump).not.toContain('Zebra-unique-summary');
    expect(dump).not.toContain('Okapi-unique-description');
  });
});

describe('j logs: <= 200 bytes, no decision text, titles or account ids', () => {
  it('a whole flow through resolvers and actions logs nothing sensitive', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(' ')));
    vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(' ')));
    const w = makeWorld();
    const acc = '557058:0a1b2c3d-1111-2222-3333-444455556666';
    w.jira.addIssue(makeIssue({ key: 'PROJ-2', summary: 'Secret-summary-xyz' }));
    await w.publish(page('1', doc(decisions(item('a', 'PROJ-2 Secret-decision-text'))), { title: 'Secret-title-abc' }));
    w.gate.setReadable(acc, ['1']).setViewableIssues(acc, ['PROJ-2']);
    const issue = createIssueResolver(() => w.query) as unknown as (a: unknown, b: unknown) => Promise<unknown>;
    await issue({ call: { functionKey: 'getIssueDecisions', payload: {} }, context: { extension: { issue: { key: 'PROJ-2' } } } }, { principal: { accountId: acc } });
    await issue({ call: { functionKey: 'getIssueDecisions', payload: { bad: 'Secret-payload' } }, context: { extension: { issue: { key: 'PROJ-2' } } } }, { principal: { accountId: acc } });
    const reg = createRegisterResolver(() => ({ service: w.register, indexing: () => isIndexing(w.store, w.clock) })) as unknown as (a: unknown, b: unknown) => Promise<unknown>;
    await reg({ call: { functionKey: 'listDecisions', payload: { tab: 'all', pageSize: 10, text: 'Secret-search' } }, context: {} }, { principal: { accountId: acc } });
    const act = createActionHandlers({ service: () => w.query, siteHost: () => SITE, nowMs: () => w.clock.nowMs() });
    await act.findDecisions({ topic: 'Secret-topic decision text' }, { principal: { accountId: acc } });
    await act.checkConflicts({ issueKey: 'PROJ-2' }, { principal: { accountId: acc } });
    await act.decisionsForIssue({ issueKey: 'nope' }, { principal: { accountId: acc } });
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) {
      expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(200);
      expect(l).not.toMatch(/Secret-|557058|0a1b2c3d/);
      expect(() => JSON.parse(l)).not.toThrow();
    }
  });
});

describe('h per-install caches (never shared between sites)', () => {
  it('different installations get different instances; same installation reuses', async () => {
    let n = 0;
    const get = createInstallCache(async () => ({ id: ++n }));
    const a1 = await get({ installContext: 'ari:site-a' });
    const a2 = await get({ installContext: 'ari:site-a' });
    const b = await get({ installContext: 'ari:site-b' });
    expect(a1).toBe(a2);
    expect(b).not.toBe(a1);
  });

  it('no installation identity -> never served from a shared cache', async () => {
    let n = 0;
    const get = createInstallCache(async () => ({ id: ++n }));
    const x = await get(undefined);
    const y = await get({});
    expect(x).not.toBe(y);
  });
});

describe('f10 sample data targets', () => {
  it('a space that is not in the admin space list is refused; nothing is created', async () => {
    const w = makeWorld();
    w.confluence.visibleSpaceIds = new Set(['100']);
    const s = new SampleService({ store: w.store, confluence: w.confluence, jira: w.jira, indexer: w.services.indexer, clock: w.clock });
    const st = await s.create({ spaceId: '200', projectKey: 'PROJ' }).catch((e: unknown) => ({ status: 'error', thrown: e }));
    expect(st.status).toBe('error');
    expect(w.confluence.created).toEqual([]);
    expect(w.jira.createdIssues).toEqual([]);
  });

  it('an unknown Jira project is refused; nothing is created', async () => {
    const w = makeWorld();
    const s = new SampleService({ store: w.store, confluence: w.confluence, jira: w.jira, indexer: w.services.indexer, clock: w.clock });
    const st = await s.create({ spaceId: '100', projectKey: 'NOPE' }).catch((e: unknown) => ({ status: 'error', thrown: e }));
    expect(st.status).toBe('error');
    expect(w.jira.createdIssues).toEqual([]);
  });

  it('Jira not connected: refused with JIRA_NOT_CONNECTED; nothing created', async () => {
    const w = makeWorld();
    w.jira.connected = false;
    const s = new SampleService({ store: w.store, confluence: w.confluence, jira: w.jira, indexer: w.services.indexer, clock: w.clock });
    let code: string | undefined;
    try {
      const st = await s.create({ spaceId: '100', projectKey: 'PROJ' });
      code = st.status;
    } catch (e) {
      code = (e as { code?: string }).code;
    }
    expect(['JIRA_NOT_CONNECTED', 'error']).toContain(code);
    expect(w.confluence.created).toEqual([]);
  });
});

describe('f6/h register indexing flag', () => {
  it('an abandoned scan (heartbeat > 15 min) does not show "indexing" forever', async () => {
    const w = makeWorld();
    w.confluence.addPage(page('1', doc(para('x'))));
    await w.services.scan.start('install');
    expect(await isIndexing(w.store, w.clock)).toBe(true);
    w.clock.advanceSec(60 * 60);
    expect(await isIndexing(w.store, w.clock)).toBe(false);
  });
});

describe('panel and register agree for the same viewer', () => {
  it('every decision the panel shows to B is also visible to B in the register', async () => {
    const w = makeWorld();
    w.jira.addIssue(makeIssue({ key: 'PROJ-2' }));
    await w.publish(page('1', doc(decisions(item('a', 'PROJ-2 alpha')))));
    await w.publish(page('2', doc(decisions(item('b', 'PROJ-2 beta'))), { spaceId: '200' }));
    w.gate.setReadable(ACCOUNT_B, ['1']);
    const p = await w.query.decisionsForIssue(w.viewer(ACCOUNT_B), 'PROJ-2');
    const r = await w.register.list(w.viewer(ACCOUNT_B, 'confluence-resolver'), { tab: 'all', pageSize: 50 });
    const regIds = new Set(r.rows.map((x) => x.id));
    for (const m of [...p.linked, ...p.related, ...p.suggested]) expect(regIds.has(m.decision.id)).toBe(true);
    expect(allText(r)).not.toContain('beta');
  });
});
