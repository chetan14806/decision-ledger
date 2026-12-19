// Text and page bodies for the sample data (design b, f10). Pure: no I/O, no clock (the caller passes "now").
//
// What the content must demonstrate, with the real keys templated in:
//  - Linked:    Story A remote-links the architecture page, so every decision on it is Linked (rule f3).
//               Story C is named inside a decision on the security page.
//  - Related:   the meeting-notes page is NOT linked from Story A. It mentions the epic key outside a
//               decision (Related "via epic"). When the project has no epic type, A has no parent, so the
//               page mentions A's own key instead (Related "page mentions A").
//  - Suggested: Story B links nothing, but shares "cache, exchange, rate" with a decision on a page that
//               never mentions B.
// Every decision carries an inline date 21 days before today, so none counts as "newer than the ticket".

export const SAMPLE_LABEL = 'decision-ledger-sample';
export const PARENT_TITLE = '[Sample] Decision Ledger demo (safe to delete)';

/** Child page titles carry "[Sample]" too: Confluence page titles are unique per space, and this avoids clashes. */
export const PAGE_TITLES = {
  arch: '[Sample] Architecture decisions: multi-tenancy',
  notes: '[Sample] Platform meeting notes',
  security: '[Sample] Security decisions',
} as const;

export type IssueSlot = 'epic' | 'a' | 'b' | 'c';
export type PageSlot = 'arch' | 'notes' | 'security';
export type SampleKeys = Record<IssueSlot, string>;

export const ISSUE_ORDER: readonly IssueSlot[] = ['epic', 'a', 'b', 'c'];
export const PAGE_ORDER: readonly PageSlot[] = ['arch', 'notes', 'security'];

export const ISSUE_SUMMARIES: Record<IssueSlot, string> = {
  epic: '[Sample] Multi-tenant reporting',
  a: '[Sample] Add tenant_id filter to the reports query',
  b: '[Sample] Cache currency exchange rates for invoices',
  c: '[Sample] Rotate API tokens every 90 days',
};

// Short and topical on purpose: the matcher reads work item descriptions, so filler text would add noise.
const ISSUE_DESCRIPTIONS: Record<IssueSlot, string> = {
  epic: 'Reporting for many tenants on one shared platform.',
  a: 'Reports must only return rows that belong to the signed-in tenant.',
  b: 'Invoices should read currency exchange rates from a cache instead of asking the rates provider every time.',
  c: 'API tokens must be rotated on a fixed schedule.',
};

const DAY_MS = 86_400_000;
export const SAMPLE_AGE_DAYS = 21;

/** Midnight UTC, 21 days before `nowMs`: the inline date of every sample decision. */
export function sampleDateMs(nowMs: number): number {
  return Math.floor(nowMs / DAY_MS) * DAY_MS - SAMPLE_AGE_DAYS * DAY_MS;
}

type Adf = Record<string, unknown>;

const text = (t: string): Adf => ({ type: 'text', text: t });
const paragraph = (...content: Adf[]): Adf => ({ type: 'paragraph', content });
const heading = (level: number, t: string): Adf => ({ type: 'heading', attrs: { level }, content: [text(t)] });
const doc = (...content: Adf[]): Adf => ({ version: 1, type: 'doc', content });

/** One decision: the text, then an inline date pill. Ids are fixed so a rebuilt page keeps them. */
function decision(localId: string, dateMs: number, body: string): Adf {
  return {
    type: 'decisionItem',
    attrs: { localId, state: 'DECIDED' },
    content: [text(`${body} `), { type: 'date', attrs: { timestamp: String(dateMs) } }],
  };
}

const decisionList = (localId: string, ...items: Adf[]): Adf => ({
  type: 'decisionList',
  attrs: { localId },
  content: items,
});

const cell = (...content: Adf[]): Adf => ({ type: 'tableCell', attrs: {}, content });
const headerCell = (t: string): Adf => ({ type: 'tableHeader', attrs: {}, content: [paragraph(text(t))] });
const row = (...cells: Adf[]): Adf => ({ type: 'tableRow', content: cells });

export interface SampleContentOptions {
  nowMs: number;
  /** false when Story A could not be made a child of the epic (no epic type in the project). */
  epicParent: boolean;
}

export interface SampleContent {
  parent: Adf;
  arch: Adf;
  notes: Adf;
  security: Adf;
}

export function buildSampleContent(keys: SampleKeys, opts: SampleContentOptions): SampleContent {
  const d = sampleDateMs(opts.nowMs);
  // Without an epic parent the hero decision names Story A itself, so "Linked" still has a second reason.
  const hero = `Use Postgres row-level security for tenant isolation; no tenant filters in application code.${opts.epicParent ? '' : ` (${keys.a})`}`;
  // The key the notes page mentions outside any decision: the epic when A is its child, else A.
  const relatedKey = opts.epicParent ? keys.epic : keys.a;

  const parent = doc(
    paragraph(text('Sample pages created by Decision Ledger so you can try it. Safe to delete this page and the pages below it.')),
  );

  // The decisions sit in a table cell, as in the demo scenario (b).
  const arch = doc(
    paragraph(text(`Part of epic ${keys.epic}: how the reporting platform keeps tenants apart.`)),
    heading(2, 'Data layer'),
    {
      type: 'table',
      attrs: { isNumberColumnEnabled: false, layout: 'default' },
      content: [
        row(headerCell('Area'), headerCell('Decision')),
        row(cell(paragraph(text('Tenant isolation'))), cell(decisionList('dl-sample-arch-list-1', decision('dl-sample-arch-1', d, hero)))),
        row(
          cell(paragraph(text('Tenant context'))),
          cell(
            decisionList(
              'dl-sample-arch-list-2',
              decision('dl-sample-arch-2', d, 'Tenant identifiers come from the signed session, never from request parameters.'),
            ),
          ),
        ),
      ],
    },
  );

  // Not linked from Story A and never names Story B: its decisions are Related to A (via the key below) and Suggested for B.
  const notes = doc(
    paragraph(text(`Notes from the platform sync. Reporting work for ${relatedKey} was discussed.`)),
    heading(2, 'Platform sync'),
    {
      type: 'panel',
      attrs: { panelType: 'info' },
      content: [
        decisionList(
          'dl-sample-notes-list-1',
          decision('dl-sample-notes-1', d, 'Cache exchange rates from the rates provider for 24 hours; invoices read only cached rates.'),
          decision('dl-sample-notes-2', d, 'Report exports run as background jobs and are emailed when ready.'),
        ),
      ],
    },
  );

  const security = doc(
    paragraph(text('Security decisions for the platform.')),
    heading(2, 'Credentials'),
    decisionList(
      'dl-sample-security-list-1',
      decision('dl-sample-security-1', d, `Rotate service API tokens every 90 days; revoked tokens stop working at once (${keys.c}).`),
      decision('dl-sample-security-2', d, 'Customer data exports must be encrypted at rest.'),
    ),
  );

  return { parent, arch, notes, security };
}

/** Jira description as a one-paragraph ADF document. */
export function issueDescriptionAdf(slot: IssueSlot): Adf {
  return doc(paragraph(text(ISSUE_DESCRIPTIONS[slot])));
}
