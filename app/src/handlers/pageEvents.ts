// Manifest function `on-page-event`: page created/updated events. Owner: WP4 (indexing pipeline).
// Pushes one `page` job per event, unless we already hold that version. The body is fetched by the worker.
import type { IndexJob } from '../contracts/ports';
import { log } from '../lib/log';
import { getIndexingRuntime, type IndexingRuntime } from './indexConsumer';

const PAGE_ID_RE = /^\d{1,19}$/;

interface PageEvent {
  eventType?: unknown;
  content?: { id?: unknown; type?: unknown; version?: unknown };
}

/** `content.version` is a number in the events we saw; accept `{ number }` too. */
function eventVersion(v: unknown): number | undefined {
  const n = typeof v === 'object' && v !== null ? (v as { number?: unknown }).number : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : undefined;
}

type Deps = () => Promise<Pick<IndexingRuntime, 'ports'>>;

export function createPageEventsHandler(getRuntime: Deps = getIndexingRuntime) {
  return async (event: unknown, _context?: unknown): Promise<void> => {
    const e = (event ?? {}) as PageEvent;
    const rawId = e.content?.id;
    const pageId = typeof rawId === 'number' ? String(rawId) : rawId;
    if (typeof pageId !== 'string' || !PAGE_ID_RE.test(pageId)) {
      log('page_event_ignored', { code: 'NO_PAGE_ID' });
      return;
    }
    if (e.content?.type !== undefined && e.content.type !== 'page') return;

    try {
      const { ports } = await getRuntime();
      // Shown on the admin page as "last event".
      await ports.store.kv.set('status:lastEventAt', ports.clock.nowMs());

      const version = eventVersion(e.content?.version);
      if (version !== undefined) {
        const stored = await ports.store.pages.get(pageId);
        if (stored && version <= stored.version) {
          log('page_event_skipped', { pageId, version });
          return;
        }
      }
      const reason = typeof e.eventType === 'string' && e.eventType.includes(':created:') ? 'created' : 'updated';
      const job: IndexJob = { kind: 'page', pageId, reason, ...(version !== undefined ? { eventVersion: version } : {}) };
      await ports.queue.push([job]);
      log('page_event_queued', { pageId, reason });
    } catch (err) {
      // No retry for triggers: the daily reconcile picks the page up. Log a code, never content.
      log('page_event_failed', { pageId, code: (err as { code?: string } | null)?.code ?? 'INTERNAL' });
    }
  };
}

export const handler = createPageEventsHandler();
