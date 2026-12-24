import type { APIRoute } from 'astro';
import { configuredMusicTracker } from '../../../lib/music/musicTracker.ts';
import type { NowPlayingFeed } from '../../../lib/media/feed.ts';

export const prerender = false;
export const GET: APIRoute = async () => {
  const feed: NowPlayingFeed = await configuredMusicTracker().then(tracker => tracker.nowPlaying()).catch(() => ({
    state: 'unavailable' as const, current: [], checkedAt: new Date().toISOString(), retryAfter: 60,
  }));
  return Response.json(feed, { status: feed.state === 'unavailable' ? 503 : 200,
    headers: { 'Cache-Control': 'no-store, max-age=0', 'CDN-Cache-Control': 'no-store',
      ...(feed.retryAfter ? { 'Retry-After': String(feed.retryAfter) } : {}) },
  });
};
