import type { Marker as AnswerMarker } from '../../dailys/types';
import styles from './DailysPage.module.css';

type Markers = AnswerMarker[];

export function Marker({ marker }: { marker?: Markers[number] }) {
  if (!marker) return null;
  return <span className={styles.marker} title={marker.description || undefined}>
    {marker.text}
    {marker.description && <span className={styles.srOnly}> ({marker.description})</span>}
  </span>;
}

export function AnswerList({ answers, markers }: { answers: string[]; markers: Markers }) {
  return <ol className={styles.answerList}>
    {Array.from({ length: Math.max(answers.length, markers.length) }, (_, i) => (
      <li key={i}><Marker marker={markers[i]} />{answers[i] || '—'}</li>
    ))}
  </ol>;
}
