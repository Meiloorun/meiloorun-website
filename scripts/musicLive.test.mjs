import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withTrackerRuntime } from '../src/lib/trackers/trackerRuntime.mjs';
import { loadLastFm, loadNowPlaying } from '../src/lib/music/lastFm.ts';
import { GET } from '../src/pages/api/music/now-playing.ts';
import { databaseConnection } from '../src/db/client.ts';
import { musicTracker } from '../src/lib/music/musicTracker.ts';

const track = (name, playing = false) => ({ name, url: 'https://www.last.fm/music/test/_/' + name,
  artist: { '#text': 'Artist' }, ...(playing ? { '@attr': { nowplaying: 'true' } } : { date: { uts: '1700000000' } }) });

test('ListenBrainz uses public listens for history and weekly artists, and never stores playback', async t => {
  const values = new Map();
  const storage = { get: async key => values.get(key), put: async (key, value) => values.set(key, value) };
  const env = { DATABASE_URL: 'postgres://localhost/music-test', LASTFM_API_KEY: 'must-stay-private', LISTENBRAINZ_USERNAME: ' listener ' };
  t.mock.method(databaseConnection(env.DATABASE_URL).pool, 'query', async () => ({ rows: [['listenbrainz']] }));
  const run = task => withTrackerRuntime({ env, storage }, task);
  const source = run(() => musicTracker({ musicProvider: 'listenbrainz' }));
  assert.equal(source.profileUrl, 'https://listenbrainz.org/user/listener/');
  const now = Math.floor(Date.now() / 1000);
  const listen = (artist, seconds) => ({ listened_at: now - seconds, track_metadata: {
    track_name: 'Track', artist_name: artist, additional_info: { origin_url: 'javascript:alert(1)' },
  } });
  let historyCalls = 0, liveCalls = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    assert.ok(url.startsWith('https://api.listenbrainz.org/1/user/listener/'));
    assert.ok(!url.includes(env.LASTFM_API_KEY));
    if (url.endsWith('/playing-now')) {
      liveCalls++;
      return Response.json({ payload: { listens: [{ track_metadata: { track_name: 'Live', artist_name: 'Artist' } }] } });
    }
    historyCalls++;
    const rows = url.includes('min_ts=') ? [listen('A', 5), listen('B', 10), listen('B', 20), listen('C', 700000)] : [listen('A', 5)];
    return Response.json({ payload: { listens: rows } });
  });
  const feed = await run(source.history);
  assert.equal(feed.recent.length, 1);
  assert.match(feed.recent[0].href, /^https:/);
  assert.deepEqual(feed.topArtists.map(artist => artist.title), ['B', 'A']);
  assert.equal(feed.topArtists[0].detail, '2 plays in the last 7 days');
  await run(source.history);
  assert.equal(historyCalls, 2);
  assert.equal((await run(source.nowPlaying)).current[0].title, 'Live');
  assert.equal((await (await run(() => GET())).json()).current[0].title, 'Live');
  assert.equal(liveCalls, 2);
  assert.ok(!JSON.stringify([...values.values()]).includes('Live'));
});

test('ListenBrainz counts collaborators individually and links their names separately', async t => {
  const env = { LISTENBRAINZ_USERNAME: 'collaborations' };
  const storage = { get: async () => undefined, put: async () => {} };
  const run = task => withTrackerRuntime({ env, storage }, task);
  const source = run(() => musicTracker({ musicProvider: 'listenbrainz' }));
  const listen = (artist_name, artist_mbids, artist_names) => ({
    listened_at: Math.floor(Date.now() / 1000) - 60,
    track_metadata: { track_name: 'Track', artist_name,
      mbid_mapping: { artist_mbids }, additional_info: { artist_names } },
  });
  const rows = [
    listen('Joji, 4batz', ['ambiguous']),
    listen('Joji, Diplo', ['joji-id', 'diplo-id']),
    listen(' joji, JOJI, '),
    listen('Tyler, The Creator', ['tyler-id'], ['Tyler, The Creator']),
  ];
  t.mock.method(globalThis, 'fetch', async url => Response.json({
    payload: { listens: url.endsWith('/playing-now') ? [rows[1]] : rows },
  }));
  const feed = await run(source.history);
  assert.deepEqual(feed.topArtists.map(a => a.title), ['Joji', '4batz', 'Diplo', 'Tyler, The Creator']);
  assert.equal(feed.topArtists[0].detail, '3 plays in the last 7 days');
  assert.equal(feed.topArtists[0].href, 'https://listenbrainz.org/artist/joji-id/');
  assert.equal(feed.topArtists[1].href, 'https://open.spotify.com/search/4batz');
  assert.equal(feed.recent[0].artists[0].href, 'https://open.spotify.com/search/Joji');
  const live = (await run(source.nowPlaying)).current[0];
  assert.deepEqual(live.artists, feed.recent[1].artists);
  assert.equal(live.artists[1].href, 'https://listenbrainz.org/artist/diplo-id/');
});

test('ListenBrainz distinguishes idle playback from connection failures and recovers on the next check', async t => {
  const env = { DATABASE_URL: 'postgres://localhost/music-test', LISTENBRAINZ_USERNAME: 'listener' };
  t.mock.method(databaseConnection(env.DATABASE_URL).pool, 'query', async () => ({ rows: [['listenbrainz']] }));
  const check = () => withTrackerRuntime({ env }, () => GET());
  let payload = { listens: [] };
  t.mock.method(globalThis, 'fetch', async () => {
    if (payload instanceof Error) throw payload;
    return Response.json({ payload });
  });
  for (const idle of [{ listens: [] }, { playing_now: false }]) {
    payload = idle;
    const response = await check();
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.state, 'ready');
    assert.deepEqual(result.current, []);
  }
  for (const failure of [new DOMException('timeout', 'TimeoutError'), new TypeError('network')]) {
    payload = failure;
    const response = await check();
    assert.equal(response.status, 200);
    assert.match(response.headers.get('Cache-Control'), /no-store/);
    const result = await response.json();
    assert.equal(result.state, 'unknown');
    assert.equal(result.retryAfter, 60);
    assert.deepEqual(result.current, []);
  }
  payload = { listens: [{ track_metadata: { track_name: 'Live', artist_name: 'Artist' } }] };
  assert.equal((await (await check()).json()).current[0].title, 'Live');
});

test('missing ListenBrainz username leaves music unconfigured without requesting another profile', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected request'); });
  const source = withTrackerRuntime({ env: {} }, () => musicTracker({ musicProvider: 'listenbrainz' }));
  assert.equal((await source.history()).state, 'unconfigured');
  assert.equal((await source.nowPlaying()).state, 'unconfigured');
  assert.equal(fetch.mock.callCount(), 0);
});

test('now playing is fresh per request, excluded from stored history, and shares only overlapping calls', async t => {
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  let time = originalNow();
  Date.now = () => time;
  const values = new Map();
  const env = { LASTFM_USERNAME: 'listener', LASTFM_API_KEY: 'synthetic-key', DATABASE_URL: 'postgres://localhost/music-test' };
  t.mock.method(databaseConnection(env.DATABASE_URL).pool, 'query', async () => ({ rows: [['lastfm']] }));
  const storage = { get: async key => structuredClone(values.get(key)), put: async (key, value) => { values.set(key, structuredClone(value)); } };
  const run = task => withTrackerRuntime({ env, storage }, task);
  let playing = 'LiveA', recentCalls = 0, artistCalls = 0;
  globalThis.fetch = async url => {
    if (new URL(url).searchParams.get('method') === 'user.getrecenttracks') {
      recentCalls++;
      return Response.json({ recenttracks: { track: [...(playing ? [track(playing, true)] : []), track('History')] } });
    }
    artistCalls++;
    return Response.json({ topartists: { artist: [{ name: 'Artist', url: 'https://www.last.fm/music/Artist', playcount: '3' }] } });
  };
  try {
    const [history, live] = await run(() => Promise.all([loadLastFm(), loadNowPlaying()]));
    assert.equal(live.current[0].title, 'LiveA');
    assert.deepEqual(history.current, []);
    assert.equal(history.recent[0].title, 'History');
    assert.equal(recentCalls, 1, 'SSR history and live status share only the in-flight request');
    assert.ok(!JSON.stringify([...values.values()]).includes('LiveA'), 'Now-playing data is not written into PostgreSQL records');
    playing = 'LiveB';
    assert.equal((await run(loadNowPlaying)).current[0].title, 'LiveB');
    assert.equal(recentCalls, 2, 'A completed live request is never reused');
    await run(loadLastFm);
    assert.equal(recentCalls, 2, 'Listening history still uses its own cache');
    assert.equal(artistCalls, 1);
    time += 60001;
    await run(loadLastFm);
    assert.equal(recentCalls, 3);
    assert.equal(artistCalls, 2, 'Both cached Last.fm feeds expire after a minute');
    playing = '';
    const response = await run(() => GET());
    assert.match(response.headers.get('Cache-Control'), /no-store/);
    assert.match(response.headers.get('CDN-Cache-Control'), /no-store/);
    assert.deepEqual((await response.json()).current, [], 'Stopped playback clears the current track');
    globalThis.fetch = async () => Response.json({ message: 'Rate limit' }, { status: 429, headers: { 'Retry-After': '120' } });
    const failed = await run(() => GET());
    assert.equal(failed.status, 503);
    assert.equal(failed.headers.get('Retry-After'), '120');
    assert.deepEqual((await failed.json()).current, [], 'A failed request never reports an old song as currently playing');
  } finally { globalThis.fetch = originalFetch; Date.now = originalNow; }
});

test('live playback needs no cache access and does not expose the Last.fm key', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ recenttracks: { track: [track('Live', true)] } });
  try {
    const result = await withTrackerRuntime({ env: { LASTFM_USERNAME: 'listener', LASTFM_API_KEY: 'private-key' } }, loadNowPlaying);
    assert.equal(result.state, 'ready');
    assert.ok(!JSON.stringify(result).includes('private-key'));
    assert.equal((await withTrackerRuntime({ env: {} }, loadNowPlaying)).state, 'unconfigured');
  } finally { globalThis.fetch = originalFetch; }
});
