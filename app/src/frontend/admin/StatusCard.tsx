// The index status: scan state and counts, heartbeat, last event, last reconcile, Jira connection, sample state.
// Admin page only (H3): nobody else sees counts or errors.
import React from 'react';
import { Button, Heading, Inline, LoadingButton, Lozenge, SectionMessage, Stack, Strong, Text } from '@forge/react';
import type { AdminStatus } from '../../contracts/types';
import { canRescan, formatTime, sampleLabel, scanLabel } from './format';

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <Inline space="space.200" alignBlock="center">
    <Strong>{label}</Strong>
    {children}
  </Inline>
);

interface Props {
  status: AdminStatus;
  nowMs: number;
  rescanning: boolean;
  rescanMessage: string | null;
  onRescan: () => void;
  onRefresh: () => void;
}

export const StatusCard = ({ status, nowMs, rescanning, rescanMessage, onRescan, onRefresh }: Props) => {
  const { scan } = status;
  const label = scanLabel(scan, nowMs);
  const sample = sampleLabel(status.sample);
  return (
    <Stack space="space.150">
      <Heading size="medium">Index status</Heading>
      <Row label="Index">
        <Lozenge appearance={label.appearance}>{label.text}</Lozenge>
      </Row>
      <Row label="Pages read">
        <Text>{String(scan.pagesSeen)}</Text>
      </Row>
      <Row label="Decisions found">
        <Text>{String(scan.decisions)}</Text>
      </Row>
      <Row label="Last heartbeat">
        <Text>{formatTime(scan.heartbeatAt)}</Text>
      </Row>
      {scan.finishedAt !== undefined ? (
        <Row label="Last scan finished">
          <Text>{formatTime(scan.finishedAt)}</Text>
        </Row>
      ) : null}
      <Row label="Last page event">
        <Text>{formatTime(status.lastEventAt)}</Text>
      </Row>
      <Row label="Last daily check">
        <Text>{formatTime(status.lastReconcileAt)}</Text>
      </Row>
      <Row label="Jira">
        <Lozenge appearance={status.jiraConnected === true ? 'success' : status.jiraConnected === false ? 'removed' : 'default'}>
          {status.jiraConnected === true ? 'Connected' : status.jiraConnected === false ? 'Not connected' : 'Unknown'}
        </Lozenge>
      </Row>
      <Row label="Sample data">
        <Lozenge appearance={sample.appearance}>{sample.text}</Lozenge>
      </Row>
      {scan.capped ? (
        <SectionMessage appearance="warning" title="Scan limit reached">
          <Text>Only the most recently changed pages were read (the limit is 5,000 pages). Older pages are picked up when they change.</Text>
        </SectionMessage>
      ) : null}
      {scan.lastError ? (
        <SectionMessage appearance="error" title="The last scan hit an error">
          <Text>Error code: {scan.lastError}. Rescan to try again; the details are in the app logs.</Text>
        </SectionMessage>
      ) : null}
      {rescanMessage ? (
        <SectionMessage appearance="information">
          <Text>{rescanMessage}</Text>
        </SectionMessage>
      ) : null}
      <Inline space="space.100">
        <LoadingButton appearance="primary" isLoading={rescanning} isDisabled={!canRescan(scan, nowMs)} onClick={onRescan}>
          Rescan now
        </LoadingButton>
        <Button onClick={onRefresh}>Refresh</Button>
      </Inline>
    </Stack>
  );
};
