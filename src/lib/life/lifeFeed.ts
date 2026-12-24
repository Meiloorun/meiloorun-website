import { londonTimeZone } from '../dates.ts';
import { lifeDays } from './lifeDates.ts';
import { loadLifeCalendars } from './calendars.ts';
import { groupTasks, loadLifeTasks } from './tasks.ts';
import type { LifeData } from './lifeTypes.ts';

/** Calendar subscriptions stay live; tasks use a one-minute database cache. */
export async function loadLifeData(now = new Date(), { refreshTasks = false } = {}): Promise<LifeData> {
  const days = lifeDays(now);
  const [tasks, calendar] = await Promise.all([loadLifeTasks(now.getTime(), refreshTasks), loadLifeCalendars(days)]);
  const { byDate, overdue } = groupTasks(tasks.tasks, days[0].date);
  return {
    checkedAt: new Date().toISOString(),
    timeZone: londonTimeZone,
    days: calendar.days.map(day => ({ ...day, tasks: byDate.get(day.date) ?? [] })),
    overdue,
    undated: byDate.get(undefined) ?? [],
    tasksState: tasks.state,
    calendarState: calendar.state,
  };
}
