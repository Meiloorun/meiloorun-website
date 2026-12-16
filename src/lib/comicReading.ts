import { and, asc, count, eq, ilike, inArray, notExists, or, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { databaseConnection } from '../db/client.ts';
import { comicEvents, comicEventIssues as links, comicIssues } from '../db/schema.ts';
import { setting } from './trackerRuntime.mjs';
import type { ReadingPage, ReadingSummary } from './comicReadingTypes.ts';

export function readingDatabase() {
  const url = setting('DATABASE_URL');
  if (!url) throw new Error('Reading database is not configured');
  return databaseConnection(url).db;
}

export async function readingSummary(db: NodePgDatabase): Promise<ReadingSummary> {
  const rows = await db.select({
    id: comicIssues.chapter, title: comicIssues.chapterTitle, sourceUrl: comicIssues.sourceUrl,
    total: count().as('total_count'), read: sql<number>`count(*) filter (where ${comicIssues.isRead})`.mapWith(Number).as('read_count'),
    readThisMonth: sql<number>`count(*) filter (where ${comicIssues.isRead}
      and date_trunc('month', ${comicIssues.readAt} at time zone 'Europe/London')
        = date_trunc('month', now() at time zone 'Europe/London'))`.mapWith(Number),
  }).from(comicIssues).where(eq(comicIssues.active, true))
    .groupBy(comicIssues.chapter, comicIssues.chapterTitle, comicIssues.sourceUrl, comicIssues.chapterOrder)
    .orderBy(asc(comicIssues.chapterOrder));
  return {
    chapters: rows.map(({ id, title, sourceUrl, total, read }) => ({ id, title, sourceUrl, total, read })),
    total: rows.reduce((n, row) => n + row.total, 0),
    read: rows.reduce((n, row) => n + row.read, 0),
    readThisMonth: rows.reduce((n, row) => n + row.readThisMonth, 0),
  };
}

// Only expose the UK calendar date on the public checklist.
const readDate = sql<string | null>`to_char(${comicIssues.readAt} AT TIME ZONE 'Europe/London', 'YYYY-MM-DD')`;

const pageSize = 75;

function readingEntries(db: NodePgDatabase, params: URLSearchParams) {
  const query = (params.get('q') || '').trim().slice(0, 150);
  const chapter = params.get('chapter');
  const status = params.get('status');
  const pattern = query ? `%${query.replace(/[\\%_]/g, '\\$&')}%` : undefined;
  const matches = and(eq(comicIssues.active, true),
    status === 'read' || status === 'unread' ? eq(comicIssues.isRead, status === 'read') : undefined);
  const titleMatch = pattern ? ilike(comicIssues.title, pattern) : undefined;
  const eventMatch = pattern ? or(titleMatch, ilike(comicEvents.title, pattern)) : undefined;

  // Paginate top-level entries so an event never breaks across pages. A shared
  // issue can also have a standalone appearance in a different chapter.
  const membership = db.select({ id: links.issueId }).from(links)
    .innerJoin(comicEvents, eq(comicEvents.id, links.eventId))
    .where(and(eq(links.issueId, comicIssues.id), eq(comicEvents.chapter, comicIssues.chapter)));
  const standalone = db.select({ id: comicIssues.id, position: comicIssues.position,
    unread: sql<boolean>`not ${comicIssues.isRead}`.as('unread'),
    isEvent: sql<boolean>`false`.as('is_event') }).from(comicIssues)
    .where(and(matches, titleMatch, chapter ? eq(comicIssues.chapter, chapter) : undefined, notExists(membership)));
  const groups = db.select({ id: comicEvents.id, position: comicEvents.position,
    unread: sql<boolean>`bool_or(not ${comicIssues.isRead})`.as('unread'),
    isEvent: sql<boolean>`true`.as('is_event') }).from(comicEvents)
    .innerJoin(links, eq(links.eventId, comicEvents.id))
    .innerJoin(comicIssues, eq(comicIssues.id, links.issueId))
    .where(and(matches, eventMatch, chapter ? eq(comicEvents.chapter, chapter) : undefined))
    .groupBy(comicEvents.id);
  const entries = standalone.unionAll(groups).as('entries');
  return { entries, matches, eventMatch };
}

async function nextUnread(db: NodePgDatabase): Promise<ReadingPage['next']> {
  // Number the unfiltered list before looking for unread entries. Each event takes one slot.
  const { entries } = readingEntries(db, new URLSearchParams());
  const ranked = db.select({
    id: entries.id, isEvent: entries.isEvent, unread: entries.unread,
    rank: sql<number>`row_number() over (order by ${entries.position}, ${entries.id})`.mapWith(Number).as('rank'),
  }).from(entries).as('ranked');
  const [entry] = await db.select().from(ranked).where(eq(ranked.unread, true)).orderBy(ranked.rank).limit(1);
  if (!entry) return null;

  const page = Math.ceil(entry.rank / pageSize);
  const fields = { id: comicIssues.id, title: comicIssues.title, year: comicIssues.year };
  if (entry.isEvent) {
    const [issue] = await db.select({ ...fields, chapter: comicEvents.chapter, eventTitle: comicEvents.title })
      .from(links).innerJoin(comicEvents, eq(comicEvents.id, links.eventId))
      .innerJoin(comicIssues, eq(comicIssues.id, links.issueId))
      .where(and(eq(links.eventId, entry.id), eq(comicIssues.active, true), eq(comicIssues.isRead, false)))
      .orderBy(links.position).limit(1);
    return issue ? { ...issue, eventId: entry.id, page } : null;
  }
  const [issue] = await db.select({ ...fields, chapter: comicIssues.chapter }).from(comicIssues)
    .where(eq(comicIssues.id, entry.id));
  return issue ? { ...issue, eventId: null, eventTitle: null, page } : null;
}

export async function readingPage(db: NodePgDatabase, params: URLSearchParams): Promise<ReadingPage> {
  const requested = Number(params.get('page') || 1);
  const page = Number.isSafeInteger(requested) && requested > 0 ? Math.min(requested, 100000) : 1;
  const { entries, matches, eventMatch } = readingEntries(db, params);
  const [{ total }] = await db.select({ total: count() }).from(entries);
  const boundedPage = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
  const rows = await db.select().from(entries).orderBy(asc(entries.position), asc(entries.id))
    .limit(pageSize).offset((boundedPage - 1) * pageSize);

  const issueFields = { id: comicIssues.id, title: comicIssues.title, year: comicIssues.year,
    description: comicIssues.description, readingNote: comicIssues.readingNote, readDate,
    chapter: comicIssues.chapter, position: comicIssues.position, readerUrl: comicIssues.readerUrl, isRead: comicIssues.isRead };
  const issueIds = rows.filter(row => !row.isEvent).map(row => row.id);
  const eventIds = rows.filter(row => row.isEvent).map(row => row.id);
  const issues = issueIds.length ? await db.select(issueFields).from(comicIssues)
    .where(inArray(comicIssues.id, issueIds)).orderBy(asc(comicIssues.position)) : [];
  const events: ReadingPage['events'] = [];
  if (eventIds.length) {
    const cards = await db.select().from(comicEvents).where(inArray(comicEvents.id, eventIds));
    // Filters narrow the displayed issues, while progress always covers the whole event.
    const members = await db.select({ eventId: links.eventId, issue: issueFields,
      visible: sql<boolean>`${and(matches, eventMatch)}` }).from(links)
      .innerJoin(comicIssues, eq(comicIssues.id, links.issueId))
      .innerJoin(comicEvents, eq(comicEvents.id, links.eventId))
      .where(and(inArray(links.eventId, eventIds), eq(comicIssues.active, true)))
      .orderBy(asc(links.position));
    for (const card of cards) {
      const all = members.filter(member => member.eventId === card.id);
      events.push({ ...card, total: all.length, read: all.filter(member => member.issue.isRead).length,
        issues: all.filter(member => member.visible).map(member => member.issue) });
    }
  }
  return { summary: await readingSummary(db), next: await nextUnread(db), issues, events, total, page: boundedPage, pageSize };
}

export async function markComicRead(db: NodePgDatabase, id: string, isRead: boolean, selectedDate?: string) {
  const timestamp = selectedDate
    ? sql`(${selectedDate}::date + time '12:00') AT TIME ZONE 'Europe/London'`
    : sql`case when ${comicIssues.isRead} then coalesce(${comicIssues.readAt}, now()) else now() end`;
  const [issue] = await db.update(comicIssues).set({
    isRead,
    readAt: isRead ? timestamp : null,
  }).where(and(eq(comicIssues.id, id), eq(comicIssues.active, true)))
    .returning({ id: comicIssues.id, isRead: comicIssues.isRead, readDate });
  return issue;
}

