import krillion from './games/Krillion.ts';
import wordle from './games/Wordle.ts';

// Registry order controls navigation. IDs are permanent keys in daily_results.
export const dailys = [krillion, wordle];

export function findDaily(id: unknown) {
  return dailys.find(game => game.id === id);
}
