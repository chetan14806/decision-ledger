// Independent: design f7 (register), H3 (no counts/space names/errors), H4 (read-time key validation), e5 resolvers.
import { describe, expect, it } from 'vitest';
import { createRegisterResolver } from '../../src/handlers/registerResolver';
import { isIndexing } from '../../src/services/register';
import type { RegisterPage } from '../../src/contracts/services';
import { ACCOUNT_A, ACCOUNT_B, allText, decisions, doc, item, makeWorld, page, para } from './world';

async function reg() {
  const w = makeWorld();
  await w.publish(page('1', doc(decisions(item('a', 'Use RLS for PROJ-2'))), { title: 'Arch' }));
  await w.publish(page('2', doc(decisions(item('b', 'Cache exchange rates for 24 hours'), item('u', 'All files are UTF-8 encoded'))), { title: 'Notes' }));
  await w.publish(page('3', doc(para('Tracks PROJ-3'), decisions(item('c', 'Page-scope linked decision'))), { title: 'Linked by page' }));
  await w.publish(page('4', doc(decisions(item('f', 'Finance budget approved'))), { title: 'Finance plan', spaceId: '200' }));
  w.gate.setReadable(ACCOUNT_A, ['1', '2', '3', '4']);
  w.gate.setReadable(ACCOUNT_B, ['1', '2', '3']);
  await w.services.scan.start('install');
  await w.drain();
  return w;
}

const rowsText = (p: RegisterPage) => p.rows.map((r) => r.text).sort();
const ctx = (w: ReturnType<typeof makeWorld>, a: string) => w.viewer(a, 'confluence-resolver');

describe('f7 register list', () => {
  it('lists every decision the viewer can see; user B never gets Finance rows, names or counts', async () => {
    const w = await reg();
    const a = await w.register.list(ctx(w, ACCOUNT_A), { tab: 'all', pageSize: 50 });
    expect(rowsText(a)).toContain('Finance budget approved');
    w.confluence.visibleSpaceIds = new Set(['100']);
    const b = await w.register.list(ctx(w, ACCOUNT_B), { tab: 'all', pageSize: 50 });
    expect(rowsText(b)).not.toContain('Finance budget approved');
    expect(rowsText(b)).toContain('Use RLS for PROJ-2');
    const s = allText(b);
    expect(s).not.toContain('Finance');
    expect(s).not.toContain('"200"');
    expect(b.spaces.map((x) => x.key)).toEqual(['ENG']);
  });

  it('result has no totals or counts (H3): only rows, cursor, notices, spaces', async () => {
    const w = await reg();
    const a = await w.register.list(ctx(w, ACCOUNT_A), { tab: 'all', pageSize: 50 });
    for (const k of Object.keys(a)) expect(['rows', 'cursor', 'notices', 'spaces']).toContain(k);
  });

  it('space filter on a space the viewer cannot see returns nothing and leaks nothing', async () => {
    const w = await reg();
    w.confluence.visibleSpaceIds = new Set(['100']);
    const b = await w.register.list(ctx(w, ACCOUNT_B), { tab: 'all', pageSize: 50, spaceId: '200' });
    expect(b.rows).toEqual([]);
    expect(allText(b)).not.toContain('Finance');
  });

  it('space filter keeps only that space', async () => {
    const w = await reg();
    const a = await w.register.list(ctx(w, ACCOUNT_A), { tab: 'all', pageSize: 50, spaceId: '200' });
    expect(rowsText(a)).toEqual(['Finance budget approved']);
  });

  it('visibleSpaces failing falls back to spaces of the gated rows on screen', async () => {
    const w = await reg();
    w.confluence.visibleSpaces = async () => {
      throw new Error('asUser failed');
    };
    const b = await w.register.list(ctx(w, ACCOUNT_B), { tab: 'all', pageSize: 50 });
    expect(b.rows.length).toBeGreaterThan(0);
    expect(b.spaces.map((s) => s.id)).not.toContain('200');
    expect(allText(b)).not.toContain('Finance');
  });

  it('text filter finds by stemmed text', async () => {
    const w = await reg();
    const a = await w.register.list(ctx(w, ACCOUNT_A), { tab: 'all', pageSize: 50, text: 'caching' });
    expect(rowsText(a)).toEqual(['Cache exchange rates for 24 hours']);
  });

  it('text filter respects the gate', async () => {
    const w = await reg();
    const b = await w.register.list(ctx(w, ACCOUNT_B), { tab: 'all', pageSize: 50, text: 'budget' });
    expect(b.rows).toEqual([]);
  });

  it('paging: cursors walk the whole list without duplicates', async () => {
    const w = await reg();
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 10; i++) {
      const p = await w.register.list(ctx(w, ACCOUNT_A), { tab: 'all', pageSize: 2, ...(cursor ? { cursor } : {}) });
      expect(p.rows.length).toBeLessThanOrEqual(2);
      seen.push(...p.rows.map((r) => r.id));
      cursor = p.cursor;
      if (!cursor) break;
    }
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBe(5);
  });

  it('a deleted page is hidden at once and a remove job is queued', async () => {
    const w = await reg();
    w.confluence.removePage('1');
    w.queue.drain();
    const a = await w.register.list(ctx(w, ACCOUNT_A), { tab: 'all', pageSize: 50 });
    expect(rowsText(a)).not.toContain('Use RLS for PROJ-2');
    expect(w.queue.jobs).toContainEqual({ kind: 'remove', pageId: '1' });
  });

  it('gate down: no rows + PERMISSION_UNVERIFIED', async () => {
    const w = await reg();
    w.gate.down = true;
    const a = await w.register.list(ctx(w, ACCOUNT_A), { tab: 'all', pageSize: 50 });
    expect(a.rows).toEqual([]);
    expect(a.notices.map((n) => n.code)).toContain('PERMISSION_UNVERIFIED');
  });
});

describe('H4 gaps tab and read-time key validation', () => {
  it('gaps = decisions with no validated keys; look-alike keys (UTF-8) do not count as links', async () => {
    const w = await reg();
    const g = await w.register.list(ctx(w, ACCOUNT_A), { tab: 'gaps', pageSize: 50 });
    const t = rowsText(g);
    expect(t).toContain('All files are UTF-8 encoded');
    expect(t).toContain('Cache exchange rates for 24 hours');
    expect(t).not.toContain('Use RLS for PROJ-2');
    expect(t).not.toContain('Page-scope linked decision');
  });

  it('linkedKeys contain only keys of real projects', async () => {
    const w = await reg();
    const a = await w.register.list(ctx(w, ACCOUNT_A), { tab: 'all', pageSize: 50 });
    const utf = a.rows.find((r) => r.text.includes('UTF-8'))!;
    expect(utf.linkedKeys).toEqual([]);
    const rls = a.rows.find((r) => r.text.includes('RLS'))!;
    expect(rls.linkedKeys).toEqual(['PROJ-2']);
  });

  it('Jira not connected: gaps tab notice JIRA_NOT_CONNECTED; connecting later fixes the tab without a rescan', async () => {
    const w = makeWorld();
    w.jira.connected = false;
    await w.publish(page('1', doc(decisions(item('a', 'Use RLS for PROJ-2')))));
    w.gate.setReadable(ACCOUNT_A, ['1']);
    await w.services.scan.start('install');
    await w.drain();
    const g1 = await w.register.list(ctx(w, ACCOUNT_A), { tab: 'gaps', pageSize: 50 });
    expect(g1.notices.map((n) => n.code)).toContain('JIRA_NOT_CONNECTED');
    w.jira.connected = true;
    w.clock.advanceSec(11 * 60);
    const g2 = await w.register.list(ctx(w, ACCOUNT_A), { tab: 'gaps', pageSize: 50 });
    expect(rowsText(g2)).not.toContain('Use RLS for PROJ-2');
    expect(g2.notices.map((n) => n.code)).not.toContain('JIRA_NOT_CONNECTED');
  });
});

describe('register resolver (e5)', () => {
  const call = (h: ReturnType<typeof createRegisterResolver>, functionKey: string, payload: unknown, accountId?: string, context: Record<string, unknown> = {}) =>
    (h as unknown as (a: unknown, b: unknown) => Promise<unknown>)({ call: { functionKey, payload }, context }, accountId ? { principal: { accountId } } : {});

  it('getIndexState returns exactly { indexing } and nothing else', async () => {
    const w = await reg();
    const h = createRegisterResolver(() => ({ service: w.register, indexing: () => isIndexing(w.store, w.clock) }));
    const r = await call(h, 'getIndexState', {}, ACCOUNT_A);
    expect(Object.keys(r as object)).toEqual(['indexing']);
    expect(typeof (r as { indexing: unknown }).indexing).toBe('boolean');
  });

  it('listDecisions uses the platform accountId, never a payload one; extra fields rejected', async () => {
    const w = await reg();
    const h = createRegisterResolver(() => ({ service: w.register, indexing: async () => false }));
    const smuggled = await call(h, 'listDecisions', { tab: 'all', pageSize: 50, accountId: ACCOUNT_A }, ACCOUNT_B);
    expect((smuggled as { error?: { code: string } }).error?.code).toBe('BAD_INPUT');
    // A forged browser-side context.accountId is overwritten by the platform principal.
    const r = (await call(h, 'listDecisions', { tab: 'all', pageSize: 50 }, ACCOUNT_B, { accountId: ACCOUNT_A })) as RegisterPage;
    expect(rowsText(r)).not.toContain('Finance budget approved');
  });

  it('no platform accountId -> error result, no rows', async () => {
    const w = await reg();
    const h = createRegisterResolver(() => ({ service: w.register, indexing: async () => false }));
    const r = (await call(h, 'listDecisions', { tab: 'all', pageSize: 50 })) as { error?: { code: string }; rows?: unknown };
    expect(r.error).toBeDefined();
    expect(r.rows).toBeUndefined();
  });

  it('a service crash becomes a plain error result without the raw message', async () => {
    const h = createRegisterResolver(() => ({
      service: { list: async () => { throw new Error('ECONNRESET https://internal.example/secret body'); } },
      indexing: async () => false,
    }));
    const r = await call(h, 'listDecisions', { tab: 'all', pageSize: 10 }, ACCOUNT_A);
    expect(allText(r)).not.toContain('secret');
    expect((r as { error: { code: string } }).error.code).toBe('INTERNAL');
  });

  it('oversized and malformed payloads are rejected with BAD_INPUT', async () => {
    const w = await reg();
    const h = createRegisterResolver(() => ({ service: w.register, indexing: async () => false }));
    for (const p of [{ tab: 'all', pageSize: 500 }, { tab: 'all', pageSize: 10, text: 'x'.repeat(5000) }, { tab: 'all', pageSize: 10, cursor: 'c'.repeat(5000) }, { tab: ['all'], pageSize: 10 }]) {
      const r = (await call(h, 'listDecisions', p, ACCOUNT_A)) as { error?: { code: string } };
      expect(r.error?.code).toBe('BAD_INPUT');
    }
  });
});

describe('hostile register cursors', () => {
  it('forged cursors never throw raw errors and never bypass the gate', async () => {
    const w = await reg();
    w.confluence.visibleSpaceIds = new Set(['100']); // the fake's asUser space list is not per account
    const h = createRegisterResolver(() => ({ service: w.register, indexing: async () => false }));
    const call = (payload: unknown) =>
      (h as unknown as (a: unknown, b: unknown) => Promise<unknown>)({ call: { functionKey: 'listDecisions', payload }, context: {} }, { principal: { accountId: ACCOUNT_B } });
    for (const cursor of ['-1', '0', 'abc', '999999999999', '{"x":1}', 'by-date:0:4:f', '%00', '1e9', 'Zm9v', 'd:4:f']) {
      const r = (await call({ tab: 'all', pageSize: 10, cursor })) as { error?: { code: string; message: string }; rows?: { text: string }[] };
      if (r.error) {
        expect(['BAD_INPUT', 'INTERNAL', 'UPSTREAM_ERROR']).toContain(r.error.code);
        expect(r.error.message).not.toMatch(/at \w+ \(|stack|cursor.*Finance/i);
      } else {
        expect((r.rows ?? []).map((x) => x.text)).not.toContain('Finance budget approved');
      }
      expect(allText(r)).not.toContain('Finance');
    }
  });
});
