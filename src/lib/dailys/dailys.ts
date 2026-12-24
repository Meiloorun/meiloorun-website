import { and, count, desc, eq, max } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { dailyResults } from '../../db/schema.ts';
import { dailys, findDaily } from '../../dailys/index.ts';
import { answerError, cleanAnswers, parseSubmission } from './dailyFormat.ts';
import { todayInLondon } from '../dates.ts';

export type DailyHistory = Awaited<ReturnType<typeof dailyHistory>>;
export type DailyResult = DailyHistory['results'][number];

export async function dailyHistory(db: NodePgDatabase, params: URLSearchParams, canEdit = false) {
  const totals = await db.select({
    id: dailyResults.gameId, total: count(), latest: max(dailyResults.playedOn),
  }).from(dailyResults).groupBy(dailyResults.gameId);
  const games = dailys.map(({ id, name }) => {
    const stats = totals.find(row => row.id === id);
    return { id, name, total: stats?.total ?? 0, latest: stats?.latest ?? null };
  });
  const game = games.find(row => row.id === params.get('game')) ?? games[0];
  const size = 25;
  const pages = Math.max(1, Math.ceil(game.total / size));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(params.get('page')) || 1)));
  const { playedOn, puzzle, score, grid, answers, data, submission } = dailyResults;
  const results = await db.select({ playedOn, puzzle, score, grid, answers, data,
    ...(canEdit ? { submission, id: dailyResults.id } : {}),
  }).from(dailyResults).where(eq(dailyResults.gameId, game.id))
    .orderBy(desc(playedOn)).limit(size).offset((page - 1) * size);
  return { games, game, results, page, pages };
}

export class DailyInputError extends Error {}

function dailyTarget(body: Record<string, unknown>) {
  const game = findDaily(body.gameId);
  if (!game) throw new DailyInputError('Select a game.');
  const playedOn = body.playedOn;
  if (typeof playedOn !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(playedOn)
    || !Number.isFinite(Date.parse(playedOn)) || new Date(playedOn).toISOString().slice(0, 10) !== playedOn
    || playedOn > todayInLondon()) throw new DailyInputError('Choose a valid date up to today.');
  const where = and(eq(dailyResults.gameId, game.id), eq(dailyResults.playedOn, playedOn));
  return { game, playedOn, where };
}

export async function deleteDaily(db: NodePgDatabase, body: Record<string, unknown>) {
  const { game, where } = dailyTarget(body);
  const id = body.id;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) throw new DailyInputError('Select a result.');
  const [deleted] = await db.delete(dailyResults).where(and(where, eq(dailyResults.id, id)))
    .returning({ id: dailyResults.id });
  if (!deleted) throw new DailyInputError('Result not found. Reload the history.');
  return game.id;
}

export async function saveDaily(db: NodePgDatabase, body: Record<string, unknown>, edit: boolean) {
  const { game, playedOn, where } = dailyTarget(body);
  const gameId = game.id;
  const input = body.answers ?? [];
  if (!Array.isArray(input) || input.some(value => typeof value !== 'string')) {
    throw new DailyInputError('Invalid answers.');
  }
  const answers = cleanAnswers(input);
  // Answer-only edits use the saved grid even if the original share format has changed.
  if (edit && body.submission === undefined) {
    if (!Array.isArray(body.answers)) throw new DailyInputError('Expected answers.');
    const [stored] = await db.select().from(dailyResults).where(where);
    if (!stored) throw new DailyInputError('Result not found.');
    const error = answerError(game, stored, answers);
    if (error) throw new DailyInputError(error);
    const [updated] = await db.update(dailyResults).set({ answers, updatedAt: new Date() })
      .where(and(eq(dailyResults.id, stored.id), eq(dailyResults.submission, stored.submission)))
      .returning({ id: dailyResults.id });
    if (!updated) throw new DailyInputError('Result changed. Reload the history.');
    return gameId;
  }
  const submission = body.submission;
  if (typeof submission !== 'string') throw new DailyInputError('Paste a result.');
  const result = parseSubmission(game, submission);
  if (!result) throw new DailyInputError(`Check the pasted ${game.name} result.`);
  const error = answerError(game, result, answers);
  if (error) throw new DailyInputError(error);
  const fields = { ...result, data: result.data ?? {}, submission, answers, updatedAt: new Date() };
  const [saved] = edit
    ? await db.update(dailyResults).set(fields).where(where).returning()
    : await db.insert(dailyResults).values({ ...fields, gameId, playedOn }).onConflictDoNothing().returning();
  if (!saved) throw new DailyInputError(edit ? 'Result not found.' : 'Already logged for this date. Use Edit on the existing result.');
  return gameId;
}
