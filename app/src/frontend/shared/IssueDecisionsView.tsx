// Renders an IssueDecisionsResult: notices, the "Ask Decision Keeper" button, three tiers, or an empty state.
// Used by the Jira issue panel and reusable for the Plan B lookup tab (WP7 imports it, read-only).
// UI Kit components from @forge/react only. All wording and mapping lives in ./format (unit-tested).
import React, { useEffect, useState } from 'react';
import { Box, Button, EmptyState, Heading, Inline, Link, Lozenge, SectionMessage, Stack, Text } from '@forge/react';
import { rovo } from '@forge/bridge';
import type { IssueDecisionsResult } from '../../contracts/services';
import { issueView, toggleLabel } from './format';
import type { MatchView, NoticeView, TierView } from './format';
import { askDecisionKeeper, conflictPayload, shouldShowAsk } from './rovo';

const MatchItem = ({ m }: { m: MatchView }) => (
  <Box>
    <Stack space="space.050">
      <Text>{m.quote}</Text>
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge appearance={m.state.appearance}>{m.state.label}</Lozenge>
        {m.newer ? <Lozenge appearance="removed">{m.newer}</Lozenge> : null}
      </Inline>
      <Inline space="space.100" alignBlock="center" shouldWrap>
        {m.href ? (
          <Link href={m.href} openNewTab>
            {m.pageTitle}
          </Link>
        ) : (
          <Text weight="semibold">{m.pageTitle}</Text>
        )}
        {m.space ? <Text color="color.text.subtle">{m.space}</Text> : null}
        <Text color="color.text.subtle">{m.date}</Text>
      </Inline>
      <Text color="color.text.subtle">Why: {m.why}</Text>
    </Stack>
  </Box>
);

const TierSection = ({ tier }: { tier: TierView }) => {
  const [open, setOpen] = useState(tier.openByDefault);
  const collapsible = !tier.openByDefault;
  return (
    <Stack space="space.100">
      <Inline space="space.100" alignBlock="center">
        <Heading size="small">{tier.title}</Heading>
        <Lozenge>{String(tier.count)}</Lozenge>
        {collapsible ? <Button onClick={() => setOpen(!open)}>{toggleLabel(open, tier.count)}</Button> : null}
      </Inline>
      <Text color="color.text.subtle">{tier.hint}</Text>
      {open ? tier.items.map((m) => <MatchItem key={m.id} m={m} />) : null}
    </Stack>
  );
};

const Notice = ({ n }: { n: NoticeView }) => (
  <SectionMessage appearance={n.appearance} title={n.title}>
    <Text>{n.message}</Text>
  </SectionMessage>
);

/** Opens the Rovo chat with the Decision Keeper agent. Any failure shows a plain message; the rest of the panel keeps working. */
export const AskDecisionKeeper = ({ issueKey }: { issueKey?: string }) => {
  const [enabled, setEnabled] = useState<boolean | 'error' | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    // isEnabled is unreliable (true without Rovo), so it can only hide the button, never promise Rovo works.
    rovo.isEnabled().then(
      (v) => setEnabled(v),
      () => setEnabled('error'),
    );
  }, []);

  if (!shouldShowAsk(enabled)) return null;
  const onClick = async () => {
    const outcome = await askDecisionKeeper((p) => rovo.open(p));
    setProblem(outcome.ok ? null : outcome.message);
  };
  const onCheck = async () => {
    const outcome = await askDecisionKeeper((p) => rovo.open(p), conflictPayload(issueKey));
    setProblem(outcome.ok ? null : outcome.message);
  };
  return (
    <Stack space="space.100">
      <Inline space="space.100" shouldWrap>
        <Button appearance="primary" onClick={onClick}>
          Ask Decision Keeper
        </Button>
        <Button onClick={onCheck}>Check for conflicts</Button>
      </Inline>
      {problem ? (
        <SectionMessage appearance="warning">
          <Text>{problem}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
  );
};

export interface IssueDecisionsViewProps {
  result: IssueDecisionsResult;
  /** Show the "Ask Decision Keeper" button (default true). */
  showAsk?: boolean;
}

export const IssueDecisionsView = ({ result, showAsk = true }: IssueDecisionsViewProps) => {
  const view = issueView(result);
  return (
    <Stack space="space.200">
      {view.notices.map((n, i) => (
        <Notice key={`${n.code}-${i}`} n={n} />
      ))}
      {showAsk ? <AskDecisionKeeper issueKey={result.issueKey} /> : null}
      {view.empty ? <EmptyState header={view.empty.header} description={view.empty.description} headingLevel={3} /> : null}
      {view.tiers.map((t) => (
        <TierSection key={t.tier} tier={t} />
      ))}
    </Stack>
  );
};
