import { describe, expect, it } from 'vitest';
import { stripTrailingDate } from '../../../src/core/adf/extract';

describe('stripTrailingDate (live panel showed the date repeated inside the quote, 19 Dec)', () => {
  it('drops a date element at the end of the decision', () => {
    expect(stripTrailingDate('Use Postgres row-level security. 2026-11-28', ['2026-11-28'])).toBe('Use Postgres row-level security.');
    expect(stripTrailingDate('Rotate tokens every 90 days - 2026-11-28', ['2026-11-28'])).toBe('Rotate tokens every 90 days');
  });
  it('keeps a date that sits inside the sentence', () => {
    expect(stripTrailingDate('Freeze on 2026-11-28 for all services', ['2026-11-28'])).toBe('Freeze on 2026-11-28 for all services');
  });
  it('never empties a decision that is only a date', () => {
    expect(stripTrailingDate('2026-11-28', ['2026-11-28'])).toBe('2026-11-28');
  });
  it('leaves text alone when there are no dates', () => {
    expect(stripTrailingDate('Cache rates for 24 hours.', [])).toBe('Cache rates for 24 hours.');
  });
});
