import { defineDaily } from '../types.ts';

const tiles: Record<string, string> = {
  '🟩': 'Correct', '🟨': 'Wrong position', '⬛': 'Absent', '⬜': 'Absent',
  '🟧': 'Correct', '🟦': 'Wrong position',
};

export default defineDaily({
  id: 'wordle',
  name: 'Wordle',
  url: 'https://www.nytimes.com/games/wordle/index.html',
  answerLabel: 'Guesses',
  answerLimit: 6,
  example: 'Wordle 1,234 3/6\n\n⬛🟩⬛⬛🟩\n🟩🟩🟩⬛🟩\n🟩🟩🟩🟩🟩',

  parse(text) {
    const match = /^Wordle (\d+(?:,\d{3})*) ([1-6X]\/6\*?)\s+([\s\S]+)$/.exec(text);
    if (!match) return null;
    const [, puzzle, score, grid] = match;
    const rows = grid.replace(/[\uFE0E\uFE0F]/g, '').split('\n');
    const attempts = score.startsWith('X') ? 6 : Number(score[0]);
    if (rows.length !== attempts || rows.some(row =>
      Array.from(row).length !== 5 || Array.from(row).some(tile => !tiles[tile]))) return null;
    return { puzzle: puzzle.replaceAll(',', ''), score, grid: rows.join('\n'),
      data: { attempts, solved: !score.startsWith('X'), hardMode: score.endsWith('*') } };
  },

  answerMarkers({ grid }) {
    return grid.split('\n').map(text => ({
      text, description: Array.from(text, tile => tiles[tile] ?? tile).join(', '),
    }));
  },

  validateAnswers(answers) {
    if (answers.some(guess => guess && !/^[a-z]{5}$/i.test(guess))) return 'Each guess must have five letters.';
  },
});
