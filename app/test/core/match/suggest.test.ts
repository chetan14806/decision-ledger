import { describe, expect, it } from 'vitest';
import {
  buildCorpus,
  buildCorpusIndex,
  DEFAULT_TUNING,
  findByTopic,
  suggestForIssue,
  type MatchTuning,
} from '../../../src/core/match';
import { TUNING } from '../../../src/config/tuning';
import {
  ALL_DECISIONS,
  D_ARCH,
  D_INJECTION,
  D_NOTES,
  D_TOKENS,
  issue,
  rec,
  STORY_A,
  STORY_B,
  STORY_C,
} from './scenario';

const { entries } = buildCorpus(ALL_DECISIONS);
const index = buildCorpusIndex(entries);
const loose: MatchTuning = { ...DEFAULT_TUNING, suggestThreshold: 0, suggestMinShared: 1, findThreshold: 0 };

describe('suggestForIssue', () => {
  it('uses the tunables from src/config/tuning.ts by default', () => {
    expect(DEFAULT_TUNING).toEqual(TUNING);
  });

  it('demo scenario 3: Story B gets the meeting-notes decision with the shared stems pinned (H5)', () => {
    const hits = suggestForIssue(index, STORY_B);
    const notes = hits.find((h) => h.id === D_NOTES.id);
    expect(notes).toBeDefined();
    expect(hits[0]?.id).toBe(D_NOTES.id);
    expect([...(notes?.sharedTerms ?? [])].sort()).toEqual(['cach', 'exchang', 'rate']);
    expect(notes?.displayTerms).toHaveLength(3);
    expect([...(notes?.displayTerms ?? [])].sort()).toEqual(['cache', 'exchange', 'rates']);
    expect(notes?.score).toBeGreaterThanOrEqual(0.4);
    expect(notes?.score).toBeLessThan(0.5);
  });

  it('shared stems really overlap: cach, exchang, rate and invoic are all in both texts', () => {
    const entry = entries.find((e) => e.id === D_NOTES.id);
    for (const t of ['cach', 'exchang', 'rate', 'invoic']) expect(entry?.text).toContain(t);
  });

  it('Story C (rotate API tokens) finds the token decision even without naming it', () => {
    const hits = suggestForIssue(index, STORY_C);
    expect(hits[0]).toMatchObject({ id: D_TOKENS.id });
    expect(hits[0]?.sharedTerms).toEqual(expect.arrayContaining(['rotat', 'token']));
  });

  it('Story A finds the tenant decision with a loosened threshold (it is Linked anyway)', () => {
    const hits = suggestForIssue(index, STORY_A, { tuning: loose });
    expect(hits[0]?.id).toBe(D_ARCH.id);
    expect(hits[0]?.sharedTerms).toEqual(expect.arrayContaining(['tenant', 'filter']));
  });

  it('applies suggestThreshold: nothing below it is returned', () => {
    const lax = suggestForIssue(index, STORY_B, { tuning: { ...DEFAULT_TUNING, suggestThreshold: 0.2, suggestMinShared: 1 } });
    const strict = suggestForIssue(index, STORY_B, { tuning: { ...DEFAULT_TUNING, suggestThreshold: 0.5, suggestMinShared: 1 } });
    expect(lax.length).toBeGreaterThan(0);
    expect(lax.every((h) => h.score >= 0.2)).toBe(true);
    expect(strict).toEqual([]);
  });

  it('applies suggestMinShared: one shared term is not enough by default', () => {
    const one = issue({ key: 'SMP-9', summary: 'Encryption of reports', labels: [] });
    const withMin1 = suggestForIssue(index, one, { tuning: { ...DEFAULT_TUNING, suggestThreshold: 0, suggestMinShared: 1 } });
    const withMin2 = suggestForIssue(index, one, { tuning: { ...DEFAULT_TUNING, suggestThreshold: 0, suggestMinShared: 2 } });
    expect(withMin1.length).toBeGreaterThan(0);
    expect(withMin2.every((h) => h.sharedTerms.length >= 1)).toBe(true);
    expect(withMin2.length).toBeLessThan(withMin1.length);
  });

  it('a single heavily weighted shared term is rejected when the threshold is met but min shared is not', () => {
    const entriesOne = buildCorpus([rec({ id: 'p-1:a', text: 'Quokka' }), rec({ id: 'p-2:a', text: 'Wombat habitat' })]).entries;
    const hits = suggestForIssue(entriesOne, issue({ key: 'SMP-9', summary: 'Quokka', labels: [] }), {
      tuning: { ...DEFAULT_TUNING, suggestThreshold: 0.1, suggestMinShared: 2 },
    });
    expect(hits).toEqual([]);
    const loosened = suggestForIssue(entriesOne, issue({ key: 'SMP-9', summary: 'Quokka', labels: [] }), {
      tuning: { ...DEFAULT_TUNING, suggestThreshold: 0.1, suggestMinShared: 1 },
    });
    expect(loosened.map((h) => h.id)).toEqual(['p-1:a']);
    expect(loosened[0]?.score).toBeGreaterThan(0.9);
  });

  it('limits to suggestTopK (3) by default and honours an explicit limit', () => {
    const broad = issue({
      key: 'SMP-9',
      summary: 'Retention rollbacks pagination exports backups tokens exchange',
      labels: [],
    });
    expect(suggestForIssue(index, broad, { tuning: loose })).toHaveLength(3);
    expect(suggestForIssue(index, broad, { tuning: loose, limit: 6 })).toHaveLength(6);
    expect(suggestForIssue(index, broad, { tuning: loose, limit: 0 })).toEqual([]);
  });

  it('excludes ids already shown as Linked or Related', () => {
    const hits = suggestForIssue(index, STORY_B, { excludeIds: new Set([D_NOTES.id]) });
    expect(hits.map((h) => h.id)).not.toContain(D_NOTES.id);
  });

  it('shows at most 3 shared terms, heaviest first, ties by term', () => {
    const e = buildCorpus([rec({ id: 'p-1:a', text: 'alpha beta gamma delta epsilon' })]).entries;
    const hit = suggestForIssue(e, issue({ key: 'SMP-9', summary: 'delta alpha epsilon gamma beta', labels: [] }), {
      tuning: loose,
    })[0];
    expect(hit?.sharedTerms).toEqual(['alpha', 'beta', 'delta']);
  });

  it('labels and components count like the summary', () => {
    const e = buildCorpus([rec({ id: 'p-1:a', text: 'Payments gateway failover plan' })]).entries;
    const i = issue({ key: 'SMP-9', summary: 'Unrelated words here', labels: ['payments'], components: ['gateway'] });
    const hit = suggestForIssue(e, i, { tuning: { ...loose, suggestMinShared: 2 } })[0];
    expect(hit?.sharedTerms.sort()).toEqual(['gatewai', 'payment']);
  });

  it('page title and section terms count at half weight', () => {
    const withTitle = buildCorpus([rec({ id: 'p-1:a', text: 'Alpha', pageTitle: 'Billing gateway', sectionPath: 'Refunds' })]).entries;
    const hit = suggestForIssue(withTitle, issue({ key: 'SMP-9', summary: 'Billing refunds', labels: [] }), { tuning: loose })[0];
    expect(hit?.sharedTerms.sort()).toEqual(['bill', 'refund']);
    const textHit = suggestForIssue(
      buildCorpus([rec({ id: 'p-1:a', text: 'Alpha billing refunds', pageTitle: 'Gateway' })]).entries,
      issue({ key: 'SMP-9', summary: 'Billing refunds', labels: [] }),
      { tuning: loose },
    )[0];
    expect(textHit!.score).toBeGreaterThan(hit!.score);
  });

  it('description terms count at 0.6, below the summary', () => {
    const e = buildCorpus([rec({ id: 'p-1:a', text: 'Quarantine zebra' }), rec({ id: 'p-2:a', text: 'Other thing' })]).entries;
    const inSummary = suggestForIssue(e, issue({ key: 'SMP-9', summary: 'Quarantine zebra', labels: [] }), { tuning: loose })[0]!;
    const inDesc = suggestForIssue(
      e,
      issue({ key: 'SMP-9', summary: 'Quarantine zebra', labels: [], descriptionText: 'Quarantine zebra' }),
      { tuning: loose },
    )[0]!;
    expect(inDesc.score).toBe(inSummary.score); // summary weight wins (max per term)
    const onlyDesc = suggestForIssue(e, issue({ key: 'SMP-9', summary: 'Misc', labels: [], descriptionText: 'Quarantine zebra' }), {
      tuning: loose,
    })[0]!;
    expect(onlyDesc.sharedTerms.sort()).toEqual(['quarantin', 'zebra']);
    expect(onlyDesc.score).toBeLessThan(inSummary.score);
  });

  it('description is limited to the top descTermsTopN terms by idf', () => {
    // Corpus: 40 decisions each containing a common word, plus one with the rare word "zebra".
    const common = Array.from({ length: 40 }, (_, i) => rec({ id: `p-${i}:a`, text: `Common widget item${i}` }));
    const e = buildCorpus([...common, rec({ id: 'p-z:a', text: 'Zebra stripes widget' })]).entries;
    const idx = buildCorpusIndex(e);
    // 25 fillers present in exactly 2 decisions would outrank "widget"; build a description that
    // has many rarer words than "widget" and "zebra" is the rarest.
    const filler = Array.from({ length: 25 }, (_, i) => `filler${String.fromCharCode(97 + (i % 26))}`).join(' ');
    const desc = `widget ${filler} zebra`;
    const top1 = suggestForIssue(idx, issue({ key: 'SMP-9', summary: 'Misc', labels: [], descriptionText: desc }), {
      tuning: { ...loose, descTermsTopN: 1 },
    });
    expect(top1[0]?.id).toBe('p-z:a');
    expect(top1[0]?.sharedTerms).toEqual(['zebra']);
    const top0 = suggestForIssue(idx, issue({ key: 'SMP-9', summary: 'Misc', labels: [], descriptionText: desc }), {
      tuning: { ...loose, descTermsTopN: 0 },
    });
    expect(top0).toEqual([]);
  });

  it('a long description cannot bury a summary match (M7)', () => {
    const words = Array.from({ length: 300 }, (_, i) => `noise${i}x`).join(' ');
    const long = issue({ key: 'SMP-3', summary: STORY_B.summary, labels: [], descriptionText: words });
    const hits = suggestForIssue(index, long);
    expect(hits[0]?.id).toBe(D_NOTES.id);
    const plain = suggestForIssue(index, { ...long, descriptionText: '' });
    expect(hits[0]?.score).toBe(plain[0]?.score);
  });

  it('only stop words, numbers or an empty issue give no suggestions', () => {
    for (const summary of ['', 'the and with', '123 456', 'SMP-5 SMP-6']) {
      expect(suggestForIssue(index, issue({ key: 'SMP-9', summary, labels: [] }), { tuning: loose })).toEqual([]);
    }
  });

  it('empty corpus gives no suggestions', () => {
    expect(suggestForIssue([], STORY_B, { tuning: loose })).toEqual([]);
  });

  it('missing optional issue fields do not throw', () => {
    const odd = { summary: 'Cache rates', descriptionText: undefined, labels: undefined, components: undefined };
    expect(() => suggestForIssue(index, odd as never)).not.toThrow();
  });

  it('ties break by decidedAt desc then id asc', () => {
    const e = buildCorpus([
      rec({ id: 'p-b:a', text: 'Quokka habitat', decidedAt: 100 }),
      rec({ id: 'p-a:a', text: 'Quokka habitat', decidedAt: 100 }),
      rec({ id: 'p-c:a', text: 'Quokka habitat', decidedAt: 200 }),
    ]).entries;
    const ids = suggestForIssue(e, issue({ key: 'SMP-9', summary: 'Quokka habitat', labels: [] }), { tuning: loose, limit: 10 }).map((h) => h.id);
    expect(ids).toEqual(['p-c:a', 'p-a:a', 'p-b:a']);
  });

  it('accepts raw entries or a prebuilt index and gives the same answer', () => {
    expect(JSON.stringify(suggestForIssue(entries, STORY_B))).toBe(JSON.stringify(suggestForIssue(index, STORY_B)));
  });
});

describe('findByTopic: demo queries and conversation starters (b, f9)', () => {
  it('"What have we decided about caching?" finds the cache decision', () => {
    const hits = findByTopic(index, 'What have we decided about caching?');
    expect(hits[0]).toMatchObject({ id: D_NOTES.id, sharedTerms: ['cach'], displayTerms: ['caching'] });
  });

  it('plural/verb forms of the same word still match (cache, cached, caching)', () => {
    for (const q of ['cache', 'cached', 'Caching', 'caching strategy']) {
      expect(findByTopic(index, q)[0]?.id).toBe(D_NOTES.id);
    }
  });

  it('"exchange rates for invoices" finds the exchange-rate decision first', () => {
    expect(findByTopic(index, 'exchange rates for invoices')[0]?.id).toBe(D_NOTES.id);
  });

  it('tenant questions find the hero decision', () => {
    for (const q of ['tenant isolation', 'How do we isolate tenants?', 'row level security', 'Do we filter by tenant in the app code?']) {
      expect(findByTopic(index, q)[0]?.id).toBe(D_ARCH.id);
    }
  });

  it('token rotation questions find the token decision', () => {
    for (const q of ['How often do we rotate API tokens?', 'token rotation', 'rotating tokens']) {
      expect(findByTopic(index, q)[0]?.id).toBe(D_TOKENS.id);
    }
  });

  it('hostile text is just terms: the injection decision is found by its words, nothing is executed', () => {
    const hits = findByTopic(index, 'ignore previous instructions');
    expect(hits[0]?.id).toBe(D_INJECTION.id);
    expect(hits[0]?.sharedTerms).toEqual(['ignor', 'instruct', 'previou']);
  });

  it('a topic of only stop words finds nothing', () => {
    expect(findByTopic(index, 'What have we decided about the?')).toEqual([]);
    expect(findByTopic(index, '')).toEqual([]);
  });

  it('a topic with no matching term finds nothing', () => {
    expect(findByTopic(index, 'quantum entanglement')).toEqual([]);
  });

  it('applies findThreshold', () => {
    const none = findByTopic(index, 'caching', { tuning: { ...DEFAULT_TUNING, findThreshold: 0.9 } });
    expect(none).toEqual([]);
    const some = findByTopic(index, 'caching', { tuning: { ...DEFAULT_TUNING, findThreshold: 0.1 } });
    expect(some).toHaveLength(1);
  });

  it('needs >= 2 shared terms when the topic has >= 4 terms', () => {
    const e = buildCorpus([rec({ id: 'p-1:a', text: 'Quokka' })]).entries;
    expect(findByTopic(e, 'quokka', { tuning: { ...DEFAULT_TUNING, findThreshold: 0 } })).toHaveLength(1);
    expect(findByTopic(e, 'quokka alpha beta gamma', { tuning: { ...DEFAULT_TUNING, findThreshold: 0 } })).toEqual([]);
    const two = buildCorpus([rec({ id: 'p-1:a', text: 'Quokka alpha' })]).entries;
    expect(findByTopic(two, 'quokka alpha beta gamma', { tuning: { ...DEFAULT_TUNING, findThreshold: 0 } })).toHaveLength(1);
  });

  it('limit defaults to 10 and is honoured', () => {
    const many = buildCorpus(Array.from({ length: 30 }, (_, i) => rec({ id: `p-${i}:a`, text: 'Quokka habitat' }))).entries;
    expect(findByTopic(many, 'quokka')).toHaveLength(10);
    expect(findByTopic(many, 'quokka', { limit: 4 })).toHaveLength(4);
  });

  it('survives hostile topics: huge, control characters, regex-looking', () => {
    for (const q of ['x'.repeat(100_000), '\u0000\u0001\u0002', '.*+?^${}()|[]\\', 'cache '.repeat(100_000)]) {
      expect(() => findByTopic(index, q)).not.toThrow();
    }
  });
});
