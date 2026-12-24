import { useEffect, useState } from 'react';
import type { MusicSettings } from '../../lib/music/musicSettings.ts';
import styles from './AdminPage.module.css';

export default function MusicSettingsForm() {
  const [settings, setSettings] = useState<MusicSettings>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    fetch('/api/admin/music', { cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) })
      .then(async response => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error);
        if (!controller.signal.aborted) setSettings(body);
      })
      .catch(error => { if (!controller.signal.aborted) setError(error.message || 'Could not load music settings.'); });
    return () => controller.abort();
  }, [revision]);

  async function save() {
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      const response = await fetch('/api/admin/music', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings), signal: AbortSignal.timeout(15000),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      setSettings(body);
      setSaved(true);
    } catch (error) { setError(error instanceof Error ? error.message : 'Could not save music settings.'); }
    finally { setSaving(false); }
  }

  return <section className={styles.gameSettings} aria-labelledby="music-heading">
    <form className={styles.login} onSubmit={event => { event.preventDefault(); void save(); }}
      onChange={() => setSaved(false)}>
      <h2 id="music-heading">MUSIC TRACKER.</h2>
      {settings ? <>
        <label htmlFor="music-provider">Listening history, live playback and top artists</label>
        <select id="music-provider" disabled={saving} value={settings.musicProvider}
          onChange={event => setSettings({ ...settings, musicProvider: event.target.value as MusicSettings['musicProvider'] })}>
          <option value="listenbrainz">ListenBrainz</option>
          <option value="lastfm">Last.fm</option>
        </select>
        {settings.musicProvider === 'listenbrainz'
          ? <p>Uses the server’s LISTENBRAINZ_USERNAME setting.</p>
          : <p>Uses the Last.fm username and API key configured on the server. The key owner needs Last.fm Pro.</p>}
        <button disabled={saving}>{saving ? 'Saving…' : 'Save music tracker'}</button>
      </> : error ? <button type="button" onClick={() => setRevision(value => value + 1)}>Retry loading</button>
        : <p role="status">Loading music settings…</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {saved && <p role="status">Saved. Open the <a href="/media/music">music page</a> to see the change.</p>}
    </form>
  </section>;
}
