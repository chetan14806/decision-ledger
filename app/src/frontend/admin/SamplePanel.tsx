// "Create sample data": pick a space and a Jira project, create, watch progress, then follow the direct links.
import React, { useEffect, useState } from 'react';
import { Button, Heading, Inline, Label, LoadingButton, Link, ProgressBar, SectionMessage, Select, Spinner, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';
import type { ResolverApi } from '../../contracts/resolverApi';
import type { SampleState } from '../../contracts/types';
import { errorOf, sampleProgress, sampleTargetHints } from './format';

type Targets = ResolverApi['listSampleTargets']['result'];
type Option = { label: string; value: string };

interface Props {
  sample: SampleState;
  creating: boolean;
  onCreate: (spaceId: string, projectKey: string) => void;
}

export const SamplePanel = ({ sample, creating, onCreate }: Props) => {
  const [targets, setTargets] = useState<Targets | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [spaceId, setSpaceId] = useState<string | undefined>(undefined);
  const [projectKey, setProjectKey] = useState<string | undefined>(undefined);

  const finished = sample.status === 'done';
  // Once the sample exists the pickers stay hidden until the admin asks for another go (a new place, or to restore deleted items).
  const [again, setAgain] = useState(false);
  const picking = !finished || again;
  const [reload, setReload] = useState(0); // "Check again" after the admin creates a missing project or space
  useEffect(() => {
    if (!picking) return; // nothing to pick once the sample exists
    setTargets(null);
    setLoadError(null);
    invoke('listSampleTargets', {}).then(
      (r) => {
        const e = errorOf(r);
        if (e) setLoadError(e.message);
        else setTargets(r as Targets);
      },
      () => setLoadError('Could not load spaces and projects.'),
    );
  }, [picking, reload]);

  const spaceOptions: Option[] = (targets?.spaces ?? []).map((s) => ({ label: `${s.name} (${s.key})`, value: s.id }));
  const projectOptions: Option[] = (targets?.projects ?? []).map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }));
  const hints = targets ? sampleTargetHints(targets) : [];
  const progress = sampleProgress(sample);
  const showProgress = creating || sample.status === 'running' || sample.status === 'partial';

  return (
    <Stack space="space.150">
      <Heading size="medium">Sample data</Heading>
      <Text>
        Creates 4 work items labelled decision-ledger-sample, with a title that starts with [Sample], and 3 Confluence pages under
        "[Sample] Decision Ledger demo (safe to delete)". Nothing that exists is changed or deleted. Run it again for the same space and project and it carries on, restores items
        you deleted, or does nothing. Pick another space or project to create a second set.
      </Text>

      {finished && !again ? (
        <Inline>
          <Button onClick={() => setAgain(true)}>Create again or somewhere else</Button>
        </Inline>
      ) : loadError ? (
        <SectionMessage appearance="warning" title="Sample data is not available yet">
          <Text>{loadError}</Text>
        </SectionMessage>
      ) : !targets ? (
        <Spinner />
      ) : (
        <Stack space="space.100">
          {hints.length > 0 ? (
            <SectionMessage appearance="warning" title="Something to create first">
              {hints.map((h) => (
                <Text key={h}>{h}</Text>
              ))}
              <Inline>
                <Button onClick={() => setReload((n) => n + 1)}>Check again</Button>
              </Inline>
            </SectionMessage>
          ) : null}
          <Label labelFor="sample-space">Confluence space</Label>
          <Select
            inputId="sample-space"
            options={spaceOptions}
            placeholder="Choose a space"
            isSearchable
            onChange={(o: Option | null) => setSpaceId(o?.value)}
          />
          <Label labelFor="sample-project">Jira project</Label>
          <Select
            inputId="sample-project"
            options={projectOptions}
            placeholder="Choose a project"
            isSearchable
            onChange={(o: Option | null) => setProjectKey(o?.value)}
          />
          <Inline>
            <LoadingButton
              appearance="primary"
              isLoading={creating}
              isDisabled={!spaceId || !projectKey}
              onClick={() => (spaceId && projectKey ? onCreate(spaceId, projectKey) : undefined)}
            >
              Create sample data
            </LoadingButton>
          </Inline>
        </Stack>
      )}

      {showProgress ? (
        <Stack space="space.050">
          <ProgressBar value={progress.total === 0 ? 0 : progress.done / progress.total} />
          <Text>
            {String(progress.done)} of {String(progress.total)} steps finished
          </Text>
        </Stack>
      ) : null}

      {sample.message ? (
        <SectionMessage appearance={sample.status === 'done' ? 'success' : sample.status === 'running' ? 'information' : 'warning'}>
          <Text>{sample.message}</Text>
        </SectionMessage>
      ) : null}

      {sample.fieldErrors && sample.fieldErrors.length > 0 ? (
        <SectionMessage appearance="error" title="Jira refused these fields">
          <Text>{sample.fieldErrors.join(', ')}</Text>
        </SectionMessage>
      ) : null}

      {sample.links.length > 0 ? (
        <Stack space="space.050">
          <Heading size="small">What was created</Heading>
          {sample.links.map((l) => (
            <Link key={l.url} href={l.url} openNewTab>
              {l.label}
            </Link>
          ))}
        </Stack>
      ) : null}
    </Stack>
  );
};
