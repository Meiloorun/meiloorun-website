import { createHash } from 'node:crypto';
import { setting } from '../trackers/trackerRuntime.mjs';
import { trackerRequest } from '../trackers/trackerRequest.mjs';
import { calendarDateKey, londonTimeZone, londonDateKey } from '../dates.ts';
import { readCache, writeCache } from '../cache/cacheStorage.mjs';
import type { LifeSourceState, LifeTask } from './lifeTypes.ts';

const clock = new Intl.DateTimeFormat('en-GB', { timeZone: londonTimeZone, hour: '2-digit', minute: '2-digit' });
interface TickTask { id?: string; title?: string; status?: number; dueDate?: string; startDate?: string; timeZone?: string; isAllDay?: boolean; priority?: number; repeatFlag?: string }
export function normalizeLifeTask(task: TickTask, list: string, projectId: string): LifeTask | undefined {
  if (typeof task?.id !== 'string' || typeof task.title !== 'string' || !task.id || !task.title || task.status === 2) return undefined;
  const value = task.dueDate || task.startDate;
  const date = value ? new Date(value) : undefined;
  const validDate = date && Number.isFinite(date.getTime()) ? date : undefined;
  let day = validDate ? londonDateKey(validDate) : undefined;
  if (validDate && task.isAllDay) {
    // A timestamp at local midnight can have yesterday's date in its UTC form.
    // Resolve it in the task's own timezone; a date-only value needs no conversion.
    if (/^\d{4}-\d{2}-\d{2}$/.test(value!)) day = value;
    else {
      try {
        day = calendarDateKey(validDate, task.timeZone || londonTimeZone);
      } catch { /* Missing/invalid provider timezone falls back to the London date above. */ }
    }
  }
  return { id: `${projectId}:${task.id}`, title: task.title, list,
    href: `https://ticktick.com/webapp/#p/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(task.id)}`,
    day,
    time: validDate && !task.isAllDay ? clock.format(validDate) : undefined,
    priority: task.priority || 0, recurring: !!task.repeatFlag };
}

type TaskFeed = { state: LifeSourceState; tasks: LifeTask[] };

export function groupTasks(tasks: LifeTask[], today: string) {
  const sorted = tasks.toSorted((a, b) => (a.day || '9999').localeCompare(b.day || '9999') ||
    (a.time || '').localeCompare(b.time || '') || b.priority - a.priority || a.title.localeCompare(b.title));
  return {
    byDate: Map.groupBy(sorted, task => task.day),
    overdue: sorted.filter(task => task.day && task.day < today),
  };
}

type TaskSnapshot = { version: 1; feed: TaskFeed; expiresAt: number };
const taskCacheDuration = 60000;
const pendingTasks = new Map<string, Promise<TaskFeed>>();

/** Cache normalized tasks, scoped to the configured credential; never store the API key. */
export async function loadLifeTasks(now: number, refresh: boolean): Promise<TaskFeed> {
  const credential = setting('TICKTICK_API_KEY')?.trim().replace(/^Bearer\s+/i, '');
  if (!credential) return { state: 'unconfigured', tasks: [] };
  const cacheKey = `life/ticktick/v1/${createHash('sha256').update(credential).digest('hex')}`;
  // An overlapping live fetch also satisfies a manual refresh.
  if (pendingTasks.has(cacheKey)) return pendingTasks.get(cacheKey)!;
  const task = (async (): Promise<TaskFeed> => {
    let cached: TaskSnapshot | undefined;
    try {
      cached = await readCache(cacheKey) as TaskSnapshot | undefined;
      if (cached?.version !== 1) cached = undefined;
    } catch { console.warn('TickTick task cache could not be read.'); }
    if (!refresh && cached && cached.expiresAt > now) return cached.feed;
    const live = await fetchLifeTasks(credential);
    // Keep a complete saved list if some project requests fail during a refresh.
    const feed: TaskFeed = (live.state === 'unavailable' || live.state === 'partial') && cached && cached.feed.state !== 'unavailable'
      ? { ...cached.feed, state: 'stale' } : live;
    try { await writeCache(cacheKey, { version: 1, feed, expiresAt: now + taskCacheDuration }); }
    catch { console.warn('TickTick task cache could not be saved.'); }
    return feed;
  })();
  pendingTasks.set(cacheKey, task);
  try { return await task; }
  finally { pendingTasks.delete(cacheKey); }
}

async function fetchLifeTasks(key: string): Promise<TaskFeed> {
  const get = (path: string) => trackerRequest(`https://api.ticktick.com/open/v1/${path}`, {
    cache: 'no-store', headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
  }, { includeErrorMessages: false, timeout: 15000 });
  try {
    const projects: unknown = await get('project');
    if (!Array.isArray(projects)) throw new Error('Invalid lists response');
    const tasks: LifeTask[] = [];
    let failed = 0;
    // Small batches keep a large account from issuing all project requests at once.
    for (let offset = 0; offset < projects.length; offset += 3) {
      const results = await Promise.allSettled(projects.slice(offset, offset + 3).map(async project => {
        if (typeof project.id !== 'string' || !project.id) throw new Error('Invalid project');
        const data = await get(`project/${encodeURIComponent(project.id)}/data`);
        if (!Array.isArray(data.tasks)) throw new Error('Invalid tasks response');
        const name = typeof project.name === 'string' ? project.name : project.name?.val;
        const list = typeof name === 'string' && name ? name : 'TickTick';
        return data.tasks.flatMap((task: TickTask) => {
          const entry = normalizeLifeTask(task, list, project.id);
          return entry ? [entry] : [];
        });
      }));
      for (const result of results) {
        if (result.status === 'fulfilled') tasks.push(...result.value); else failed++;
      }
    }
    return { state: failed ? failed === projects.length ? 'unavailable' : 'partial' : 'ready', tasks };
  } catch {
    // Task titles, tokens, private URLs and raw provider errors never enter logs.
    console.warn('Life task feed unavailable; check TickTick configuration and connectivity.');
    return { state: 'unavailable', tasks: [] };
  }
}
