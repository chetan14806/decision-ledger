// THROWAWAY SPIKE. Answers, on the real site:
//  S1/U2  Can a Jira module call Confluence (and a Confluence module call Jira), asApp and asUser?
//  U24    Is storage shared between the Confluence and Jira installs (and the Rovo action)?
//  S2/U3-5 Do the permission-gate variants work (authorize() and asUser ?id=), and does an
//          action's context carry the user's accountId and the Jira issue key?
//  S4/U8  Do page events arrive, and does the v2 page body come back as ADF with decision items?
import api, { route, authorize } from '@forge/api';
import { kvs } from '@forge/kvs';
import Resolver from '@forge/resolver';

// Run one REST call and record only the status (plus a short body when it failed).
async function tryCall(label, fn) {
  try {
    const res = await fn();
    const out = { label, status: res.status };
    if (res.status >= 400) {
      try { out.body = (await res.text()).slice(0, 300); } catch { /* ignore */ }
    }
    return out;
  } catch (e) {
    return { label, error: String((e && e.message) || e).slice(0, 300) };
  }
}

// Product event: record what arrived and whether the body is readable ADF with decisions.
export async function onPage(event) {
  const c = event.content || {};
  const rec = {
    eventType: event.eventType, id: c.id, type: c.type, subType: c.subType || null,
    status: c.status, version: c.version && c.version.number, at: new Date().toISOString(),
  };
  try {
    const res = await api.asApp().requestConfluence(
      route`/wiki/api/v2/pages/${c.id}?body-format=atlas_doc_format`);
    rec.bodyStatus = res.status;
    if (res.ok) {
      const page = await res.json();
      const value = page.body && page.body.atlas_doc_format && page.body.atlas_doc_format.value;
      rec.bodyBytes = value ? value.length : 0;
      rec.decisionItems = value ? (value.match(/"decisionItem"/g) || []).length : 0;
    }
  } catch (e) {
    rec.bodyError = String(e.message).slice(0, 200);
  }
  await kvs.set('s1:lastPageEvent', rec);
  console.log(JSON.stringify({ evt: 's1-page', ...rec }));
}

// Probe every cross-product path from wherever we are called.
async function probeAll(where, accountId, issueKey) {
  const out = { where, accountId: accountId ? 'present' : 'missing', at: new Date().toISOString(), results: [] };

  // Storage: read what the Confluence trigger wrote, and record a write from here.
  out.kvsLastPageEvent = await kvs.get('s1:lastPageEvent').catch((e) => ({ error: String(e.message) })) ?? null;
  await kvs.set(`s1:wrote-from:${where}`, out.at).catch(() => {});
  out.kvsWritesSeen = {};
  for (const w of ['confluence-page', 'jira-issue', 'action']) {
    out.kvsWritesSeen[w] = await kvs.get(`s1:wrote-from:${w}`).catch(() => null) ?? null;
  }

  const R = out.results;
  R.push(await tryCall('asApp Confluence v2 pages?limit=1',
    () => api.asApp().requestConfluence(route`/wiki/api/v2/pages?limit=1`)));
  // S4/U8: does the list endpoint return ADF bodies? Record how many of the pages carried one.
  try {
    const res = await api.asApp().requestConfluence(
      route`/wiki/api/v2/pages?limit=10&body-format=atlas_doc_format&sort=-modified-date`);
    const item = { label: 'asApp Confluence v2 pages?limit=10 with ADF bodies', status: res.status };
    if (res.ok) {
      const j = await res.json();
      const pages = j.results || [];
      item.pages = pages.length;
      item.pagesWithAdfBody = pages.filter((p) => p.body && p.body.atlas_doc_format && p.body.atlas_doc_format.value).length;
      item.subTypes = [...new Set(pages.map((p) => p.subtype || p.subType || 'none'))];
      item.hasNextCursor = Boolean(j._links && j._links.next);
    }
    R.push(item);
  } catch (e) {
    R.push({ label: 'list with bodies', error: String(e.message).slice(0, 200) });
  }
  R.push(await tryCall('asApp Jira project/search',
    () => api.asApp().requestJira(route`/rest/api/3/project/search?maxResults=1`)));
  if (accountId) {
    R.push(await tryCall('asUser Confluence v2 pages?limit=1',
      () => api.asUser().requestConfluence(route`/wiki/api/v2/pages?limit=1`)));
    R.push(await tryCall('asUser Jira project/search',
      () => api.asUser().requestJira(route`/rest/api/3/project/search?maxResults=1`)));
    // S2: spaces the viewer can see (for the register's space filter, H3).
    R.push(await tryCall('asUser Confluence v2 spaces?limit=5',
      () => api.asUser().requestConfluence(route`/wiki/api/v2/spaces?limit=5`)));
  }

  // U26/H2: can the app (and the viewer) read the open page, the private-space page and the
  // view-restricted page? Ids of the test pages created on 17 Dec.
  out.gates = {};
  for (const [name, id] of [['open', '4718593'], ['private-space', '4849665'], ['view-restricted', '4784139']]) {
    R.push(await tryCall(`asApp GET page ${name}`,
      () => api.asApp().requestConfluence(route`/wiki/api/v2/pages/${id}`)));
    if (accountId) {
      R.push(await tryCall(`asUser GET page ${name}`,
        () => api.asUser().requestConfluence(route`/wiki/api/v2/pages/${id}`)));
      // The three permission-gate variants, per page, for this viewer.
      const g = {};
      try { g.authorizeCanRead = await authorize().onConfluenceContent(id).canRead(); }
      catch (e) { g.authorizeCanRead = 'error: ' + String(e.message).slice(0, 120); }
      try {
        const r = await api.asUser().requestConfluence(route`/wiki/api/v2/pages?id=${id}`);
        g.asUserListById = r.ok ? ((await r.json()).results || []).length : 'status ' + r.status;
      } catch (e) { g.asUserListById = 'error: ' + String(e.message).slice(0, 120); }
      try {
        const r = await api.asApp().requestConfluence(route`/wiki/rest/api/content/${id}/permission/check`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ subject: { type: 'user', identifier: accountId }, operation: 'read' }),
        });
        g.asAppPermissionCheck = r.ok ? (await r.json()).hasPermission : 'status ' + r.status;
      } catch (e) { g.asAppPermissionCheck = 'error: ' + String(e.message).slice(0, 120); }
      out.gates[name] = g;
    }
  }

  // Permission-gate variants on the last page the trigger saw.
  const last = out.kvsLastPageEvent;
  if (accountId && last && last.id) {
    try {
      out.authorizeCanRead = await authorize().onConfluenceContent(last.id).canRead();
    } catch (e) {
      out.authorizeCanRead = 'error: ' + String(e.message).slice(0, 200);
    }
    R.push(await tryCall('asUser Confluence v2 pages?id=<last page>',
      () => api.asUser().requestConfluence(route`/wiki/api/v2/pages?id=${last.id}`)));
    // Third gate variant: asApp v1 permission check for this user (docs say checking another
    // user may need Confluence admin, so this may fail for the app user).
    R.push(await tryCall('asApp Confluence v1 permission/check for viewer',
      () => api.asApp().requestConfluence(route`/wiki/rest/api/content/${last.id}/permission/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ subject: { type: 'user', identifier: accountId }, operation: 'read' }),
      })));
  }
  if (accountId && issueKey) {
    // "Can the viewer see this issue?" variants.
    R.push(await tryCall('asUser Jira GET issue (fields=summary)',
      () => api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary`)));
    R.push(await tryCall('asApp Jira GET issue (fields=summary)',
      () => api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary`)));
  }

  // Log a short hash of the viewer id (not the id itself) so user A and user B runs can be told apart.
  let viewer = 'none';
  if (accountId) { let h = 0; for (const ch of accountId) h = (h * 31 + ch.charCodeAt(0)) | 0; viewer = (h >>> 0).toString(16); }
  console.log(JSON.stringify({ evt: 's1-probe', where, viewer, gates: out.gates, statuses: R.map((r) => [r.label, r.status ?? r.error]) }));
  return out;
}

const resolver = new Resolver();
resolver.define('probe', async ({ context }) => {
  const type = (context.extension && context.extension.type) || '';
  const where = type.startsWith('jira') ? 'jira-issue' : 'confluence-page';
  const issueKey = (context.extension && context.extension.issue && context.extension.issue.key) || null;
  const out = await probeAll(where, context.accountId, issueKey);
  out.extensionType = type;
  out.issueKeyFromContext = issueKey;
  return out;
});
export const resolverHandler = resolver.getDefinitions();

// Rovo action: same probe, plus what the action receives in payload and context.
export async function actionProbe(payload, context) {
  const jiraIssueKey = (payload && payload.context && payload.context.jira && payload.context.jira.issueKey) ?? null;
  // Only use the issue key if it looks like one (the docs' example shows a number here).
  const usableKey = typeof jiraIssueKey === 'string' && /^[A-Z][A-Z0-9_]{1,9}-\d+$/.test(jiraIssueKey) ? jiraIssueKey : null;
  // Actions: the platform puts the caller in context.principal (not context.accountId).
  const principalId = context && context.principal && context.principal.accountId;
  const payloadId = payload && payload.context && payload.context.accountId;
  const out = await probeAll('action', principalId, usableKey);
  out.principalKeys = Object.keys((context && context.principal) || {});
  out.principalMatchesPayloadAccountId = Boolean(principalId) && principalId === payloadId;
  out.userAccess = payload && payload.context ? payload.context.userAccess ?? null : null;
  out.payloadContextKeys = Object.keys((payload && payload.context) || {});
  out.jiraIssueKey = jiraIssueKey;
  out.contextKeys = Object.keys(context || {});
  return JSON.stringify(out).slice(0, 8000);
}
