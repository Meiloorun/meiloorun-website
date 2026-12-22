import type { MediaEntry, NowPlayingFeed, TrackerFeed } from '../components/ui/TrackerPanel';
import { cachedMediaFeed } from './mediaFeedCache.mjs';
import { trackerDiagnostic, trackerRequest } from './trackerRequest.mjs';

type Listen = {
  listened_at?: number;
  track_metadata: {
    track_name: string;
    artist_name: string;
    additional_info?: { origin_url?: string; spotify_id?: string };
    mbid_mapping?: {
      recording_mbid?: string; artist_mbids?: string[];
      caa_release_mbid?: string; caa_id?: number;
    };
  };
};

async function listens(username: string, path: string): Promise<Listen[]> {
  const url = `https://api.listenbrainz.org/1/user/${encodeURIComponent(username)}/${path}`;
  const result = await trackerRequest(url, {
    cache: 'no-store', headers: { 'User-Agent': 'Meiloorun/1.0 (https://meiloorun.gg)' },
  }, { includeErrorMessages: true });
  const rows = result?.payload?.listens;
  if (!Array.isArray(rows) || rows.some(row => !row?.track_metadata?.track_name || !row.track_metadata.artist_name
    || (path !== 'playing-now' && !Number.isSafeInteger(row.listened_at)))) {
    throw Object.assign(new Error('Invalid ListenBrainz response'), { code: 'invalid-data' });
  }
  return rows;
}

function trackEntry({ track_metadata: track, listened_at }: Listen): MediaEntry {
  const mapping = track.mbid_mapping;
  const spotify = [track.additional_info?.origin_url, track.additional_info?.spotify_id]
    .find(url => url && /^https:\/\/open\.spotify\.com\/track\/[a-zA-Z0-9]+$/.test(url));
  const href = mapping?.recording_mbid
    ? `https://listenbrainz.org/track/${encodeURIComponent(mapping.recording_mbid)}/`
    : `https://open.spotify.com/search/${encodeURIComponent(track.artist_name + ' ' + track.track_name)}`;
  return {
    title: track.track_name, detail: track.artist_name, href: spotify || href,
    date: listened_at ? new Date(listened_at * 1000).toISOString() : undefined,
    image: mapping?.caa_release_mbid && mapping.caa_id
      ? `https://coverartarchive.org/release/${encodeURIComponent(mapping.caa_release_mbid)}/${mapping.caa_id}-250.jpg` : undefined,
  };
}

export async function listenBrainzNowPlaying(username: string): Promise<NowPlayingFeed> {
  const checkedAt = new Date().toISOString();
  try {
    const rows = await listens(username, 'playing-now');
    return { state: 'ready', current: rows.slice(0, 1).map(trackEntry), checkedAt };
  } catch (error) {
    console.warn('ListenBrainz playback unavailable.', trackerDiagnostic(error));
    const delay = Number((error as { retryDelay?: number }).retryDelay) || 0;
    return { state: 'unavailable', current: [], checkedAt, retryAfter: Math.max(60, Math.ceil(delay / 1000)) };
  }
}

// The stats endpoint can be empty for a new account. Count the trailing seven
// days directly, advancing from the cutoff with the exclusive min_ts cursor.
async function weeklyArtists(username: string): Promise<MediaEntry[]> {
  const cutoff = Math.floor(Date.now() / 1000) - 7 * 86400;
  const artists = new Map<string, { title: string; count: number; href: string }>();
  let cursor = cutoff;
  const limit = 1000;
  for (let page = 0; page < 10; page++) {
    const rows = await listens(username, `listens?count=${limit}&min_ts=${cursor}`);
    for (const { track_metadata: track, listened_at } of rows) {
      if (listened_at! <= cursor) continue;
      const title = track.artist_name;
      const key = title.toLowerCase();
      const artist = artists.get(key);
      if (artist) { artist.count++; continue; }
      const ids = track.mbid_mapping?.artist_mbids;
      const href = ids?.length === 1 ? `https://listenbrainz.org/artist/${encodeURIComponent(ids[0])}/`
        : `https://open.spotify.com/search/${encodeURIComponent(title)}`;
      artists.set(key, { title, href, count: 1 });
    }
    if (rows.length < limit) break;
    const newest = rows[0].listened_at!;
    if (newest <= cursor || page === 9) throw new Error('Incomplete listening history');
    cursor = newest;
  }
  return [...artists.values()].sort((a, b) => b.count - a.count).slice(0, 6)
    .map(({ title, href, count }) => ({ title, href, detail: `${count} ${count === 1 ? 'play' : 'plays'} in the last 7 days` }));
}

export async function loadListenBrainz(username: string): Promise<TrackerFeed> {
  const [history, artists] = await Promise.allSettled([
    cachedMediaFeed(`listenbrainz-history:${username}`, 60000, async () => ({
      recent: (await listens(username, 'listens?count=6')).map(trackEntry), updatedAt: new Date().toISOString(),
    })),
    cachedMediaFeed(`listenbrainz-artists:${username}`, 60000, () => weeklyArtists(username)),
  ]);
  if (history.status === 'rejected') console.warn('ListenBrainz history unavailable.', trackerDiagnostic(history.reason));
  if (artists.status === 'rejected') console.warn('ListenBrainz artists unavailable.', trackerDiagnostic(artists.reason));
  return {
    current: [],
    ...(history.status === 'fulfilled' ? { state: 'ready', ...history.value } : { state: 'unavailable', recent: [] }),
    topArtistsState: artists.status === 'fulfilled' ? 'ready' : 'unavailable',
    topArtists: artists.status === 'fulfilled' ? artists.value : [],
  };
}
