import { loadLastFm, loadNowPlaying } from './lastFm.ts';
import { listenBrainzNowPlaying, loadListenBrainz } from './listenBrainz.ts';
import { readMusicSettings, type MusicSettings } from './musicSettings.ts';
import { requestDatabase } from '../../db/client.ts';
import { setting } from '../trackers/trackerRuntime.mjs';

export function musicTracker(settings: MusicSettings) {
  if (settings.musicProvider === 'lastfm') {
    const username = setting('LASTFM_USERNAME');
    return {
      name: 'Last.fm',
      profileUrl: username ? `https://www.last.fm/user/${encodeURIComponent(username)}` : 'https://www.last.fm/',
      history: loadLastFm, nowPlaying: loadNowPlaying,
    };
  }
  const username = setting('LISTENBRAINZ_USERNAME')?.trim();
  if (!username) {
    return {
      name: 'ListenBrainz', profileUrl: 'https://listenbrainz.org/',
      history: async () => ({ state: 'unconfigured' as const, current: [], recent: [] }),
      nowPlaying: async () => ({ state: 'unconfigured' as const, current: [], checkedAt: new Date().toISOString() }),
    };
  }
  return {
    name: 'ListenBrainz',
    profileUrl: `https://listenbrainz.org/user/${encodeURIComponent(username)}/`,
    history: () => loadListenBrainz(username), nowPlaying: () => listenBrainzNowPlaying(username),
  };
}

export async function configuredMusicTracker() {
  return musicTracker(await readMusicSettings(requestDatabase()));
}
