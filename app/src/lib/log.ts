// One-line JSON logs, at most 200 bytes. Ids, counts, codes and durations only:
// no decision text, titles or account ids ever reach the logs (design i, j).

export const MAX_LOG_BYTES = 200;

type Primitive = string | number | boolean | null | undefined;
export type LogFields = Record<string, Primitive>;
export type LogSink = (line: string) => void;

// Field names that would carry content or identities. They are dropped, not masked.
const FORBIDDEN_KEYS = /(account|user|email|name|text|title|body|content|quote|summary|description|message|token|secret|authorization|adf|url)/i;
// Values that look like Atlassian account ids are dropped even under an innocent key.
const ACCOUNT_ID_VALUE = /^(?:\d{1,8}:[0-9a-f-]{20,40}|[0-9a-f]{24})$/i;
const MAX_VALUE_CHARS = 48;

function byteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}

/** Builds the log line. Exported for tests. */
export function formatLog(evt: string, fields: LogFields = {}): string {
  const clean: Record<string, Primitive> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || FORBIDDEN_KEYS.test(k)) continue;
    if (typeof v === 'string') {
      if (ACCOUNT_ID_VALUE.test(v)) continue;
      clean[k] = v.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, MAX_VALUE_CHARS);
    } else if (typeof v === 'number') {
      clean[k] = Number.isFinite(v) ? v : null;
    } else {
      clean[k] = v;
    }
  }
  const head = { evt: evt.slice(0, 32) };
  const keys = Object.keys(clean);
  // Drop trailing fields until the line fits.
  for (let n = keys.length; n >= 0; n--) {
    const picked: Record<string, Primitive> = {};
    for (const k of keys.slice(0, n)) picked[k] = clean[k];
    const line = JSON.stringify({ ...head, ...picked });
    if (byteLength(line) <= MAX_LOG_BYTES) return line;
  }
  return JSON.stringify({ evt: 'log_overflow' });
}

export function createLogger(sink: LogSink) {
  return (evt: string, fields?: LogFields): void => sink(formatLog(evt, fields));
}

// Forge captures stdout; one console.log call = one log line.
export const log = createLogger((line) => console.log(line));
