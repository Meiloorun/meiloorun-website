import type { APIRoute } from 'astro';
import { adminBody, adminJson, adminWriteError } from '../../lib/admin/adminRequest.ts';
import { requestDatabase } from '../../db/client.ts';
import { DailyInputError, deleteDaily, saveDaily } from '../../lib/dailys/dailys.ts';

export const prerender = false;

export const POST: APIRoute = async ({ request, locals }) => {
  const denied = adminWriteError(request, locals.adminSession);
  if (denied) return denied;
  let body;
  try { body = await adminBody(request, 32768); }
  catch { return adminJson({ error: 'Expected a JSON entry under 32 KB.' }, 400); }
  try {
    const gameId = request.method === 'DELETE'
      ? await deleteDaily(requestDatabase(), body)
      : await saveDaily(requestDatabase(), body, request.method === 'PUT');
    return adminJson({ gameId });
  } catch (error) {
    if (error instanceof DailyInputError) return adminJson({ error: error.message }, 400);
    return adminJson({ error: 'Could not update history. Please try again.' }, 503);
  }
};
export const PUT = POST;
export const DELETE = POST;
