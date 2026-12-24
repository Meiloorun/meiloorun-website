import type { ComponentType } from 'react';

export type ParsedResult = {
  puzzle: string;
  score: string;
  grid: string;
  data?: Record<string, unknown>;
};
export type Marker = { text: string; description?: string };
export type SavedResult = ParsedResult & { playedOn: string; answers: string[] };

export type DailyGame = {
  id: string;
  name: string;
  url?: string;
  example?: string;
  answerLabel?: string;
  answerLimit?: number;
  parse: (submission: string) => ParsedResult | null;
  answerMarkers?: (result: ParsedResult) => Marker[];
  validateAnswers?: (answers: string[], result: ParsedResult) => string | undefined;
  AnswerEditor?: ComponentType<{ result: ParsedResult; answers: string[]; onChange: (answers: string[]) => void }>;
  Result?: ComponentType<{ result: SavedResult }>;
  Stats?: ComponentType<{ pageResults: SavedResult[]; total: number }>;
};

export function defineDaily(game: DailyGame) {
  return game;
}
