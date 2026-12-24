import { createHash } from 'node:crypto';
import { readCache, writeCache } from './cacheStorage.mjs';
import { trackerDiagnostic } from '../trackers/trackerRequest.mjs';

const pending = new Map();
const cachePath = key => `.cache/media/${createHash('sha256').update(key).digest('hex')}.json`;

/** Cache successful feeds and back off after failures. No request URLs or credentials are saved. */
export function cachedMediaFeed(key, maxAge, load, { previousKey, timeoutBackoff = 300000 } = {}) {
  const path = cachePath(key);
  if (pending.has(path)) return pending.get(path);
  const task = (async () => {
    let cached = await readCache(path);
    if (cached?.version !== 1) cached = undefined;
    // A compatible older snapshot can cover a failed first refresh after a key change.
    if (previousKey && (!cached || !('value' in cached))) {
      const previous = await readCache(cachePath(previousKey));
      if (previous?.version === 1 && 'value' in previous) {
        cached = { ...cached, version: 1, savedAt: previous.savedAt, value: previous.value };
      }
    }
    const hasValue = cached && 'value' in cached;
    if (hasValue && Date.now() - cached.savedAt < maxAge) return cached.value;
    if (cached?.retryAfter > Date.now()) {
      if (hasValue) return cached.value;
      throw Object.assign(new Error('Tracker refresh is backing off'), {
        ...cached.failure, code: 'cache-backoff', failureCode: cached.failure?.code,
        retrySeconds: Math.ceil((cached.retryAfter - Date.now()) / 1000),
      });
    }
    const save = value => writeCache(path, value);
    try {
      const value = await load();
      await save({ version: 1, savedAt: Date.now(), value });
      return value;
    } catch (error) {
      // Preserve original snapshot dates; failures never count as successful refreshes.
      const retryDelay = Math.max(error.code === 'timeout' ? timeoutBackoff : 300000, Number(error.retryDelay) || 0);
      await save({ ...(hasValue ? cached : { version: 1 }), retryAfter: Date.now() + retryDelay, failure: trackerDiagnostic(error) });
      if (hasValue) {
        console.warn('Tracker refresh unavailable; using its previous cached snapshot.', trackerDiagnostic(error));
        return cached.value;
      }
      throw error;
    }
  })();
  pending.set(path, task);
  return task.finally(() => pending.delete(path));
}
