// Manifest function `reconcile` (daily, 300 s). Owner: WP4 (indexing pipeline).
// Queues pages changed since the watermark, drops records of deleted pages, starts a scan if none exists.
import { log } from '../lib/log';
import { getIndexingRuntime, type IndexingRuntime } from './indexConsumer';

export function createReconcileHandler(getRuntime: () => Promise<Pick<IndexingRuntime, 'reconcile'>> = getIndexingRuntime) {
  return async (_event?: unknown, _context?: unknown): Promise<void> => {
    const started = Date.now();
    try {
      const { reconcile } = await getRuntime();
      await reconcile.run();
      log('reconcile_ok', { ms: Date.now() - started });
    } catch (err) {
      // A scheduled trigger is not retried; tomorrow's run is the retry.
      log('reconcile_failed', { code: (err as { code?: string } | null)?.code ?? 'INTERNAL', ms: Date.now() - started });
    }
  };
}

export const handler = createReconcileHandler();
