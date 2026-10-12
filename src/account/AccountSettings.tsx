import { useState } from 'react';
import { db, LifeDB } from '../storage/db';
import { savePreferences } from '../domain/preferences';
import { exportBackup, inspectBackup, restoreBackup } from '../domain/backup';
import { getLocale, localeTag, useLocale } from '../i18n';
import { getCharacter, setCharacter, useCharacter, type CharacterId } from '../features/characters/character-state';
import { a } from './copy';
import { CharacterPicker, LocaleButtons, useAccount } from './AccountProvider';
import { accountJSON } from './http';
interface HistoryEntry { revision: number; updatedAt: string; changedTables: string[]; recordCount: number }
export function AccountSettings() {
  useLocale();
  const character = useCharacter();
  const { user, configured, storage, sync, controller, signOut, refreshApp } = useAccount();
  const cloud = Boolean(user && storage === 'cloud');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [importing, setImporting] = useState(false), [pendingLogout, setPendingLogout] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>();
  async function save(characterValue: CharacterId = getCharacter()) {
    try { const meta = await db.meta.get('singleton'); if (meta) await savePreferences(meta.activeDatasetId, { locale: getLocale(), character: characterValue }); setError(''); }
    catch { setError(a('preferenceError')); }
  }
  async function run(work: () => Promise<unknown>) { setBusy(true); setError(''); try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : a('error')); } finally { setBusy(false); } }
  async function download() { const { blob } = await exportBackup(); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `ideal-life-backup-${new Date().toISOString().slice(0,10)}.zip`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
  async function importRecords() {
    const legacy = new LifeDB();
    try {
      if (!await legacy.meta.get('singleton')) throw new Error(a('noLocal'));
      const { blob } = await exportBackup(legacy);
      const preview = await inspectBackup(blob);
      const meta = await db.meta.get('singleton');
      if (!meta) return;
      await restoreBackup(preview, meta.revision, db);
      const updated = await db.meta.get('singleton');
      if (updated) await savePreferences(updated.activeDatasetId, { locale: getLocale(), character: getCharacter() });
      await controller?.flush(); setImporting(false); refreshApp();
    } finally { legacy.close(); }
  }
  return <section className="account-settings"><div className="account-settings-heading"><div><span className="account-section-eyebrow">{a(storage === 'local' ? 'localAccount' : 'account')}</span><h3>{user?.name ?? a(storage === 'local' ? 'localHome' : 'localMode')}</h3>{user && <p>{user.email}</p>}</div><span className={`account-status account-status--${cloud ? sync.status : 'local'}`}><i />{cloud ? a(sync.status) : a('localStatus')}</span></div>
    {storage === 'local' && <p className="account-local-note">{a('localStorageNote')}</p>}
    {cloud && sync.updatedAt && <p className="account-last-save">{new Date(sync.updatedAt).toLocaleString(localeTag())} · {a('revision')} {sync.revision}</p>}
    <div className="account-preference-row"><strong>{a('language')}</strong><LocaleButtons onChange={() => void save()} /></div>
    <div className="account-avatar-settings"><strong>{a('character')}</strong><CharacterPicker value={character} onChange={value => { setCharacter(value); void save(value); }} /></div>
    {cloud && sync.status === 'conflict' && <div className="account-conflict" role="alert"><p>{a('conflictDetail')}</p><div className="module-actions"><button className="button" disabled={busy} onClick={() => void run(download)}>{a('download')}</button><button className="button" disabled={busy} onClick={() => void run(async () => { await controller?.resolveConflict('cloud'); refreshApp(); })}>{a('cloudChoice')}</button><button className="button" disabled={busy} onClick={() => void run(async () => { await controller?.resolveConflict('local'); })}>{a('localChoice')}</button></div></div>}
    <div className="account-settings-actions">{cloud && <><button className="button" disabled={busy || sync.status === 'conflict' || sync.status === 'expired'} onClick={() => void run(async () => { await controller?.flush(); })}>{a('syncNow')}</button><button className="button" disabled={busy} onClick={() => void run(async () => { try { const result = await accountJSON<{ entries: HistoryEntry[] }>('/api/account/history'); setHistory(result.entries); } catch { throw new Error(a('historyError')); } })}>{a('history')}</button></>}
    {storage === 'local' && <button className="button" disabled={busy} onClick={() => void run(download)}>{a('download')}</button>}
    {user && <button className="button" disabled={busy} onClick={() => setImporting(!importing)}>{a('importLocal')}</button>}
    {(user || configured || storage !== 'local') && <button className="button" disabled={busy} onClick={() => void run(async () => { if (!await signOut()) setPendingLogout(true); })}>{user ? a('signOut') : a('signIn')}</button>}</div>
    {pendingLogout && <div className="account-conflict"><p>{a('signOutPending')}</p><div className="module-actions"><button className="button" disabled={busy} onClick={() => void run(download)}>{a('download')}</button><button className="button" disabled={busy} onClick={() => void run(async () => { await signOut(true); })}>{a('leaveLocal')}</button><button className="button" onClick={() => setPendingLogout(false)}>{a('cancel')}</button></div></div>}
    {importing && <div className="account-conflict"><p>{a(storage === 'local' ? 'localImportQuestion' : 'importQuestion')}</p><div className="module-actions"><button className="button" disabled={busy} onClick={() => void run(download)}>{a('download')}</button><button className="button button--primary" disabled={busy || (cloud && sync.status === 'conflict')} onClick={() => void run(importRecords)}>{a('confirmImport')}</button><button className="button" disabled={busy} onClick={() => setImporting(false)}>{a('cancel')}</button></div></div>}
    {cloud && history && <div className="account-history"><h4>{a('history')}</h4>{!history.length ? <p>{a('historyEmpty')}</p> : <ol>{history.slice(0, 10).map(entry => <li key={entry.revision}><span>{a('revision')} {entry.revision}</span><time dateTime={entry.updatedAt}>{new Date(entry.updatedAt).toLocaleString(localeTag())}</time></li>)}</ol>}</div>}
    {error && <p className="account-error" role="alert">{error}</p>}
  </section>;
}
export function AccountIndicator() {
  useLocale();
  const { user, storage, sync } = useAccount();
  const cloud = Boolean(user && storage === 'cloud');
  return <button className={`account-indicator account-status--${cloud ? sync.status : 'local'}`} onClick={() => { location.hash = '#/settings'; }} title={a(storage === 'local' ? 'localAccount' : 'account')}><i /><span>{cloud ? a(sync.status) : a(storage === 'local' ? 'localStatus' : 'localMode')}</span></button>;
}
