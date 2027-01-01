import { lazy } from 'react';
import { reloadOnceForNewVersion } from '../lib/system/chunkReload';

/** any component that `lazy` takes */
type LazyComponent = Awaited<ReturnType<Parameters<typeof lazy>[0]>>['default'];

// Helper for resilient lazy loading with auto-retry and cache-busting reload
export function lazyWithRetry<T extends LazyComponent>(
  factory: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    try {
      return await factory();
    } catch (error) {
      console.warn('Dynamic import failed, retrying module load...', error);
      try {
        await new Promise(r => setTimeout(r, 400));
        return await factory();
      } catch (err) {
        // OBS-R2-92: one automatic reload per guard window for a chunk that cannot be loaded, never a loop
        if (reloadOnceForNewVersion(err)) return new Promise(() => {});
        throw err;
      }
    }
  });
}
