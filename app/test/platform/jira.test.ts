import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/contracts/errors';
import { FakeClock, FakeStore } from '../fakes/core';
import { adfToText } from '../../src/platform/adfText';
import { createJiraPort, JiraFieldError, toRemoteLink } from '../../src/platform/jira';
import { fakeHttp, ok, path } from './helpers';
import type { ApiRequest, ApiResult } from '../../src/platform/http';

const issueJson = {
  id: '10001',
  key: 'MC-53',
  fields: {
    summary: 'Cache registrations',
    description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Use Redis' }] }] },
    labels: ['a', 'b', 7],
    components: [{ name: 'api' }, { id: 1 }],
    created: '2026-12-01T10:00:00.000+0000',
    parent: { key: 'MC-1' },
    project: { key: 'MC' },
  },
};

function setup(handler: (req: ApiRequest) => ApiResult | Promise<ApiResult>) {
  const http = fakeHttp(handler);
  const kv = new FakeStore().kv;
  const clock = new FakeClock();
  return { http, kv, clock, port: createJiraPort({ http, kv, clock }) };
}

describe('JiraPort.getIssue', () => {
  it('maps the issue, flattens the description and picks the identity', async () => {
    const { http, port } = setup(() => ok(issueJson));
    const snap = await port.getIssue('MC-53', 'user');
    expect(snap).toEqual({
      key: 'MC-53',
      id: '10001',
      projectKey: 'MC',
      summary: 'Cache registrations',
      descriptionText: 'Use Redis',
      labels: ['a', 'b'],
      components: ['api'],
      created: Math.floor(Date.parse('2026-12-01T10:00:00.000Z') / 1000),
      parentKey: 'MC-1',
    });
    expect(http.calls[0]!.as).toBe('user');
    await port.getIssue('MC-53', 'app');
    expect(http.calls[1]!.as).toBe('app');
    const url = new URL(path(http.calls[0]!), 'https://x');
    expect(url.pathname).toBe('/rest/api/3/issue/MC-53');
    expect(url.searchParams.get('fields')).toContain('description');
  });

  it('omits parentKey when there is no parent and tolerates a missing description', async () => {
    const { port } = setup(() => ok({ id: '1', key: 'MC-2', fields: { summary: 'S', project: { key: 'MC' } } }));
    const snap = await port.getIssue('MC-2', 'app');
    expect(snap).toMatchObject({ descriptionText: '', labels: [], components: [], created: 0 });
    expect(snap).not.toHaveProperty('parentKey');
  });

  it('returns null on 403 and 404, and for malformed keys without calling Jira', async () => {
    for (const status of [403, 404]) {
      const { port } = setup(() => ({ status, json: { errorMessages: ['hidden'] } }));
      expect(await port.getIssue('MC-53', 'user')).toBeNull();
    }
    const { http, port } = setup(() => ok(issueJson));
    for (const bad of ['mc-53', 'MC-0', 'MC-53/../x', '../x', 'MC-53?expand=x', '']) expect(await port.getIssue(bad, 'app')).toBeNull();
    expect(http.calls).toHaveLength(0);
  });

  it('returns null for a body that is not an issue', async () => {
    const { port } = setup(() => ok({ nope: true }));
    expect(await port.getIssue('MC-53', 'app')).toBeNull();
  });

  it('propagates upstream errors (not a "no issue" answer)', async () => {
    const { port } = setup(() => {
      throw new Error('boom');
    });
    await expect(port.getIssue('MC-53', 'app')).rejects.toThrow('boom');
  });
});

describe('adfToText', () => {
  it('flattens, separates blocks, collapses whitespace and caps at 1,500 chars', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'One' }] },
        { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Two\n\n  three' }] }] }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'x'.repeat(3000) }] },
      ],
    };
    const t = adfToText(doc);
    expect(t.startsWith('One Two three xxx')).toBe(true);
    expect(t.length).toBe(1500);
  });

  it('handles strings, junk and hostile depth without throwing', () => {
    expect(adfToText('  plain \n text ')).toBe('plain text');
    expect(adfToText(null)).toBe('');
    expect(adfToText(42)).toBe('');
    expect(adfToText({ type: 'doc', content: [null, 3, { type: 'text' }, { content: 'x' }] })).toBe('');
    let deep: object = { type: 'text', text: 'deep' };
    for (let i = 0; i < 5000; i++) deep = { type: 'blockquote', content: [deep] };
    expect(() => adfToText(deep)).not.toThrow();
    const wide = { type: 'doc', content: Array.from({ length: 100_000 }, () => ({ type: 'text', text: 'w ' })) };
    expect(adfToText(wide).length).toBeLessThanOrEqual(1500);
  });
});

describe('JiraPort.remoteLinks', () => {
  it('reads Confluence page ids from several URL shapes and flags other links', async () => {
    const { http, port } = setup(() =>
      ok([
        { object: { url: 'https://demo.atlassian.net/wiki/spaces/ENG/pages/123/Title', title: 'T' } },
        { object: { url: 'https://demo.atlassian.net/wiki/pages/viewpage.action?pageId=456' } },
        { object: { url: 'https://demo.atlassian.net/wiki/x/AbCd' } },
        { object: { url: 'https://github.com/org/repo/pages/789' } },
        { object: { url: 'not a url' }, application: { type: 'com.atlassian.confluence' } },
        { object: {} },
        null,
      ]),
    );
    const links = await port.remoteLinks('MC-53');
    expect(links).toEqual([
      { url: 'https://demo.atlassian.net/wiki/spaces/ENG/pages/123/Title', pageId: '123', isConfluence: true },
      { url: 'https://demo.atlassian.net/wiki/pages/viewpage.action?pageId=456', pageId: '456', isConfluence: true },
      { url: 'https://demo.atlassian.net/wiki/x/AbCd', isConfluence: true },
      { url: 'https://github.com/org/repo/pages/789', isConfluence: false },
      { url: 'not a url', isConfluence: true },
    ]);
    expect(http.calls[0]!.as).toBe('app');
    expect(path(http.calls[0]!)).toBe('/rest/api/3/issue/MC-53/remotelink');
  });

  it('returns [] for 404/403, non-arrays and bad keys; caps the list', async () => {
    expect(await setup(() => ({ status: 404, json: {} })).port.remoteLinks('MC-53')).toEqual([]);
    expect(await setup(() => ok({ not: 'array' })).port.remoteLinks('MC-53')).toEqual([]);
    const { http, port } = setup(() => ok([]));
    expect(await port.remoteLinks('bad')).toEqual([]);
    expect(http.calls).toHaveLength(0);
    const many = Array.from({ length: 300 }, (_, i) => ({ object: { url: `https://a.example/${i}` } }));
    expect(await setup(() => ok(many)).port.remoteLinks('MC-53')).toHaveLength(100);
  });

  it('toRemoteLink ignores a page id on a non-Confluence host path', () => {
    expect(toRemoteLink({ object: { url: 'https://x.example/pages/5' } })).toEqual({ url: 'https://x.example/pages/5', isConfluence: false });
  });
});

describe('isConnected and projectKeys caching', () => {
  const projects = (keys: string[], isLast = true) => ok({ values: keys.map((k) => ({ key: k, name: `${k} name` })), isLast });

  it('probes once, caches "connected" for 10 minutes, then probes again', async () => {
    const { http, port, clock } = setup(() => projects(['A']));
    expect(await port.isConnected()).toBe(true);
    expect(await port.isConnected()).toBe(true);
    expect(http.calls).toHaveLength(1);
    clock.advanceSec(599);
    await port.isConnected();
    expect(http.calls).toHaveLength(1);
    clock.advanceSec(2);
    await port.isConnected();
    expect(http.calls).toHaveLength(2);
  });

  it('caches "not connected" (401/403/404) and projectKeys is empty without more calls', async () => {
    for (const status of [401, 403, 404]) {
      const { http, port } = setup(() => ({ status, json: {} }));
      expect(await port.isConnected()).toBe(false);
      expect(await port.projectKeys()).toEqual([]);
      expect(await port.isConnected()).toBe(false);
      expect(http.calls).toHaveLength(1);
    }
  });

  it('on a transient error keeps the last answer and caches nothing new', async () => {
    let fail = false;
    const { http, port, clock } = setup(() => {
      if (fail) throw new Error('timeout');
      return projects(['A']);
    });
    expect(await port.isConnected()).toBe(true);
    clock.advanceSec(601);
    fail = true;
    expect(await port.isConnected()).toBe(true); // stale answer
    expect(await port.isConnected()).toBe(true);
    expect(http.calls).toHaveLength(3); // the failed probe is repeated, not cached
  });

  it('with no earlier answer a transient error is "unknown" (it throws), never "not connected", and is not cached', async () => {
    const { http, port } = setup(() => {
      throw new Error('down');
    });
    await expect(port.isConnected()).rejects.toMatchObject({ code: 'UPSTREAM_ERROR', retryable: true });
    await expect(port.isConnected()).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
    expect(http.calls).toHaveLength(2);
  });

  it('a timeout, 429 and 5xx from the probe are unknown, and the next probe can still find "connected"', async () => {
    for (const err of [
      new AppError('UPSTREAM_TIMEOUT', 'jira.probe timed out', true),
      new AppError('RATE_LIMITED', 'jira.probe was rate limited', true),
      new AppError('UPSTREAM_ERROR', 'jira.probe failed (503)', true),
    ]) {
      let fail = true;
      const { port } = setup(() => {
        if (fail) throw err;
        return projects(['A']);
      });
      await expect(port.isConnected()).rejects.toBe(err);
      fail = false;
      expect(await port.isConnected()).toBe(true);
    }
  });

  it('projectKeys also fails (rather than reporting no projects) while the connection is unknown', async () => {
    const { port } = setup(() => {
      throw new Error('down');
    });
    await expect(port.projectKeys()).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
  });

  it('caches project keys for 10 minutes', async () => {
    const { http, port, clock } = setup((req) => (path(req).includes('startAt=0') ? projects(['A', 'B']) : projects([])));
    const listings = () => http.calls.filter((c) => path(c).includes('startAt=')).length;
    expect(await port.projectKeys()).toEqual(['A', 'B']);
    expect(listings()).toBe(1);
    clock.advanceSec(599);
    expect(await port.projectKeys()).toEqual(['A', 'B']);
    expect(listings()).toBe(1);
    clock.advanceSec(2);
    await port.projectKeys();
    expect(listings()).toBe(2);
  });

  it('serves stale project keys when the refresh fails, and throws when there are none', async () => {
    let fail = false;
    const a = setup(() => {
      if (fail) throw new Error('down');
      return projects(['A']);
    });
    await a.port.projectKeys();
    a.clock.advanceSec(25 * 3600);
    fail = true;
    expect(await a.port.projectKeys()).toEqual(['A']);

    // The connected probe answers, the listing fails, and no keys were ever cached.
    const b = setup((req) => {
      if (path(req).endsWith('maxResults=1')) return projects(['A']);
      throw new Error('down');
    });
    await expect(b.port.projectKeys()).rejects.toThrow('down');
  });

  it('sees a project created after an empty list was cached (new Jira site, found 22 Dec)', async () => {
    let keys: string[] = [];
    const { port, clock } = setup((req) => (path(req).includes('startAt=0') ? projects(keys) : projects([])));
    expect(await port.projectKeys()).toEqual([]); // the register or the daily reconcile ran before any project existed
    keys = ['SCRUM'];
    clock.advanceSec(60);
    expect(await port.projectKeys()).toEqual(['SCRUM']);
  });

  it('the sample-data project picker refreshes the cached keys', async () => {
    let keys = ['A'];
    const { port } = setup((req) => (path(req).includes('startAt=0') ? projects(keys) : projects([])));
    await port.projectKeys();
    keys = ['A', 'NEW'];
    await port.listProjects();
    expect(await port.projectKeys()).toEqual(['A', 'NEW']);
  });

  it('re-checks "not connected" after a minute, so connecting Jira shows up quickly', async () => {
    let status = 403;
    const { port, clock } = setup(() => (status === 200 ? projects(['A']) : { status, json: {} }));
    expect(await port.isConnected()).toBe(false);
    status = 200;
    clock.advanceSec(61);
    expect(await port.isConnected()).toBe(true);
  });

  it('a failed refresh never turns a cached empty list into "no projects"', async () => {
    let fail = false;
    const { port } = setup((req) => {
      if (fail && path(req).includes('startAt=')) throw new Error('down');
      return projects([]);
    });
    await port.projectKeys();
    fail = true;
    await expect(port.projectKeys()).rejects.toThrow('down');
  });

  it('refreshProjectKeys bypasses the cache', async () => {
    let keys = ['A'];
    const { port } = setup((req) => (path(req).includes('startAt=0') ? projects(keys) : projects([])));
    expect(await port.projectKeys()).toEqual(['A']);
    keys = ['A', 'C'];
    expect(await port.projectKeys()).toEqual(['A']);
    expect(await port.refreshProjectKeys()).toEqual(['A', 'C']);
    expect(await port.projectKeys()).toEqual(['A', 'C']);
  });

  it('listProjects pages through results', async () => {
    const { http, port } = setup((req) => {
      const start = Number(new URL(path(req), 'https://x').searchParams.get('startAt'));
      return start === 0
        ? ok({ values: [{ key: 'A', name: 'Alpha' }, { name: 'no key' }], isLast: false })
        : ok({ values: [{ key: 'B' }], isLast: true });
    });
    expect(await port.listProjects()).toEqual([
      { key: 'A', name: 'Alpha' },
      { key: 'B', name: 'B' },
    ]);
    expect(http.calls.map((c) => c.as)).toEqual(['app', 'app']);
  });
});

describe('issueTypes', () => {
  it('reads createmeta issue types with hierarchy levels (issueTypes or values)', async () => {
    const rows = [
      { id: '1', name: 'Epic', hierarchyLevel: 1 },
      { id: '2', name: 'Task', hierarchyLevel: 0 },
      { id: '3', name: 'Sub-task', subtask: true },
      { id: '4', name: 'Bug' },
      { name: 'no id' },
    ];
    for (const shape of [{ issueTypes: rows }, { values: rows }]) {
      const { http, port } = setup(() => ok({ ...shape, total: rows.length }));
      expect(await port.issueTypes('MC')).toEqual([
        { id: '1', name: 'Epic', hierarchyLevel: 1 },
        { id: '2', name: 'Task', hierarchyLevel: 0 },
        { id: '3', name: 'Sub-task', hierarchyLevel: -1 },
        { id: '4', name: 'Bug', hierarchyLevel: 0 },
      ]);
      expect(new URL(path(http.calls[0]!), 'https://x').pathname).toBe('/rest/api/3/issue/createmeta/MC/issuetypes');
    }
  });

  it('rejects a bad project key before calling', async () => {
    const { http, port } = setup(() => ok({}));
    await expect(port.issueTypes('mc/../x')).rejects.toMatchObject({ code: 'BAD_INPUT' });
    expect(http.calls).toHaveLength(0);
  });
});

describe('findByLabel', () => {
  it('queries JQL asApp and maps key and summary', async () => {
    const { http, port } = setup(() => ok({ issues: [{ key: 'MC-1', fields: { summary: 'S1' } }, { key: 'MC-2', fields: {} }, { fields: {} }] }));
    expect(await port.findByLabel('MC', 'decision-ledger-sample')).toEqual([
      { key: 'MC-1', summary: 'S1' },
      { key: 'MC-2', summary: '' },
    ]);
    const url = new URL(path(http.calls[0]!), 'https://x');
    expect(url.pathname).toBe('/rest/api/3/search/jql');
    expect(url.searchParams.get('jql')).toBe('project = "MC" AND labels = "decision-ledger-sample" ORDER BY created ASC');
    expect(http.calls[0]!.as).toBe('app');
  });

  it('refuses JQL injection through the label or project key', async () => {
    const { http, port } = setup(() => ok({ issues: [] }));
    for (const label of ['x" OR project = "Y', 'a b', '', 'x\\"']) await expect(port.findByLabel('MC', label)).rejects.toMatchObject({ code: 'BAD_INPUT' });
    await expect(port.findByLabel('MC" OR 1=1', 'ok')).rejects.toMatchObject({ code: 'BAD_INPUT' });
    expect(http.calls).toHaveLength(0);
  });
});

describe('createIssue', () => {
  const input = {
    projectKey: 'MC',
    issueTypeId: '10',
    summary: '[Sample] A',
    descriptionAdf: { type: 'doc', version: 1, content: [] },
    labels: ['decision-ledger-sample'],
    parentKey: 'MC-1',
  };

  it('posts the fields asApp and returns the key', async () => {
    const { http, port } = setup(() => ok({ id: '1', key: 'MC-9' }, 201));
    expect(await port.createIssue(input)).toEqual({ key: 'MC-9' });
    const req = http.calls[0]!;
    expect(req).toMatchObject({ as: 'app', method: 'POST' });
    expect(req.body).toEqual({
      fields: {
        project: { key: 'MC' },
        issuetype: { id: '10' },
        summary: '[Sample] A',
        description: input.descriptionAdf,
        labels: ['decision-ledger-sample'],
        parent: { key: 'MC-1' },
      },
    });
  });

  it('leaves out parent when none', async () => {
    const { http, port } = setup(() => ok({ key: 'MC-9' }, 201));
    await port.createIssue({ ...input, parentKey: undefined });
    expect((http.calls[0]!.body as { fields: object }).fields).not.toHaveProperty('parent');
  });

  it('turns a 400 into a JiraFieldError with field names only', async () => {
    const { port } = setup(() => ({
      status: 400,
      json: { errorMessages: ['internal text'], errors: { customfield_10010: 'Epic Name is required', parent: 'bad value SECRET', 'bad key!': 'x' } },
    }));
    const err = await port.createIssue(input).catch((e) => e);
    expect(err).toBeInstanceOf(JiraFieldError);
    expect(err).toMatchObject({ code: 'BAD_INPUT', retryable: false, fields: ['customfield_10010', 'parent'] });
    expect(err.message).toContain('customfield_10010');
    expect(err.message).not.toContain('SECRET');
    expect(err.message).not.toContain('Epic Name');
  });

  it('fails when the answer has no key', async () => {
    const { port } = setup(() => ok({}, 201));
    await expect(port.createIssue(input)).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
  });
});

describe('createRemoteLink', () => {
  it('posts globalId, url and title asApp', async () => {
    const { http, port } = setup(() => ok({ id: 1 }, 201));
    await port.createRemoteLink('MC-2', { url: 'https://x/wiki/pages/1', title: 'Arch', globalId: 'decision-ledger-sample:1' });
    expect(path(http.calls[0]!)).toBe('/rest/api/3/issue/MC-2/remotelink');
    expect(http.calls[0]).toMatchObject({ as: 'app', method: 'POST', body: { globalId: 'decision-ledger-sample:1', object: { url: 'https://x/wiki/pages/1', title: 'Arch' } } });
  });

  it('rejects a bad issue key without calling', async () => {
    const { http, port } = setup(() => ok({}));
    await expect(port.createRemoteLink('x/../y', { url: 'u', title: 't', globalId: 'g' })).rejects.toMatchObject({ code: 'BAD_INPUT' });
    expect(http.calls).toHaveLength(0);
  });
});
