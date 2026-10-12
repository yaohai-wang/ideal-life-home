import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { liveQuery } from 'dexie';
import { db, ensureInitialized, selectAccountDatabase } from '../storage/db';
import { savePreferences } from '../domain/preferences';
import { getLocale, setLocale, useLocale } from '../i18n';
import { getCharacter, setCharacter, type CharacterId } from '../features/characters/character-state';
import { PixelCharacter } from '../features/characters/PixelCharacter';
import { accountJSON, AccountRequestError, setAccountCsrf } from './http';
import { AccountSync, type SyncView } from './sync';
import { a } from './copy';
import './account.css';
export interface AccountUser { id: string; name: string; email: string; picture?: string }
interface Session { configured: boolean; user: AccountUser | null; csrfToken?: string; storage?: 'local' | 'cloud' }
interface AccountContextValue { user: AccountUser | null; configured: boolean; storage: 'local' | 'cloud'; sync: SyncView; controller?: AccountSync; signOut: (keepLocal?: boolean) => Promise<boolean>; refreshApp: () => void }
const Context = createContext<AccountContextValue | null>(null);
const PENDING_CHARACTER = 'life-pending-character';
function pendingCharacter() { try { const value = sessionStorage.getItem(PENDING_CHARACTER); return value === 'male' || value === 'female' ? value : undefined; } catch { return undefined; } }
function resumeLocalMode() { try { return sessionStorage.getItem('life-local-mode') === '1'; } catch { return false; } }
export function useAccount() { const value = useContext(Context); if (!value) throw new Error('Account provider missing'); return value; }
export function AccountProvider({ children }: { children: ReactNode }) {
  useLocale();
  const [session, setSession] = useState<Session>();
  const [ready, setReady] = useState(false), [guest, setGuest] = useState(resumeLocalMode), [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0), [generation, setGeneration] = useState(0);
  const [sync, setSync] = useState<SyncView>({ status: 'loading', revision: 0, updatedAt: null });
  const controller = useRef<AccountSync | undefined>(undefined);
  const preparing = useRef(false);
  const localOnly = session?.storage === 'local';
  const canEnter = Boolean(session?.user || guest || (localOnly && !session?.configured));
  useEffect(() => {
    let active = true;
    setAccountCsrf();
    accountJSON<Session>('/api/account/session').then(value => { if (active) { setSession(value); setAccountCsrf(value.csrfToken); setError(false); } }).catch(() => { if (active) { setSession({ configured: false, user: null }); setError(true); } });
    return () => { active = false; };
  }, [attempt]);
  useEffect(() => {
    if (!session || !canEnter) return;
    let cancelled = false;
    const database = selectAccountDatabase(session.user?.id ?? null);
    // Keep async startup sequential across StrictMode setup/cleanup cycles.
    const init = async () => {
      while (preparing.current) await new Promise(resolve => setTimeout(resolve, 20));
      if (cancelled) return;
      preparing.current = true;
      try {
        if (session.user && !localOnly) { const service = new AccountSync(database, view => { if (!cancelled) setSync(view); }); controller.current = service; await service.start(); if (cancelled) { service.stop(); return; } }
        else { controller.current = undefined; await ensureInitialized(database); }
        const meta = await database.meta.get('singleton');
        const preferences = meta ? await database.preferences.get(meta.activeDatasetId) : undefined;
        if (preferences?.locale) setLocale(preferences.locale);
        const pending = pendingCharacter();
        if (pending || preferences?.character) setCharacter(pending ?? preferences!.character!);
        if (meta && (pending || !preferences?.locale || !preferences?.character)) await savePreferences(meta.activeDatasetId, { locale: preferences?.locale ?? getLocale(), character: pending ?? preferences?.character ?? getCharacter() }, database);
        try { sessionStorage.removeItem(PENDING_CHARACTER); } catch { /* Optional pending selection. */ }
        if (!cancelled) { setReady(true); setError(false); }
      } catch { if (!cancelled) setError(true); }
      finally { preparing.current = false; }
    };
    void init();
    return () => { cancelled = true; controller.current?.stop(); };
  }, [session, canEnter, localOnly]);
  useEffect(() => {
    if (!ready) return;
    const subscription = liveQuery(async () => { const meta = await db.meta.get('singleton'); return meta ? db.preferences.get(meta.activeDatasetId) : undefined; }).subscribe(preference => {
      if (preference?.locale) setLocale(preference.locale);
      if (preference?.character) setCharacter(preference.character);
    });
    return () => subscription.unsubscribe();
  }, [ready, session]);
  async function signOut(keepLocal = false) {
    if (controller.current) {
      await controller.current.flush();
      if (!keepLocal && controller.current.status !== 'saved') return false;
    }
    if (session?.user) { try { await accountJSON('/api/account/logout', { method: 'POST' }); } catch (cause) { if (!(cause instanceof AccountRequestError && cause.status === 401)) throw cause; } }
    controller.current?.stop(); controller.current = undefined;
    try { sessionStorage.removeItem('life-local-mode'); } catch { /* Optional local mode persistence. */ }
    setReady(false); setGuest(false); setAccountCsrf(); setAttempt(value => value + 1); setSession(undefined);
    return true;
  }
  if (!session || (!ready && canEnter && !error)) return <div className="account-loading" role="status"><span className="account-sprout">✧</span>{a('loading')}</div>;
  if (!ready) return <LoginPage configured={session.configured} localOnly={localOnly} error={error} onRetry={() => { setError(false); setSession(undefined); setAttempt(value => value + 1); }} onGuest={() => { try { sessionStorage.setItem('life-local-mode', '1'); } catch { /* Local mode can still open. */ } setError(false); setGuest(true); }} />;
  function refreshApp() { void (async () => { const meta = await db.meta.get('singleton'); const preference = meta ? await db.preferences.get(meta.activeDatasetId) : undefined; if (preference?.locale) setLocale(preference.locale); if (preference?.character) setCharacter(preference.character); setGeneration(value => value + 1); })(); }
  return <Context.Provider value={{ user: session.user, configured: session.configured, storage: localOnly ? 'local' : 'cloud', sync, controller: controller.current, signOut, refreshApp }}><div key={`${session.user?.id ?? 'local'}:${generation}`}>{children}</div></Context.Provider>;
}
export function LocaleButtons({ onChange }: { onChange?: () => void }) {
  const locale = useLocale();
  return <div className="account-languages" role="group" aria-label={a('language')}>{([['zh', '中文'], ['en', 'EN'], ['ja', '日本語']] as const).map(([id, label]) => <button type="button" key={id} aria-pressed={locale === id} onClick={() => { setLocale(id); onChange?.(); }}>{label}</button>)}</div>;
}
export function CharacterPicker({ value, onChange }: { value: CharacterId; onChange: (value: CharacterId) => void }) {
  return <div className="character-picker" role="group" aria-label={a('choose')}>{(['male', 'female'] as const).map(id => <button type="button" className={`character-card${id === value ? ' is-selected' : ''}`} key={id} onClick={() => onChange(id)} aria-pressed={value === id}><span className="character-check" aria-hidden="true">{id === value ? '✓' : ''}</span><div className="character-art"><PixelCharacter character={id} /></div><strong>{a(id)}</strong><small>{a(id === 'male' ? 'maleNote' : 'femaleNote')}</small></button>)}</div>;
}
function LoginPage({ configured, localOnly, error, onGuest, onRetry }: { configured: boolean; localOnly: boolean; error: boolean; onGuest: () => void; onRetry: () => void }) {
  const [character, choose] = useState(() => pendingCharacter() ?? getCharacter());
  const authError = new URLSearchParams(location.search).has('authError') || new URLSearchParams(location.search).has('auth_error');
  useEffect(() => { document.title = a('brand'); }, [getLocale()]);
  return <main className="login-page">
    <header className="login-header"><a className="login-brand" href="#"><span aria-hidden="true">⌂</span>{a('brand')}</a><LocaleButtons /></header>
    <div className="login-layout"><section className="login-story"><span className="login-eyebrow">{a('eyebrow')}</span><h1>{a('title')}</h1><p>{a('subtitle')}</p><div className="login-landscape"><img src="/welcome/pixel-landscape-v1.png" alt="" /><div className="login-scene-characters" aria-hidden="true"><PixelCharacter character="male" /><PixelCharacter character="female" /></div><span className="login-scene-note">{a('secure')}</span></div><div className="login-features">{(['feature1', 'feature2', 'feature3'] as const).map((key, index) => <span key={key}><i aria-hidden="true">{['✎', '⌂', '✧'][index]}</i>{a(key)}</span>)}</div></section>
    <section className="login-card" aria-labelledby="login-title"><span className="login-card-step">01 / {a('secure')}</span><h2 id="login-title">{a('welcome')}</h2><p className="login-card-description">{a(localOnly ? 'localLoginDescription' : 'loginDescription')}</p><div className="login-selection-label"><strong>{a('choose')}</strong><small>{a('changeLater')}</small></div><CharacterPicker value={character} onChange={value => { choose(value); setCharacter(value); try { sessionStorage.setItem(PENDING_CHARACTER, value); } catch { /* Current-page selection still works. */ } }} />
      <button type="button" className="google-login" disabled={!configured || error} onClick={() => { location.href = '/api/account/google'; }}><svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#4285F4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.2H24v7.9h11a9.4 9.4 0 0 1-4.1 6.2v5.1h6.7c3.9-3.6 6-8.8 6-15z"/><path fill="#34A853" d="M24 44c5.5 0 10.1-1.8 13.5-4.9l-6.7-5.1c-1.8 1.2-4.1 1.9-6.8 1.9-5.3 0-9.8-3.6-11.4-8.4H5.7v5.3A20.4 20.4 0 0 0 24 44z"/><path fill="#FBBC05" d="M12.6 27.5a12 12 0 0 1 0-7V15H5.7a20 20 0 0 0 0 18z"/><path fill="#EA4335" d="M24 12.1c3 0 5.5 1 7.5 3l5.6-5.6A19.8 19.8 0 0 0 24 4 20.4 20.4 0 0 0 5.7 15l6.9 5.5c1.6-4.8 6.1-8.4 11.4-8.4z"/></svg>{a('google')}</button>
      <p className="login-google-note">{configured ? a('googleNote') : a('unavailable')}</p>{authError && <p role="alert" className="account-error">{a('oauthError')}</p>}{error && <div role="alert" className="account-error">{a('error')} <button onClick={onRetry}>{a('retry')}</button></div>}
      <div className="login-divider"><span>✦</span></div><button className="local-login" onClick={onGuest}>{a('guest')} <span aria-hidden="true">↗</span></button><p className="login-local-note">{a(localOnly ? 'localStorageNote' : 'guestNote')}</p></section></div><footer className="login-footer"><span aria-hidden="true">✧</span>{a('footer')}</footer>
  </main>;
}
