import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import { comicEvents, comicEventIssues, comicIssues } from '../src/db/schema.ts';
import { markComicRead, readingPage, readingSummary } from '../src/lib/comics/comicReading.ts';
import { marvelSource } from '../src/lib/comics/comicReadingTypes.ts';
import { withTrackerRuntime } from '../src/lib/trackers/trackerRuntime.mjs';
import { PUT } from '../src/pages/api/comics/reading.ts';

const issue = (id, position = 1, chapter = 'part-1') => ({
  id, title: `Example #${position}`, year: '2000', chapter, chapterTitle: chapter,
  chapterOrder: chapter === 'part-1' ? 0 : 1, position, sourceUrl: marvelSource, readerUrl: null,
});

test('comic migrations, read/unread changes, filters and pagination persist personal progress', async () => {
  const client = new PGlite();
  const db = drizzle(client);
  try {
    await migrate(db, { migrationsFolder: './drizzle' });
    const seeded = await readingSummary(db);
    assert.equal(seeded.total, 20020, 'The catalogue includes the missing event tie-ins');
    const { rows: [notes] } = await client.query(`
      SELECT count(description)::int AS descriptions, count(reading_note)::int AS instructions,
             count(DISTINCT position)::int AS positions FROM comic_issues
    `);
    assert.deepEqual(notes, { descriptions: 283, instructions: 38, positions: seeded.total });
    const firstPage = await readingPage(db, new URLSearchParams());
    assert.equal(firstPage.next.id, firstPage.issues[0].id);
    assert.equal(firstPage.next.page, 1);
    const strange = firstPage.issues.find(row => row.id === 'strange-tales-110');
    assert.match(strange.readingNote, /#110-128/);
    assert.equal(strange.description, 'First appearance of Doctor Strange');
    const { rows: [counts] } = await client.query(`
      SELECT count(DISTINCT event_id)::int AS events, count(*)::int AS links,
             count(DISTINCT issue_id)::int AS issues FROM comic_event_issues
    `);
    assert.deepEqual(counts, { events: 137, links: 4994, issues: 4980 });
    const civilWar = new URLSearchParams({ q: 'Civil War', chapter: '/marvel/marvel-master-reading-order-part-8/' });
    const card = (await readingPage(db, civilWar)).events.find(event => event.title === 'Civil War');
    assert.equal(card.issues.length, 132);
    assert.equal(card.issues[0].id, 'amazing-spider-man-529');
    await markComicRead(db, 'civil-war-1', true, '2024-03-25');
    civilWar.set('status', 'read');
    const filtered = await readingPage(db, civilWar);
    assert.equal(filtered.issues.length, 0);
    assert.equal(filtered.events[0].read, 1);
    assert.equal(filtered.events[0].total, 132);
    assert.deepEqual(filtered.events[0].issues.map(issue => issue.readDate), ['2024-03-25']);
    await markComicRead(db, 'civil-war-1', false);
    await markComicRead(db, 'civil-war-the-initiative-1', true, '2024-03-26');
    const shared = await readingPage(db, new URLSearchParams({ status: 'read' }));
    assert.equal(shared.summary.read, 1, 'Shared issues count once in overall progress');
    assert.deepEqual(shared.events.map(event => event.title).sort(), ['Civil War', 'The Initiative']);
    assert.ok(shared.events.every(event => event.read === 1 && event.issues[0].readDate === '2024-03-26'));
    await markComicRead(db, 'civil-war-the-initiative-1', false);
    const crossover = await readingPage(db, new URLSearchParams({ q: '2099', chapter: '/marvel/marvel-master-reading-order-part-11/' }));
    assert.equal(crossover.events.find(event => event.title === '2099').total, 14);
    const [firstIssue] = await db.select({ id: comicIssues.id }).from(comicIssues).limit(1);
    await markComicRead(db, firstIssue.id, true);
    await migrate(db, { migrationsFolder: './drizzle' });
    const migratedAgain = await readingSummary(db);
    assert.equal(migratedAgain.total, seeded.total, 'Repeated deployments do not duplicate issues');
    assert.equal(migratedAgain.read, 1, 'Repeated deployments preserve reading progress');
    await db.delete(comicIssues); // The following assertions use a small, isolated test catalogue.
    await db.insert(comicIssues).values([issue('a'), issue('b', 2), issue('c', 3, 'part-2'), { ...issue('archived'), active: false }]);
    const saved = await markComicRead(db, 'a', true);
    assert.match(saved.readDate, /^\d{4}-\d{2}-\d{2}$/);
    const [read] = await db.select().from(comicIssues).where(eq(comicIssues.id, 'a'));
    assert.ok(read.readAt instanceof Date);
    const summary = await readingSummary(db);
    assert.equal(summary.total, 3);
    assert.equal(summary.read, 1);
    assert.equal(summary.readThisMonth, 1);
    assert.equal(summary.chapters[0].read, 1);
    const unread = await readingPage(db, new URLSearchParams('status=unread&chapter=part-1'));
    assert.deepEqual(unread.issues.map(row => row.id), ['b']);
    assert.equal((await readingPage(db, new URLSearchParams('q=Example%20%232'))).total, 1);
    assert.equal((await readingPage(db, new URLSearchParams('q=%25'))).total, 0);
    assert.equal(await markComicRead(db, 'archived', true), undefined);
    assert.equal(await markComicRead(db, 'missing', true), undefined);
    const summerEvening = new Date('2025-06-15T23:30:00Z');
    await db.update(comicIssues).set({ readAt: summerEvening }).where(eq(comicIssues.id, 'a'));
    assert.equal((await markComicRead(db, 'a', true)).readDate, '2025-06-16');
    assert.equal((await markComicRead(db, 'a', true, '2024-02-29')).readDate, '2024-02-29');
    const edited = await readingPage(db, new URLSearchParams('status=read'));
    assert.equal(edited.issues[0].readDate, '2024-02-29');
    assert.equal(edited.summary.readThisMonth, 0, 'Backdating a read issue removes it from this month');
    assert.equal(edited.summary.read, 1);
    await markComicRead(db, 'a', false);
    const [reset] = await db.select().from(comicIssues).where(eq(comicIssues.id, 'a'));
    assert.equal(reset.readAt, null);
    assert.equal((await readingSummary(db)).read, 0);
    await markComicRead(db, 'a', true);
    const restored = await readingPage(db, new URLSearchParams('status=read'));
    assert.equal(restored.issues[0].readDate, saved.readDate);
    await db.insert(comicIssues).values(Array.from({ length: 80 }, (_, i) => issue(`page-${i}`, i + 4)));
    const last = await readingPage(db, new URLSearchParams('page=999999999'));
    assert.equal(last.page, 2);
    assert.equal(last.issues.length, 8);
    await db.update(comicIssues).set({ isRead: true });
    assert.equal((await readingPage(db, new URLSearchParams())).next, null);
    await markComicRead(db, 'page-72', false);
    await markComicRead(db, 'page-73', false);
    const filteredPage = await readingPage(db, new URLSearchParams('chapter=part-2&status=read&q=Example'));
    assert.equal(filteredPage.next.id, 'page-72');
    assert.equal(filteredPage.next.page, 2, 'The global jump ignores active filters');
    await db.insert(comicEvents).values({ id: 'test-event', title: 'Test event', position: 76,
      chapter: 'part-1', sourceUrl: marvelSource });
    await db.insert(comicEventIssues).values([
      { eventId: 'test-event', issueId: 'page-73', position: 1 },
      { eventId: 'test-event', issueId: 'page-72', position: 2 },
    ]);
    const resume = (await readingPage(db, new URLSearchParams())).next;
    assert.equal(resume.id, 'page-73', 'Use the event’s own reading order');
    assert.equal(resume.eventId, 'test-event');
    assert.equal(resume.page, 2);
    await markComicRead(db, 'page-73', true);
    const destination = await readingPage(db, new URLSearchParams({ page: String(resume.page) }));
    assert.equal(destination.events[0].id, resume.eventId);
    assert.equal(destination.next.id, 'page-72');
  } finally { await client.close(); }
});

test('editing requires an admin session and validates JSON', async () => {
  const request = (body, contentType = 'application/json') => ({ request: new Request('https://example.test/api/comics/reading', {
    method: 'PUT', headers: { 'Content-Type': contentType, Origin: 'https://example.test' }, body: JSON.stringify(body),
  }), locals: { adminSession: { id: 'synthetic-session' } } });
  const run = task => withTrackerRuntime({ env: {} }, task);
  const anonymous = request({ id: 'a', isRead: true });
  anonymous.locals.adminSession = null;
  assert.equal((await run(() => PUT(anonymous))).status, 401);
  assert.equal((await run(() => PUT(request({ id: 'a', isRead: true }, 'text/plain')))).status, 415);
  assert.equal((await run(() => PUT(request({ id: 'a', isRead: 'yes' })))).status, 400);
  assert.equal((await run(() => PUT(request({ id: '', isRead: true })))).status, 400);
  for (const readDate of ['2025-02-29', '9999-01-01', '2024-13-01', 'yesterday', null, 123]) {
    assert.equal((await run(() => PUT(request({ id: 'a', isRead: true, readDate })))).status, 400);
  }
  assert.equal((await run(() => PUT(request({ id: 'a', isRead: false, readDate: '2024-02-29' })))).status, 400);
  const response = await run(() => PUT(request({ id: 'a', isRead: true })));
  assert.equal(response.status, 503, 'An authorized request reaches the database layer, which has no URL in this test');
  assert.deepEqual(await response.json(), { error: 'Could not save reading progress. Please retry.' });
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
});
