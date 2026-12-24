import { londonTimeZone, londonDateKey } from '../dates.ts';
import type { LifeDay } from './lifeTypes.ts';

export function lifeDays(now: Date): LifeDay[] {
  const today = londonDateKey(now);
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(`${today}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + index);
    return { date: londonDateKey(date), label: new Intl.DateTimeFormat('en-GB', {
      timeZone: londonTimeZone, weekday: 'long', day: 'numeric', month: 'short',
    }).format(date), events: [], tasks: [] };
  });
}

/** London midnight precedes its DST transitions, which happen later in the day. */
export function lifeDayStart(key: string): Date {
  const midnight = new Date(`${key}T00:00:00Z`);
  const offset = new Intl.DateTimeFormat('en-GB', { timeZone: londonTimeZone, timeZoneName: 'longOffset' })
    .formatToParts(midnight).find(part => part.type === 'timeZoneName')?.value;
  const match = offset?.match(/^GMT([+-])(\d{2}):(\d{2})$/);
  const minutes = match ? (Number(match[2]) * 60 + Number(match[3])) * (match[1] === '+' ? 1 : -1) : 0;
  return new Date(midnight.getTime() - minutes * 60000);
}
