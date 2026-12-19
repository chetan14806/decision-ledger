// Pure logic for the "Ask Decision Keeper" button. The real `rovo.open` from @forge/bridge is passed in
// by the component, so this file has no @forge import and can be tested with a fake.
import { ROVO_UNAVAILABLE_MESSAGE } from './format';

export const ASK_PAYLOAD = {
  type: 'forge',
  agentName: 'Decision Keeper',
  agentKey: 'decision-keeper',
  prompt: 'Which decisions apply to this work item?',
} as const;

export type OpenRovo = (payload: typeof ASK_PAYLOAD) => Promise<void>;

export type AskOutcome = { ok: true } | { ok: false; message: string };

/**
 * Opens the Rovo chat. rovo.open can throw or reject when Rovo is off on the site, and
 * rovo.isEnabled() is unreliable [C6], so any failure becomes the plain "not available" message.
 */
export async function askDecisionKeeper(open: OpenRovo): Promise<AskOutcome> {
  try {
    await open(ASK_PAYLOAD);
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
