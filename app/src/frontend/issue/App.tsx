// Owner: WP6 (polished from WP5's skeleton). Jira issue panel: loads the decisions for the current work item
// and renders them with the shared view. The issue key is never sent: the resolver reads it from context.
// The entry file src/frontend/issue.tsx (WP0) mounts <App />.
import React, { useCallback, useEffect, useState } from 'react';
import { Button, SectionMessage, Spinner, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';
import type { IssueDecisionsResult } from '../../contracts/services';
import { IssueDecisionsView } from '../shared/IssueDecisionsView';
import { LOAD_FAILED_MESSAGE, parseIssueResult } from '../shared/format';

type State = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; result: IssueDecisionsResult };

export { IssueDecisionsView };

export const App = () => {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true; // ignore a slow answer after a retry or unmount
    invoke('getIssueDecisions', {}).then(
      (r) => {
        if (!live) return;
        const parsed = parseIssueResult(r);
        setState(parsed.ok ? { kind: 'ready', result: parsed.result } : { kind: 'error', message: parsed.message });
      },
      () => {
        if (live) setState({ kind: 'error', message: LOAD_FAILED_MESSAGE });
      },
    );
    return () => {
      live = false;
    };
  }, [attempt]);

  const retry = useCallback(() => {
    setState({ kind: 'loading' });
    setAttempt((n) => n + 1);
  }, []);

  if (state.kind === 'loading') return <Spinner label="Loading decisions" />;
  if (state.kind === 'error') {
    return (
      <Stack space="space.100">
        <SectionMessage appearance="error" title="Decisions unavailable">
          <Text>{state.message}</Text>
        </SectionMessage>
        <Button onClick={retry}>Retry</Button>
      </Stack>
    );
  }
  return <IssueDecisionsView result={state.result} />;
};
