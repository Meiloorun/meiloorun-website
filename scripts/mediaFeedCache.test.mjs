import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cachedMediaFeed } from '../src/lib/cache/mediaFeedCache.mjs';
import { withTrackerRuntime } from '../src/lib/trackers/trackerRuntime.mjs';
import { trackerDiagnostic } from '../src/lib/trackers/trackerRequest.mjs';

test('a previous key covers cold timeouts until a fresh feed replaces it', async t => {
  const values = new Map();
  const storage = { get: async key => values.get(key), put: async (key, value) => values.set(key, value) };
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const cache = (key, load, options) => withTrackerRuntime({ env: {}, storage },
    () => cachedMediaFeed(key, 60000, load, options));
  await cache('old', async () => 'saved');
  now += 60001;
  const fail = async () => { throw Object.assign(new Error('timeout'), { code: 'timeout' }); };
  await assert.rejects(cache('new', fail, { timeoutBackoff: 60000 }));
  await assert.rejects(cache('new', fail), error => {
    assert.deepEqual(trackerDiagnostic(error), { code: 'cache-backoff', failureCode: 'timeout', retrySeconds: 60 });
    return true;
  });
  const options = { previousKey: 'old', timeoutBackoff: 60000 };
  assert.equal(await cache('new', async () => 'too early', options), 'saved');
  now += 60001;
  assert.equal(await cache('new', async () => 'fresh', options), 'fresh');
  assert.equal(await cache('new', fail, options), 'fresh');
});

test('media caches share loads, preserve snapshots, expire and back off across requests', async () => {
  const values = new Map();
  const storage = { get: async key => structuredClone(values.get(key)), put: async (key, value) => { values.set(key, structuredClone(value)); } };
  const run = task => withTrackerRuntime({ env: {}, storage }, task);
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;
  let calls = 0;
  const load = async () => { calls++; return { updatedAt: new Date(now).toISOString(), entries: ['track'] }; };
  const cache = (key, loader = load) => run(() => cachedMediaFeed(key, 60000, loader));
  try {
    const [first, second] = await Promise.all([cache('account-a'), cache('account-a')]);
    assert.deepEqual(first, second);
    assert.equal(calls, 1);
    assert.deepEqual(await cache('account-a'), first);
    assert.equal(calls, 1);
    await cache('account-b');
    assert.equal(calls, 2, 'Accounts use separate caches');
    now += 60001;
    const refreshed = await cache('account-a');
    assert.notEqual(refreshed.updatedAt, first.updatedAt);
    assert.equal(calls, 3);
    now += 60001;
    let failures = 0;
    const fail = async () => {
      failures++;
      throw Object.assign(new Error('Rate limited'), { retryDelay: 600000 });
    };
    assert.deepEqual(await cache('account-a', fail), refreshed);
    now += 300001;
    assert.deepEqual(await cache('account-a', fail), refreshed);
    assert.equal(failures, 1, 'Retry-After beyond the default backoff is respected');
    now += 300000;
    assert.deepEqual(await cache('account-a', fail), refreshed);
    assert.equal(failures, 2, 'Expired backoff permits another attempt');
    await assert.rejects(cache('cold-account', fail));
    await assert.rejects(cache('cold-account', fail));
    assert.equal(failures, 3, 'Failures without a saved feed also back off');
    const diagnosticFailure = async () => { throw Object.assign(new Error('Tracker request failed'), {
      code: 'http', httpStatus: 403, responseType: 'json', upstreamMessages: ['AniList rejection explanation'],
      cfRay: 'abcdef1234567890-LHR',
    }); };
    await assert.rejects(cache('diagnostic-account', diagnosticFailure));
    await assert.rejects(cache('diagnostic-account', () => { throw new Error('Should not request again'); }), error => {
      assert.equal(error.code, 'cache-backoff');
      assert.deepEqual(error.upstreamMessages, ['AniList rejection explanation']);
      assert.equal(error.cfRay, 'abcdef1234567890-LHR');
      assert.equal(error.httpStatus, 403);
      return true;
    });
  } finally {
    Date.now = originalNow;
  }
});
