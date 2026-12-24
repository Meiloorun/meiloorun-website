import type { MediaEntry, NowPlayingFeed, TrackerFeed } from '../media/feed.ts';
import { cachedMediaFeed } from '../cache/mediaFeedCache.mjs';
import { trackerDiagnostic, trackerRequest } from '../trackers/trackerRequest.mjs';

type Listen = {
  listened_at?: number;
  track_metadata: {
    track_name: string;
    artist_name: string;
    additional_info?: { origin_url?: string; spotify_id?: string; artist_names?: string[] };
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
  }, { includeErrorMessages: true, timeout: 20000 });
  if (path === 'playing-now' && result?.payload?.playing_now === false) return [];
  const rows = result?.payload?.listens;
  if (!Array.isArray(rows) || rows.some(row => !row?.track_metadata?.track_name || !row.track_metadata.artist_name
    || (path !== 'playing-now' && !Number.isSafeInteger(row.listened_at)))) {
    throw Object.assign(new Error('Invalid ListenBrainz response'), { code: 'invalid-data' });
  }
  return rows;
}

function artistCredits(track: Listen['track_metadata']) {
  // Structured credits preserve names that contain commas.
  const names = track.additional_info?.artist_names;
  const credits = Array.isArray(names) && names.length && names.every(name => typeof name === 'string' && name.trim())
    ? names : track.artist_name.split(',');
  const ids = track.mbid_mapping?.artist_mbids;
  const seen = new Set<string>();
  return credits.flatMap((name, index) => {
    const title = name.trim();
    const key = title.toLowerCase();
    if (!title || seen.has(key)) return [];
    seen.add(key);
    const mbid = ids?.length === credits.length ? ids[index] : undefined;
    return [{ title, key, mbid }];
  });
}

function artistLink({ title, mbid }: { title: string; mbid?: string }) {
  return { title, href: mbid
    ? `https://listenbrainz.org/artist/${encodeURIComponent(mbid)}/`
    : `https://open.spotify.com/search/${encodeURIComponent(title)}` };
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
    artists: artistCredits(track).map(artistLink),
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
    const diagnostic = trackerDiagnostic(error);
    if (diagnostic.code === 'timeout' || diagnostic.code === 'network') {
      // No current observation. Never infer stopped playback or replay an old song.
      return { state: 'unknown', current: [], checkedAt, retryAfter: 60 };
    }
    console.warn('ListenBrainz playback unavailable.', diagnostic);
    const delay = Number((error as { retryDelay?: number }).retryDelay) || 0;
    return { state: 'unavailable', current: [], checkedAt, retryAfter: Math.max(60, Math.ceil(delay / 1000)) };
  }
}

// The stats endpoint can be empty for a new account. Count the trailing seven
// days directly, advancing from the cutoff with the exclusive min_ts cursor.
async function weeklyArtists(username: string): Promise<MediaEntry[]> {
  const cutoff = Math.floor(Date.now() / 1000) - 7 * 86400;
  const artists = new Map<string, { title: string; count: number; mbid?: string }>();
  let cursor = cutoff;
  const limit = 1000;
  for (let page = 0; page < 10; page++) {
    const rows = await listens(username, `listens?count=${limit}&min_ts=${cursor}`);
    for (const { track_metadata: track, listened_at } of rows) {
      if (listened_at! <= cursor) continue;
      for (const { key, title, mbid } of artistCredits(track)) {
        const artist = artists.get(key) ?? { title, count: 0, mbid };
        artist.count++;
        artist.mbid ??= mbid;
        artists.set(key, artist);
      }
    }
    if (rows.length < limit) break;
    const newest = rows[0].listened_at!;
    if (newest <= cursor || page === 9) throw new Error('Incomplete listening history');
    cursor = newest;
  }
  return [...artists.values()].sort((a, b) => b.count - a.count).slice(0, 6)
    .map(artist => ({ ...artistLink(artist), detail: `${artist.count} ${artist.count === 1 ? 'play' : 'plays'} in the last 7 days` }));
}

export async function loadListenBrainz(username: string): Promise<TrackerFeed> {
  const [history, artists] = await Promise.allSettled([
    cachedMediaFeed(`listenbrainz-history:v2:${username}`, 60000, async () => ({
      recent: (await listens(username, 'listens?count=6')).map(trackEntry), updatedAt: new Date().toISOString(),
    }), { previousKey: `listenbrainz-history:${username}`, timeoutBackoff: 60000 }),
    cachedMediaFeed(`listenbrainz-artists:v2:${username}`, 60000, () => weeklyArtists(username),
      { previousKey: `listenbrainz-artists:${username}`, timeoutBackoff: 60000 }),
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
