import type { APIRoute } from 'astro';
import { markComicRead, readingPage } from '../../../lib/comics/comicReading.ts';
import { requestDatabase } from '../../../db/client.ts';
import { adminWriteError } from '../../../lib/admin/adminRequest.ts';
import { todayInLondon } from '../../../lib/dates.ts';

export const prerender = false;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export const GET: APIRoute = async ({ url }) => {
  try { return json(await readingPage(requestDatabase(), url.searchParams)); }
  catch { return json({ error: 'Reading progress is unavailable. Check the database migration.' }, 503); }
};

export const PUT: APIRoute = async ({ request, locals }) => {
  const denied = adminWriteError(request, locals?.adminSession);
  if (denied) return denied;
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) return json({ error: 'JSON is required.' }, 415);
  let body;
  try {
    const text = await request.text();
    if (text.length > 2048) return json({ error: 'Request too large.' }, 413);
    body = JSON.parse(text);
  } catch { return json({ error: 'Invalid request.' }, 400); }
  if (!body || typeof body.id !== 'string' || !body.id || body.id.length > 300 || typeof body.isRead !== 'boolean') {
    return json({ error: 'An issue ID and read status are required.' }, 400);
  }
  const { readDate } = body;
  if (readDate !== undefined) {
    if (!body.isRead || typeof readDate !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(readDate)
      || readDate > todayInLondon() || !Number.isFinite(Date.parse(readDate))
      || new Date(readDate).toISOString().slice(0, 10) !== readDate) {
      return json({ error: 'Choose a valid reading date up to today for a read issue.' }, 400);
    }
  }
  try {
    const issue = await markComicRead(requestDatabase(), body.id, body.isRead, readDate);
    return issue ? json(issue) : json({ error: 'Issue not found.' }, 404);
  } catch { return json({ error: 'Could not save reading progress. Please retry.' }, 503); }
};
