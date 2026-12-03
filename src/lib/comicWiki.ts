export function comicWikiSearchUrl(title: string, year: string | null) {
  const query = year ? `${title} (${year})` : title;
  return `https://marvel.fandom.com/wiki/Special:Search?${new URLSearchParams({ query })}`;
}
