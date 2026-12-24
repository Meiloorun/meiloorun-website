import { useState } from 'react';
import type { DailyHistory } from '../../lib/dailys/dailys';
import { findDaily } from '../../dailys/index';
import { AnswerList } from './AnswerList';
import { SiteShell } from '../layout/SiteShell';
import { DecorativeImage } from '../ui/DecorativeImage';
import { InkLabel } from '../ui/InkLabel';
import DailyEditor, { type Editor } from './DailyEditor';
import styles from './DailysPage.module.css';

const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const link = (id: string, page = 1) => `/dailys?game=${encodeURIComponent(id)}&page=${page}#history`;

export default function DailysPage({ history, canEdit }: { history: DailyHistory | null; canEdit: boolean }) {
  const [editor, setEditor] = useState<Editor | null>(null);
  const game = history?.game;
  const definition = findDaily(game?.id);
  return <SiteShell name="Meiloorun" currentPage="/dailys" headerNote={<>ONE PUZZLE<br />AT A TIME.</>}
    decorations={<DecorativeImage src="/images/deco-12.svg" placement="top-right" width="clamp(160px, 20vw, 300px)"
      offsetX="2%" offsetY="125px" rotation={-12} hideOnMobile />}>
    <div className={styles.page}>
      <InkLabel>05 / SCORE HISTORY</InkLabel>
      <h1>DAILY <span>GAMES.</span></h1>
      {!history ? <p role="alert">Score history is unavailable. Please try again later.</p> :
        <div className={styles.layout}>
          <nav aria-label="Daily games" className={styles.games}>
            <h2>Games / {String(history.games.length).padStart(2, '0')}</h2>
            {history.games.map(item => <a key={item.id} href={link(item.id)} aria-current={item.id === game?.id ? 'page' : undefined}>
              <span>{item.name}</span><small>{item.total}</small>
            </a>)}
          </nav>
          <section id="history" className={styles.history}>
            {game && <header>
              <div><h2>{definition?.url ? <a href={definition.url} target="_blank" rel="noreferrer">{game.name} ↗</a> : game.name}</h2>
                <small>{game.total} {game.total === 1 ? 'result' : 'results'}{game.latest && ` / Last played ${date.format(new Date(game.latest))}`}</small>
              </div>
              {canEdit && !editor && <div className={styles.actions}>
                <button onClick={() => setEditor('addResult')}>+ Log result</button>
              </div>}
            </header>}
            {definition?.Stats && <definition.Stats pageResults={history.results} total={history.game.total} />}
            {definition && canEdit && editor && <DailyEditor editor={editor} game={definition} cancel={() => setEditor(null)} />}
            {!history.results.length && !editor && <p className={styles.empty}>No results logged yet.</p>}
            {history.results.map(row => <article key={row.playedOn} className={styles.row}>
              <div>
                <time dateTime={row.playedOn}>{date.format(new Date(row.playedOn))}</time>
                {row.puzzle && <strong>#{row.puzzle}</strong>}
              </div>
              <div className={styles.details}>
                {definition?.Result ? <definition.Result result={row} /> : <>
                  {row.grid && <div className={styles.grid} data-mapped={!!definition?.answerMarkers}>{row.grid}</div>}
                  {row.answers.length > 0 && <details>
                    <summary>Reveal answers</summary>
                    <AnswerList answers={row.answers} markers={definition?.answerMarkers?.(row) ?? []} />
                  </details>}
                </>}
              </div>
              <div className={styles.score}><small>Score</small><strong>{row.score}</strong></div>
              {canEdit && <button disabled={!!editor} onClick={() => {
                setEditor(row);
                document.getElementById('history')?.scrollIntoView();
              }}>Edit</button>}
            </article>)}
            {history.pages > 1 && <nav className={styles.pager} aria-label="Score history pages">
              {history.page > 1 && <a href={link(game!.id, history.page - 1)}>← Newer</a>}
              <span>{history.page} / {history.pages}</span>
              {history.page < history.pages && <a href={link(game!.id, history.page + 1)}>Older →</a>}
            </nav>}
          </section>
        </div>}
    </div>
  </SiteShell>;
}
