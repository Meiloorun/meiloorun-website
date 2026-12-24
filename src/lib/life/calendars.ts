import ical, { type VEvent } from 'node-ical';
import { trackerRuntime } from '../trackers/trackerRuntime.mjs';
import { londonDateKey } from '../dates.ts';
import { lifeDayStart } from './lifeDates.ts';
import type { LifeDay, LifeEvent, LifeSourceState } from './lifeTypes.ts';

const text = (value: unknown): string => typeof value === 'string' ? value :
  value && typeof value === 'object' && 'val' in value && typeof value.val === 'string' ? value.val : '';

export async function calendarLifeDays(source: string, days: LifeDay[]): Promise<LifeDay[]> {
  if (!source.includes('BEGIN:VCALENDAR')) throw new Error('Invalid calendar feed');
  // The parser's warnings can contain raw feed values. Keep this strictly synchronous
  // so warning suppression cannot extend into another request's asynchronous work.
  const previousWarn = console.warn;
  let parsed;
  try { console.warn = () => {}; parsed = ical.sync.parseICS(source); }
  finally { console.warn = previousWarn; }
  const from = lifeDayStart(days[0].date);
  const last = new Date(`${days.at(-1)!.date}T12:00:00Z`);
  last.setUTCDate(last.getUTCDate() + 1);
  const until = lifeDayStart(londonDateKey(last));
  const result = days.map(day => ({ ...day, events: [] as LifeEvent[] }));
  for (const component of Object.values(parsed)) {
    if (component?.type !== 'VEVENT') continue;
    const event = component as VEvent;
    if (event.type !== 'VEVENT' || event.status === 'CANCELLED' || !(event.start instanceof Date) || !Number.isFinite(event.start.getTime())) continue;
    for (const instance of ical.expandRecurringEvent(event, { from, to: new Date(until.getTime() - 1), expandOngoing: true })) {
      if (instance.event.status === 'CANCELLED') continue;
      const start = instance.start, end = instance.end;
      if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) continue;
      const entry: LifeEvent = { id: `${event.uid}:${start.toISOString()}`, title: text(instance.summary) || 'Untitled event',
        start: start.toISOString(), end: end.toISOString(), allDay: instance.isFullDay };
      for (const [index, day] of result.entries()) {
        const dayStart = lifeDayStart(day.date);
        const dayEnd = index + 1 < result.length ? lifeDayStart(result[index + 1].date) : until;
        // Date-only values are floating calendar dates; their end date is exclusive.
        const overlaps = entry.allDay
          ? day.date >= start.toISOString().slice(0, 10) && day.date < end.toISOString().slice(0, 10)
          : start < dayEnd && (end > dayStart || (end.getTime() === start.getTime() && start >= dayStart));
        if (overlaps) day.events.push(entry);
      }
    }
  }
  for (const day of result) day.events.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start));
  return result;
}

/** Discover named calendars; existing numeric suffixes and the original setting also work. */
export function lifeCalendarFeeds(env: Record<string, unknown>): { key: string; url: string }[] {
  const keys = Object.keys(env).filter(key => /^LIFE_CALENDAR_ICS_URL(?:_.+)?$/.test(key))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const seen = new Set<string>();
  return keys.flatMap(key => {
    const url = typeof env[key] === 'string' ? env[key].trim() : '';
    if (!url || seen.has(url)) return [];
    seen.add(url);
    return [{ key, url }];
  });
}

async function loadLifeCalendar(feed: string, days: LifeDay[]): Promise<{ state: LifeSourceState; days: LifeDay[] }> {
  try {
    const url = new URL(feed);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid calendar URL');
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(20000), headers: { Accept: 'text/calendar' } });
    if (!response.ok || !response.body) throw new Error('Calendar request failed');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > 10 * 1024 * 1024) { await reader.cancel(); throw new Error('Calendar exceeds size limit'); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    return { state: 'ready', days: await calendarLifeDays(Buffer.concat(chunks).toString('utf8'), days) };
  } catch {
    console.warn('Life calendar feed unavailable; check subscription configuration and connectivity.');
    return { state: 'unavailable', days };
  }
}

export async function loadLifeCalendars(days: LifeDay[]): Promise<{ state: LifeSourceState; days: LifeDay[] }> {
  const feeds = lifeCalendarFeeds(trackerRuntime()?.env || {});
  if (!feeds.length) return { state: 'unconfigured', days };
  const merged = days.map(day => ({ ...day, events: [] as LifeEvent[] }));
  let loaded = 0;
  for (let offset = 0; offset < feeds.length; offset += 3) {
    const batch = feeds.slice(offset, offset + 3);
    const results = await Promise.allSettled(batch.map(feed => loadLifeCalendar(feed.url, days)));
    for (const [index, result] of results.entries()) {
      if (result.status !== 'fulfilled' || result.value.state !== 'ready') continue;
      loaded++;
      for (const [dayIndex, day] of result.value.days.entries()) {
        merged[dayIndex].events.push(...day.events.map(event => ({ ...event, id: `${batch[index].key}:${event.id}` })));
      }
    }
  }
  for (const day of merged) day.events.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start));
  return { state: loaded === feeds.length ? 'ready' : loaded ? 'partial' : 'unavailable', days: merged };
}
