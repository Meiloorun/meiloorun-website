import type { APIRoute } from 'astro';
import { adminBody, adminJson, adminWriteError } from '../../../lib/adminRequest.ts';
import { readMusicSettings, saveMusicSettings, siteSettingsDatabase } from '../../../lib/siteSettings.ts';

export const prerender = false;

export const GET: APIRoute = async ({ locals }) => {
  if (!locals.adminSession) return adminJson({ error: 'Sign in as admin to view settings.' }, 401);
  try { return adminJson(await readMusicSettings(siteSettingsDatabase())); }
  catch { return adminJson({ error: 'Could not load music settings. Check database migrations.' }, 503); }
};

export const PUT: APIRoute = async ({ request, locals }) => {
  const denied = adminWriteError(request, locals.adminSession);
  if (denied) return denied;
  let body;
  try { body = await adminBody(request); }
  catch { return adminJson({ error: 'JSON settings required.' }, 400); }
  const { musicProvider } = body;
  if (musicProvider !== 'listenbrainz' && musicProvider !== 'lastfm') {
    return adminJson({ error: 'Choose ListenBrainz or Last.fm.' }, 400);
  }
  try {
    await saveMusicSettings(siteSettingsDatabase(), { musicProvider });
    return adminJson({ musicProvider });
  } catch { return adminJson({ error: 'Could not save music settings.' }, 503); }
};
