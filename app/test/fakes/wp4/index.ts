// WP4 test helpers: a stub extractor driven by a tiny JSON body, and page builders.
import type { PageExtraction, PageMeta, PageWithBody } from '../../../src/contracts/types';
import { makePage } from '../core';

/** The body the stub extractor understands: decisions and page-level keys, no ADF walking. */
export interface StubBody {
  decisions?: { localId: string; text: string; issueKeys?: string[]; inlineDates?: string[]; sectionPath?: string[] }[];
  pageKeys?: string[];
  throwOnExtract?: boolean;
}

export function stubExtract(adf: unknown, _meta: PageMeta): PageExtraction {
  const b = adf as StubBody;
  if (b.throwOnExtract) throw new Error('boom');
  return {
    decisions: (b.decisions ?? []).map((d, i) => ({
      localId: d.localId,
      ordinal: i,
      state: 'DECIDED',
      text: d.text,
      textHash: `h-${d.text}`,
      truncated: false,
      sectionPath: d.sectionPath ?? [],
      containers: ['doc'],
      issueKeys: d.issueKeys ?? [],
      mentionIds: [],
      inlineDates: d.inlineDates ?? [],
    })),
    pageIssueRefs: (b.pageKeys ?? []).map((key) => ({ key, via: 'text' as const, scope: 'page' as const })),
    warnings: [],
  };
}

export function bodyPage(
  pageId: string,
  body: StubBody,
  over: Partial<PageWithBody> = {},
): PageWithBody {
  return makePage({ pageId, adf: body, versionNumber: 1, ...over });
}
