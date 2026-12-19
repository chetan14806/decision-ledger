// The real admin check calls Confluence as the user (never as the app) on the current-user endpoint.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const requestConfluence = vi.fn();
const asUser = vi.fn(() => ({ requestConfluence }));
vi.mock('@forge/api', () => ({
  asUser: () => asUser(),
  asApp: () => {
    throw new Error('the admin check must not run as the app');
  },
  route: (s: TemplateStringsArray, ...v: unknown[]) => String.raw(s, ...v),
}));

import { realAdminCheck } from '../../src/handlers/adminResolver';

const reply = (status: number, body: unknown) => ({ status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });

beforeEach(() => {
  requestConfluence.mockReset();
});

describe('realAdminCheck', () => {
  it('asks /user/current with operations expanded, as the user, and accepts an administrator', async () => {
    requestConfluence.mockResolvedValue(reply(200, { operations: [{ operation: 'administer', targetType: 'application' }] }));
    expect(await realAdminCheck()).toBe(true);
    expect(requestConfluence).toHaveBeenCalledTimes(1);
    expect(requestConfluence.mock.calls[0]?.[0]).toBe('/wiki/rest/api/user/current?expand=operations');
  });

  it('refuses a non-admin, a 403, a body that is not JSON and a thrown error', async () => {
    requestConfluence.mockResolvedValueOnce(reply(200, { operations: [] }));
    expect(await realAdminCheck()).toBe(false);
    requestConfluence.mockResolvedValueOnce(reply(403, { message: 'no' }));
    expect(await realAdminCheck()).toBe(false);
    requestConfluence.mockResolvedValueOnce(reply(200, '<html>'));
    expect(await realAdminCheck()).toBe(false);
    requestConfluence.mockRejectedValueOnce(new Error('network'));
    expect(await realAdminCheck()).toBe(false);
  });

  it('rethrows the consent error', async () => {
    const e = Object.assign(new Error('consent'), { code: 'NEEDS_AUTHENTICATION_ERR' });
    requestConfluence.mockRejectedValueOnce(e);
    await expect(realAdminCheck()).rejects.toBe(e);
  });

  it('times out to "not an admin" when Confluence does not answer', async () => {
    vi.useFakeTimers();
    try {
      requestConfluence.mockReturnValue(new Promise(() => {}));
      const p = realAdminCheck();
      await vi.advanceTimersByTimeAsync(9_000);
      expect(await p).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
