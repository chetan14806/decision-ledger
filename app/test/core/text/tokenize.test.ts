import { describe, expect, it } from 'vitest';
import { analyze, STOP_WORDS, tokenize, uniqueTerms } from '../../../src/core/text';

describe('tokenize', () => {
  it('stems caching, cache and cached to the same term', () => {
    expect(tokenize('caching')).toEqual(['cach']);
    expect(tokenize('Cache')).toEqual(['cach']);
    expect(tokenize('cached')).toEqual(['cach']);
  });

  it('lowercases, splits on non-alphanumerics and keeps order and repeats', () => {
    expect(tokenize('Tenant_ID: tenant-filters!')).toEqual(['tenant', 'tenant', 'filter']);
  });

  it('strips diacritics and folds compatibility forms (NFKD)', () => {
    expect(tokenize('Café résumé')).toEqual(tokenize('Cafe resume'));
    expect(tokenize('ﬁlter')).toEqual(['filter']); // "fi" ligature
  });

  it('drops tokens shorter than 3 characters', () => {
    expect(tokenize('go to db ok cache')).toEqual(['cach']);
  });

  it('drops pure numbers but keeps words with digits', () => {
    expect(tokenize('90 days 2024 oauth2 s3 bucket')).toEqual(['dai', 'oauth2', 'bucket']);
  });

  it('removes issue keys completely (no leftover project prefix)', () => {
    expect(tokenize('See PROJ-123 and ABC_D-7 about caching')).toEqual(['see', 'cach']);
    expect(tokenize('SMP-4')).toEqual([]);
  });

  it('drops stop words, including the product-specific ones', () => {
    const noise =
      'the and with that this decision decided agreed team page ticket issue jira confluence should need will';
    expect(tokenize(noise)).toEqual([]);
    for (const w of ['decision', 'decided', 'agreed', 'team', 'page', 'ticket', 'issue', 'jira', 'confluence', 'should', 'need', 'will', 'the']) {
      expect(STOP_WORDS.has(w)).toBe(true);
    }
  });

  it('drops plural and inflected forms of stop words via their stems', () => {
    expect(tokenize('decisions tickets issues pages needs agreeing')).toEqual([]);
  });

  it('keeps domain words that look like stop words but are not', () => {
    expect(tokenize('cache rate token tenant security')).toEqual(['cach', 'rate', 'token', 'tenant', 'secur']);
  });

  it('keeps non-ASCII words unstemmed', () => {
    expect(tokenize('Überprüfung 缓存策略')).toEqual(['uberprufung', '缓存策略']);
  });

  it('analyze keeps the surface word next to the stem', () => {
    expect(analyze('Caching rates')).toEqual([
      { term: 'cach', word: 'caching' },
      { term: 'rate', word: 'rates' },
    ]);
  });

  it('uniqueTerms de-duplicates in first-seen order', () => {
    expect(uniqueTerms('rates cache rate cached')).toEqual(['rate', 'cach']);
  });

  it('handles empty and non-string input without throwing', () => {
    expect(tokenize('')).toEqual([]);
    expect(tokenize(undefined as unknown as string)).toEqual([]);
    expect(tokenize(null as unknown as string)).toEqual([]);
    expect(tokenize('   \n\t ')).toEqual([]);
  });

  it('survives hostile input: huge text, long tokens, control characters', () => {
    const huge = 'cache '.repeat(500_000);
    const t0 = performance.now();
    const out = tokenize(huge);
    expect(performance.now() - t0).toBeLessThan(500);
    expect(out.length).toBeLessThanOrEqual(20_000 / 6 + 1);
    expect(tokenize('a'.repeat(100_000))).toEqual([]);
    expect(tokenize('cache\u0000\u0007\u202e rates')).toEqual(['cach', 'rate']);
  });

  it('is deterministic', () => {
    const text = 'Rotate API tokens every 90 days; caching of rates, tenants and policies.';
    expect(JSON.stringify(tokenize(text))).toBe(JSON.stringify(tokenize(text)));
  });
});
