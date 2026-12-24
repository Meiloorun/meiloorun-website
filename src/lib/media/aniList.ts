import { emptyFeed, type MediaEntry, type TrackerFeed } from './feed.ts';
import { cachedMediaFeed } from '../cache/mediaFeedCache.mjs';
import { setting } from '../trackers/trackerRuntime.mjs';
import { trackerRequest as request, trackerDiagnostic, trackerErrorMessages } from '../trackers/trackerRequest.mjs';

interface AniListEntry {
  progress: number; status: string; updatedAt: number;
  media: { title: { userPreferred: string }; siteUrl: string; coverImage: { medium: string }; format: string };
}

export async function loadAniList(type: 'MANGA' | 'ANIME'): Promise<TrackerFeed> {
  const username = setting('ANILIST_USERNAME')?.trim();
  if (!username) {
    console.warn(`AniList ${type} is not configured: ANILIST_USERNAME is missing from server runtime settings.`);
    return emptyFeed('unconfigured');
  }
  try {
    return await cachedMediaFeed<TrackerFeed>(`anilist-v1:${username}:${type}`, 60000, async () => {
      const result = await request('https://graphql.anilist.co', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          query: `query ($name: String!, $type: MediaType!) {
            current: Page(perPage: 6) {
              mediaList(userName: $name, type: $type, status_in: [CURRENT, REPEATING], sort: UPDATED_TIME_DESC) {
                progress status updatedAt media { title { userPreferred } siteUrl coverImage { medium } format }
              }
            }
            recent: Page(perPage: 6) {
              mediaList(userName: $name, type: $type, status_in: [CURRENT, COMPLETED, REPEATING, PAUSED, DROPPED], sort: UPDATED_TIME_DESC) {
                progress status updatedAt media { title { userPreferred } siteUrl coverImage { medium } format }
              }
            }
          }`,
          variables: { name: username, type },
        }),
      }, { includeErrorMessages: true }) as { errors?: unknown[]; data?: { current: { mediaList: AniListEntry[] }; recent: { mediaList: AniListEntry[] } } };
      if (result.errors?.length) {
        const status = (result.errors[0] as { status?: number })?.status;
        throw Object.assign(new Error('AniList GraphQL request failed'), {
          code: 'graphql', httpStatus: status, upstreamMessages: trackerErrorMessages(result.errors),
        });
      }
      if (!Array.isArray(result.data?.current?.mediaList) || !Array.isArray(result.data?.recent?.mediaList)) {
        throw Object.assign(new Error('Invalid tracker response'), { code: 'invalid-data' });
      }
      const entry = (item: AniListEntry): MediaEntry => ({
        title: item.media.title.userPreferred, href: item.media.siteUrl, image: item.media.coverImage.medium,
        detail: `${item.status.toLowerCase().replaceAll('_', ' ')} / ${type === 'MANGA' ? 'chapter' : 'episode'} ${item.progress}`,
        date: new Date(item.updatedAt * 1000).toISOString(),
      });
      return { state: 'ready', current: result.data.current.mediaList.map(entry),
        recent: result.data.recent.mediaList.map(entry), updatedAt: new Date().toISOString() };
    });
  } catch (error) {
    // Only selected public AniList error messages and diagnostics reach server logs.
    console.warn(`AniList ${type} feed unavailable; keeping the profile link.`, trackerDiagnostic(error));
    return emptyFeed('unavailable');
  }
}

export function aniListProfile(list: 'mangalist' | 'animelist') {
  const username = setting('ANILIST_USERNAME');
  return username ? `https://anilist.co/user/${encodeURIComponent(username)}/${list}` : 'https://anilist.co/';
}
