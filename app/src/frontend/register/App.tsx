// Owner: WP7 (register). The Decision Register page. The entry file (src/frontend/register.tsx) is WP0's and mounts <App />.
// UI Kit components from @forge/react only. The viewer is never sent: the resolver reads it from the platform context.
// No totals anywhere: the header says what the list is, not how big it is (design f7, H3).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Box,
  Button,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  Textfield,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import type { RegisterPage, RegisterRow } from '../../contracts/services';
import {
  HEADER_TEXT,
  appendRows,
  browseHref,
  buildQuery,
  emptyCopy,
  errorMessage,
  formatDecided,
  noticeAppearance,
  quote,
  safeHttpsUrl,
  stateAppearance,
  suppressEmptyState,
} from './logic';
import type { Filters, RegisterTab } from './logic';
import type { Notice } from '../../contracts/types';

const TABS: RegisterTab[] = ['all', 'gaps'];
const INDEX_POLL_MS = 15_000;
const ALL_SPACES = { label: 'All spaces', value: '' };

const head = {
  cells: [
    { key: 'decision', content: 'Decision' },
    { key: 'state', content: 'State' },
    { key: 'page', content: 'Page' },
    { key: 'space', content: 'Space' },
    { key: 'date', content: 'Decided' },
    { key: 'work', content: 'Work items' },
  ],
};

const toTableRow = (r: RegisterRow) => ({
  key: r.id,
  cells: [
    { key: 'decision', content: <Text>{quote(r.text)}</Text> },
    { key: 'state', content: <Lozenge appearance={stateAppearance(r.state)}>{r.state}</Lozenge> },
    {
      key: 'page',
      content: safeHttpsUrl(r.pageUrl) ? (
        <Link href={r.pageUrl} openNewTab>
          {r.pageTitle}
        </Link>
      ) : (
        <Text>{r.pageTitle}</Text>
      ),
    },
    { key: 'space', content: <Text>{r.spaceKey ?? '-'}</Text> },
    { key: 'date', content: <Text>{formatDecided(r)}</Text> },
    {
      key: 'work',
      content:
        r.linkedKeys.length === 0 ? (
          <Text>-</Text>
        ) : (
          <Inline space="space.100" shouldWrap>
            {r.linkedKeys.map((k) => (
              <Link key={k} href={browseHref(k)}>
                {k}
              </Link>
            ))}
          </Inline>
        ),
    },
  ],
});

const Notices = ({ notices }: { notices: Notice[] }) => (
  <>
    {notices.map((n) => (
      <SectionMessage key={`${n.code}:${n.message}`} appearance={noticeAppearance(n)}>
        <Text>{n.message}</Text>
      </SectionMessage>
    ))}
  </>
);

export const App = () => {
  const [tab, setTab] = useState<RegisterTab>('all');
  const [spaceId, setSpaceId] = useState('');
  const [draft, setDraft] = useState('');
  const [text, setText] = useState(''); // the applied search text
  const [reloadKey, setReloadKey] = useState(0);

  const [rows, setRows] = useState<RegisterRow[]>([]);
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [spaces, setSpaces] = useState<RegisterPage['spaces']>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [indexing, setIndexing] = useState(false);

  const filters: Filters = { tab, spaceId, text };
  // Only the newest request may write state: a slow answer for an old filter must not overwrite a new one.
  const latest = useRef(0);

  const fetchPage = useCallback(async (f: Filters, from?: string): Promise<RegisterPage | string> => {
    try {
      const r = await invoke('listDecisions', buildQuery(f, from));
      const msg = errorMessage(r);
      return msg ?? (r as RegisterPage);
    } catch {
      return 'Could not load decisions. Please try again.';
    }
  }, []);

  // First page whenever a filter changes (or a reload is asked for).
  useEffect(() => {
    const id = ++latest.current;
    setLoading(true);
    setFailure(null);
    setRows([]);
    setCursor(undefined);
    void fetchPage({ tab, spaceId, text }).then((r) => {
      if (id !== latest.current) return;
      if (typeof r === 'string') setFailure(r);
      else {
        setRows(r.rows);
        setCursor(r.cursor);
        setNotices(r.notices);
        setSpaces(r.spaces);
      }
      setLoading(false);
    });
  }, [tab, spaceId, text, reloadKey, fetchPage]);

  const loadMore = () => {
    if (!cursor || loadingMore) return;
    const id = ++latest.current;
    setLoadingMore(true);
    void fetchPage(filters, cursor).then((r) => {
      if (id !== latest.current) return;
      if (typeof r === 'string') setFailure(r);
      else {
        setRows((prev) => appendRows(prev, r.rows));
        setCursor(r.cursor);
        setNotices(r.notices);
        if (r.spaces.length > 0) setSpaces(r.spaces);
      }
      setLoadingMore(false);
    });
  };

  // Indexing banner: one boolean from the resolver. When indexing ends, the list reloads once.
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let was = false;
    const tick = async () => {
      let now = false;
      try {
        const r = await invoke('getIndexState', {});
        now = !errorMessage(r) && (r as { indexing?: unknown }).indexing === true;
      } catch {
        now = false;
      }
      if (stopped) return;
      setIndexing(now);
      if (was && !now) setReloadKey((k) => k + 1);
      was = now;
      if (now) timer = setTimeout(() => void tick(), INDEX_POLL_MS);
    };
    void tick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  const spaceOptions = [ALL_SPACES, ...spaces.map((s) => ({ label: `${s.name} (${s.key})`, value: s.id }))];
  const selectedSpace = spaceOptions.find((o) => o.value === spaceId) ?? ALL_SPACES;
  const showEmpty = !loading && !failure && rows.length === 0 && !suppressEmptyState(filters, notices);
  const empty = emptyCopy(filters);

  const content = (
    <Stack space="space.200">
      <Inline space="space.200" alignBlock="end" shouldWrap>
        <Box>
          <Label labelFor="register-space">Space</Label>
          <Select
            inputId="register-space"
            options={spaceOptions}
            value={selectedSpace}
            onChange={(o: { value?: string } | null) => setSpaceId(o?.value ?? '')}
          />
        </Box>
        <Box>
          <Label labelFor="register-search">Search decisions</Label>
          <Textfield
            id="register-search"
            value={draft}
            placeholder="Words from the decision or page"
            onChange={(e) => setDraft(String(e.target.value ?? ''))}
          />
        </Box>
        <Button appearance="primary" onClick={() => setText(draft.trim())}>
          Search
        </Button>
        {text || draft ? (
          <Button
            onClick={() => {
              setDraft('');
              setText('');
            }}
          >
            Clear
          </Button>
        ) : null}
      </Inline>

      {failure ? (
        <SectionMessage appearance="error" title="Decisions unavailable">
          <Text>{failure}</Text>
          <Button onClick={() => setReloadKey((k) => k + 1)}>Try again</Button>
        </SectionMessage>
      ) : null}

      {loading ? <Spinner label="Loading decisions" /> : null}

      {!loading && !failure ? <Notices notices={notices} /> : null}

      {!loading && !failure && rows.length > 0 ? <DynamicTable head={head} rows={rows.map(toTableRow)} /> : null}

      {showEmpty ? <EmptyState header={empty.header} description={empty.description} /> : null}

      {!loading && cursor ? (
        <Box>
          <Button onClick={loadMore} isDisabled={loadingMore}>
            {loadingMore ? 'Loading...' : 'Load more'}
          </Button>
        </Box>
      ) : null}
    </Stack>
  );

  return (
    <Stack space="space.200">
      <Heading size="large">Decision Register</Heading>
      <Text>{HEADER_TEXT}</Text>
      {indexing ? (
        <SectionMessage appearance="information">
          <Text>Indexing is still running, so this list may be incomplete. It refreshes when indexing finishes.</Text>
        </SectionMessage>
      ) : null}
      <Tabs
        id="register-tabs"
        selected={TABS.indexOf(tab)}
        onChange={(i: number) => {
          setTab(TABS[i] ?? 'all');
        }}
      >
        <TabList>
          <Tab>All decisions</Tab>
          <Tab>Without linked work</Tab>
        </TabList>
        <TabPanel>{tab === 'all' ? content : null}</TabPanel>
        <TabPanel>{tab === 'gaps' ? content : null}</TabPanel>
      </Tabs>
    </Stack>
  );
};
