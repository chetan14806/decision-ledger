// Renders the Decision Register page with UI Kit stand-ins (host elements named after the component)
// and a fake resolver bridge, so the behaviour of the page is tested without Forge.
import React from 'react';
import { act, create } from 'react-test-renderer';
import type { ReactTestInstance, ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RegisterPage, RegisterRow } from '../../src/contracts/services';

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock('@forge/bridge', () => ({ invoke: invokeMock }));
vi.mock('@forge/react', async () => {
  const R = await import('react');
  const host = (name: string) => (props: Record<string, unknown>) => R.createElement(name, props, props.children as never);
  const names = [
    'Box', 'Button', 'EmptyState', 'Heading', 'Inline', 'Label', 'Link', 'Lozenge', 'SectionMessage', 'Select',
    'Spinner', 'Stack', 'Tab', 'TabList', 'TabPanel', 'Tabs', 'Text', 'Textfield',
  ];
  const out: Record<string, unknown> = Object.fromEntries(names.map((n) => [n, host(n)]));
  // The table renders its cell contents so the test can see the links inside.
  out.DynamicTable = (props: { rows: { key: string; cells: { key: string; content: unknown }[] }[] }) =>
    R.createElement('DynamicTable', null, props.rows.map((r) => R.createElement('Row', { key: r.key }, r.cells.map((c) => R.createElement('Cell', { key: c.key }, c.content as never)))));
  return out;
});

import { App } from '../../src/frontend/register/App';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row = (id: string, over: Partial<RegisterRow> = {}): RegisterRow => ({
  id, text: `Decision text ${id}`, state: 'DECIDED', pageId: '1', pageTitle: `Page ${id}`,
  pageUrl: `https://example.atlassian.net/wiki/spaces/ENG/pages/${id}`, spaceKey: 'ENG',
  decidedAt: 1_764_547_200, dateSource: 'inline-date', linkedKeys: [], ...over,
});
const page = (over: Partial<RegisterPage> = {}): RegisterPage => ({
  rows: [], notices: [], spaces: [{ id: '100', key: 'ENG', name: 'Engineering' }], ...over,
});

let tree: ReactTestRenderer;
const root = (): ReactTestInstance => tree.root;
const text = () => JSON.stringify(tree.toJSON());
const byType = (t: string) => root().findAllByType(t as never);
const buttons = (label: string) => byType('Button').filter((b) => JSON.stringify(b.children).includes(label));

/** Answers the resolver calls by name; `list` receives the payload of each listDecisions call. */
function wire(list: (payload: Record<string, unknown>) => unknown, state: unknown = { indexing: false }) {
  invokeMock.mockImplementation(async (fn: string, payload: Record<string, unknown>) => {
    if (fn === 'getIndexState') return state;
    if (fn === 'listDecisions') return list(payload);
    throw new Error(`unexpected ${fn}`);
  });
}
const listCalls = () => invokeMock.mock.calls.filter((c) => c[0] === 'listDecisions').map((c) => c[1] as Record<string, unknown>);

async function mount() {
  await act(async () => {
    tree = create(React.createElement(App));
  });
}

beforeEach(() => {
  invokeMock.mockReset();
});
afterEach(() => {
  act(() => tree?.unmount());
  vi.useRealTimers();
});

describe('Decision Register page', () => {
  it('shows the header, the first page and links; asks for 25 rows on the all tab', async () => {
    wire(() => page({ rows: [row('1', { linkedKeys: ['MC-5', 'MC-6'] }), row('2')] }));
    await mount();
    expect(text()).toContain('Showing decisions you can see');
    expect(text()).toContain('Decision text 1');
    expect(listCalls()).toEqual([{ tab: 'all', pageSize: 25 }]);
    const hrefs = byType('Link').map((l) => l.props.href);
    expect(hrefs).toContain('https://example.atlassian.net/wiki/spaces/ENG/pages/1');
    expect(hrefs).toContain('/browse/MC-5');
    expect(hrefs).toContain('/browse/MC-6');
    expect(byType('Link').find((l) => l.props.href === '/browse/MC-5')?.props.openNewTab).toBeUndefined();
  });

  it('never prints a total or a count', async () => {
    wire(() => page({ rows: [row('1'), row('2'), row('3')] }));
    await mount();
    expect(text()).not.toMatch(/total|\bof \d+|\d+ (decisions|results|rows)|results/i);
  });

  it('does not make a link out of a page URL that is not https', async () => {
    wire(() => page({ rows: [row('1', { pageUrl: 'javascript:alert(1)' })] }));
    await mount();
    expect(byType('Link').map((l) => l.props.href)).not.toContain('javascript:alert(1)');
    expect(text()).toContain('Page 1');
  });

  it('shows the empty state with how to record a decision', async () => {
    wire(() => page());
    await mount();
    expect(byType('EmptyState')[0]?.props.header).toBe('No decisions to show yet');
    expect(String(byType('EmptyState')[0]?.props.description)).toContain('Create sample data');
  });

  it('shows the error and retries on "Try again"', async () => {
    let n = 0;
    wire(() => (n++ === 0 ? { error: { code: 'UPSTREAM_ERROR', message: 'Could not read the decision index. Please try again.', retryable: true } } : page({ rows: [row('1')] })));
    await mount();
    expect(text()).toContain('Could not read the decision index');
    expect(byType('EmptyState')).toHaveLength(0);
    await act(async () => { buttons('Try again')[0]?.props.onClick(); });
    expect(text()).toContain('Decision text 1');
    expect(text()).not.toContain('Could not read');
  });

  it('a rejected call becomes a plain message', async () => {
    wire(() => { throw new Error('network 500 secret-token'); });
    await mount();
    expect(text()).toContain('Could not load decisions. Please try again.');
    expect(text()).not.toContain('secret-token');
  });

  it('keeps the empty state away when access could not be verified, and shows the notice', async () => {
    wire(() => page({ notices: [{ code: 'PERMISSION_UNVERIFIED', message: 'We could not verify your access to the Confluence pages, so some decisions are not shown.' }] }));
    await mount();
    expect(byType('EmptyState')).toHaveLength(0);
    expect(text()).toContain('could not verify your access');
  });

  it('"Load more" appends the next page with the cursor and hides when done', async () => {
    wire((p) => (p.cursor ? page({ rows: [row('3'), row('2')] }) : page({ rows: [row('1'), row('2')], cursor: 'c1' })));
    await mount();
    expect(buttons('Load more')).toHaveLength(1);
    await act(async () => { buttons('Load more')[0]?.props.onClick(); });
    expect(listCalls()[1]).toEqual({ tab: 'all', pageSize: 25, cursor: 'c1' });
    expect(byType('Row')).toHaveLength(3); // the repeated row is shown once
    expect(buttons('Load more')).toHaveLength(0);
  });

  it('switching to "Without linked work" asks for the gaps tab and shows the Jira notice instead of an empty state', async () => {
    wire((p) =>
      p.tab === 'gaps'
        ? page({ notices: [{ code: 'JIRA_NOT_CONNECTED', message: 'Connect Jira to check work-item links.' }] })
        : page({ rows: [row('1')] }),
    );
    await mount();
    await act(async () => { byType('Tabs')[0]?.props.onChange(1); });
    expect(listCalls().at(-1)).toEqual({ tab: 'gaps', pageSize: 25 });
    expect(text()).toContain('Connect Jira to check work-item links.');
    expect(byType('EmptyState')).toHaveLength(0);
    await act(async () => { byType('Tabs')[0]?.props.onChange(0); });
    expect(listCalls().at(-1)).toEqual({ tab: 'all', pageSize: 25 });
  });

  it('applies the space filter and the search text, and clears them', async () => {
    wire(() => page({ rows: [row('1')] }));
    await mount();
    const select = byType('Select')[0] as ReactTestInstance;
    expect(select.props.options.map((o: { label: string }) => o.label)).toEqual(['All spaces', 'Engineering (ENG)']);
    await act(async () => { select.props.onChange({ label: 'Engineering (ENG)', value: '100' }); });
    expect(listCalls().at(-1)).toEqual({ tab: 'all', pageSize: 25, spaceId: '100' });

    await act(async () => { byType('Textfield')[0]?.props.onChange({ target: { value: ' cache ' } }); });
    expect(listCalls()).toHaveLength(2); // typing alone does not search
    await act(async () => { buttons('Search')[0]?.props.onClick(); });
    expect(listCalls().at(-1)).toEqual({ tab: 'all', pageSize: 25, spaceId: '100', text: 'cache' });

    await act(async () => { buttons('Clear')[0]?.props.onClick(); });
    expect(listCalls().at(-1)).toEqual({ tab: 'all', pageSize: 25, spaceId: '100' });
    await act(async () => { byType('Select')[0]?.props.onChange(null); });
    expect(listCalls().at(-1)).toEqual({ tab: 'all', pageSize: 25 });
  });

  it('the empty state for a search says nothing matched', async () => {
    wire((p) => (p.text ? page() : page({ rows: [row('1')] })));
    await mount();
    await act(async () => { byType('Textfield')[0]?.props.onChange({ target: { value: 'zzz' } }); });
    await act(async () => { buttons('Search')[0]?.props.onClick(); });
    expect(byType('EmptyState')[0]?.props.header).toBe('No decisions match your search');
  });

  it('ignores a slow answer for a filter that has been replaced', async () => {
    let releaseFirst: (p: RegisterPage) => void = () => {};
    let n = 0;
    wire(() => (n++ === 0 ? new Promise<RegisterPage>((res) => { releaseFirst = res; }) : page({ rows: [row('fresh')] })));
    await mount(); // first call is pending
    await act(async () => { byType('Tabs')[0]?.props.onChange(1); });
    await act(async () => { releaseFirst(page({ rows: [row('stale')] })); });
    expect(text()).toContain('Decision text fresh');
    expect(text()).not.toContain('Decision text stale');
  });

  it('shows an indexing banner from getIndexState, polls, and reloads once when indexing ends', async () => {
    vi.useFakeTimers();
    let indexing = true;
    invokeMock.mockImplementation(async (fn: string) => (fn === 'getIndexState' ? { indexing } : page({ rows: [row('1')] })));
    await mount();
    expect(text()).toContain('Indexing is still running');
    expect(listCalls()).toHaveLength(1);
    indexing = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(text()).not.toContain('Indexing is still running');
    expect(listCalls()).toHaveLength(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(listCalls()).toHaveLength(2); // polling stopped
  });

  it('a failing index check shows no banner and no error', async () => {
    invokeMock.mockImplementation(async (fn: string) => {
      if (fn === 'getIndexState') throw new Error('boom');
      return page({ rows: [row('1')] });
    });
    await mount();
    expect(text()).not.toContain('Indexing');
    expect(text()).toContain('Decision text 1');
  });

  it('uses only the two register resolver calls and never sends an identity', async () => {
    wire(() => page({ rows: [row('1')] }));
    await mount();
    expect(new Set(invokeMock.mock.calls.map((c) => c[0]))).toEqual(new Set(['listDecisions', 'getIndexState']));
    expect(JSON.stringify(invokeMock.mock.calls)).not.toMatch(/accountId/);
  });
});
