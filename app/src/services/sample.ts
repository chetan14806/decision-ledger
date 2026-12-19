// Sample data (design f10): 4 Jira work items, a parent page with 3 child pages, one remote link, and the
// pages indexed on the spot, so a new site has something to look at in minutes.
//
// Rules this file follows:
//  - Create only. Nothing is ever updated or deleted (the ports have no such calls, and none is used).
//  - Running again after `done`: the same space and project does nothing, unless some earlier item was deleted
//    (then the missing ones are created again and the rest is kept). A different space or project starts a new set.
//  - Every step records its result in `sample:state` as soon as it happens and first looks for its own earlier
//    output, so a second run (or a run after a crash) continues instead of duplicating.
//  - No locks. A run marked `running` whose `updatedAt` is older than `sampleStaleMin` is treated as abandoned.
//  - A resolver call is killed after about 25 s, and one step can take 8 s or more (a slow Confluence call). So the
//    run stops itself between steps once `budgetMs` (12 s) has passed, with status `partial`; pressing the button
//    again carries on where it stopped.
import { AppError, isAppError } from '../contracts/errors';
import type { Clock, ConfluencePort, JiraPort, Store } from '../contracts/ports';
import type { IndexerService } from '../contracts/services';
import type { SampleState } from '../contracts/types';
import { LIMITS } from '../config/limits';
import {
  buildSampleContent,
  ISSUE_ORDER,
  ISSUE_SUMMARIES,
  issueDescriptionAdf,
  PAGE_ORDER,
  PAGE_TITLES,
  PARENT_TITLE,
  SAMPLE_LABEL,
  type PageSlot,
  type SampleKeys,
} from '../sample/content';
import { noopLog, type LogFn } from './indexer';

export const SAMPLE_STATE_KEY = 'sample:state';
export const DEFAULT_BUDGET_MS = 12_000;

/** What is stored: the public state plus what a resumed run needs to know (not shown to the browser). */
interface StoredSample extends SampleState {
  projectKey?: string;
  /** Story A is a child of the epic. False when the project has no epic type (the no-epic fallback). */
  epicParent?: boolean;
  urls?: Partial<Record<'parent' | PageSlot, string>>;
}

export interface SampleDeps {
  store: Pick<Store, 'kv'>;
  confluence: Pick<ConfluencePort, 'listSpacesForAdmin' | 'createPage' | 'findChildPageByTitle' | 'getPage' | 'liveVersions'>;
  jira: Pick<
    JiraPort,
    'isConnected' | 'listProjects' | 'issueTypes' | 'findByLabel' | 'getIssue' | 'createIssue' | 'remoteLinks' | 'createRemoteLink'
  >;
  indexer: Pick<IndexerService, 'indexPage'>;
  clock: Clock;
  /** Work time after which the run pauses itself before the next step. */
  budgetMs?: number;
  log?: LogFn;
}

/** A stop that is not a failure: the run saved its progress and can be continued. */
class SoftStop extends Error {}

const ISSUE_LABELS = { epic: 'Epic', a: 'Story A', b: 'Story B', c: 'Story C' } as const;
const PAGE_LABELS = { parent: 'Parent page', arch: 'Architecture page', notes: 'Meeting notes page', security: 'Security page' } as const;

const emptyState = (): StoredSample => ({ status: 'none', issues: {}, pages: {}, remoteLinkDone: false, links: [] });

/** Jira rejected some fields: WP3's JiraFieldError carries their names (admin only, H6). */
function fieldNames(e: unknown): string[] | undefined {
  if (!isAppError(e)) return undefined;
  const fields = (e as { fields?: unknown }).fields;
  return Array.isArray(fields) && fields.every((f) => typeof f === 'string') ? (fields as string[]) : undefined;
}

function originOf(urls: (string | undefined)[]): string {
  for (const u of urls) {
    if (!u) continue;
    try {
      return new URL(u).origin;
    } catch {
      // relative or malformed: try the next one
    }
  }
  return '';
}

/** The state the browser sees: links are built from what exists so far. */
export function publicState(st: StoredSample): SampleState {
  const urls = st.urls ?? {};
  const origin = originOf([urls.arch, urls.parent, urls.notes, urls.security]);
  const links: SampleState['links'] = [];
  for (const slot of ISSUE_ORDER) {
    const key = st.issues[slot];
    if (key) links.push({ label: `${ISSUE_LABELS[slot]} ${key}: ${ISSUE_SUMMARIES[slot]}`, url: `${origin}/browse/${key}` });
  }
  if (st.parentPageId && urls.parent) links.push({ label: PAGE_LABELS.parent, url: urls.parent });
  for (const slot of PAGE_ORDER) {
    const url = urls[slot];
    if (st.pages[slot] && url) links.push({ label: PAGE_LABELS[slot], url });
  }
  const out: SampleState = {
    status: st.status,
    issues: { ...st.issues },
    pages: { ...st.pages },
    remoteLinkDone: st.remoteLinkDone,
    links,
  };
  if (st.spaceId) out.spaceId = st.spaceId;
  if (st.parentPageId) out.parentPageId = st.parentPageId;
  if (st.message) out.message = st.message;
  if (st.fieldErrors && st.fieldErrors.length > 0) out.fieldErrors = [...st.fieldErrors];
  if (st.updatedAt !== undefined) out.updatedAt = st.updatedAt;
  return out;
}

export class SampleService {
  private readonly log: LogFn;
  private readonly budgetMs: number;

  constructor(private readonly deps: SampleDeps) {
    this.log = deps.log ?? noopLog;
    this.budgetMs = deps.budgetMs ?? DEFAULT_BUDGET_MS;
  }

  /** The stored state, for the admin status. A broken record counts as "none". */
  async state(): Promise<SampleState> {
    return publicState(await this.load());
  }

  /** Spaces and projects the admin can pick. Jira is needed for the work items, so no Jira means an error. */
  async targets(): Promise<{ spaces: { id: string; key: string; name: string }[]; projects: { key: string; name: string }[] }> {
    const { confluence, jira } = this.deps;
    if (!(await jira.isConnected())) throw notConnected();
    const [spaces, projects] = await Promise.all([confluence.listSpacesForAdmin(), jira.listProjects()]);
    const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);
    return { spaces: [...spaces].sort(byName).slice(0, 500), projects: [...projects].sort(byName).slice(0, 500) };
  }

  async create(input: { spaceId: string; projectKey: string }): Promise<SampleState> {
    const { jira, confluence, clock } = this.deps;
    const t0 = clock.nowMs();
    let prev = await this.load();

    if (prev.status === 'done') {
      if (prev.spaceId === input.spaceId && prev.projectKey === input.projectKey) {
        const healed = await this.dropDeleted(prev);
        if (!healed) return publicState(prev); // same target and everything still there: nothing to do
        prev = healed;
      } else {
        prev = emptyState(); // the admin picked somewhere else: a new set, the old one is left alone
      }
    }
    if (prev.status === 'running' && t0 - (prev.updatedAt ?? 0) < LIMITS.sampleStaleMin * 60_000) {
      return { ...publicState(prev), message: 'Sample data is already being created. Check again in a minute.' };
    }
    if (!(await jira.isConnected())) throw notConnected();

    // A run that already created something keeps its targets: the items exist there.
    const keepSpace = prev.parentPageId !== undefined && prev.spaceId !== undefined;
    const spaceId = keepSpace ? (prev.spaceId as string) : input.spaceId;
    const projectKey = prev.projectKey ?? input.projectKey;
    if (!keepSpace && !(await confluence.listSpacesForAdmin()).some((s) => s.id === spaceId)) {
      throw new AppError('BAD_INPUT', 'Pick a space from the list.');
    }
    if (prev.projectKey === undefined && !(await jira.listProjects()).some((p) => p.key === projectKey)) {
      throw new AppError('BAD_INPUT', 'Pick a Jira project from the list.');
    }

    const st: StoredSample = { ...prev, status: 'running', spaceId, projectKey };
    delete st.message;
    delete st.fieldErrors;
    await this.save(st);

    try {
      const keys = await this.ensureIssues(st, t0);
      await this.ensurePages(st, keys, t0);
      await this.ensureRemoteLink(st, t0);
      await this.indexPages(st, t0);
      st.status = 'done';
      st.message = st.epicParent === false
        ? 'Sample data created. This project has no epic type, so the epic is a task and Story A names itself in its decision.'
        : 'Sample data created.';
      await this.save(st);
      this.log('sample_done', { issues: ISSUE_ORDER.length, pages: PAGE_ORDER.length + 1 });
    } catch (e) {
      await this.fail(st, e);
    }
    return publicState(st);
  }

  /**
   * After `done`: checks that what was created still exists. Returns the state with the missing parts forgotten
   * (so the steps create them again), or undefined when nothing is missing. Survivors are kept.
   */
  private async dropDeleted(prev: StoredSample): Promise<StoredSample | undefined> {
    const { jira, confluence } = this.deps;
    const st: StoredSample = { ...prev, issues: { ...prev.issues }, pages: { ...prev.pages }, urls: { ...prev.urls } };
    let missing = false;

    for (const slot of ISSUE_ORDER) {
      const key = st.issues[slot];
      if (key && !(await jira.getIssue(key, 'app'))) {
        delete st.issues[slot];
        missing = true;
        if (slot === 'a') st.remoteLinkDone = false;
      }
    }

    const ids = [st.parentPageId, ...PAGE_ORDER.map((slot) => st.pages[slot])].filter((id): id is string => id !== undefined);
    const live = ids.length > 0 ? await confluence.liveVersions(ids) : new Map<string, number>();
    if (st.parentPageId && !live.has(st.parentPageId)) {
      // The parent is gone, so its children are not where they should be either.
      delete st.parentPageId;
      st.pages = {};
      st.urls = {};
      st.remoteLinkDone = false;
      missing = true;
    } else {
      for (const slot of PAGE_ORDER) {
        const id = st.pages[slot];
        if (id && !live.has(id)) {
          delete st.pages[slot];
          delete st.urls?.[slot];
          missing = true;
          if (slot === 'arch') st.remoteLinkDone = false;
        }
      }
    }
    return missing ? st : undefined;
  }

  // ---- steps ---------------------------------------------------------------------------------

  /** Step 1: epic, A (child of the epic if possible), B, C. Existing ones (by label and summary) are adopted. */
  private async ensureIssues(st: StoredSample, t0: number): Promise<SampleKeys> {
    const { jira } = this.deps;
    const projectKey = st.projectKey as string;
    if (!ISSUE_ORDER.every((s) => st.issues[s])) {
      const types = await this.pickTypes(projectKey);
      const existing = await jira.findByLabel(projectKey, SAMPLE_LABEL);
      for (const slot of ISSUE_ORDER) {
        if (st.issues[slot]) continue;
        this.tick(t0);
        const summary = ISSUE_SUMMARIES[slot];
        const found = existing.find((i) => i.summary === summary);
        if (found) {
          st.issues[slot] = found.key;
          if (slot === 'a') st.epicParent = (await jira.getIssue(found.key, 'app'))?.parentKey === st.issues.epic;
          await this.save(st);
          continue;
        }
        const base = { projectKey, summary, descriptionAdf: issueDescriptionAdf(slot), labels: [SAMPLE_LABEL] };
        let created: { key: string };
        if (slot === 'epic') {
          created = await jira.createIssue({ ...base, issueTypeId: (types.epic ?? types.epicFallback).id });
        } else if (slot === 'a') {
          const parentKey = types.epic ? st.issues.epic : undefined;
          try {
            created = await jira.createIssue({ ...base, issueTypeId: types.work.id, ...(parentKey ? { parentKey } : {}) });
            st.epicParent = parentKey !== undefined;
          } catch (e) {
            // Some projects refuse `parent` on a story: the no-epic fallback applies there too.
            if (!parentKey || !fieldNames(e)?.includes('parent')) throw e;
            created = await jira.createIssue({ ...base, issueTypeId: types.work.id });
            st.epicParent = false;
          }
        } else {
          created = await jira.createIssue({ ...base, issueTypeId: types.work.id });
        }
        st.issues[slot] = created.key;
        await this.save(st);
      }
    }
    return st.issues as SampleKeys;
  }

  /** Epic = hierarchy level 1 if the project has one; stories and tasks = level 0 (createmeta, f10). */
  private async pickTypes(projectKey: string) {
    const all = await this.deps.jira.issueTypes(projectKey);
    const epic = all.find((t) => t.hierarchyLevel === 1 && /epic/i.test(t.name)) ?? all.find((t) => t.hierarchyLevel === 1);
    const level0 = all.filter((t) => t.hierarchyLevel === 0);
    const work = level0.find((t) => /^story$/i.test(t.name)) ?? level0.find((t) => /^task$/i.test(t.name)) ?? level0[0];
    if (!work) {
      throw new AppError('BAD_INPUT', 'This project has no standard work item type such as Story or Task. Pick another project.');
    }
    // With no epic type the epic becomes a plain task and Story A gets no parent.
    return { epic, work, epicFallback: level0.find((t) => /^task$/i.test(t.name)) ?? work };
  }

  /** Step 2: the parent page, then the three child pages, with the real keys in their text. */
  private async ensurePages(st: StoredSample, keys: SampleKeys, t0: number): Promise<void> {
    const { confluence, clock } = this.deps;
    const spaceId = st.spaceId as string;
    const content = buildSampleContent(keys, { nowMs: clock.nowMs(), epicParent: st.epicParent === true });
    const urls = (st.urls ??= {});

    if (!st.parentPageId) {
      this.tick(t0);
      const p = await confluence.createPage({ spaceId, title: PARENT_TITLE, adf: content.parent });
      st.parentPageId = p.id;
      urls.parent = p.webUrl;
      await this.save(st);
    }
    for (const slot of PAGE_ORDER) {
      if (st.pages[slot]) continue;
      this.tick(t0);
      const title = PAGE_TITLES[slot];
      const found = await confluence.findChildPageByTitle(st.parentPageId, title);
      const p = found ?? (await confluence.createPage({ spaceId, parentId: st.parentPageId, title, adf: content[slot] }));
      st.pages[slot] = p.id;
      urls[slot] = p.webUrl;
      await this.save(st);
    }
  }

  /** Step 3: Story A links the architecture page. Jira ignores relative URLs, so the URL must be absolute. */
  private async ensureRemoteLink(st: StoredSample, t0: number): Promise<void> {
    if (st.remoteLinkDone) return;
    const { jira, confluence } = this.deps;
    const a = st.issues.a as string;
    const archId = st.pages.arch as string;
    this.tick(t0);
    const links = await jira.remoteLinks(a);
    if (!links.some((l) => l.pageId === archId)) {
      let url = st.urls?.arch ?? '';
      if (!/^https:\/\//.test(url)) url = (await confluence.getPage(archId, false))?.webUrl ?? '';
      if (!/^https:\/\//.test(url)) throw new AppError('UPSTREAM_ERROR', 'Could not work out the link to the architecture page.');
      await jira.createRemoteLink(a, { url, title: PAGE_TITLES.arch, globalId: `decision-ledger-sample:${archId}` });
    }
    st.remoteLinkDone = true;
    await this.save(st);
  }

  /** Step 4: index the three pages now, so the panel works without waiting for the page events. */
  private async indexPages(st: StoredSample, t0: number): Promise<void> {
    const { confluence, indexer } = this.deps;
    let unreadable = 0;
    for (const slot of PAGE_ORDER) {
      this.tick(t0);
      const page = await confluence.getPage(st.pages[slot] as string, true);
      if (!page) {
        unreadable++;
        continue;
      }
      await indexer.indexPage(page, 'sample');
    }
    if (unreadable > 0) {
      throw new SoftStop(
        'The pages were created, but Decision Ledger cannot read this space, so their decisions are not indexed yet. ' +
          'Give the app access to the space (or pick another space), then press Create sample data again.',
      );
    }
  }

  // ---- helpers -------------------------------------------------------------------------------

  /** Out of time: stop between steps so the saved state is consistent. */
  private tick(t0: number): void {
    if (this.deps.clock.nowMs() - t0 > this.budgetMs) {
      throw new SoftStop('This is taking longer than expected. Press Create sample data again to continue where it stopped.');
    }
  }

  private async fail(st: StoredSample, e: unknown): Promise<void> {
    const progress = Object.keys(st.issues).length > 0 || st.parentPageId !== undefined;
    if (e instanceof SoftStop) {
      st.status = 'partial';
      st.message = e.message;
    } else {
      const fields = fieldNames(e);
      st.status = progress ? 'partial' : 'error';
      if (fields) {
        st.message = 'Jira rejected some fields of the sample work items. Make them optional for this project or pick another project, then try again.';
        st.fieldErrors = fields.length > 0 ? fields : ['unknown'];
      } else if (isAppError(e)) {
        st.message = e.message;
      } else {
        st.message = 'Something went wrong. Press Create sample data to try again; finished steps are kept.';
      }
    }
    this.log('sample_stopped', { status: st.status, code: isAppError(e) ? e.code : e instanceof SoftStop ? 'SOFT_STOP' : 'INTERNAL' });
    await this.save(st);
  }

  private async load(): Promise<StoredSample> {
    const raw = await this.deps.store.kv.get<StoredSample>(SAMPLE_STATE_KEY);
    if (!raw || typeof raw !== 'object' || typeof raw.status !== 'string') return emptyState();
    return { ...emptyState(), ...raw, issues: { ...raw.issues }, pages: { ...raw.pages } };
  }

  private async save(st: StoredSample): Promise<void> {
    st.updatedAt = this.deps.clock.nowMs();
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(st)) if (v !== undefined) clean[k] = v;
    clean.links = publicState(st).links; // kept in the record so a plain read of `sample:state` shows them too
    await this.deps.store.kv.set(SAMPLE_STATE_KEY, clean);
  }
}

function notConnected(): AppError {
  return new AppError('JIRA_NOT_CONNECTED', 'Jira is not connected to Decision Ledger yet. Connect Jira first, then create the sample data.');
}
