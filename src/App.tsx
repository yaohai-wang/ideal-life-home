import { useCallback, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ensureInitialized, readCurrentContext } from './storage/db';
import { RoomHome, type HomeRoute } from './features/home/RoomHome';
import { WelcomePage } from './features/welcome/WelcomePage';
import { useAiTaskCoordinator } from './ai/task-coordinator';
import { migrateLegacyDrafts } from './domain/drafts';
import { t, useLocale } from './i18n';
import { AccountIndicator } from './account/AccountSettings';
import { useAccount } from './account/AccountProvider';
import { applyFurnishedApartmentToCurrentRoom } from './domain/furnished-apartment';
import { applyFurnishedApartmentRevision } from './domain/furnished-apartment-revision';
const routes: HomeRoute[] = ['space','life','goals','future','gallery','archive','settings','shop','furnish','onboarding','wallet','photos','showroom'];
function routeFromHash(): HomeRoute { const name = window.location.hash.replace(/^#\/?/, '').split('?')[0]; if (name === 'welcome') return 'welcome'; return routes.includes(name as HomeRoute) ? name as HomeRoute : 'space'; }
export function App() {
  const locale = useLocale();
  const { user } = useAccount();
  useAiTaskCoordinator();
  const [route, setRoute] = useState<HomeRoute>(routeFromHash);
  const [entrance, setEntrance] = useState(true);
  const startupTarget = useRef<HomeRoute>(routeFromHash() === 'welcome' ? 'space' : routeFromHash());
  const entered = useRef(false);
  const [initialized, setInitialized] = useState(false), [bootError, setBootError] = useState('');
  const context = useLiveQuery(() => initialized ? readCurrentContext() : null, [initialized], null);
  const roomKey = context ? `${context.meta.activeDatasetId}:${context.chapter.id}` : '';
  const [readyRoom, setReadyRoom] = useState('');
  const onSceneReady = useCallback(() => setReadyRoom(roomKey), [roomKey]);
  const enterRoom = useCallback(() => { if (entered.current) return; entered.current = true; setEntrance(false); const target = startupTarget.current; setRoute(target); window.location.hash = `#/${target}`; }, []);
  useEffect(() => {
    ensureInitialized().then(async meta => {
      await migrateLegacyDrafts(meta.activeDatasetId);
      const url = new URL(window.location.href);
      // An explicit setup link configures only this account's current room once.
      // Normal app launches and new accounts never apply a layout implicitly.
      const layoutRequest = url.searchParams.get('roomLayout');
      if (layoutRequest === 'furnished-apartment-v1' || layoutRequest === 'furnished-apartment-living-wall-v2') {
        const accountScope = url.searchParams.get('account') === 'current' ? 'current' : 'local';
        if (accountScope === 'local' && user) throw new Error(t('请先切换到本地体验账号，再配置房间。'));
        const applyLayout = layoutRequest === 'furnished-apartment-living-wall-v2' ? applyFurnishedApartmentRevision : applyFurnishedApartmentToCurrentRoom;
        await applyLayout({ datasetId: meta.activeDatasetId, chapterId: meta.currentChapterId, accountScope });
        url.searchParams.delete('roomLayout'); url.searchParams.delete('account');
        url.hash = '#/space'; window.history.replaceState(null, '', url);
        startupTarget.current = 'space'; setRoute('space');
      }
      setInitialized(true);
    }).catch(cause => setBootError(cause instanceof Error ? cause.message : '本地记录无法打开。'));
    const update = () => { const next = routeFromHash(); if (next === 'welcome') { startupTarget.current = 'space'; entered.current = false; setEntrance(true); } setRoute(next); };
    window.addEventListener('hashchange', update); return () => window.removeEventListener('hashchange', update);
  }, [user]);
  useEffect(() => { document.title = `${t('理想生活')} · ${t('我的房间')}`; }, [locale]);
  if (bootError) return <div className="boot-error" role="alert"><h1>{t('本地记录暂时打不开')}</h1><p>{t(bootError)}</p><button onClick={() => location.reload()}>{t('重新打开')}</button></div>;
  if (!context) return <div className="boot-loading" role="status">{t('正在打开你的生活空间…')}</div>;
  return <><WelcomePage active={entrance} roomReady={readyRoom === roomKey} onComplete={enterRoom} roomUI={<RoomHome key={roomKey} context={context} route={entrance || route === 'welcome' ? 'space' : route} onSceneReady={onSceneReady} active={!entrance} />} />{!entrance && <AccountIndicator />}</>;
}
