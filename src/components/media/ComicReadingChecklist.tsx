import { useEffect, useId, useRef, useState } from 'react';
import { marvelSource, type ComicIssue, type ReadingPage, type ReadingSummary } from '../../lib/comics/comicReadingTypes';
import { todayInLondon } from '../../lib/dates.ts';
import { comicWikiSearchUrl } from '../../lib/comics/comicWiki';
import ComicEventCard from './ComicEventCard';
import styles from './ComicReadingChecklist.module.css';

const emptySummary: ReadingSummary = { total: 0, read: 0, readThisMonth: 0, chapters: [] };
const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });

function ProgressStat({ label, read, total }: { label: string; read: number; total: number }) {
  const percent = total ? read / total * 100 : 0;
  const display = percent > 0 && percent < 0.01 ? '<0.01%' : percent > 99.99 && percent < 100 ? '>99.99%' :
    `${percent.toLocaleString('en-GB', { maximumFractionDigits: 2 })}%`;
  return <div>
    <span>{label}</span>
    <div className={styles.statValue}>
      <strong>{display}</strong>
      <span>{read.toLocaleString('en-GB')} / {total.toLocaleString('en-GB')}</span>
    </div>
    <progress className={styles.progress} value={read} max={total || 1} aria-label={label} />
  </div>;
}

export default function ComicReadingChecklist({ initialSummary, canEdit: initiallyCanEdit = false }: {
  initialSummary?: ReadingSummary; canEdit?: boolean;
}) {
  const formId = useId();
  const [expanded, setExpanded] = useState(false);
  const [summary, setSummary] = useState(initialSummary || emptySummary);
  const [data, setData] = useState<ReadingPage & { unfiltered: boolean }>();
  const [chapter, setChapter] = useState('');
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [canEdit, setCanEdit] = useState(initiallyCanEdit);
  const [error, setError] = useState(initialSummary ? '' : 'Reading progress is temporarily unavailable.');
  const [jump, setJump] = useState<{ target: NonNullable<ReadingPage['next']>; sequence: number }>();
  const targetRow = useRef<HTMLLIElement>(null);
  const pendingJump = useRef(false);
  const next = data?.next;
  const currentPart = summary.chapters.find(part => part.id === next?.chapter);

  useEffect(() => {
    if (!expanded) return;
    const controller = new AbortController();
    let disposed = false;
    const timeout = setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), 15000);
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ chapter, status, q: query, page: String(page) });
    void (async () => {
      try {
        const response = await fetch(`/api/comics/reading?${params}`, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Could not load the reading list. Please retry.');
        const value: ReadingPage = await response.json();
        if (!controller.signal.aborted) {
          setData({ ...value, unfiltered: !chapter && !query && status === 'all' });
          setSummary(value.summary);
        }
      } catch (error) {
        if (!disposed) setError(controller.signal.aborted ? 'The reading list took too long to load. Please retry.' : error instanceof Error ? error.message : 'Could not load reading progress.');
      } finally { clearTimeout(timeout); if (!disposed) setLoading(false); }
    })();
    return () => { disposed = true; clearTimeout(timeout); controller.abort(); };
  }, [expanded, chapter, status, query, page, revision]);

  const today = canEdit && expanded ? todayInLondon() : undefined;
  const [editingDate, setEditingDate] = useState<string | null>(null);

  function continueReading() {
    if (!next) return;
    setEditingDate(null);
    setSearch('');
    setQuery('');
    setChapter('');
    setStatus('all');
    setPage(next.page);
    pendingJump.current = true;
    setJump(previous => ({ target: next, sequence: (previous?.sequence ?? 0) + 1 }));
  }

  useEffect(() => {
    if (!pendingJump.current || !jump || loading || !data) return;
    if (!data.unfiltered || data.page !== jump.target.page) return;
    const row = targetRow.current;
    pendingJump.current = false;
    if (!row) return;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: 'center' });
  }, [jump, loading, data]);

  async function markRead(id: string, isRead: boolean, selectedDate?: string) {
    if (!canEdit || saving || loading) return;
    setSaving(true);
    setError('');
    try {
      const response = await fetch('/api/comics/reading', { method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, isRead, readDate: selectedDate }), signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) {
        if (response.status === 401) setCanEdit(false);
        const body = await response.json();
        throw new Error(body.error || 'Could not save reading progress.');
      }
      // Show only confirmed writes; reload counts and filtered pagination from PostgreSQL.
      const { readDate } = await response.json();
      setEditingDate(null);
      const update = (issue: ComicIssue) => issue.id === id ? { ...issue, isRead, readDate } : issue;
      setData(current => current ? {
        ...current, issues: current.issues.map(update),
        events: current.events.map(event => {
          const previous = event.issues.find(issue => issue.id === id);
          if (!previous) return event;
          return { ...event, issues: event.issues.map(update),
            read: event.read + Number(isRead) - Number(previous.isRead) };
        }),
      } : current);
      setRevision(value => value + 1);
    } catch (error) { setError(error instanceof Error ? error.message : 'Could not save reading progress. Please retry.'); }
    finally { setSaving(false); }
  }

  const entries = data ? [...data.issues, ...data.events].sort((a, b) => a.position - b.position) : [];

  function renderIssue(issue: ComicIssue, eventId: string | null = null) {
    const target = jump?.target.id === issue.id && jump.target.eventId === eventId;
    return (
      <li key={issue.id} className={styles.issue} data-read={issue.isRead}
        ref={target ? targetRow : undefined} tabIndex={target ? -1 : undefined}>
        {issue.readingNote && <p className={styles.readingNote}>{issue.readingNote}</p>}
        <label>
          <input type="checkbox" checked={issue.isRead} disabled={!canEdit || saving || loading} onChange={event => void markRead(issue.id, event.target.checked)} />
          <span className={styles.position}>{String(issue.position).padStart(4, '0')}</span>
          <span className={styles.issueTitle}>
            {issue.title}{issue.year && <small> ({issue.year})</small>}
            {issue.description && <span className={styles.description}>{issue.description}</span>}
            {issue.isRead && issue.readDate && (
              <time className={styles.readDate} dateTime={issue.readDate}>Read on {dateFormat.format(new Date(issue.readDate))}</time>
            )}
          </span>
          <span className={styles.readLabel}>{issue.isRead ? 'Read' : 'Unread'}</span>
        </label>
        <a href={comicWikiSearchUrl(issue.title, issue.year)} target="_blank" rel="noreferrer"
          aria-label={`Search Marvel Wiki for ${issue.title}${issue.year ? ` (${issue.year})` : ''}`}>
          Search wiki ↗
        </a>
        {canEdit && issue.isRead && (editingDate === issue.id ? (
          <form className={styles.dateEditor} onSubmit={event => {
            event.preventDefault();
            void markRead(issue.id, true, String(new FormData(event.currentTarget).get('readDate')));
          }}>
            <input type="date" name="readDate" aria-label={`Date read for ${issue.title}`}
              required max={today} defaultValue={issue.readDate ?? today} disabled={saving || loading} />
            <button disabled={saving || loading}>Save date</button>
            <button type="button" disabled={saving} onClick={() => setEditingDate(null)}>Cancel</button>
          </form>
        ) : (
          <button className={styles.editDate} type="button" disabled={saving || loading}
            aria-label={`Edit reading date for ${issue.title}`} onClick={() => setEditingDate(issue.id)}>
            {issue.readDate ? 'Edit date' : 'Set date'}
          </button>
        ))}
      </li>
    );
  }

  return <details className={styles.checklist} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary className={styles.heading}>
      <span className={styles.title}>THE MARVEL READ-THROUGH.</span>
      <span className={styles.counter}>{summary.read.toLocaleString()} / {summary.total.toLocaleString()} READ</span>
      <span className={styles.expand} aria-hidden="true">+</span>
    </summary>
    <div className={styles.body}>
      <div className={styles.stats}>
        <ProgressStat label="Total progress" read={summary.read} total={summary.total} />
        {currentPart && <ProgressStat label={`Current part · ${currentPart.title}`} read={currentPart.read} total={currentPart.total} />}
        <div className={styles.month}>
          <span>Read this month</span>
          <div className={styles.statValue}>
            <strong>{summary.readThisMonth.toLocaleString('en-GB')}</strong>
            <span>{summary.readThisMonth === 1 ? 'issue' : 'issues'}</span>
          </div>
        </div>
      </div>
      {next && (
        <div className={styles.resume}>
          <div>
            <span>Next unread issue</span>
            <strong>{next.title}{next.year && ` (${next.year})`}</strong>
            {next.eventTitle && <span>Event · {next.eventTitle}</span>}
          </div>
          <button type="button" disabled={saving || loading} onClick={continueReading}>Jump to issue ↓</button>
        </div>
      )}
      {summary.total > 0 && summary.read === summary.total && <p className={styles.status}>All issues read. You’re caught up!</p>}
      <p className={styles.intro}>One issue at a time. Following the <a href={marvelSource} target="_blank" rel="noreferrer">Comic Book Reading Orders Marvel master list ↗</a>.</p>
      <p className={styles.status}>Includes publicly available parts and their event lists. Membership-only lists are excluded.</p>
      <p className={styles.status}>{canEdit ? 'Unchecking an issue clears its reading date.' : <>Reading progress is view-only. <a href="/admin">Sign in as admin</a> to make changes.</>}</p>
      <div className={styles.filters}>
        <label>Reading order<select value={chapter} disabled={saving} onChange={event => { setChapter(event.target.value); setPage(1); }}>
          <option value="">All parts</option>
          {summary.chapters.map(part => <option key={part.id} value={part.id}>{part.title.replace('Marvel Master Reading Order ', '')} · {part.read}/{part.total}</option>)}
        </select></label>
        <label>Show<select value={status} disabled={saving} onChange={event => { setStatus(event.target.value); setPage(1); }}>
          <option value="all">All issues</option><option value="unread">Unread</option><option value="read">Read</option>
        </select></label>
        <form className={styles.search} onSubmit={event => { event.preventDefault(); setQuery(search.trim()); setPage(1); }}>
          <label htmlFor={`${formId}-search`}>Find an issue or event</label>
          <div><input id={`${formId}-search`} type="search" value={search} maxLength={150} onChange={event => setSearch(event.target.value)} placeholder="Series, issue or event" disabled={saving} /><button disabled={saving}>Search</button></div>
        </form>
      </div>
      {error && <div role="alert" className={styles.error}>{error} <button type="button" onClick={() => setRevision(value => value + 1)}>Retry loading</button></div>}
      <p role="status" className={styles.status}>{loading ? 'Loading issues…' : saving ? 'Saving progress…' : summary.total ? `${data?.total.toLocaleString() ?? summary.total.toLocaleString()} entries in this view. Events count as one entry.` : 'No issues have been added yet.'}</p>
      <ol className={styles.issues} aria-busy={loading || saving}>
        {entries.map(entry => 'issues' in entry ? (
          <ComicEventCard key={JSON.stringify([entry.id, query, status, jump?.target.eventId === entry.id && jump.sequence])} event={entry}
            initiallyOpen={Boolean(query) || status !== 'all' || jump?.target.eventId === entry.id}
            renderIssue={issue => renderIssue(issue, entry.id)} />
        ) : renderIssue(entry))}
      </ol>
      {!loading && data && data.total === 0 && summary.total > 0 && <p>No issues or events match these filters.</p>}
      {data && data.total > data.pageSize && <nav className={styles.pagination} aria-label="Reading-list pages">
        <button type="button" disabled={loading || saving || data.page <= 1} onClick={() => setPage(data.page - 1)}>← Previous</button>
        <span>Page {data.page} / {Math.ceil(data.total / data.pageSize)}</span>
        <button type="button" disabled={loading || saving || data.page * data.pageSize >= data.total} onClick={() => setPage(data.page + 1)}>Next →</button>
      </nav>}
    </div>
  </details>;
}
