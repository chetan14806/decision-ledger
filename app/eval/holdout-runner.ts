// Holdout run (npm run holdout). Runs the frozen scenarios in eval/holdout through the same real pipeline as
// the offline eval and writes eval/holdout/RESULTS.md. The scenarios were written by an independent author and
// frozen with a hash before this runner existed; never edit them to make a number better.
// Asserted: the frozen hash still matches, and no leaks. Everything else is reported, not asserted.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createQueryService } from '../src/services/query';
import { checkQuery, type QueryCheck } from '../test/fakes/wp10/checks';
import { buildWorld, loadScenarios, makeService, runQuery, type Outcome, type Scenario, type ScenarioQuery } from '../test/fakes/wp10/world';
import { suggestedMetrics, type LabelledResult, type Ratio } from './metrics';

const DIR = join(__dirname, 'holdout');
const FROZEN_SHA256 = '9a63434242dc37817690475da1ca2822b879bace9b56a406b8f383740fb96349';

interface Run { scenario: Scenario; query: ScenarioQuery; outcome: Outcome; check: QueryCheck }
const runs: Run[] = [];

/**
 * SHA-256 over the scenario files in name order, with CRLF read as LF: Git for Windows checks text files out
 * with CRLF by default, which must not break the check (judge round 2). The frozen hash was taken over LF files.
 */
function frozenHash(): string {
  const h = createHash('sha256');
  for (const f of readdirSync(DIR).filter((x) => /^h.*\.json$/.test(x)).sort()) {
    h.update(readFileSync(join(DIR, f), 'utf8').replace(/\r\n/g, '\n'), 'utf8');
  }
  return h.digest('hex');
}

const pct = (r: Ratio) => (r.value === null ? 'n/a' : `${(r.value * 100).toFixed(0)}% (${r.k}/${r.n}; 95% CI ${((r.lo ?? 0) * 100).toFixed(0)} to ${((r.hi ?? 0) * 100).toFixed(0)}%)`);

describe('holdout (frozen, independent author)', () => {
  beforeAll(async () => {
    for (const s of loadScenarios(DIR)) {
      const world = await buildWorld(s);
      const svc = makeService(world, createQueryService);
      for (const query of s.queries) {
        const outcome = await runQuery(world, svc, query);
        runs.push({ scenario: s, query, outcome, check: checkQuery(world, query, outcome) });
      }
    }
  }, 300_000);

  it('the scenario files are unchanged since they were frozen', () => {
    expect(frozenHash()).toBe(FROZEN_SHA256);
  });

  it('writes the report; asserts zero leaks', () => {
    const issue = runs.filter((r) => r.query.kind === 'issue');
    const errors = runs.filter((r) => r.outcome.error);
    const conform = issue.filter((r) => r.check.conforms).length;
    const expected = issue.reduce((a, r) => a + r.check.expectedItems, 0);
    const foundExp = issue.reduce((a, r) => a + r.check.foundExpected, 0);
    const unexpected = issue.reduce((a, r) => a + r.check.unexpectedItems, 0);
    const probes = runs.reduce((a, r) => a + r.check.leakProbes, 0);
    const leaks = runs.flatMap((r) => r.check.leaks.map((l) => `${r.scenario.id}/${r.query.id}: ${l}`));
    const lab = (kind: 'issue' | 'find'): LabelledResult[] => runs
      .filter((r) => r.query.kind === kind && !r.outcome.error && (kind === 'issue' ? r.query.expect.suggested : r.query.expect.found) !== undefined)
      .map((r) => (kind === 'issue' ? { returned: r.outcome.suggested, relevant: r.query.expect.suggested ?? [] } : { returned: r.outcome.found, relevant: r.query.expect.found ?? [] }));
    const sug = suggestedMetrics(lab('issue'));
    const fnd = suggestedMetrics(lab('find'));
    const fails = issue.filter((r) => !r.check.conforms).map((r) => `- ${r.scenario.id}/${r.query.id}: ${r.check.failures.join('; ')}`);

    const md = [
      '# Holdout results',
      '',
      `Frozen set: ${loadScenarios(DIR).length} scenarios, ${runs.length} queries (${issue.length} issue, ${runs.length - issue.length} topic). SHA-256 ${FROZEN_SHA256} (${frozenHash() === FROZEN_SHA256 ? 'verified at run time' : '**MISMATCH: the scenario files changed since they were frozen**'}).`,
      'Written by an independent agent that did not read the matcher code or the dev scenarios. Offline: real extractor, indexer and query service with in-memory fakes, so this measures the pipeline and the matching rules on unseen data, not live behaviour.',
      '',
      '| Measure | Result |',
      '|---|---|',
      `| Queries that errored | ${errors.length} |`,
      `| Leak probes / leaks | ${probes} / **${leaks.length}** |`,
      `| Issue queries whose Linked/Related match the labels exactly | ${conform}/${issue.length} |`,
      `| Expected Linked/Related items found | ${foundExp}/${expected} |`,
      `| Linked/Related items not in the labels | ${unexpected} |`,
      `| Suggested precision | ${pct(sug.precision)} |`,
      `| Suggested recall | ${pct(sug.recall)} |`,
      `| Topic search precision | ${pct(fnd.precision)} |`,
      `| Topic search recall | ${pct(fnd.recall)} |`,
      '',
      '## Leaks',
      leaks.length ? leaks.map((l) => `- ${l}`).join('\n') : 'None.',
      '',
      '## Issue queries that did not match the Linked/Related labels',
      fails.length ? fails.join('\n') : 'None.',
      '',
      ...(errors.length ? ['## Errors', ...errors.map((r) => `- ${r.scenario.id}/${r.query.id}: ${r.outcome.error}`), ''] : []),
    ].join('\n');
    writeFileSync(join(DIR, 'RESULTS.md'), md);
    expect(leaks).toEqual([]);
  });
});
