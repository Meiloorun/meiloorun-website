export const marvelSource = 'https://comicbookreadingorders.com/marvel/marvel-master-reading-order/';

export function todayInLondon() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type)?.value).join('-');
}

export type ComicIssue = {
  id: string; title: string; year: string | null; chapter: string;
  description: string | null; readingNote: string | null;
  position: number; readerUrl: string | null; isRead: boolean; readDate: string | null;
};
export type ReadingChapter = { id: string; title: string; total: number; read: number; sourceUrl: string };
export type ReadingSummary = { total: number; read: number; readThisMonth: number; chapters: ReadingChapter[] };
export type ComicEvent = {
  id: string; title: string; characters: string | null; description: string | null;
  sourceUrl: string; imageUrl: string | null; chapter: string; position: number;
  total: number; read: number; issues: ComicIssue[];
};
export type ReadingPage = {
  summary: ReadingSummary; issues: ComicIssue[]; events: ComicEvent[];
  next: {
    id: string; title: string; year: string | null; chapter: string; page: number;
    eventId: string | null; eventTitle: string | null;
  } | null;
  total: number; page: number; pageSize: number;
};
