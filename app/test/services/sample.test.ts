// Sample data (design f10): issues first, templated keys, no-epic fallback, field errors, synchronous indexing,
// run twice = same result, resume at each step, and never an update or delete call.
import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/contracts/errors';
import type { SampleState } from '../../src/contracts/types';
import { LIMITS } from '../../src/config/limits';
import { JiraFieldError } from '../../src/platform/jira';
import { SAMPLE_LABEL, PAGE_TITLES, PARENT_TITLE } from '../../src/sample/content';
import { SAMPLE_STATE_KEY } from '../../src/services/sample';
import { makeIssue, makePage } from '../fakes/core';
import { makeSampleEnv, upstreamDown, type SampleEnv } from '../fakes/wp8';

const created = (env: SampleEnv) => ({
  issues: env.jira.createdIssues.map((i) => ({ ...i })),
  pages: env.confluence.created.map((p) => ({ id: p.id, title: p.title, parentId: p.parentId })),
  links: env.jira.createdLinks.map((l) => ({ ...l })),
});

async function run(env: SampleEnv): Promise<SampleState> {
  return env.service.create(env.target);
}

describe('first run', () => {
  it('creates the epic, three stories and four pages, links Story A to the architecture page, and indexes the decisions', async () => {
    const env = makeSampleEnv();
    const s = await run(env);

    expect(s.status).toBe('done');
    expect(s.issues).toEqual({ epic: 'SMP-1', a: 'SMP-2', b: 'SMP-3', c: 'SMP-4' });

    // Jira: label, [Sample] prefix, Story A is a child of the epic, nothing else has a parent.
    expect(env.jira.createdIssues.map((i) => i.summary)).toEqual([
      '[Sample] Multi-tenant reporting',
      '[Sample] Add tenant_id filter to the reports query',
      '[Sample] Cache currency exchange rates for invoices',
      '[Sample] Rotate API tokens every 90 days',
    ]);
    expect(env.jira.createdIssues.every((i) => i.labels.includes(SAMPLE_LABEL))).toBe(true);
    expect(env.jira.createdIssues.map((i) => i.parentKey)).toEqual([undefined, 'SMP-1', undefined, undefined]);

    // Confluence: the parent first, then the three children under it, in the chosen space.
    const [parent, ...children] = env.confluence.created;
    expect(parent?.title).toBe(PARENT_TITLE);
    expect(parent?.parentId).toBeUndefined();
    expect(children.map((c) => c.title)).toEqual([PAGE_TITLES.arch, PAGE_TITLES.notes, PAGE_TITLES.security]);
    expect(children.every((c) => c.parentId === parent?.id && c.spaceId === '100')).toBe(true);
    expect(s.parentPageId).toBe(parent?.id);
    expect(s.pages).toEqual({ arch: children[0]?.id, notes: children[1]?.id, security: children[2]?.id });

    // The real keys are templated into the page bodies.
    const body = (i: number) => JSON.stringify(children[i]?.adf);
    expect(body(0)).toContain('SMP-1'); // arch mentions the epic
    expect(body(1)).toContain('SMP-1'); // notes mention the epic (Related, via the epic)
    expect(body(2)).toContain('SMP-4'); // the security decision names Story C

    // Remote link from Story A to the architecture page, with the documented globalId.
    expect(env.jira.createdLinks).toHaveLength(1);
    expect(env.jira.createdLinks[0]).toMatchObject({ issueKey: 'SMP-2', globalId: `decision-ledger-sample:${s.pages.arch}` });
    expect(env.jira.createdLinks[0]?.url).toBe(`https://example.atlassian.net/wiki/spaces/ENG/pages/${s.pages.arch}`);
    expect(s.remoteLinkDone).toBe(true);

    // Indexed synchronously: six decisions, three PageStates.
    expect(env.store.decisionCount).toBe(6);
    for (const id of Object.values(s.pages)) expect(await env.store.pages.get(id)).toMatchObject({ version: 1 });
    expect(await env.store.kv.get('index:version')).toBeDefined();
  });

  it('shows direct links to the four work items and the four pages', async () => {
    const env = makeSampleEnv();
    const s = await run(env);
    const urls = s.links.map((l) => l.url);
    expect(urls.slice(0, 4)).toEqual([1, 2, 3, 4].map((n) => `https://example.atlassian.net/browse/SMP-${n}`));
    expect(urls).toHaveLength(8);
    expect(urls.slice(4).every((u) => u.startsWith('https://example.atlassian.net/wiki/spaces/ENG/pages/'))).toBe(true);
    expect(s.links[1]?.label).toContain('Story A SMP-2');
  });

  it('puts an inline date 21 days before today on every decision', async () => {
    const env = makeSampleEnv();
    await run(env);
    const nowSec = env.clock.now();
    const all = (await env.store.decisions.list({ index: 'by-date', limit: 50 })).items;
    expect(all).toHaveLength(6);
    for (const d of all) {
      expect(d.dateSource).toBe('inline-date');
      expect(Math.round((nowSec - d.decidedAt) / 86_400)).toBe(21);
      expect(d.decidedAt).toBeLessThanOrEqual(nowSec - 21 * 86_400 + 86_399);
    }
  });
});

describe('idempotence', () => {
  it('run twice = same result, and the second run touches nothing', async () => {
    const env = makeSampleEnv();
    const first = await run(env);
    const before = created(env);
    const callsBefore = env.calls.length;
    const second = await run(env);

    expect(second).toEqual(first);
    expect(created(env)).toEqual(before);
    // Only the cheap checks ran: no creates, no lookups, no indexing.
    const extra = env.calls.slice(callsBefore);
    expect(extra.filter((c) => /create|findBy|indexPage|getPage|remoteLinks/.test(c))).toEqual([]);
  });

  it('a different space or project on the second run creates a new set and leaves the first one alone', async () => {
    const env = makeSampleEnv();
    env.confluence.addSpace({ id: '200', key: 'OPS', name: 'Operations' });
    env.jira.addProject('OTH');
    const first = await run(env);
    const second = await env.service.create({ spaceId: '200', projectKey: 'OTH' });
    expect(second.status).toBe('done');
    expect(second.spaceId).toBe('200');
    expect(second.issues.a).toMatch(/^OTH-/);
    expect(second.parentPageId).not.toBe(first.parentPageId);
    expect(env.jira.createdIssues).toHaveLength(8);
    expect(env.confluence.created).toHaveLength(8);
    // Same target again: still idempotent.
    await env.service.create({ spaceId: '200', projectKey: 'OTH' });
    expect(env.jira.createdIssues).toHaveLength(8);
  });

  it('rejects a new target that is not in the lists, and keeps the earlier set', async () => {
    const env = makeSampleEnv();
    await run(env);
    await expect(env.service.create({ spaceId: '999', projectKey: 'SMP' })).rejects.toMatchObject({ code: 'BAD_INPUT' });
    expect(env.jira.createdIssues).toHaveLength(4);
  });
});

describe('run again after items were deleted', () => {
  it('creates only the deleted work item again and keeps the rest', async () => {
    const env = makeSampleEnv();
    const first = await run(env);
    const gone = first.issues.b as string;
    env.jira.issues.delete(gone);
    env.jira.createdIssues.splice(env.jira.createdIssues.findIndex((i) => i.key === gone), 1);
    const again = await run(env);
    expect(again.status).toBe('done');
    expect(again.issues.b).not.toBe(gone);
    expect(again.issues.a).toBe(first.issues.a);
    expect(env.jira.createdIssues).toHaveLength(4);
    expect(env.confluence.created).toHaveLength(4); // pages were all still there
  });

  it('creates a deleted child page again under the same parent, and links it again if it was the architecture page', async () => {
    const env = makeSampleEnv();
    const first = await run(env);
    env.confluence.removePage(first.pages.arch as string);
    const again = await run(env);
    expect(again.status).toBe('done');
    expect(again.pages.arch).not.toBe(first.pages.arch);
    expect(again.parentPageId).toBe(first.parentPageId);
    expect(again.pages.notes).toBe(first.pages.notes);
    expect(env.confluence.created).toHaveLength(5);
    expect(env.jira.createdLinks).toHaveLength(2);
  });

  it('creates the parent and all child pages again when the parent was deleted', async () => {
    const env = makeSampleEnv();
    const first = await run(env);
    env.confluence.removePage(first.parentPageId as string);
    const again = await run(env);
    expect(again.status).toBe('done');
    expect(again.parentPageId).not.toBe(first.parentPageId);
    expect(env.confluence.created).toHaveLength(8);
    expect(Object.keys(again.pages)).toHaveLength(3);
  });

  it('does nothing when everything is still there', async () => {
    const env = makeSampleEnv();
    await run(env);
    await run(env);
    expect(env.jira.createdIssues).toHaveLength(4);
    expect(env.confluence.created).toHaveLength(4);
    expect(env.jira.createdLinks).toHaveLength(1);
  });
});

describe('resume at each step', () => {
  const clean = async () => {
    const env = makeSampleEnv();
    const s = await run(env);
    return { env, s, made: created(env) };
  };

  // Every write step fails once; the next run must finish with exactly the artefacts of an uninterrupted run.
  const steps: { method: string; n: number; label: string }[] = [
    { method: 'jira.createIssue', n: 1, label: 'creating the epic' },
    { method: 'jira.createIssue', n: 2, label: 'creating Story A' },
    { method: 'jira.createIssue', n: 3, label: 'creating Story B' },
    { method: 'jira.createIssue', n: 4, label: 'creating Story C' },
    { method: 'confluence.createPage', n: 1, label: 'creating the parent page' },
    { method: 'confluence.createPage', n: 2, label: 'creating the architecture page' },
    { method: 'confluence.createPage', n: 3, label: 'creating the notes page' },
    { method: 'confluence.createPage', n: 4, label: 'creating the security page' },
    { method: 'jira.createRemoteLink', n: 1, label: 'creating the remote link' },
    { method: 'indexer.indexPage', n: 1, label: 'indexing the first page' },
    { method: 'indexer.indexPage', n: 3, label: 'indexing the last page' },
  ];

  for (const step of steps) {
    it(`continues after a failure while ${step.label}`, async () => {
      const ref = await clean();
      const env = makeSampleEnv();
      env.failOn(step.method, upstreamDown(), step.n);

      const broken = await run(env);
      expect(['partial', 'error']).toContain(broken.status);
      expect(broken.message).toBeTruthy();
      expect(await env.store.kv.get(SAMPLE_STATE_KEY)).toMatchObject({ status: broken.status });

      const fixed = await run(env);
      expect(fixed.status).toBe('done');
      expect(created(env)).toEqual(ref.made);
      expect({ ...fixed, updatedAt: 0, message: '' }).toEqual({ ...ref.s, updatedAt: 0, message: '' });
      expect(env.store.decisionCount).toBe(6);
    });
  }

  it('adopts a work item left by a run that crashed before it saved its state', async () => {
    const env = makeSampleEnv();
    // The epic exists with the label (created by the lost run), but `sample:state` knows nothing about it.
    await env.jira.createIssue({
      projectKey: 'SMP',
      issueTypeId: '2',
      summary: '[Sample] Multi-tenant reporting',
      descriptionAdf: {},
      labels: [SAMPLE_LABEL],
    });
    const s = await run(env);
    expect(s.status).toBe('done');
    expect(s.issues.epic).toBe('SMP-1');
    expect(env.jira.createdIssues).toHaveLength(4); // 1 old + 3 new, not 5
    expect(env.jira.createdIssues[1]?.parentKey).toBe('SMP-1');
  });

  it('adopts a child page that exists under the saved parent page', async () => {
    const env = makeSampleEnv();
    env.failOn('confluence.createPage', upstreamDown(), 3); // dies while creating the notes page
    const broken = await run(env);
    expect(broken.pages.arch).toBeDefined();
    // The notes page was created by the dying run but its id never reached the state.
    const lost = await env.confluence.createPage({ spaceId: '100', parentId: broken.parentPageId, title: PAGE_TITLES.notes, adf: { type: 'doc', version: 1, content: [] } });
    const fixed = await run(env);
    expect(fixed.status).toBe('done');
    expect(fixed.pages.notes).toBe(lost.id);
    expect(env.confluence.created.filter((p) => p.title === PAGE_TITLES.notes)).toHaveLength(1);
  });

  it('does not create the remote link twice when Jira already has it', async () => {
    const env = makeSampleEnv();
    env.failOn('indexer.indexPage', upstreamDown(), 1);
    const broken = await run(env);
    expect(broken.remoteLinkDone).toBe(true);
    // Simulate a lost "done" flag: the link exists in Jira but the state says not yet.
    const st = (await env.store.kv.get<Record<string, unknown>>(SAMPLE_STATE_KEY))!;
    await env.store.kv.set(SAMPLE_STATE_KEY, { ...st, remoteLinkDone: false });
    await run(env);
    expect(env.jira.createdLinks).toHaveLength(1);
  });
});

describe('no-epic fallback', () => {
  const noEpicTypes = [
    { id: '1', name: 'Task', hierarchyLevel: 0 },
    { id: '5', name: 'Story', hierarchyLevel: 0 },
    { id: '9', name: 'Subtask', hierarchyLevel: -1 },
  ];

  it('creates the epic as a Task, skips `parent`, and says so', async () => {
    const env = makeSampleEnv();
    env.jira.types.set('SMP', noEpicTypes);
    const issueTypeIds: string[] = [];
    const orig = env.jira.createIssue.bind(env.jira);
    env.jira.createIssue = async (i) => {
      issueTypeIds.push(i.issueTypeId);
      return orig(i);
    };
    const s = await run(env);

    expect(s.status).toBe('done');
    expect(issueTypeIds).toEqual(['1', '5', '5', '5']); // epic -> Task, the rest -> Story
    expect(env.jira.createdIssues.every((i) => i.parentKey === undefined)).toBe(true);
    expect(s.message).toMatch(/no epic type/);

    // Story A's decision names A itself, and the notes page mentions A (not the epic) outside any decision.
    const arch = JSON.stringify(env.confluence.created[1]?.adf);
    expect(arch).toContain('row-level security for tenant isolation; no tenant filters in application code. (SMP-2)');
    const notes = JSON.stringify(env.confluence.created[2]?.adf);
    expect(notes).toContain('Reporting work for SMP-2 was discussed');
    expect(notes).not.toContain('SMP-1');
  });

  it('falls back when Jira refuses `parent` on the story', async () => {
    const env = makeSampleEnv();
    const orig = env.jira.createIssue.bind(env.jira);
    env.jira.createIssue = async (i) => {
      if (i.parentKey) throw new JiraFieldError(['parent']);
      return orig(i);
    };
    const s = await run(env);
    expect(s.status).toBe('done');
    expect(s.issues.a).toBeDefined();
    expect(env.jira.createdIssues.every((i) => i.parentKey === undefined)).toBe(true);
    expect(s.message).toMatch(/no epic type/);
  });

  it('stops with a plain message when the project has no work item type at all', async () => {
    const env = makeSampleEnv();
    env.jira.types.set('SMP', [{ id: '9', name: 'Subtask', hierarchyLevel: -1 }]);
    const s = await run(env);
    expect(s.status).toBe('error');
    expect(s.message).toMatch(/no standard work item type/);
    expect(env.jira.createdIssues).toHaveLength(0);
    expect(env.confluence.created).toHaveLength(0);
  });
});

describe('Jira field errors', () => {
  it('shows the field names, creates no pages, and a later run can finish', async () => {
    const env = makeSampleEnv();
    env.failOn('jira.createIssue', new JiraFieldError(['customfield_10042', 'components']), 1);
    const s = await run(env);

    expect(s.status).toBe('error');
    expect(s.fieldErrors).toEqual(['customfield_10042', 'components']);
    expect(s.message).toMatch(/rejected some fields/);
    expect(env.confluence.created).toHaveLength(0); // issues come first: no pages without their keys

    const again = await run(env);
    expect(again.status).toBe('done');
    expect(again.fieldErrors).toBeUndefined();
  });

  it('is "partial", not "error", when some work items were already created', async () => {
    const env = makeSampleEnv();
    env.failOn('jira.createIssue', new JiraFieldError(['priority']), 3);
    const s = await run(env);
    expect(s.status).toBe('partial');
    expect(s.issues).toEqual({ epic: 'SMP-1', a: 'SMP-2' });
    expect(s.fieldErrors).toEqual(['priority']);
  });

  it('never passes an unexpected error text to the browser', async () => {
    const env = makeSampleEnv();
    env.failOn('jira.createIssue', new Error('upstream said: secret-token-123 at /internal/path'), 1);
    const s = await run(env);
    expect(s.status).toBe('error');
    expect(JSON.stringify(s)).not.toMatch(/secret-token|internal/);
  });
});

describe('staleness and guards', () => {
  it('leaves a fresh running run alone', async () => {
    const env = makeSampleEnv();
    await env.store.kv.set(SAMPLE_STATE_KEY, { status: 'running', issues: {}, pages: {}, remoteLinkDone: false, links: [], updatedAt: env.clock.nowMs() - 60_000 });
    const s = await run(env);
    expect(s.status).toBe('running');
    expect(s.message).toMatch(/already being created/);
    expect(env.calls.filter((c) => /create/.test(c))).toEqual([]);
  });

  it('takes over a running run abandoned for more than the staleness limit', async () => {
    const env = makeSampleEnv();
    const old = env.clock.nowMs() - (LIMITS.sampleStaleMin * 60_000 + 1);
    await env.store.kv.set(SAMPLE_STATE_KEY, { status: 'running', issues: { epic: 'SMP-1' }, pages: {}, remoteLinkDone: false, links: [], updatedAt: old, projectKey: 'SMP' });
    // The epic of the abandoned run exists in Jira.
    await env.jira.createIssue({ projectKey: 'SMP', issueTypeId: '2', summary: '[Sample] Multi-tenant reporting', descriptionAdf: {}, labels: [SAMPLE_LABEL] });
    const s = await run(env);
    expect(s.status).toBe('done');
    expect(env.jira.createdIssues).toHaveLength(4);
  });

  it('refuses without Jira (JIRA_NOT_CONNECTED) before creating anything', async () => {
    const env = makeSampleEnv();
    env.jira.connected = false;
    await expect(run(env)).rejects.toMatchObject({ code: 'JIRA_NOT_CONNECTED' });
    await expect(env.service.targets()).rejects.toMatchObject({ code: 'JIRA_NOT_CONNECTED' });
    expect(env.confluence.created).toHaveLength(0);
  });

  it('rejects a space or project that is not in the lists', async () => {
    const env = makeSampleEnv();
    await expect(env.service.create({ spaceId: '999', projectKey: 'SMP' })).rejects.toBeInstanceOf(AppError);
    await expect(env.service.create({ spaceId: '100', projectKey: 'NOPE' })).rejects.toMatchObject({ code: 'BAD_INPUT' });
    expect(env.jira.createdIssues).toHaveLength(0);
  });

  it('lists spaces and projects by name', async () => {
    const env = makeSampleEnv();
    env.confluence.addSpace({ id: '7', key: 'AAA', name: 'Archive' });
    env.jira.addProject('ZZZ', 'Alpha');
    const t = await env.service.targets();
    expect(t.spaces.map((s) => s.key)).toEqual(['AAA', 'ENG']);
    expect(t.projects.map((p) => p.key)).toEqual(['ZZZ', 'SMP']);
  });

  it('pauses itself at the time budget and the next run finishes', async () => {
    const env = makeSampleEnv({ budgetMs: 10_000 });
    env.before('jira.createIssue', () => env.clock.advanceMs(11_000), 2); // the run is slow from the second issue on
    const s = await run(env);
    expect(s.status).toBe('partial');
    expect(s.message).toMatch(/Press Create sample data again/);
    expect(Object.keys(s.issues).length).toBeGreaterThan(0);

    const fixed = await run(env);
    expect(fixed.status).toBe('done');
    expect(env.jira.createdIssues).toHaveLength(4);
  });
});

describe('the app cannot read the new pages', () => {
  it('creates them, says why nothing is indexed, and indexes on the next run', async () => {
    const env = makeSampleEnv();
    // The app has no access to the space: asApp reads give 404 (null).
    const readable = env.confluence.getPage.bind(env.confluence);
    let blind = true;
    env.confluence.getPage = async (id, withBody) => (blind ? null : readable(id, withBody));
    const s = await run(env);
    expect(s.status).toBe('partial');
    expect(s.message).toMatch(/cannot read this space/);
    expect(env.store.decisionCount).toBe(0);

    blind = false;
    const fixed = await run(env);
    expect(fixed.status).toBe('done');
    expect(env.store.decisionCount).toBe(6);
    expect(env.confluence.created).toHaveLength(4);
  });
});

describe('page URLs', () => {
  it('asks Confluence for the absolute URL when createPage returned a relative one', async () => {
    const env = makeSampleEnv();
    const make = env.confluence.createPage.bind(env.confluence);
    env.confluence.createPage = async (input) => {
      const p = await make(input);
      return { id: p.id, webUrl: `/wiki/spaces/ENG/pages/${p.id}` };
    };
    const s = await run(env);
    expect(s.status).toBe('done');
    expect(env.jira.createdLinks[0]?.url).toMatch(/^https:\/\/example\.atlassian\.net\/wiki\//);
  });

  it('fails clearly, and creates no link, when no absolute URL can be found', async () => {
    const env = makeSampleEnv();
    const make = env.confluence.createPage.bind(env.confluence);
    env.confluence.createPage = async (input) => ({ id: (await make(input)).id, webUrl: '/relative' });
    const get = env.confluence.getPage.bind(env.confluence);
    env.confluence.getPage = async (id, w) => {
      const p = await get(id, w);
      return p ? { ...p, webUrl: '/relative' } : p;
    };
    const s = await run(env);
    expect(s.status).toBe('partial');
    expect(s.message).toMatch(/link to the architecture page/);
    expect(env.jira.createdLinks).toHaveLength(0);
  });
});

describe('create only', () => {
  const ALLOWED = /^(jira\.(isConnected|listProjects|issueTypes|findByLabel|getIssue|createIssue|remoteLinks|createRemoteLink)|confluence\.(listSpacesForAdmin|createPage|findChildPageByTitle|getPage|liveVersions)|indexer\.indexPage)$/;

  it('only ever calls read, create and index methods, even across failures and resumes', async () => {
    const env = makeSampleEnv();
    env.failOn('confluence.createPage', upstreamDown(), 3);
    await run(env);
    await run(env);
    await run(env);
    expect(env.calls.length).toBeGreaterThan(10);
    for (const call of new Set(env.calls)) {
      expect(call, call).toMatch(ALLOWED);
      expect(call).not.toMatch(/update|delete|remove|replace|put/i);
    }
    expect(env.jira.createdIssues).toHaveLength(4);
    expect(env.confluence.created).toHaveLength(4);
  });

  it('leaves a page and a work item that were already there exactly as they were', async () => {
    const env = makeSampleEnv();
    const page = makePage({ pageId: '5', title: 'Existing page', spaceId: '100' });
    env.confluence.addPage(page);
    env.jira.addIssue(makeIssue({ key: 'SMP-900', summary: 'Existing work item', labels: ['mine'] }));
    const pageBefore = JSON.stringify(env.confluence.pages.get('5'));
    const issueBefore = JSON.stringify(env.jira.issues.get('SMP-900'));

    await run(env);

    expect(JSON.stringify(env.confluence.pages.get('5'))).toBe(pageBefore);
    expect(JSON.stringify(env.jira.issues.get('SMP-900'))).toBe(issueBefore);
    expect(env.jira.links.get('SMP-900')).toBeUndefined();
  });
});
