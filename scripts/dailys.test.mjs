import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { dailys, findDaily } from '../src/dailys/index.ts';
import { parseSubmission, answerError } from '../src/lib/dailys/dailyFormat.ts';
import { dailyHistory, deleteDaily, saveDaily } from '../src/lib/dailys/dailys.ts';
import { POST, PUT, DELETE } from '../src/pages/api/dailys.ts';

const krillion = findDaily('krillion');
const wordle = findDaily('wordle');
const sample = 'Krillion #162 🦐\r\n330\r\n\r\n🐟🐟🦑🦑🐟🦑🦑';

test('registered IDs are unique and Krillion labels each catch', () => {
  assert.equal(new Set(dailys.map(game => game.id)).size, dailys.length);
  const result = parseSubmission(krillion, sample);
  assert.deepEqual(result, { puzzle: '162', score: '330', grid: '🐟🐟🦑🦑🐟🦑🦑' });
  assert.deepEqual(krillion.answerMarkers(result).map(m => m.text),
    ['🐟 Schooler', '🐟 Schooler', '🦑 Rare', '🦑 Rare', '🐟 Schooler', '🦑 Rare', '🦑 Rare']);
  assert.equal(parseSubmission(krillion, sample.slice(0, -2)), null);
  assert.equal(parseSubmission(krillion, wordle.example), null);
  assert.equal(answerError({ ...krillion, answerLimit: undefined, answerMarkers: undefined }, result, Array(40).fill('a')), undefined);
});

test('Wordle maps rows to guesses, including hard mode and failed attempts', () => {
  const result = parseSubmission(wordle, wordle.example.replace('3/6','3/6*').replaceAll('\n', '\r\n'));
  assert.equal(result.score, '3/6*');
  assert.equal(result.puzzle, '1234');
  assert.deepEqual(result.data, { attempts: 3, solved: true, hardMode: true });
  assert.equal(wordle.answerMarkers(result)[1].description, 'Correct, Correct, Correct, Absent, Correct');
  assert.equal(answerError(wordle, result, ['CRANE', '', 'PRIDE']), undefined);
  assert.match(answerError(wordle, result, ['NO']), /five letters/);
  assert.match(answerError(wordle, result, ['', '', '', 'EXTRA']), /3 answer/);
  assert.equal(parseSubmission(wordle, wordle.example.replace('3/6', '2/6')), null);
  assert.equal(parseSubmission(wordle, 'Wordle 45 X/6\n\n' + '⬜🟦⬜⬜🟧\n'.repeat(6)).data.solved, false);
});

test('history is source-defined, verifies submissions, keeps gaps and supports edits', async () => {
  const client = new PGlite();
  const db = drizzle(client);
  try {
    await migrate(db, { migrationsFolder: './drizzle' });
    const history = (params = '', admin = false) => dailyHistory(db, new URLSearchParams(params), admin);
    assert.deepEqual((await history()).games.map(game => game.id), dailys.map(game => game.id));
    const row = { gameId: 'krillion', playedOn: '2025-01-01', submission: sample, score: '999', answers: ['', '', 'Third'] };
    await assert.rejects(saveDaily(db, { ...row, gameId: 'unknown' }, false), /Select a game/);
    await assert.rejects(saveDaily(db, { ...row, submission: 'invalid' }, false), /pasted/);
    await assert.rejects(saveDaily(db, { ...row, answers: Array(8).fill('a') }, false), /7 answer/);
    await saveDaily(db, row, false);
    const first = (await history()).results[0];
    assert.deepEqual(first.answers, row.answers);
    assert.equal(first.score, '330');
    assert.equal('submission' in first, false);
    assert.equal((await history('', true)).results[0].submission, sample);
    await saveDaily(db, { ...row, playedOn: '2025-01-09' }, false);
    await assert.rejects(saveDaily(db, row, false), /Already logged/);
    await assert.rejects(saveDaily(db, { ...row, playedOn: '2025-02-29' }, false), /valid date/);
    await assert.rejects(saveDaily(db, { ...row, playedOn: '9999-01-01' }, false), /valid date/);
    await saveDaily(db, { ...row, submission: sample.replace('330', '400') }, true);
    const page = await history();
    assert.equal(page.game.total, 2);
    assert.equal(page.game.latest, '2025-01-09');
    assert.deepEqual(page.results.map(r => r.score), ['330', '400']);
    await saveDaily(db, { ...row, gameId: 'wordle', submission: wordle.example, answers: ['crane'] }, false);
    assert.equal((await history('game=wordle')).results[0].data.attempts, 3);

    await client.exec("UPDATE daily_results SET submission = '' WHERE game_id = 'wordle'");
    const wordleRow = async () => (await history('game=wordle', true)).results[0];
    const saved = await wordleRow();
    const target = { gameId: 'wordle', playedOn: row.playedOn };
    const answers = ['CRANE', '', 'PRIDE'];
    await saveDaily(db, { ...target, answers, score: '999' }, true);
    assert.deepEqual(await wordleRow(), { ...saved, answers });
    await assert.rejects(saveDaily(db, { ...target, answers: ['abc'] }, true), /five letters/);
    await assert.rejects(saveDaily(db, { ...target, answers: [...answers, 'EXTRA'] }, true), /3 answer/);
    await saveDaily(db, { ...target, answers: [] }, true);
    assert.deepEqual((await wordleRow()).answers, []);

    const removal = { ...target, id: saved.id };
    await assert.rejects(deleteDaily(db, { ...removal, gameId: 'krillion' }), /not found/);
    await assert.rejects(deleteDaily(db, { ...removal, playedOn: '2025-01-09' }), /not found/);
    await deleteDaily(db, removal);
    assert.equal(await wordleRow(), undefined);
    assert.equal((await history()).game.total, 2);
    await saveDaily(db, { ...target, submission: wordle.example }, false);
    await assert.rejects(deleteDaily(db, removal), /not found/);
    assert.ok(await wordleRow());
  } finally { await client.close(); }
});

test('result writes require same-origin admin access', async () => {
  for (const [method, route] of Object.entries({ POST, PUT, DELETE })) {
    const send = (Origin, adminSession) => route({ locals: { adminSession },
      request: new Request('https://example.org/api/dailys', { method, headers: { Origin } }) });
    assert.equal((await send('https://example.org', null)).status, 401);
    assert.equal((await send('https://other.org', {})).status, 403);
  }
});
