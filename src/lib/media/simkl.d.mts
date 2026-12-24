import type { TrackerFeed } from './feed.ts';
import type { trackerDiagnostic } from '../trackers/trackerRequest.mjs';
export function syncSimkl(options: {
  clientId?: string; accessToken?: string; refreshToken?: string; clientSecret?: string;
}): Promise<{ shows: TrackerFeed; movies: TrackerFeed; failure?: ReturnType<typeof trackerDiagnostic> }>;
export function loadSimkl(): Promise<{ shows: TrackerFeed; movies: TrackerFeed }>;
