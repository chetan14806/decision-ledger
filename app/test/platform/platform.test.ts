// The adapters wired together the way handlers use them: port -> http caller -> (mocked) @forge/api.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { res } from './helpers';

const h = vi.hoisted(() => ({
  app: { requestConfluence: vi.fn(), requestJira: vi.fn() },
  user: { requestConfluence: vi.fn(), requestJira: vi.fn() },
}));
vi.mock('@forge/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@forge/api')>();
  return { ...actual, asApp: () => h.app, asUser: () => h.user };
});

import { createApiCaller, createConfluencePort, createPlatform, UI_PROFILE } from '../../src/platform';

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  for (const m of [h.app.requestConfluence, h.app.requestJira, h.user.requestConfluence, h.user.requestJira]) m.mockReset();
});

describe('platform wiring', () => {
  it('createPlatform returns every port, for UI and job profiles', () => {
    for (const kind of ['ui', 'job'] as const) {
      const p = createPlatform(kind);
      expect(Object.keys(p).sort()).toEqual(['clock', 'confluence', 'gate', 'jira', 'queue', 'store']);
      expect(typeof p.confluence.listPages).toBe('function');
      expect(typeof p.gate.readablePages).toBe('function');
      expect(typeof p.store.decisions.replaceForPage).toBe('function');
      expect(typeof p.queue.push).toBe('function');
    }
  });

  it('a Confluence read survives one 429 with Retry-After (UI profile) and stays asApp', async () => {
    h.app.requestConfluence
      .mockResolvedValueOnce(res(429, {}, { 'retry-after': '1' }))
      .mockResolvedValueOnce(res(200, { results: [{ id: '1', version: { number: 2 } }] }));
    const sleeps: number[] = [];
    const port = createConfluencePort(createApiCaller(UI_PROFILE, { sleep: async (ms) => void sleeps.push(ms) }));
    expect([...(await port.liveVersions(['1']))]).toEqual([['1', 2]]);
    expect(sleeps).toEqual([1000]);
    expect(h.user.requestConfluence).not.toHaveBeenCalled();
  });

  it('a Confluence 429 in a job surfaces as a retryable RATE_LIMITED carrying Retry-After', async () => {
    h.app.requestConfluence.mockResolvedValue(res(429, 'Too many', { 'retry-after': '45' }));
    const port = createConfluencePort(createApiCaller({ timeoutMs: 1000, retries: 0, maxRetryWaitMs: 0 }));
    const err = await port.listPages({ limit: 10, withBody: true }).catch((e) => e);
    expect(err).toMatchObject({ code: 'RATE_LIMITED', retryable: true, retryAfterSec: 45 });
    expect(err.message).not.toContain('Too many');
  });
});
