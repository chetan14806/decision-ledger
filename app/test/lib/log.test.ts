import { describe, expect, it } from 'vitest';
import { createLogger, formatLog, MAX_LOG_BYTES } from '../../src/lib/log';

describe('log', () => {
  it('writes one JSON line with evt and primitive fields', () => {
    const line = formatLog('page_indexed', { pageId: '123', decisions: 4, ms: 87, changed: true, code: undefined });
    expect(line).not.toContain('\n');
    expect(JSON.parse(line)).toEqual({ evt: 'page_indexed', pageId: '123', decisions: 4, ms: 87, changed: true });
  });
  it('never exceeds 200 bytes, even with long values and many fields', () => {
    const fields: Record<string, string> = {};
    for (let i = 0; i < 40; i++) fields[`field${i}`] = 'é'.repeat(60);
    const line = formatLog('x'.repeat(100), fields);
    expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(MAX_LOG_BYTES);
    expect(() => JSON.parse(line)).not.toThrow();
  });
  it('drops content and identity fields', () => {
    const line = formatLog('q', {
      accountId: 'abc', text: 'secret decision', pageTitle: 'x', title: 'y', url: 'https://x', email: 'a@b.c', message: 'm', pageId: '1',
    });
    expect(JSON.parse(line)).toEqual({ evt: 'q', pageId: '1' });
  });
  it('drops values that look like account ids even under an innocent key', () => {
    const line = formatLog('q', { who: '557058:f6a1b2c3-d4e5-4f60-8a7b-1c2d3e4f5a6b', other: '5b10ac8d82e05b22cc7d4ef5', n: 2 });
    expect(JSON.parse(line)).toEqual({ evt: 'q', n: 2 });
  });
  it('strips control characters and keeps the line single', () => {
    const line = formatLog('q', { code: 'a\nb\u0000c' });
    expect(line).not.toContain('\n');
    expect(JSON.parse(line).code).toBe('a b c');
  });
  it('maps non-finite numbers to null', () => {
    expect(JSON.parse(formatLog('q', { ms: Number.NaN })).ms).toBeNull();
  });
  it('createLogger sends the formatted line to the sink', () => {
    const lines: string[] = [];
    createLogger((l) => lines.push(l))('hello', { n: 1 });
    expect(lines).toEqual(['{"evt":"hello","n":1}']);
  });
});
