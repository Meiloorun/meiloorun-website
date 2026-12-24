import { useId, useState, type ReactNode } from 'react';
import type { ComicEvent, ComicIssue } from '../../lib/comics/comicReadingTypes';
import styles from './ComicEventCard.module.css';

type Props = {
  event: ComicEvent;
  initiallyOpen: boolean;
  renderIssue: (issue: ComicIssue) => ReactNode;
};

export default function ComicEventCard({ event, initiallyOpen, renderIssue }: Props) {
  const listId = useId();
  const complete = event.total > 0 && event.read === event.total;
  const started = event.read > 0 && !complete;
  const [open, setOpen] = useState(initiallyOpen || started);

  return <li className={styles.card}>
    <div className={styles.header}>
      {event.imageUrl && <img src={event.imageUrl} alt="" loading="lazy" />}
      <button className={styles.toggle} type="button" aria-expanded={open} aria-controls={listId}
        onClick={() => setOpen(value => !value)}>
        <span className={styles.label}>MARVEL EVENT</span>
        <span className={styles.title}>{event.title}</span>
        <span className={styles.icon} aria-hidden="true">{open ? '−' : '+'}</span>
      </button>
    </div>
    <div className={styles.body}>
      {event.characters && <p>{event.characters}</p>}
      {event.description && <p className={styles.note}>{event.description}</p>}
      <div className={styles.meter}>
        <progress aria-label={`${event.title} reading progress`} value={event.read} max={event.total || 1} />
        <span>{event.read} / {event.total} read</span>
      </div>
      <div className={styles.footer}>
        <span>{complete ? 'Complete' : started ? 'In progress' : 'Not started'}</span>
        {event.issues.length < event.total && <span>{event.issues.length} matching</span>}
        <a href={event.sourceUrl} target="_blank" rel="noreferrer" aria-label={`${event.title} reading order`}>Reading order ↗</a>
      </div>
    </div>
    <ol id={listId} className={styles.list} hidden={!open}>{open && event.issues.map(renderIssue)}</ol>
  </li>;
}
