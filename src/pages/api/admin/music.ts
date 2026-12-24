import type { APIRoute } from 'astro';
import { adminBody, adminJson, adminWriteError } from '../../../lib/admin/adminRequest.ts';
import { readMusicSettings, saveMusicSettings } from '../../../lib/music/musicSettings.ts';
import { requestDatabase } from '../../../db/client.ts';

export const prerender = false;

export const GET: APIRoute = async ({ locals }) => {
  if (!locals.adminSession) return adminJson({ error: 'Sign in as admin to view settings.' }, 401);
  try { return adminJson(await readMusicSettings(requestDatabase())); }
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
    await saveMusicSettings(requestDatabase(), { musicProvider });
    return adminJson({ musicProvider });
  } catch { return adminJson({ error: 'Could not save music settings.' }, 503); }
};
