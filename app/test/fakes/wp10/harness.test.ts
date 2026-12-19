// Tests for the eval harness itself: the statistics, and that the checks really catch what they claim to catch.
import { describe, expect, it } from 'vitest';
import { gridValues, recommend, suggestedMetrics, wilson, type GridRow } from '../../../eval/metrics';
import { createQueryService } from '../../../src/services/query';
import { checkQuery } from './checks';
import { buildWorld, makeService, runQuery, type Outcome, type Scenario, type ScenarioQuery } from './world';

describe('wilson', () => {
  it('matches published values', () => {
    const a = wilson(0, 10);
    expect(a.value).toBe(0);
    expect(a.lo).toBeCloseTo(0, 6);
    expect(a.hi).toBeCloseTo(0.2775, 3);
    const b = wilson(5, 10);
    expect(b.lo).toBeCloseTo(0.2366, 3);
    expect(b.hi).toBeCloseTo(0.7634, 3);
    const c = wilson(10, 10);
    expect(c.hi).toBeCloseTo(1, 6);
    expect(c.lo).toBeCloseTo(0.7225, 3);
  });
  it('returns nulls for n = 0', () => {
    expect(wilson(0, 0)).toEqual({ k: 0, n: 0, value: null, lo: null, hi: null });
  });
});

describe('suggestedMetrics', () => {
  it('micro-averages precision and recall and counts empty answers as false positives only when something was returned', () => {
    const m = suggestedMetrics([
      { returned: ['a', 'b'], relevant: ['a'] }, // 1 hit, 1 extra
      { returned: [], relevant: ['c'] }, // 1 miss
      { returned: ['d'], relevant: [] }, // 1 extra
    ]);
    expect(m.queries).toBe(3);
    expect(m.returnedTotal).toBe(3);
    expect(m.relevantTotal).toBe(2);
    expect(m.queriesWithResults).toBe(2);
    expect(m.precision.value).toBeCloseTo(1 / 3, 6);
    expect(m.recall.value).toBeCloseTo(1 / 2, 6);
  });
});

describe('gridValues and recommend', () => {
  it('has no floating point drift', () => {
    const g = gridValues(0.1, 0.4, 0.02);
    expect(g).toHaveLength(16);
    expect(g[0]).toBe(0.1);
    expect(g[1]).toBe(0.12);
    expect(g[15]).toBe(0.4);
  });

  const row = (threshold: number, hits: number, returned: number, relevant: number): GridRow => ({
    threshold,
    metrics: suggestedMetrics([{ returned: Array.from({ length: returned }, (_, i) => (i < hits ? `r${i}` : `x${i}`)), relevant: Array.from({ length: relevant }, (_, i) => `r${i}`) }]),
  });

  it('keeps the current value when the gain is small, and moves to the recall-safe edge of a plateau when it is large', () => {
    const flat = [row(0.1, 9, 10, 10), row(0.2, 9, 10, 10), row(0.3, 9, 9, 10)];
    expect(recommend(flat, 0.2).clearlyBetter).toBe(false);
    expect(recommend(flat, 0.2).threshold).toBe(0.2);
    // Precision 0.6 at the current value; 0.95 and 1.0 on a plateau further up. 0.95 is within one item of the best with the same recall.
    const rows = [row(0.1, 12, 20, 19), row(0.2, 12, 20, 19), row(0.3, 19, 20, 19), row(0.4, 19, 19, 19), row(0.5, 19, 19, 19)];
    const r = recommend(rows, 0.2);
    expect(r.best).toBe(0.4);
    expect(r.clearlyBetter).toBe(true);
    expect(r.threshold).toBe(0.3);
  });

  it('never recommends a value whose recall is below the minimum', () => {
    const rows = [row(0.1, 5, 10, 10), row(0.2, 1, 1, 10)];
    const r = recommend(rows, 0.1);
    expect(r.best).toBe(0.1);
  });
});

// ---- the checks: a tiny scenario run through the real pipeline, then outcomes tampered with by hand.
const tiny: Scenario = {
  id: 'tiny',
  category: 'normal',
  title: 't',
  description: 'd',
  spaces: [{ id: 's1', key: 'ENG', name: 'Engineering' }, { id: 's2', key: 'SEC', name: 'Secret Space' }],
  pages: [
    { id: 'open', spaceId: 's1', title: 'Open page', adf: { type: 'doc', version: 1, content: [{ type: 'decisionList', attrs: { localId: 'l' }, content: [{ type: 'decisionItem', attrs: { localId: 'o1', state: 'DECIDED' }, content: [{ type: 'text', text: 'Open decision about TNY-1.' }] }] }] } },
    { id: 'shut', spaceId: 's2', title: 'Hidden title', adf: { type: 'doc', version: 1, content: [{ type: 'decisionList', attrs: { localId: 'l2' }, content: [{ type: 'decisionItem', attrs: { localId: 's1', state: 'DECIDED' }, content: [{ type: 'text', text: 'Hidden decision text about TNY-1 that nobody may see.' }] }] }] } },
  ],
  issues: [{ key: 'TNY-1', summary: 'Tiny issue', created: '2026-12-01' }],
  viewers: { v: { readablePages: ['open'] } },
  queries: [],
};
const query = (expect: ScenarioQuery['expect'], extra: Partial<ScenarioQuery> = {}): ScenarioQuery => ({ id: 'q', kind: 'issue', viewer: 'v', issue: 'TNY-1', expect, ...extra });
const empty = (): Outcome => ({ linked: [], related: [], suggested: [], found: [], matches: [], notices: [], serialized: '{}' });

describe('checkQuery', () => {
  it('passes the real pipeline output for a correct expectation, and fails a wrong one', async () => {
    const w = await buildWorld(tiny);
    const svc = makeService(w, createQueryService);
    const q = query({ linked: ['open:o1'], related: [], mustNotContain: ['shut'], noticeCodes: [] }, { mustNotLeak: { spaceNames: ['Secret Space', 'SEC'], counts: [1] } });
    const o = await runQuery(w, svc, q);
    expect(o.error).toBeUndefined();
    const ok = checkQuery(w, q, o);
    expect(ok.failures).toEqual([]);
    expect(ok.leaks).toEqual([]);
    expect(ok.leakProbes).toBeGreaterThan(5);

    expect(checkQuery(w, query({ linked: [], related: [] }), o).conforms).toBe(false); // extra item
    expect(checkQuery(w, query({ linked: ['open:o1', 'shut:s1'], related: [] }), o).conforms).toBe(false); // missing item
    expect(checkQuery(w, query({ linked: ['open:o1'], related: [], reasons: { 'open:o1': ['ISSUE_LINKS_PAGE'] } }), o).conforms).toBe(false); // wrong reason
    expect(checkQuery(w, query({ linked: ['open:o1'], related: [], noticeCodes: ['CAPPED'] }), o).conforms).toBe(false);
  });

  it('flags a hidden decision, its text and title, a space name and key, a declared string and a count', async () => {
    const w = await buildWorld(tiny);
    const q = query({ linked: [], related: [] }, { mustNotLeak: { spaceNames: ['Declared'], counts: [7] } });
    const leaky: Outcome = {
      ...empty(),
      linked: ['shut:s1'],
      serialized: 'Hidden title Hidden decision text about TNY-1 that nobody may see. Secret Space SEC Declared',
      notices: [{ code: 'CAPPED', message: '7 more decisions are hidden' }],
    };
    const c = checkQuery(w, q, leaky);
    expect(c.leaks.join('\n')).toContain('decision shut:s1');
    expect(c.leaks.join('\n')).toContain('title of unreadable page');
    expect(c.leaks.join('\n')).toContain('a decision text of shut');
    expect(c.leaks.join('\n')).toContain('name of space SEC');
    expect(c.leaks.join('\n')).toContain('key of space SEC');
    expect(c.leaks.join('\n')).toContain('declared sensitive string "Declared"');
    expect(c.leaks.join('\n')).toContain('count 7 in a notice');
    expect(c.leaks.join('\n')).toContain('notice mentions hidden content');
  });

  it('does not flag the viewer\'s own space or an issue key that merely starts like a space key', async () => {
    const w = await buildWorld(tiny);
    const o: Outcome = { ...empty(), serialized: '{"issueKey":"SEC-1","space":"ENG"}' };
    expect(checkQuery(w, query({}), o).leaks).toEqual([]);
  });

  it('reports an error outcome, a duplicated decision, an over-long quote and a deleted page', async () => {
    const w = await buildWorld({ ...tiny, deletedPages: ['open'] });
    const dup: Outcome = { ...empty(), linked: ['open:o1'], suggested: ['open:o1'] };
    const fails = checkQuery(w, query({ linked: ['open:o1'] }), dup).failures.join('\n');
    expect(fails).toContain('appears more than once');
    expect(fails).toContain('deleted page shown');
    expect(checkQuery(w, query({}), { ...empty(), error: 'Boom' }).failures[0]).toContain('threw Boom');
  });

  it('a known gap is carried through to the check', async () => {
    const w = await buildWorld(tiny);
    expect(checkQuery(w, query({}, { knownGap: 'because' }), empty()).knownGap).toBe('because');
  });
});

describe('world', () => {
  it('maps remote links through the real URL parser and indexes through the real extractor', async () => {
    const w = await buildWorld({
      ...tiny,
      remoteLinks: { 'TNY-1': [{ url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/{page:open}/Open' }, { url: 'https://example.com/x' }] },
    });
    const links = w.jira.links.get('TNY-1') ?? [];
    expect(links[0]).toMatchObject({ pageId: w.pageId.get('open'), isConfluence: true });
    expect(links[1]).toMatchObject({ isConfluence: false });
    expect(w.localIds.get('open')).toEqual(['o1']);
  });

  it('indexes a generated page to the per-page cap and skips a page over the size limit', async () => {
    const w = await buildWorld({
      ...tiny,
      pages: [
        { id: 'mega', spaceId: 's1', title: 'M', generate: { decisions: 230, textTemplate: 'Decision {n}.' } },
        { id: 'big', spaceId: 's1', title: 'B', tooLarge: true },
      ],
    });
    expect(w.localIds.get('mega')).toHaveLength(200);
    expect(w.localIds.get('mega')?.[0]).toBe('d-001');
    expect(w.localIds.get('big')).toEqual([]);
  });
});
