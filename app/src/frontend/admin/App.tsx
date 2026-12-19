// Admin page (Confluence settings): index status, Rescan, Jira banner and sample data.
// The entry file (src/frontend/admin.tsx) is WP0's and mounts <App />. UI Kit components from @forge/react only.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { List, ListItem, SectionMessage, Spinner, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';
import type { ResolverApi } from '../../contracts/resolverApi';
import type { AdminStatus, SampleState } from '../../contracts/types';
import { SamplePanel } from './SamplePanel';
import { StatusCard } from './StatusCard';
import { CONNECT_JIRA_STEPS, errorOf } from './format';

const POLL_RUNNING_MS = 10_000;
const POLL_CREATING_MS = 3_000;

export const App = () => {
  const [status, setStatus] = useState<AdminStatus | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [rescanning, setRescanning] = useState(false);
  const [rescanMessage, setRescanMessage] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // "Rescan started" is cleared once that scan finishes (running -> anything else), so a finished
  // index never sits under a stale banner (seen live, 19 Dec). Confluence already shows the page
  // title, so this page has no heading of its own.
  const lastScanState = useRef<string | undefined>(undefined);
  useEffect(() => {
    const state = status?.scan.state;
    if (lastScanState.current === 'running' && state !== 'running') setRescanMessage(null);
    lastScanState.current = state;
  }, [status?.scan.state]);

  const refresh = useCallback(async () => {
    try {
      const r = await invoke('getAdminStatus', {});
      const e = errorOf(r);
      if (e) setFailure(e.message);
      else {
        setStatus(r as AdminStatus);
        setFailure(null);
      }
    } catch {
      setFailure('Could not load the status. Please reload the page.');
    }
    setNowMs(Date.now());
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // While a scan runs or sample data is being created, look again every few seconds.
  const polling = creating || status?.scan.state === 'running';
  useEffect(() => {
    if (!polling) return undefined;
    const id = setInterval(() => void refresh(), creating ? POLL_CREATING_MS : POLL_RUNNING_MS);
    return () => clearInterval(id);
  }, [polling, creating, refresh]);

  const rescan = useCallback(async () => {
    setRescanning(true);
    setRescanMessage(null);
    try {
      const r = await invoke('rescan', {});
      const e = errorOf(r);
      const ok = r as ResolverApi['rescan']['result'];
      setRescanMessage(
        e
          ? e.message
          : ok.started
            ? 'Rescan started. The status below updates on its own.'
            : 'A scan is already running, so nothing was started.',
      );
    } catch {
      setRescanMessage('Could not start the rescan. Please try again.');
    }
    setRescanning(false);
    await refresh();
  }, [refresh]);

  const createSample = useCallback(
    async (spaceId: string, projectKey: string) => {
      setCreating(true);
      setCreateError(null);
      try {
        const r = await invoke('createSampleData', { spaceId, projectKey });
        const e = errorOf(r);
        if (e) setCreateError(e.message);
        else setStatus((s) => (s ? { ...s, sample: r as SampleState } : s));
      } catch {
        // The call can outlive the page's patience; the saved state shows how far it got.
        setCreateError('The request did not finish. Press Create sample data again to continue where it stopped.');
      }
      setCreating(false);
      await refresh();
    },
    [refresh],
  );

  if (failure && !status) {
    return (
      <Stack space="space.200">
        <SectionMessage appearance="error" title="Status unavailable">
          <Text>{failure}</Text>
        </SectionMessage>
      </Stack>
    );
  }
  if (!status) return <Spinner />;

  // While creating, show the progress the server has saved so far (polled), not the stale result.
  const sample: SampleState = status.sample;

  return (
    <Stack space="space.300">
      {failure ? (
        <SectionMessage appearance="warning">
          <Text>{failure}</Text>
        </SectionMessage>
      ) : null}
      {status.jiraConnected === false ? (
        <SectionMessage appearance="error" title="Jira is not connected">
          <Text>
            Decisions cannot be matched to work items until Jira is connected. Confluence pages are still indexed and the Decision
            Register works.
          </Text>
          <List type="ordered">
            {CONNECT_JIRA_STEPS.map((s) => (
              <ListItem key={s}>{s}</ListItem>
            ))}
          </List>
        </SectionMessage>
      ) : null}
      <StatusCard
        status={status}
        nowMs={nowMs}
        rescanning={rescanning}
        rescanMessage={rescanMessage}
        onRescan={() => void rescan()}
        onRefresh={() => void refresh()}
      />
      {status.jiraConnected === false ? null : (
        <SamplePanel sample={sample} creating={creating} onCreate={(s, p) => void createSample(s, p)} />
      )}
      {createError ? (
        <SectionMessage appearance="error" title="Sample data">
          <Text>{createError}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
  );
};
