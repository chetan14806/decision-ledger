import { describe, expect, it } from 'vitest';
import {
  confluencePageIdFromUrl,
  extractIssueKeysFromText,
  isIssueKey,
  issueKeyFromUrl,
  issueKeysFromUrlsInText,
  jiraMacroKey,
} from '../../src/core/refs';

const SITE = 'example.atlassian.net';

describe('extractIssueKeysFromText', () => {
  it('finds keys in running text, once each, in order', () => {
    expect(extractIssueKeysFromText('See MC-53, then AB_C-7 and MC-53 again.')).toEqual(['MC-53', 'AB_C-7']);
  });

  it('accepts keys next to punctuation and brackets', () => {
    expect(extractIssueKeysFromText('(MC-1) [MC-2] "MC-3" MC-4. MC-5:')).toEqual(['MC-1', 'MC-2', 'MC-3', 'MC-4', 'MC-5']);
  });

  it.each(['UTF-8', 'ISO-9001', 'COVID-19', 'Q3-2026', 'H1-2026', 'FY26-1', 'SHA-256', 'SOC-2', 'GPT-4'])(
    'rejects the look-alike %s',
    (s) => {
      expect(extractIssueKeysFromText(`we use ${s} here`)).toEqual([]);
    },
  );

  it.each([
    ['inside a longer word', 'xMC-53'],
    ['followed by letters', 'MC-53x'],
    ['followed by a dash', 'MC-53-2'],
    ['leading zero', 'MC-053'],
    ['zero', 'MC-0'],
    ['lowercase', 'mc-53'],
    ['one-letter project', 'M-53'],
    ['project too long', 'ABCDEFGHIJK-1'],
    ['number too long', 'MC-12345678'],
    ['CVE with year', 'CVE-2024-1234'],
    ['in a URL path', 'https://example.com/docs/MC-53/page'],
    ['after a dot', 'file.MC-53'],
    ['after a dash', '-MC-53'],
    ['after underscore', '_MC-53'],
    ['date', '2026-12-19'],
  ])('rejects a key %s (%s)', (_why, s) => {
    expect(extractIssueKeysFromText(s)).toEqual([]);
  });

  it('does not join text across segments (called per segment)', () => {
    expect(extractIssueKeysFromText('MC-')).toEqual([]);
    expect(extractIssueKeysFromText('53')).toEqual([]);
  });

  it('handles a huge string without trouble', () => {
    const big = `${'word '.repeat(200_000)}MC-9`;
    expect(extractIssueKeysFromText(big)).toEqual(['MC-9']);
  });
});

describe('isIssueKey', () => {
  it('accepts only exact keys', () => {
    expect(isIssueKey('MC-53')).toBe(true);
    expect(isIssueKey(' MC-53')).toBe(false);
    expect(isIssueKey('MC-53 ')).toBe(false);
    expect(isIssueKey('MC-53\n')).toBe(false);
    expect(isIssueKey(53)).toBe(false);
    expect(isIssueKey(null)).toBe(false);
  });
});

describe('issueKeyFromUrl', () => {
  it('reads /browse/KEY on the same site', () => {
    expect(issueKeyFromUrl(`https://${SITE}/browse/MC-53`, SITE)).toBe('MC-53');
    expect(issueKeyFromUrl(`https://${SITE}/browse/MC-53/`, SITE)).toBe('MC-53');
    expect(issueKeyFromUrl(`https://${SITE}/browse/MC-53?focusedCommentId=1`, SITE)).toBe('MC-53');
    expect(issueKeyFromUrl(`https://${SITE}/browse/MC-53#comment`, SITE)).toBe('MC-53');
    expect(issueKeyFromUrl(`https://EXAMPLE.atlassian.net/browse/MC-53`, SITE)).toBe('MC-53');
  });

  it('reads selectedIssue=KEY on the same site', () => {
    expect(issueKeyFromUrl(`https://${SITE}/jira/software/projects/MC/boards/1?selectedIssue=MC-16`, SITE)).toBe('MC-16');
  });

  it('ignores other hosts, look-alike hosts and non-http schemes', () => {
    expect(issueKeyFromUrl('https://other.atlassian.net/browse/MC-53', SITE)).toBeUndefined();
    expect(issueKeyFromUrl(`https://${SITE}.evil.com/browse/MC-53`, SITE)).toBeUndefined();
    expect(issueKeyFromUrl(`https://${SITE}@evil.com/browse/MC-53`, SITE)).toBeUndefined();
    expect(issueKeyFromUrl(`javascript://${SITE}/browse/MC-53`, SITE)).toBeUndefined();
  });

  it('ignores other paths, bad keys, junk and an empty site host', () => {
    expect(issueKeyFromUrl(`https://${SITE}/wiki/spaces/MC/pages/1`, SITE)).toBeUndefined();
    expect(issueKeyFromUrl(`https://${SITE}/browse/MC-053`, SITE)).toBeUndefined();
    expect(issueKeyFromUrl(`https://${SITE}/browse/MC-53x`, SITE)).toBeUndefined();
    expect(issueKeyFromUrl(`https://${SITE}/jira?selectedIssue=bad`, SITE)).toBeUndefined();
    expect(issueKeyFromUrl('not a url', SITE)).toBeUndefined();
    expect(issueKeyFromUrl(undefined, SITE)).toBeUndefined();
    expect(issueKeyFromUrl(`https://${SITE}/browse/MC-53`, '')).toBeUndefined();
    expect(issueKeyFromUrl(`https://${SITE}/browse/MC-53${'a'.repeat(3000)}`, SITE)).toBeUndefined();
  });
});

describe('issueKeysFromUrlsInText', () => {
  it('finds same-site browse URLs written as text, trimming trailing punctuation', () => {
    expect(issueKeysFromUrlsInText(`see https://${SITE}/browse/MC-53. And https://other.net/browse/ZZ-1`, SITE)).toEqual(['MC-53']);
  });
  it('is quick on text without URLs', () => {
    expect(issueKeysFromUrlsInText('no links here', SITE)).toEqual([]);
  });
});

describe('confluencePageIdFromUrl', () => {
  it('reads page ids from page and pageId URLs', () => {
    expect(confluencePageIdFromUrl(`https://${SITE}/wiki/spaces/ENG/pages/12345/Design+notes`)).toBe('12345');
    expect(confluencePageIdFromUrl(`https://${SITE}/wiki/spaces/~abc/pages/777`)).toBe('777');
    expect(confluencePageIdFromUrl(`https://${SITE}/wiki/pages/viewpage.action?pageId=999`)).toBe('999');
  });
  it('does not support tiny links, other hosts (when a host is given) or junk', () => {
    expect(confluencePageIdFromUrl(`https://${SITE}/wiki/x/AbC`)).toBeUndefined();
    expect(confluencePageIdFromUrl(`https://other.net/wiki/spaces/E/pages/1`, SITE)).toBeUndefined();
    expect(confluencePageIdFromUrl(`https://other.net/wiki/spaces/E/pages/1`)).toBe('1');
    expect(confluencePageIdFromUrl('nope')).toBeUndefined();
    expect(confluencePageIdFromUrl(42)).toBeUndefined();
  });
});

describe('jiraMacroKey', () => {
  const macro = (macroParams: unknown, extensionKey: unknown = 'jira') => ({ extensionKey, parameters: { macroParams } });

  it('reads parameters.macroParams.key.value', () => {
    expect(jiraMacroKey(macro({ key: { value: 'MC-77' } }))).toBe('MC-77');
  });
  it('tolerates variants: bare string, whitespace, other param names', () => {
    expect(jiraMacroKey(macro({ key: 'MC-1' }))).toBe('MC-1');
    expect(jiraMacroKey(macro({ key: { value: ' MC-2 ' } }))).toBe('MC-2');
    expect(jiraMacroKey(macro({ issueKey: { value: 'MC-3' } }))).toBe('MC-3');
  });
  it('ignores other macros, JQL macros and malformed shapes', () => {
    expect(jiraMacroKey(macro({ key: { value: 'MC-77' } }, 'toc'))).toBeUndefined();
    expect(jiraMacroKey(macro({ jqlQuery: { value: 'project = MC' } }))).toBeUndefined();
    expect(jiraMacroKey(macro({ key: { value: 'MC-77 and more' } }))).toBeUndefined();
    expect(jiraMacroKey(macro({ key: { value: 5 } }))).toBeUndefined();
    expect(jiraMacroKey(macro(null))).toBeUndefined();
    expect(jiraMacroKey({ extensionKey: 'jira' })).toBeUndefined();
    expect(jiraMacroKey(null)).toBeUndefined();
    expect(jiraMacroKey('jira')).toBeUndefined();
    expect(jiraMacroKey([])).toBeUndefined();
  });
});
