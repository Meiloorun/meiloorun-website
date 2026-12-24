export interface MediaEntry {
  title: string; href: string; image?: string; detail?: string; date?: string;
  artists?: { title: string; href: string }[];
}
export interface TrackerFeed {
  state: 'unconfigured' | 'ready' | 'unavailable';
  current: MediaEntry[];
  recent: MediaEntry[];
  topArtists?: MediaEntry[];
  topArtistsState?: TrackerFeed['state'];
  updatedAt?: string;
}
export interface NowPlayingFeed {
  state: TrackerFeed['state'] | 'unknown';
  current: MediaEntry[];
  checkedAt: string;
  retryAfter?: number;
}

export const emptyFeed = (state: TrackerFeed['state']): TrackerFeed => ({ state, current: [], recent: [] });
