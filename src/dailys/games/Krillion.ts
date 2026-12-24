import { defineDaily } from '../types.ts';

const rarities: Record<string, string> = {
  '⬛': 'Miss', '🫧': 'Plankton', '🐟': 'Schooler', '🦑': 'Rare',
  '🏮': 'Deep Cut', '🌟': 'One in a Krillion',
};

export default defineDaily({
  id: 'krillion',
  name: 'Krillion',
  url: 'https://krillion.io/',
  answerLimit: 7,
  example: 'Krillion #162 🦐\n330\n\n🐟🐟🦑🦑🐟🦑🦑',

  parse(text) {
    const match = /^Krillion #(\d+) 🦐\s+(\d+(?:,\d{3})*)\s+(\S+)$/u.exec(text);
    if (!match) return null;
    const [, puzzle, score, grid] = match;
    const symbols = Array.from(grid.replace(/[\uFE0E\uFE0F]/g, ''));
    if (symbols.length !== 7 || symbols.some(symbol => !rarities[symbol])) return null;
    return { puzzle, score, grid };
  },

  answerMarkers({ grid }) {
    return Array.from(grid.replace(/[\uFE0E\uFE0F]/g, ''), symbol => ({
      text: rarities[symbol] ? `${symbol} ${rarities[symbol]}` : symbol,
    }));
  },
});
