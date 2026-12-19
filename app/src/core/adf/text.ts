// Text clean-up helpers for flattened decision text (design f1). Pure.
import { createHash } from 'node:crypto';

// C0/C1 control characters except whitespace, plus bidi overrides/isolates (can fake text direction).
// eslint-disable-next-line no-control-regex
const STRIP = /[\u0000-\u0008\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

/** NFC, drop control characters, collapse all whitespace (incl. newlines) to single spaces, trim. */
export function normalizeText(raw: string): string {
  return raw.normalize('NFC').replace(STRIP, '').replace(/\s+/g, ' ').trim();
}

/** Cut to `limit` characters (the ellipsis counts), never splitting a surrogate pair. */
export function cutText(text: string, limit: number): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false };
  let end = Math.max(0, limit - 1);
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1; // high surrogate without its pair
  return { text: `${text.slice(0, end).trimEnd()}…`, truncated: true };
}

export function sha1Hex(value: string): string {
  return createHash('sha1').update(value, 'utf8').digest('hex');
}

/** Short stable hash of the stored decision text (16 hex chars). */
export function textHash(text: string): string {
  return sha1Hex(text).slice(0, 16);
}
