import { sql } from 'drizzle-orm';
import { boolean, check, date, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

export const dailyResults = pgTable('daily_results', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  gameId: text('game_id').notNull(),
  playedOn: date('played_on').notNull(),
  puzzle: text('puzzle').notNull().default(''),
  score: text('score').notNull(),
  grid: text('grid').notNull().default(''),
  submission: text('submission').notNull().default(''),
  answers: jsonb('answers').$type<string[]>().notNull().default([]),
  data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, table => [uniqueIndex('daily_game_date').on(table.gameId, table.playedOn)]);

/** A single row for owner-managed site settings, independent of cached API data. */
export const siteSettings = pgTable('site_settings', {
  id: text('id').primaryKey().default('main'),
  mainGameId: integer('main_game_id'),
  musicProvider: text('music_provider', { enum: ['listenbrainz', 'lastfm'] }).default('listenbrainz').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, table => [
  check('site_settings_singleton', sql`${table.id} = 'main'`),
  check('site_settings_positive_game_id', sql`${table.mainGameId} > 0`),
  check('site_settings_music_provider', sql`${table.musicProvider} in ('listenbrainz', 'lastfm')`),
]);

/** Private tracker snapshots, retry state, and Simkl synchronization records. */
export const trackerCache = pgTable('tracker_cache', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<unknown>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/** Personal progress is durable application data, independent of tracker caches. */
export const comicIssues = pgTable('comic_issues', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  year: text('year'),
  chapter: text('chapter').notNull(),
  chapterTitle: text('chapter_title').notNull(),
  chapterOrder: integer('chapter_order').notNull(),
  position: integer('position').notNull(),
  sourceUrl: text('source_url').notNull(),
  readerUrl: text('reader_url'),
  description: text('description'),
  readingNote: text('reading_note'),
  isRead: boolean('is_read').default(false).notNull(),
  readAt: timestamp('read_at', { withTimezone: true }),
  active: boolean('active').default(true).notNull(),
}, table => [index('comic_issues_order_idx').on(table.active, table.chapterOrder, table.position)]);

export const comicEvents = pgTable('comic_events', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  characters: text('characters'),
  description: text('description'),
  sourceUrl: text('source_url').notNull(),
  imageUrl: text('image_url'),
  chapter: text('chapter').notNull(),
  position: integer('position').notNull(),
});

export const comicEventIssues = pgTable('comic_event_issues', {
  eventId: text('event_id').notNull().references(() => comicEvents.id, { onDelete: 'cascade' }),
  issueId: text('issue_id').notNull().references(() => comicIssues.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
}, table => [
  primaryKey({ columns: [table.eventId, table.issueId] }),
  index('comic_event_issues_issue_idx').on(table.issueId),
]);

/** One fixed administrator; these rows represent browser sessions, not users. */
export const adminSessions = pgTable('admin_sessions', {
  id: text('id').primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  credentialKey: text('credential_key').notNull(),
  label: text('label').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, table => [index('admin_sessions_expiry_idx').on(table.expiresAt)]);

/** Persistent throttling and replay prevention survive restarts and multiple instances. */
export const adminAuthState = pgTable('admin_auth_state', {
  credentialKey: text('credential_key').primaryKey(),
  lastTotpStep: integer('last_totp_step').default(-1).notNull(),
  failures: integer('failures').default(0).notNull(),
  windowStartedAt: timestamp('window_started_at', { withTimezone: true }).defaultNow().notNull(),
  blockedUntil: timestamp('blocked_until', { withTimezone: true }),
  usedRecoveryHashes: jsonb('used_recovery_hashes').$type<string[]>().default([]).notNull(),
});
