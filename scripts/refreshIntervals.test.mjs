import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withTrackerRuntime } from '../src/lib/trackers/trackerRuntime.mjs';
import { loadAniList } from '../src/lib/media/aniList.ts';
import { loadSimkl } from '../src/lib/media/simkl.mjs';
import { loadMainGame, loadLibraryArtwork } from '../src/lib/games/igdb.ts';

test('trackers respect one-minute AniList, five-minute Simkl, and longer IGDB cache intervals', async () => {
  const originalFetch = globalThis.fetch, originalNow = Date.now;
  let now = originalNow();
  const startedAt = now;
  Date.now = () => now;
  const values = new Map(), calls = new Map();
  const env = { ANILIST_USERNAME: 'test', IGDB_CLIENT_ID: 'client', IGDB_CLIENT_SECRET: 'secret',
    SIMKL_CLIENT_ID: 'client', SIMKL_ACCESS_TOKEN: 'token' };
  const run = task => withTrackerRuntime({ env, storage: {
    get: async key => structuredClone(values.get(key)), put: async (key, value) => { values.set(key, structuredClone(value)); },
  } }, task);
  globalThis.fetch = async input => {
    const url = new URL(input);
    const name = url.hostname + url.pathname;
    calls.set(name, (calls.get(name) || 0) + 1);
    if (url.hostname === 'graphql.anilist.co') return Response.json({ data: { current: { mediaList: [] }, recent: { mediaList: [] } } });
    if (url.hostname === 'id.twitch.tv') return Response.json({ access_token: 'token' });
    if (url.hostname === 'api.igdb.com') return Response.json([{ id: 1, name: 'Game', url: 'https://www.igdb.com/games/game' }]);
    if (url.pathname === '/sync/activities') return Response.json({ all: '2026-10-01T00:00:00Z', tv_shows: {}, movies: {}, anime: {} });
    return Response.json({ shows: [], movies: [], anime: [] });
  };
  const load = () => run(async () => {
    await loadAniList('MANGA'); await loadMainGame(1); await loadLibraryArtwork([1]); await loadSimkl();
  });
  try {
    await load();
    const first = new Map(calls);
    now += 59000;
    await load();
    assert.deepEqual(calls, first);
    now += 1001;
    await load();
    assert.equal(calls.get('graphql.anilist.co/'), 2);
    assert.equal(calls.get('api.igdb.com/v4/games'), 2);
    assert.equal(calls.get('id.twitch.tv/oauth2/token'), 1);
    assert.equal(calls.get('api.simkl.com/sync/activities'), 1);
    now += 240000;
    await load();
    assert.equal(calls.get('api.simkl.com/sync/activities'), 2);

    // New artwork keys require a token lookup, revealing the token's own expiry.
    now = startedAt + 3600000 - 1;
    await run(() => loadLibraryArtwork([1, 2]));
    assert.equal(calls.get('id.twitch.tv/oauth2/token'), 1);
    now += 2;
    await run(() => loadLibraryArtwork([1, 2, 3]));
    assert.equal(calls.get('id.twitch.tv/oauth2/token'), 2);

    const beforeMainExpiry = calls.get('api.igdb.com/v4/games');
    now = startedAt + 86400000 - 1;
    await run(() => loadMainGame(1));
    assert.equal(calls.get('api.igdb.com/v4/games'), beforeMainExpiry);
    now += 2;
    await run(() => loadMainGame(1));
    assert.equal(calls.get('api.igdb.com/v4/games'), beforeMainExpiry + 1);

    const beforeArtworkExpiry = calls.get('api.igdb.com/v4/games');
    now = startedAt + 7 * 86400000 - 1;
    await run(() => loadLibraryArtwork([1]));
    assert.equal(calls.get('api.igdb.com/v4/games'), beforeArtworkExpiry);
    now += 2;
    await run(() => loadLibraryArtwork([1]));
    assert.equal(calls.get('api.igdb.com/v4/games'), beforeArtworkExpiry + 1);

    const beforeSelectionChange = calls.get('api.igdb.com/v4/games');
    await run(() => loadMainGame(2));
    assert.equal(calls.get('api.igdb.com/v4/games'), beforeSelectionChange + 1, 'A different selected ID has its own cache');
    await run(() => loadMainGame(2));
    assert.equal(calls.get('api.igdb.com/v4/games'), beforeSelectionChange + 1, 'Repeated loads reuse that game cache');
    assert.equal((await run(() => loadMainGame(null))).state, 'unconfigured');
    assert.equal(calls.get('api.igdb.com/v4/games'), beforeSelectionChange + 1, 'Clearing the selection makes no IGDB request');
  } finally { globalThis.fetch = originalFetch; Date.now = originalNow; }
});

