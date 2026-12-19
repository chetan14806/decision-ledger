// Fake JiraPort. `connected = false` models "Jira not connected to this installation".
import type { JiraPort } from '../../../src/contracts/ports';
import type { IssueSnapshot, RemoteLinkRef } from '../../../src/contracts/types';

export function makeIssue(over: Partial<IssueSnapshot> & { key: string }): IssueSnapshot {
  const [project = 'PROJ', num = '0'] = over.key.split('-');
  return {
    id: String(10000 + Number(num)),
    projectKey: project,
    summary: `Issue ${over.key}`,
    descriptionText: '',
    labels: [],
    components: [],
    created: 1_764_000_000,
    ...over,
  };
}

type CreatedIssue = { key: string; projectKey: string; summary: string; labels: string[]; parentKey?: string };

export class FakeJira implements JiraPort {
  connected = true;
  readonly issues = new Map<string, IssueSnapshot>();
  readonly links = new Map<string, RemoteLinkRef[]>();
  readonly projects: { key: string; name: string }[] = [];
  readonly types = new Map<string, { id: string; name: string; hierarchyLevel: number }[]>();
  /** Issue keys the "current user" cannot read (asUser getIssue returns null). */
  readonly hiddenFromUser = new Set<string>();
  readonly createdIssues: CreatedIssue[] = [];
  readonly createdLinks: { issueKey: string; url: string; title: string; globalId: string }[] = [];
  /** When set, the next createIssue rejects with this error (for field-error paths). */
  failCreateIssue: Error | null = null;
  failNext: Error | null = null;
  private nextNumber = 1;

  addProject(key: string, name = key): this {
    this.projects.push({ key, name });
    return this;
  }

  addIssue(i: IssueSnapshot): this {
    this.issues.set(i.key, i);
    return this;
  }

  private enter(): void {
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = null;
      throw e;
    }
  }

  async isConnected() {
    this.enter();
    return this.connected;
  }

  async getIssue(key: string, as: 'app' | 'user') {
    this.enter();
    if (!this.connected) return null;
    if (as === 'user' && this.hiddenFromUser.has(key)) return null;
    return this.issues.get(key) ?? null;
  }

  async remoteLinks(key: string) {
    this.enter();
    return this.connected ? [...(this.links.get(key) ?? [])] : [];
  }

  async projectKeys() {
    this.enter();
    return this.connected ? this.projects.map((p) => p.key) : [];
  }

  async listProjects() {
    this.enter();
    return this.connected ? this.projects.map((p) => ({ ...p })) : [];
  }

  async issueTypes(projectKey: string) {
    this.enter();
    const list = this.types.get(projectKey) ?? [
      { id: '1', name: 'Task', hierarchyLevel: 0 },
      { id: '2', name: 'Epic', hierarchyLevel: 1 },
    ];
    return list.map((t) => ({ ...t }));
  }

  async findByLabel(projectKey: string, label: string) {
    this.enter();
    return this.createdIssues
      .filter((i) => i.projectKey === projectKey && i.labels.includes(label))
      .map((i) => ({ key: i.key, summary: i.summary }));
  }

  async createIssue(i: {
    projectKey: string;
    issueTypeId: string;
    summary: string;
    descriptionAdf: object;
    labels: string[];
    parentKey?: string;
  }) {
    this.enter();
    if (this.failCreateIssue) {
      const e = this.failCreateIssue;
      this.failCreateIssue = null;
      throw e;
    }
    const key = `${i.projectKey}-${this.nextNumber++}`;
    const rec: CreatedIssue = { key, projectKey: i.projectKey, summary: i.summary, labels: [...i.labels] };
    const snap = makeIssue({ key, summary: i.summary, labels: [...i.labels] });
    if (i.parentKey) {
      rec.parentKey = i.parentKey;
      snap.parentKey = i.parentKey;
    }
    this.createdIssues.push(rec);
    this.issues.set(key, snap);
    return { key };
  }

  async createRemoteLink(issueKey: string, l: { url: string; title: string; globalId: string }) {
    this.enter();
    this.createdLinks.push({ issueKey, ...l });
    const list = this.links.get(issueKey) ?? [];
    list.push({ url: l.url, isConfluence: true });
    this.links.set(issueKey, list);
  }
}
