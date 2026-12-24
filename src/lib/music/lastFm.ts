import { emptyFeed, type MediaEntry, type NowPlayingFeed, type TrackerFeed } from '../media/feed.ts';
import { cachedMediaFeed } from '../cache/mediaFeedCache.mjs';
import { setting } from '../trackers/trackerRuntime.mjs';
import { trackerRequest, trackerDiagnostic, trackerErrorMessages } from '../trackers/trackerRequest.mjs';

interface LastFmTrack {
  name: string; url: string; artist: { '#text': string };
  image?: { size: string; '#text': string }[];
  '@attr'?: { nowplaying?: string }; date?: { uts: string };
}

async function lastFmRequest(method: string, period?: string) {
  const endpoint = new URL('https://ws.audioscrobbler.com/2.0/');
  endpoint.search = new URLSearchParams({ method, user: setting('LASTFM_USERNAME')!, api_key: setting('LASTFM_API_KEY')!,
    format: 'json', limit: '6', ...(period ? { period } : {}) }).toString();
  const result = await trackerRequest(endpoint.href, { cache: 'no-store' }, { includeErrorMessages: true });
  if (result.error) throw Object.assign(new Error('Last.fm API request failed'), {
    code: 'api', upstreamMessages: trackerErrorMessages(result, [setting('LASTFM_API_KEY')]),
    ...(result.error === 29 ? { retryDelay: 60000 } : {}),
  });
  return result;
}

// Share only overlapping requests. No completed response or now-playing result is cached.
const pending = new Map<string, Promise<LastFmTrack[]>>();
function recentLastFmTracks(): Promise<LastFmTrack[]> {
  const key = `${setting('LASTFM_USERNAME')}:${setting('LASTFM_API_KEY')}`;
  if (pending.has(key)) return pending.get(key)!;
  const task = lastFmRequest('user.getrecenttracks').then(result => {
    if (!Array.isArray(result.recenttracks?.track)) throw Object.assign(new Error('Invalid Last.fm response'), { code: 'invalid-data' });
    return result.recenttracks.track as LastFmTrack[];
  }).finally(() => pending.delete(key));
  pending.set(key, task);
  return task;
}

const lastFmTrackEntry = (track: LastFmTrack): MediaEntry => ({
  title: track.name, href: track.url, detail: track.artist['#text'],
  image: track.image?.find(image => image.size === 'large')?.['#text'] || undefined,
  date: track.date ? new Date(Number(track.date.uts) * 1000).toISOString() : undefined,
});

export async function loadNowPlaying(): Promise<NowPlayingFeed> {
  const checkedAt = new Date().toISOString();
  if (!setting('LASTFM_USERNAME') || !setting('LASTFM_API_KEY')) return { state: 'unconfigured', current: [], checkedAt };
  try {
    const tracks = await recentLastFmTracks();
    return { state: 'ready', current: tracks.filter(track => track['@attr']?.nowplaying === 'true').map(lastFmTrackEntry), checkedAt };
  } catch (error) {
    console.warn('Last.fm now playing unavailable.', trackerDiagnostic(error));
    return { state: 'unavailable', current: [], checkedAt,
      retryAfter: Math.ceil(Math.max(60000, Number((error as { retryDelay?: number }).retryDelay) || 0) / 1000) };
  }
}

interface LastFmArtist {
  name: string; url: string; playcount: string;
}

export async function loadLastFm(): Promise<TrackerFeed> {
  const username = setting('LASTFM_USERNAME');
  const apiKey = setting('LASTFM_API_KEY');
  if (!username || !apiKey) return emptyFeed('unconfigured');
  // Persist only completed scrobbles; live now-playing results never enter the cache.
  const cachedTracks = () => cachedMediaFeed(`lastfm-history-v2:${username}:${apiKey}`, 60000, async () => ({
    tracks: (await recentLastFmTracks()).filter(track => track['@attr']?.nowplaying !== 'true').map(lastFmTrackEntry),
    updatedAt: new Date().toISOString(),
  }));
  const cachedArtists = () => cachedMediaFeed(`lastfm-artists-v2:${username}:${apiKey}`, 60000, async () => {
    const result = await lastFmRequest('user.gettopartists', '7day');
    if (!Array.isArray(result.topartists?.artist)) throw Object.assign(new Error('Invalid Last.fm response'), { code: 'invalid-data' });
    return { data: result, updatedAt: new Date().toISOString() };
  });
  const [tracksResult, artistsResult] = await Promise.allSettled([
    cachedTracks(),
    cachedArtists(),
  ]);
  let topArtists: MediaEntry[] = [];
  let topArtistsState: TrackerFeed['state'] = 'unavailable';
  if (artistsResult.status === 'fulfilled') {
    const result = artistsResult.value.data as { error?: number; topartists?: { artist: LastFmArtist[] } };
    if (!result.error && Array.isArray(result.topartists?.artist)) {
      topArtists = result.topartists.artist.slice(0, 6).map(artist => ({
        title: artist.name, href: artist.url,
        detail: `${Number(artist.playcount).toLocaleString('en-GB')} ${Number(artist.playcount) === 1 ? 'play' : 'plays'} in the last 7 days`,
      }));
      topArtistsState = 'ready';
    }
  }
  if (topArtistsState === 'unavailable') console.warn('Last.fm top artists unavailable; keeping the profile link.',
    trackerDiagnostic(artistsResult.status === 'rejected' ? artistsResult.reason : { code: 'invalid-data' }));
  try {
    if (tracksResult.status === 'rejected') throw tracksResult.reason;
    return { state: 'ready', current: [], recent: tracksResult.value.tracks,
      topArtists, topArtistsState, updatedAt: tracksResult.value.updatedAt };
  } catch (error) {
    console.warn('Last.fm feed unavailable; keeping the profile link.', trackerDiagnostic(error));
    return { ...emptyFeed('unavailable'), topArtists, topArtistsState, updatedAt: new Date().toISOString() };
  }
}
