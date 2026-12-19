// Manifest function `on-installed`: queues the first backfill scan. Owner: WP4 (indexing pipeline).
// If this event never arrives, the daily reconcile starts a scan because `scan:state` is absent.
import { log } from '../lib/log';
import { getIndexingRuntime, type IndexingRuntime } from './indexConsumer';

export function createInstalledHandler(getRuntime: () => Promise<Pick<IndexingRuntime, 'scan'>> = getIndexingRuntime) {
  return async (_event?: unknown, _context?: unknown): Promise<void> => {
    try {
      const { scan } = await getRuntime();
      const r = await scan.start('install');
      log('installed', { started: r.started, code: r.reason });
    } catch (err) {
      log('installed_failed', { code: (err as { code?: string } | null)?.code ?? 'INTERNAL' });
    }
  };
}

export const handler = createInstalledHandler();
