// Offline eval (npm run eval): every scenario in eval/scenarios runs through the real extractor, indexer and
// QueryService with the WP0 fakes. No network, no clock reads, no randomness.
//
// What is asserted:  Linked/Related rule conformance (a pipeline check), the leak probes (must be 0),
//                    a sane floor for Suggested. What is only reported: Suggested/find precision and recall,
//                    the threshold grids (also written to eval/report.md).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TUNING } from '../src/config/tuning';
import { createQueryService } from '../src/services/query';
import { checkQuery, type QueryCheck } from '../test/fakes/wp10/checks';
import { buildWorld, loadScenarios, makeService, runQuery, type CreateQueryService, type Outcome, type Scenario, type ScenarioQuery, type World } from '../test/fakes/wp10/world';
import { fmt, gridValues, recommend, suggestedMetrics, wilson, type GridRow, type LabelledResult, type Recommendation } from './metrics';

const SCENARIO_DIR = join(__dirname, 'scenarios');
const REPORT = join(__dirname, 'report.md');
const scenarios = loadScenarios(SCENARIO_DIR);

// Floors for the Suggested numbers: a smoke alarm for a broken matcher, not a quality claim.
const FLOOR_PRECISION = 0.5;
const FLOOR_RECALL = 0.5;

interface Run {
  scenario: Scenario;
  query: ScenarioQuery;
  world: World;
  outcome: Outcome;
  check: QueryCheck;
}

const worlds = new Map<string, World>();
const runs: Run[] = [];

/** One labelled result per query that carries a label (issue queries: `suggested`; find queries: `found`). */
function labelled(from: Run[], kind: 'issue' | 'find'): LabelledResult[] {
  return from
    .filter((r) => r.query.kind === kind && (kind === 'issue' ? r.query.expect.suggested : r.query.expect.found) !== undefined && !r.outcome.error)
    .map((r) => (kind === 'issue'
      ? { returned: r.outcome.suggested, relevant: r.query.expect.suggested ?? [] }
      : { returned: r.outcome.found, relevant: r.query.expect.found ?? [] }));
}

async function serviceWith(tuning: Record<string, number>): Promise<CreateQueryService> {
  // The matcher reads TUNING when it loads, so each grid value gets a fresh module graph.
  vi.resetModules();
  vi.doMock('../src/config/tuning', () => ({ TUNING: { ...TUNING, ...tuning } }));
  const m = await import('../src/services/query');
  return m.createQueryService;
}

async function gridFor(kind: 'issue' | 'find', values: number[]): Promise<GridRow[]> {
  const subset = runs.filter((r) => r.query.kind === kind && (kind === 'issue' ? r.query.expect.suggested : r.query.expect.found) !== undefined);
  const rows: GridRow[] = [];
  for (const t of values) {
    const create = await serviceWith(kind === 'issue' ? { suggestThreshold: t } : { findThreshold: t });
    const results: LabelledResult[] = [];
    const svcByWorld = new Map<World, ReturnType<typeof makeService>>();
    for (const r of subset) {
      let svc = svcByWorld.get(r.world);
      if (!svc) {
        svc = makeService(r.world, create);
        svcByWorld.set(r.world, svc);
      }
      const o = await runQuery(r.world, svc, r.query);
      results.push(kind === 'issue' ? { returned: o.suggested, relevant: r.query.expect.suggested ?? [] } : { returned: o.found, relevant: r.query.expect.found ?? [] });
    }
    rows.push({ threshold: t, metrics: suggestedMetrics(results) });
  }
  vi.doUnmock('../src/config/tuning');
  vi.resetModules();
  return rows;
}

const f2 = (x: number | null) => (x === null ? 'n/a' : x.toFixed(2));
function gridTable(rows: GridRow[], current: number, label: string): string {
  const lines = [`| ${label} | returned | queries with results | precision | recall |`, '|---|---|---|---|---|'];
  for (const r of rows) {
    const m = r.metrics;
    const mark = Math.abs(r.threshold - current) < 1e-9 ? ' (current)' : '';
    lines.push(`| ${r.threshold.toFixed(2)}${mark} | ${m.returnedTotal} | ${m.queriesWithResults}/${m.queries} | ${f2(m.precision.value)} (${f2(m.precision.lo)}-${f2(m.precision.hi)}) | ${f2(m.recall.value)} (${f2(m.recall.lo)}-${f2(m.recall.hi)}) |`);
  }
  return lines.join('\n');
}

describe('offline eval', () => {
  beforeAll(async () => {
    const create = createQueryService;
    for (const s of scenarios) {
      const world = await buildWorld(s);
      worlds.set(s.id, world);
      const svc = makeService(world, create);
      for (const query of s.queries) {
        const outcome = await runQuery(world, svc, query);
        runs.push({ scenario: s, query, world, outcome, check: checkQuery(world, query, outcome) });
      }
    }
  }, 180_000);

  afterAll(() => {
    vi.doUnmock('../src/config/tuning');
  });

  it('has the planned mix: about 20 scenarios, 8 normal, 6 edge, 6 or more adversarial', () => {
    const count = (c: Scenario['category']) => scenarios.filter((s) => s.category === c).length;
    expect(scenarios.length).toBeGreaterThanOrEqual(20);
    expect(count('normal')).toBeGreaterThanOrEqual(8);
    expect(count('edge')).toBeGreaterThanOrEqual(6);
    expect(count('adversarial')).toBeGreaterThanOrEqual(6);
    expect(new Set(scenarios.map((s) => s.id)).size).toBe(scenarios.length);
  });

  it('scenario expectations refer to real viewers, issues, pages and indexed decisions (no silent typos)', () => {
    const problems: string[] = [];
    for (const s of scenarios) {
      const w = worlds.get(s.id) as World;
      const issues = new Set(s.issues.map((i) => i.key));
      for (const q of s.queries) {
        const at = `${s.id} / ${q.id}`;
        if (!s.viewers[q.viewer]) problems.push(`${at}: unknown viewer ${q.viewer}`);
        if (q.kind === 'issue' && !issues.has(q.issue ?? '')) problems.push(`${at}: unknown issue ${q.issue}`);
        const ex = q.expect;
        const mustExist = [...(ex.linked ?? []), ...(ex.related ?? []), ...(ex.suggested ?? []), ...(ex.found ?? []), ...Object.keys(ex.reasons ?? {}), ...Object.keys(ex.newerThanIssue ?? {}), ...Object.keys(ex.textContains ?? {})];
        for (const id of mustExist) {
          const [page = '', local = ''] = id.split(':');
          if (!(w.localIds.get(page) ?? []).includes(local)) problems.push(`${at}: ${id} is not an indexed decision`);
        }
        for (const id of [...(ex.mustNotContain ?? []), ...(ex.queuedRemove ?? [])]) {
          if (!w.pageId.has(id.split(':')[0] ?? '')) problems.push(`${at}: unknown page in ${id}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  describe('Linked/Related rule conformance and invariants (a pipeline check, not relevance)', () => {
    for (const s of scenarios) {
      for (const q of s.queries) {
        it(`${s.id} / ${q.id}`, () => {
          const r = runs.find((x) => x.scenario.id === s.id && x.query.id === q.id);
          expect(r, 'query did not run').toBeDefined();
          if (q.knownGap) {
            // Documented defect elsewhere: it has to keep failing. When it stops, remove `knownGap` from the scenario.
            expect(r?.check.failures.length, `known gap no longer reproduces; remove "knownGap" from ${s.id} / ${q.id}`).toBeGreaterThan(0);
          } else {
            expect(r?.check.failures ?? []).toEqual([]);
          }
        });
      }
    }
  });

  it('is deterministic: a second, freshly built world gives byte-identical answers', async () => {
    for (const s of scenarios) {
      const world = await buildWorld(s);
      const svc = makeService(world, createQueryService);
      for (const query of s.queries) {
        const again = await runQuery(world, svc, query);
        const first = runs.find((r) => r.scenario.id === s.id && r.query.id === query.id);
        expect(again.serialized, `${s.id} / ${query.id}`).toBe(first?.outcome.serialized);
      }
    }
  }, 120_000);

  it('leaks are 0 (hidden decisions, titles, texts, space names, keys, counts)', () => {
    const leaks = runs.flatMap((r) => r.check.leaks.map((l) => `${r.scenario.id} / ${r.query.id}: ${l}`));
    expect(leaks).toEqual([]);
    expect(runs.reduce((n, r) => n + r.check.leakProbes, 0)).toBeGreaterThan(100); // the probes really ran
  });

  it('Suggested and find metrics are above a sane floor', () => {
    const sug = suggestedMetrics(labelled(runs, 'issue'));
    expect(sug.precision.value ?? 0).toBeGreaterThanOrEqual(FLOOR_PRECISION);
    expect(sug.recall.value ?? 0).toBeGreaterThanOrEqual(FLOOR_RECALL);
    const fnd = suggestedMetrics(labelled(runs, 'find'));
    expect(fnd.precision.value ?? 0).toBeGreaterThanOrEqual(FLOOR_PRECISION);
    expect(fnd.recall.value ?? 0).toBeGreaterThanOrEqual(FLOOR_RECALL);
  });

  it('prints the numbers, runs the threshold grids and writes eval/report.md', async () => {
    const issueRuns = runs.filter((r) => r.query.kind === 'issue');
    const conforming = issueRuns.filter((r) => r.check.conforms).length;
    const conf = wilson(conforming, issueRuns.length);
    const expectedItems = issueRuns.reduce((n, r) => n + r.check.expectedItems, 0);
    const foundItems = issueRuns.reduce((n, r) => n + r.check.foundExpected, 0);
    const unexpected = issueRuns.reduce((n, r) => n + r.check.unexpectedItems, 0);
    const probes = runs.reduce((n, r) => n + r.check.leakProbes, 0);
    const leaks = runs.reduce((n, r) => n + r.check.leaks.length, 0);
    const nonConforming = runs.filter((r) => !r.check.conforms && !r.check.knownGap).length;
    const knownGaps = runs.filter((r) => r.check.knownGap);

    const sug = suggestedMetrics(labelled(runs, 'issue'));
    const fnd = suggestedMetrics(labelled(runs, 'find'));

    const suggestGrid = await gridFor('issue', gridValues(0.1, 0.4, 0.02));
    const findGrid = await gridFor('find', gridValues(0.04, 0.3, 0.02));
    const recSuggest: Recommendation = recommend(suggestGrid, TUNING.suggestThreshold);
    const recFind: Recommendation = recommend(findGrid, TUNING.findThreshold);

    // Sanity: the grid row for the current value must equal the main run (same service, same data).
    const cur = suggestGrid.find((r) => Math.abs(r.threshold - TUNING.suggestThreshold) < 1e-9);
    if (cur) {
      expect(cur.metrics.precision.k).toBe(sug.precision.k);
      expect(cur.metrics.precision.n).toBe(sug.precision.n);
    }

    const perScenario = scenarios.map((s) => {
      const rs = runs.filter((r) => r.scenario.id === s.id);
      const pass = rs.filter((r) => r.check.conforms).length;
      const lab = rs.filter((r) => (r.query.kind === 'issue' ? r.query.expect.suggested : r.query.expect.found) !== undefined).length;
      return `| ${s.id} | ${s.category} | ${rs.length} | ${pass}/${rs.length} | ${lab} | ${rs.reduce((n, r) => n + r.check.leaks.length, 0)} |`;
    });

    // Every labelled miss and false positive, so a reader can judge the labels as well as the matcher.
    const detail: string[] = [];
    for (const r of runs) {
      const isIssue = r.query.kind === 'issue';
      const rel = isIssue ? r.query.expect.suggested : r.query.expect.found;
      if (rel === undefined || r.outcome.error) continue;
      const got = isIssue ? r.outcome.suggested : r.outcome.found;
      const missed = rel.filter((x) => !got.includes(x));
      const extra = got.filter((x) => !rel.includes(x));
      if (missed.length === 0 && extra.length === 0) continue;
      const subject = isIssue ? r.query.issue : `"${(r.query.topic ?? '').slice(0, 60)}"`;
      detail.push(`| ${r.scenario.id} / ${r.query.id} | ${subject} | ${missed.join(', ') || '-'} | ${extra.join(', ') || '-'} |`);
    }

    const report = [
      '# Offline eval report',
      '',
      'Generated by `npm run eval` (`eval/eval.test.ts`). Fakes only, no network. Read `eval/README.md` before quoting any number here.',
      '',
      `Scenarios: ${scenarios.length} (${['normal', 'edge', 'adversarial'].map((c) => `${scenarios.filter((s) => s.category === c).length} ${c}`).join(', ')}). Queries: ${runs.length} (${issueRuns.length} issue, ${runs.length - issueRuns.length} find).`,
      `Tuning in effect: suggestThreshold ${TUNING.suggestThreshold}, suggestMinShared ${TUNING.suggestMinShared}, suggestTopK ${TUNING.suggestTopK}, findThreshold ${TUNING.findThreshold}.`,
      '',
      '## Headline numbers',
      '',
      '| Metric | Result | What it means |',
      '|---|---|---|',
      `| Linked/Related rule conformance (queries) | ${fmt(conf)} | Pipeline check: the code applies the design's rules to author-written expectations. Not a relevance claim. |`,
      `| Linked/Related expected items found | ${foundItems}/${expectedItems}; unexpected extra items: ${unexpected} | Item-level view of the same check. |`,
      `| Suggested precision@3 | ${fmt(sug.precision)} | Of the suggestions shown, how many the author labelled relevant. n = ${sug.queries} labelled queries, ${sug.returnedTotal} suggestions shown. |`,
      `| Suggested recall | ${fmt(sug.recall)} | Of the relevant decisions, how many appeared in the top 3. ${sug.relevantTotal} relevant decisions. |`,
      `| find-decisions precision | ${fmt(fnd.precision)} | n = ${fnd.queries} labelled topics, ${fnd.returnedTotal} results shown (limit 3). |`,
      `| find-decisions recall | ${fmt(fnd.recall)} | ${fnd.relevantTotal} relevant decisions. |`,
      `| Leaks | ${leaks} (from ${probes} probes) | Must be 0. Hidden decisions, titles, texts, space names and keys, counts, stale (deleted) pages. |`,
      `| Queries failing any assertion | ${nonConforming} | Must be 0. |`,
      `| Known gaps (defects in code outside WP10) | ${knownGaps.length} | ${knownGaps.map((r) => `${r.scenario.id} / ${r.query.id}: ${r.check.knownGap}`).join(' ') || 'none'} |`,
      '',
      'Intervals are Wilson 95% intervals treating each item as independent, which flatters the Suggested numbers (items in one query are not independent, and one author wrote the labels).',
      '',
      '## Threshold grid: suggestThreshold (labelled issue queries)',
      '',
      gridTable(suggestGrid, TUNING.suggestThreshold, 'suggestThreshold'),
      '',
      `Best grid point: ${recSuggest.best.toFixed(2)}. ${recSuggest.reason}. ${recSuggest.clearlyBetter ? `The grid clearly supports changing it; value to use: ${recSuggest.threshold.toFixed(2)} (apply it in src/config/tuning.ts).` : 'The grid does not clearly support a change, so `src/config/tuning.ts` keeps the current value.'}`,
      '',
      '## Threshold grid: findThreshold (labelled topic searches, limit 3)',
      '',
      gridTable(findGrid, TUNING.findThreshold, 'findThreshold'),
      '',
      `Best grid point: ${recFind.best.toFixed(2)}. ${recFind.reason}. ${recFind.clearlyBetter ? `The grid clearly supports changing it; value to use: ${recFind.threshold.toFixed(2)} (apply it in src/config/tuning.ts).` : 'The grid does not clearly support a change, so `src/config/tuning.ts` keeps the current value.'}`,
      '',
      'The rule for choosing (design f3): highest precision with recall at least 0.5; a change is only called "clearly supported" when it gains at least 0.10 precision and both neighbouring grid points are within 0.05 of the best (a plateau, not a spike). The value to use is then the lowest threshold within one item of the best precision, so a missed decision is avoided before a weak extra one. The grid is computed on the same scenarios the labels were written for, so it is optimistic: the 21 Dec holdout and the owner cases are the real test.',
      '',
      '## Labelled queries that did not match the labels (at the current thresholds)',
      '',
      '| Query | Subject | Relevant but not shown (miss) | Shown but not labelled relevant (extra) |',
      '|---|---|---|---|',
      ...(detail.length > 0 ? detail : ['| none | | | |']),
      '',
      '## Scenarios',
      '',
      '| Scenario | Category | Queries | Passing | Labelled | Leaks |',
      '|---|---|---|---|---|---|',
      ...perScenario,
      '',
    ].join('\n');

    mkdirSync(dirname(REPORT), { recursive: true });
    writeFileSync(REPORT, report, 'utf8');
    console.log(`\n${report}`);
    expect(leaks).toBe(0);
    expect(nonConforming).toBe(0);
  }, 300_000);
});
