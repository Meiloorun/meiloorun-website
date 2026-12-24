import { useState, type SubmitEvent } from 'react';
import type { DailyGame } from '../../dailys/types';
import { answerError, cleanAnswers, maxAnswers, maxSubmission, parseSubmission } from '../../lib/dailys/dailyFormat';
import { AnswerList, Marker } from './AnswerList';
import type { DailyResult } from '../../lib/dailys/dailys';
import { todayInLondon } from '../../lib/dates.ts';
import styles from './DailysPage.module.css';

export type Editor = 'addResult' | DailyResult;

export default function DailyEditor({ editor, game, cancel }: {
  editor: Editor; game: DailyGame; cancel: () => void;
}) {
  const result = typeof editor === 'object' ? editor : null;
  const [submission, setSubmission] = useState(result?.submission ?? '');
  const [answers, setAnswers] = useState<string[]>(result?.answers ?? []);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<'save' | 'delete' | null>(null);
  const answersOnly = result && submission === (result.submission ?? '');
  const parsed = answersOnly ? result : parseSubmission(game, submission);
  const markers = parsed ? game.answerMarkers?.(parsed) ?? [] : [];
  const slotCount = markers.length || game.answerLimit;
  const label = game.answerLabel ?? 'Answers';
  const problem = parsed ? answerError(game, parsed, cleanAnswers(answers))
    : submission.trim() ? `Check the pasted ${game.name} result.` : '';

  function changeSlot(index: number, value: string) {
    const updated = [...answers];
    while (updated.length < index) updated.push('');
    value.split(/\r?\n/).forEach((line, offset) => { updated[index + offset] = line; });
    setAnswers(updated);
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!parsed || problem) return;
    const playedOn = String(new FormData(event.currentTarget).get('playedOn'));
    void update('save', playedOn);
  }

  async function update(action: 'save' | 'delete', playedOn: string) {
    if (pending) return;
    const deleting = action === 'delete';
    if (deleting && !window.confirm(`Delete the ${game.name} result and all answers for ${playedOn}? This cannot be undone.`)) return;
    setPending(action);
    setError('');
    try {
      const response = await fetch('/api/dailys', {
        method: deleting ? 'DELETE' : result ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playedOn, gameId: game.id,
          ...(deleting ? { id: result?.id } : {
            submission: answersOnly ? undefined : submission, answers: cleanAnswers(answers),
          }),
        }),
        signal: AbortSignal.timeout(15000),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      if (result) window.location.reload();
      else window.location.assign(`/dailys?game=${encodeURIComponent(body.gameId)}#history`);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not update history. Try again.');
      setPending(null);
    }
  }

  const paste = <label>Paste {game.name} result
    <textarea required={!answersOnly} rows={5} value={submission} maxLength={maxSubmission} placeholder={game.example}
      onChange={event => setSubmission(event.target.value)} />
  </label>;

  return <form className={styles.editor} onSubmit={submit} onChange={() => setError('')}>
    <h3>{result ? 'Edit result' : 'Log a result'}</h3>
    <label>Date<input type="date" name="playedOn" required max={todayInLondon()} readOnly={!!result}
      defaultValue={result?.playedOn ?? todayInLondon()} /></label>
    {result ? <details>
      <summary>Edit pasted submission</summary>
      {paste}
      {!answersOnly && <button type="button" onClick={() => setSubmission(result.submission ?? '')}>Restore original</button>}
    </details> : paste}
    {parsed && <strong aria-live="polite">{parsed.puzzle && `#${parsed.puzzle} / `}Score {parsed.score}</strong>}
    {parsed && game.AnswerEditor ? <game.AnswerEditor result={parsed} answers={answers} onChange={setAnswers} />
      : slotCount && slotCount <= 30 && answers.length <= slotCount ? <fieldset className={styles.slots}>
        <legend>{label} (optional)</legend>
        {Array.from({ length: slotCount }, (_, index) =>
          <label key={index}>
            <span>#{index + 1} <Marker marker={markers[index]} /></span>
            <input value={answers[index] ?? ''} maxLength={maxAnswers}
              onChange={event => changeSlot(index, event.target.value)}
              onPaste={event => {
                const text = event.clipboardData.getData('text');
                if (!text.includes('\n')) return;
                event.preventDefault();
                changeSlot(index, text.trimEnd());
              }} />
          </label>)}
      </fieldset> : <>
        <label>{label} (optional, one per line)
          <textarea rows={4} maxLength={maxAnswers} value={answers.join('\n')}
            onChange={event => setAnswers(event.target.value.split('\n'))} />
        </label>
        {markers.length > 0 && <AnswerList answers={answers} markers={markers} />}
      </>}
    <p>Results are public. Visitors can expand the answers to reveal spoilers.</p>
    {(problem || error) && <p role="alert">{problem || error}</p>}
    <div className={styles.actions}>
      <button disabled={!!pending || !parsed || !!problem}>{pending === 'save' ? 'Saving…' : answersOnly ? 'Save answers' : 'Save result'}</button>
      <button type="button" disabled={!!pending} onClick={cancel}>Cancel</button>
      {result && <button type="button" className={styles.remove} disabled={!!pending}
        onClick={() => update('delete', result.playedOn)}>
        {pending === 'delete' ? 'Deleting…' : 'Delete result'}
      </button>}
    </div>
  </form>;
}
