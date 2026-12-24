import type { DailyGame, ParsedResult } from '../../dailys/types.ts';

export const maxSubmission = 5000;
export const maxAnswers = 3000;

export function parseSubmission(game: DailyGame, text: string) {
  if (text.length > maxSubmission) return null;
  return game.parse(text.replace(/\r\n?/g, '\n').trim());
}

// Preserve skipped slots, including any before the first answer.
export function cleanAnswers(answers: string[]) {
  const values = answers.map(answer => answer.trim());
  while (values.length && !values.at(-1)) values.pop();
  return values;
}

export function answerError(game: DailyGame, result: ParsedResult, answers: string[]) {
  if (answers.join('\n').length > maxAnswers || answers.some(answer => /[\r\n]/.test(answer))) {
    return 'Check the length and line breaks of your answers.';
  }
  const slots = game.answerMarkers?.(result).length;
  const limit = Math.min(game.answerLimit ?? Infinity, slots || Infinity);
  if (answers.length > limit) return `This result allows up to ${limit} answer slots.`;
  return game.validateAnswers?.(answers, result);
}
