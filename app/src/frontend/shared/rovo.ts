// Pure logic for the "Ask Decision Keeper" button. The real `rovo.open` from @forge/bridge is passed in
// by the component, so this file has no @forge import and can be tested with a fake.
import { ROVO_UNAVAILABLE_MESSAGE } from './format';

export const ASK_PAYLOAD = {
  type: 'forge',
  agentName: 'Decision Keeper',
  agentKey: 'decision-keeper',
  prompt: 'Which decisions apply to this work item?',
} as const;

export interface RovoPayload {
  type: 'forge';
  agentName: string;
  agentKey: string;
  prompt: string;
}

export type OpenRovo = (payload: RovoPayload) => Promise<void>;

/** Jira keys only (PROJ-123). The key comes from our own resolver, but it ends up in a prompt, so it is checked. */
const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,31}-\d{1,9}$/;

/**
 * The one-click conflict check (the demo's main moment). The wording matches the agent prompt's
 * "Does this work item conflict with a decision?" rule, so the agent calls check-conflicts, not the list action.
 */
export function conflictPayload(issueKey: string | undefined): RovoPayload {
  const subject = typeof issueKey === 'string' && ISSUE_KEY.test(issueKey) ? issueKey : 'this work item';
  return { ...ASK_PAYLOAD, prompt: `Does ${subject} conflict with any recorded decision?` };
}

export type AskOutcome = { ok: true } | { ok: false; message: string };

/**
 * Opens the Rovo chat. rovo.open can throw or reject when Rovo is off on the site, and
 * rovo.isEnabled() is unreliable [C6], so any failure becomes the plain "not available" message.
 */
export async function askDecisionKeeper(open: OpenRovo, payload: RovoPayload = ASK_PAYLOAD): Promise<AskOutcome> {
  try {
    await open(payload);
    return { ok: true };
  } catch {
    return { ok: false, message: ROVO_UNAVAILABLE_MESSAGE };
  }
}

/**
 * The button hides only when Rovo says it is off. If isEnabled itself fails we still show the button
 * (it is unreliable; clicking gives the message above).
 */
export function shouldShowAsk(enabled: boolean | 'error' | undefined): boolean {
  return enabled !== false;
}
