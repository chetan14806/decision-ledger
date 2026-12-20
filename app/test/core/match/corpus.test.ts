import { describe, expect, it } from 'vitest';
import { buildCorpus, buildCorpusIndex, toCorpusEntry } from '../../../src/core/match';
import { rec } from './scenario';

describe('toCorpusEntry', () => {
  it('stems and de-duplicates text terms, and adds title/section terms not already in the text', () => {
    const e = toCorpusEntry(
      rec({
        id: 'p-1:a',
        text: 'Cache rates; cached rates again. SMP-4 90 days',
        pageTitle: 'Platform meeting notes',
        sectionPath: 'Platform sync > Rates',
        decidedAt: 42,
      }),
    );
    expect(e).toEqual({
      id: 'p-1:a',
      pageId: 'p-1',
      spaceId: 'sp-1',
      decidedAt: 42,
      text: ['cach', 'rate', 'dai'],
      context: ['platform', 'meet', 'note', 'sync'],
    });
  });

  it('handles a missing sectionPath and an empty text', () => {
    const e = toCorpusEntry(rec({ id: 'p-1:a', text: '', pageTitle: 'Notes' }));
    expect(e.text).toEqual([]);
    expect(e.context).toEqual(['note']);
  });
});

describe('buildCorpus', () => {
  it('orders newest first (decidedAt desc, id asc) and drops duplicate ids', () => {
    const { entries, capped } = buildCorpus([
      rec({ id: 'p-b:a', text: 'one', decidedAt: 10 }),
      rec({ id: 'p-a:a', text: 'two', decidedAt: 10 }),
      rec({ id: 'p-c:a', text: 'three', decidedAt: 20 }),
      rec({ id: 'p-a:a', text: 'duplicate', decidedAt: 99 }),
    ]);
    expect(entries.map((e) => e.id)).toEqual(['p-c:a', 'p-a:a', 'p-b:a']);
    expect(entries[1]?.text).toEqual(['two']);
    expect(capped).toBe(false);
  });

  it('caps the corpus, keeps the newest and says so', () => {
    const records = Array.from({ length: 10 }, (_, i) => rec({ id: `p-${i}:a`, text: 'x', decidedAt: i }));
    const { entries, capped } = buildCorpus(records, 4);
    expect(entries.map((e) => e.decidedAt)).toEqual([9, 8, 7, 6]);
    expect(capped).toBe(true);
    expect(buildCorpus(records, 10).capped).toBe(false);
  });

  it('defaults the cap to LIMITS.corpusCap (2000)', () => {
    const records = Array.from({ length: 2001 }, (_, i) => rec({ id: `p-${i}:a`, text: 'x', decidedAt: i }));
    const out = buildCorpus(records);
    expect(out.entries).toHaveLength(2000);
    expect(out.capped).toBe(true);
  });

  it('does not depend on input order', () => {
    const records = Array.from({ length: 20 }, (_, i) => rec({ id: `p-${i}:a`, text: `word${i}`, decidedAt: i % 4 }));
    const a = JSON.stringify(buildCorpus(records));
    const b = JSON.stringify(buildCorpus([...records].reverse()));
    expect(a).toBe(b);
  });

  it('empty input and a zero or negative cap', () => {
    expect(buildCorpus([])).toEqual({ entries: [], capped: false });
    expect(buildCorpus([rec({ id: 'p-1:a', text: 'x' })], -1)).toEqual({ entries: [], capped: true });
  });
});

describe('buildCorpusIndex', () => {
  const entries = [
    { id: 'a', pageId: 'p', decidedAt: 1, text: ['cach', 'rate'], context: ['note'] },
    { id: 'b', pageId: 'p', decidedAt: 2, text: ['rate'], context: ['cach', 'note'] },
    { id: 'c', pageId: 'p', decidedAt: 3, text: ['token'], context: [] },
  ];

  it('idf(t) = ln(1 + N / (1 + df)) over text and context; unseen terms get ln(1 + N)', () => {
    const idx = buildCorpusIndex(entries);
    expect(idx.df('cach')).toBe(2);
    expect(idx.df('nope')).toBe(0);
    expect(idx.idf('cach')).toBeCloseTo(Math.log(1 + 3 / 3), 12);
    expect(idx.idf('token')).toBeCloseTo(Math.log(1 + 3 / 2), 12);
    expect(idx.idf('nope')).toBeCloseTo(Math.log(1 + 3), 12);
  });

  it('weights a term in both text and context at 1.0, context only at 0.5', () => {
    const idx = buildCorpusIndex([{ id: 'a', pageId: 'p', decidedAt: 1, text: ['x1'], context: ['x1', 'y1'] }]);
    const idf = (t: string) => idx.idf(t);
    expect(idx.norms[0]).toBeCloseTo(Math.sqrt((1 * idf('x1')) ** 2 + (0.5 * idf('y1')) ** 2), 12);
  });

  it('an empty corpus indexes fine', () => {
    const idx = buildCorpusIndex([]);
    expect(idx.entries).toEqual([]);
    expect(idx.idf('x')).toBe(0);
  });
});
