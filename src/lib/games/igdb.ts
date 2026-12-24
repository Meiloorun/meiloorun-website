import { cachedGameMetadata } from './gameMetadataCache.mjs';
import { setting } from '../trackers/trackerRuntime.mjs';
import { trackerRequest, trackerDiagnostic } from '../trackers/trackerRequest.mjs';

export interface GameDetails {
  id: number; title: string; url: string; slug?: string; summary?: string; cover?: string;
  released?: string; developers: string[]; genres: string[]; platforms: string[];
}

export type GameResult = { state: 'ready'; game: GameDetails } | { state: 'unconfigured' | 'unavailable' | 'not-found' };

interface IgdbGame {
  id: number; name: string; url: string; slug?: string; summary?: string; first_release_date?: number;
  cover?: { image_id: string }; genres?: { name: string }[]; platforms?: { name: string }[];
  involved_companies?: { developer?: boolean; company?: { name: string } }[];
}

async function request(url: string, init: RequestInit): Promise<unknown> {
  return trackerRequest(url, init, { includeErrorMessages: true,
    secrets: [setting('IGDB_CLIENT_ID'), setting('IGDB_CLIENT_SECRET')] });
}

/** Build/server only. The page receives game details, never Twitch app credentials. */
async function appToken(): Promise<string> {
  const clientId = setting('IGDB_CLIENT_ID')!;
  const clientSecret = setting('IGDB_CLIENT_SECRET')!;
  const result = await cachedGameMetadata(`twitch-token-v1:${clientId}:${clientSecret}`, 3600000, () => request('https://id.twitch.tv/oauth2/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' }),
  }));
  const token = (result as { access_token?: string }).access_token;
  if (!token) throw new Error('IGDB authentication failed');
  return token;
}

export interface LibraryGameArtwork { cover?: string; url: string; slug?: string }

/** Fetch canonical slugs for the entire collection in sequential, rate-limited batches. */
export async function loadLibraryArtwork(gameIds: number[]): Promise<Record<number, LibraryGameArtwork>> {
  const ids = [...new Set(gameIds)].filter(id => Number.isSafeInteger(id) && id > 0).sort((a, b) => a - b);
  if (!ids.length || !setting('IGDB_CLIENT_ID') || !setting('IGDB_CLIENT_SECRET')) return {};
  const artwork: Record<number, LibraryGameArtwork> = {};
  try {
    return await cachedGameMetadata(`library-artwork-v1:${ids.join(',')}`, 7 * 86400000, async () => {
    const token = await appToken();
    for (let offset = 0; offset < ids.length; offset += 100) {
      if (offset > 0) await new Promise(resolve => setTimeout(resolve, 300));
      const batch = ids.slice(offset, offset + 100);
      const result = await request('https://api.igdb.com/v4/games', {
        method: 'POST', headers: { 'Client-ID': setting('IGDB_CLIENT_ID')!, Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain' },
        body: `fields id,url,slug,cover.image_id; where id = (${batch.join(',')}); limit 100;`,
      });
      if (!Array.isArray(result)) throw new Error('Invalid IGDB response');
      Object.assign(artwork, Object.fromEntries((result as IgdbGame[]).filter(game => game.url).map(game => [game.id, {
        url: game.url, slug: game.slug, cover: game.cover?.image_id ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${encodeURIComponent(game.cover.image_id)}.jpg` : undefined,
      }])));
    }
      return artwork;
    });
  } catch (error) { console.warn('Some library metadata unavailable; keeping CSV details and completed batches.', trackerDiagnostic(error)); }
  return artwork;
}

export async function loadMainGame(gameId: number | null): Promise<GameResult> {
  const id = gameId === null ? undefined : String(gameId);
  const clientId = setting('IGDB_CLIENT_ID');
  const clientSecret = setting('IGDB_CLIENT_SECRET');
  if (!id || !clientId || !clientSecret) return { state: 'unconfigured' };
  // Validate before interpolating into IGDB's query language.
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) return { state: 'not-found' };
  try {
    return await cachedGameMetadata<GameResult>(`main-game-v1:${id}`, 86400000, async () => {
    const token = await appToken();
    const result = await request('https://api.igdb.com/v4/games', {
      method: 'POST', headers: { 'Client-ID': clientId, Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain', Accept: 'application/json' },
      body: `fields id,name,url,slug,summary,cover.image_id,first_release_date,genres.name,platforms.name,involved_companies.developer,involved_companies.company.name; where id = ${id}; limit 1;`,
    });
    if (!Array.isArray(result)) throw new Error('Invalid IGDB response');
    if (!result.length) return { state: 'not-found' };
    const item = result[0] as IgdbGame;
    if (!item.name || !item.url) throw new Error('Incomplete IGDB response');
    const game: GameDetails = {
      id: item.id, title: item.name, url: item.url, slug: item.slug, summary: item.summary,
      cover: item.cover?.image_id ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${encodeURIComponent(item.cover.image_id)}.jpg` : undefined,
      released: item.first_release_date ? new Date(item.first_release_date * 1000).toISOString().slice(0, 10) : undefined,
      developers: [...new Set(item.involved_companies?.filter(company => company.developer).flatMap(company => company.company?.name ? [company.company.name] : []) ?? [])],
      genres: item.genres?.map(genre => genre.name) ?? [],
      platforms: item.platforms?.map(platform => platform.name) ?? [],
    };
    return { state: 'ready', game };
    });
  } catch (error) {
    console.warn('Main game details unavailable; retaining the IGDB link.', trackerDiagnostic(error));
    return { state: 'unavailable' };
  }
}
