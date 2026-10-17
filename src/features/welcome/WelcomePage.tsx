import { t, useLocale, type Locale } from '../../i18n';
import { LanguageSwitcher } from '../../i18n/LanguageSwitcher';
import { savePreferences } from '../../domain/preferences';
import { a } from '../../account/copy';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { WelcomeScene } from './WelcomeScene';
import { ENTRY_DURATION, getEntryFrame, UI_REVEAL_AT } from './entry-scene';
import './welcome.css';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../storage/db';
/** The room stays mounted while the courtyard is shown and throughout the handoff. */
export function WelcomePage({ active, roomUI, roomReady, onComplete }: {
    active: boolean;
    roomUI: ReactNode;
    roomReady: boolean;
    onComplete: () => void;
}) {
    const [reveal, setReveal] = useState(0);
    const roomRef = useRef<HTMLDivElement>(null);
    const wasActive = useRef(active);
    useEffect(() => {
        if (wasActive.current && !active)
            roomRef.current?.focus({ preventScroll: true });
        wasActive.current = active;
    }, [active]);
    const reportReveal = useCallback((amount: number) => setReveal(amount), []);
    return <div className={`entry-stage${active ? ' entry-stage--arriving' : ''}`} data-entry-active={active} style={{ '--entry-reveal': active ? reveal : 1 } as CSSProperties}>
    <div ref={roomRef} className="welcome__room-ui" inert={active} aria-hidden={active} tabIndex={-1}>
      {roomUI}
    </div>
    {active && <WelcomeJourney roomReady={roomReady} onReveal={reportReveal} onComplete={onComplete}/>}
  </div>;
}
function WelcomeJourney({ roomReady, onReveal, onComplete }: {
    roomReady: boolean;
    onReveal: (amount: number) => void;
    onComplete: () => void;
}) {
    useLocale();
    const [languageError, setLanguageError] = useState(false);
    async function saveLanguage(locale: Locale) {
        try {
            const meta = await db.meta.get('singleton');
            if (!meta) throw new Error('Missing active dataset');
            await savePreferences(meta.activeDatasetId, { locale });
            setLanguageError(false);
        } catch { setLanguageError(true); }
    }
    const preference = useLiveQuery(async () => { const meta = await db.meta.get('singleton'); return meta ? db.preferences.get(meta.activeDatasetId) : undefined; });
    const room = useLiveQuery(async () => { const meta = await db.meta.get('singleton'); return meta ? db.rooms.where('chapterId').equals(meta.currentChapterId).first() : undefined; });
    const [playing, setPlaying] = useState(false);
    const [elapsed, setElapsed] = useState(0);
    const [assetsReady, setAssetsReady] = useState(false);
    const [reducedMotion, setReducedMotion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const started = useRef(false);
    const completed = useRef(false);
    const animation = useRef<number | undefined>(undefined);
    const elapsedRef = useRef(0);
    const roomReadyRef = useRef(roomReady);
    const enterButton = useRef<HTMLButtonElement>(null);
    const skipButton = useRef<HTMLButtonElement>(null);
    const frame = getEntryFrame(elapsed);
    useEffect(() => { roomReadyRef.current = roomReady; }, [roomReady]);
    useEffect(() => { onReveal(frame.uiReveal); }, [frame.uiReveal, onReveal]);
    const next = useCallback(() => {
        if (completed.current)
            return;
        completed.current = true;
        if (animation.current !== undefined)
            window.cancelAnimationFrame(animation.current);
        onComplete();
    }, [onComplete]);
    function begin() {
        if (started.current)
            return;
        started.current = true;
        if (reducedMotion || preference?.reducedMotion) {
            next();
            return;
        }
        setPlaying(true);
    }
    useEffect(() => {
        // On a return visit, move focus out of the now-inert room into the courtyard.
        if (document.activeElement?.closest('.welcome__room-ui'))
            enterButton.current?.focus({ preventScroll: true });
    }, []);
    useEffect(() => {
        const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
        const update = () => setReducedMotion(preference.matches);
        preference.addEventListener('change', update);
        return () => preference.removeEventListener('change', update);
    }, []);
    useEffect(() => {
        if (!playing)
            return;
        if (reducedMotion || preference?.reducedMotion) {
            next();
            return;
        }
        skipButton.current?.focus({ preventScroll: true });
        if (!assetsReady)
            return;
        let lastTime = performance.now();
        function tick(now: number) {
            const nextElapsed = elapsedRef.current + (now - lastTime);
            // Keep the warm interior on screen until the real room has rendered a frame.
            const time = Math.min(nextElapsed, roomReadyRef.current ? ENTRY_DURATION : UI_REVEAL_AT);
            lastTime = now;
            elapsedRef.current = time;
            setElapsed(time);
            if (time >= ENTRY_DURATION) {
                next();
                return;
            }
            animation.current = window.requestAnimationFrame(tick);
        }
        animation.current = window.requestAnimationFrame(tick);
        return () => {
            if (animation.current !== undefined)
                window.cancelAnimationFrame(animation.current);
        };
    }, [playing, reducedMotion, preference?.reducedMotion, assetsReady, next]);
    const status = !playing ? '' : !assetsReady ? t("正在准备场景，可以跳过直接进入房间") : frame.phase === 'walking' ? t("人物正走向小屋") : frame.phase === 'opening' ? t("门自动打开") : frame.phase === 'threshold' ? t("正在穿过门框") : frame.phase === 'interior' ? t("人物进入玄关，继续走两步") : !roomReady ? t("正在准备你的房间，可以跳过动画") : t("你的房间慢慢展开");
    const caption = !assetsReady ? t("正在准备回家的小径…") : frame.portalVisible ? t("到家了。") : t("走吧，回家。");
    return <div className={`welcome${playing ? ' welcome--playing' : ''}${frame.portalVisible ? ' welcome--inside' : ''}`} data-phase={playing ? assetsReady ? frame.phase : 'preparing' : 'ready'} data-assets-ready={assetsReady} data-room-ready={roomReady} data-reveal={frame.uiReveal} style={{ opacity: 1 - frame.uiReveal }}>
    <div className="welcome__world">
      <WelcomeScene frame={frame} playing={playing && !reducedMotion} environment={room?.environment} onReady={() => setAssetsReady(true)}/>
    </div>
    <div className="welcome__languages" style={{ opacity: frame.chromeOpacity, visibility: frame.chromeOpacity === 0 ? 'hidden' : 'visible' }} inert={playing}>
      <LanguageSwitcher onChange={locale => { void saveLanguage(locale); }}/>
      {languageError && <p role="alert">{a('preferenceError')}</p>}
    </div>
    <header className="welcome__header" style={{ opacity: frame.chromeOpacity }} aria-hidden={frame.chromeOpacity === 0}>
      <div className="welcome__brand">
        <svg viewBox="0 0 24 24" aria-hidden="true" shapeRendering="crispEdges"><path d="M3 10h3V7h3V4h6v3h3v3h3v11H3z" fill="currentColor"/><path d="M10 14h4v7h-4zM6 12h3v3H6zM15 12h3v3h-3z" fill="var(--entry-parchment)"/></svg>
        <span>{t("理想生活")}</span>
      </div>
    </header>
    <main className="welcome__content" style={{ opacity: frame.chromeOpacity, visibility: frame.chromeOpacity === 0 ? 'hidden' : 'visible' }} aria-hidden={frame.chromeOpacity === 0}>
      <section className="welcome__intro" aria-labelledby="welcome-title">
        
        <h1 id="welcome-title"><span>{t("欢迎回到")}</span><span className="welcome__title-accent">{t("你的小屋")}</span></h1>
        <p className="welcome__description">{t("按自己的节奏，慢慢布置生活。")}</p>
      </section>
      <div className="welcome__entry">
        <button ref={enterButton} className="button button--primary welcome__enter" onClick={begin} disabled={playing} aria-busy={playing}>
          <span>{playing ? t("正在进入…") : t("进屋坐坐")}</span>
          <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M3 10h13m-5-5 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.5"/></svg>
        </button>
        
      </div>
    </main>
    <p className="welcome__status" role="status" aria-live="polite" aria-atomic="true">{status}</p>
    <>
      {playing && <p className="welcome__journey-caption" aria-hidden="true">{caption}</p>}
      <div className="welcome__skip-slot"><button ref={skipButton} className="welcome__skip" onClick={next}>{t("跳过动画 ")}<span aria-hidden="true">↗</span></button></div>
    </>
  </div>;
}
