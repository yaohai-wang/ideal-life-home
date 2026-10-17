import { t, localeTag, localized } from '../../i18n';
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useFirstUseHints } from '../../hooks/useFirstUseHints';
import { FirstUseTip, pointsHelp, pricesHelp } from '../../components/FirstUseTip';
import { useLiveQuery } from "dexie-react-hooks";
import { db, type ItemRecord, type RoomRecord, type readCurrentContext } from "../../storage/db";
import { saveRoomLayout } from "../../domain/actions";
import { grantStarterPoints, localDay } from "../../domain/life-journal";
import { floorName } from "../../domain/room-settings";
import { RoomWorld, type RoomControls, type Station } from "./RoomWorld";
import { FurnishPanel } from "./FurnishPanel";
import { ArchivePage } from "../archive/ArchivePage";
import { GalleryPage } from "../gallery/GalleryPage";
import { FuturePage } from "../future/FuturePage";
import { VisionPanel } from "../vision/VisionPanel";
import { JournalPanel } from "../journal/JournalPanel";
import { ShopPanel } from "../shop/ShopPanel";
import { PocketWallet } from "./PocketWallet";
import { PhotoPanel } from "./PhotoPanel";
import { Showroom } from './Showroom';
import { ControlIcon } from "../../components/ControlIcon";
import { ModuleShell } from "../../components/ModuleShell";
import "./home.css";
import "./furniture-drag.css";
import "./room-controls.css";
import "./quiet-ui.css";
import "./house-planner.css";
import "./refined-ui.css";
const SettingsPage = lazy(() => import("../settings/SettingsPage").then(module => ({ default: module.SettingsPage })));
export type HomeRoute = "space" | "life" | "goals" | "future" | "gallery" | "archive" | "settings" | "shop" | "furnish" | "wallet" | "photos" | "welcome" | "onboarding" | "showroom";
const panelNames: Partial<Record<HomeRoute, string>> = localized({ life: '愿景板', goals: '今日手记', future: '未来的家', gallery: '灵感小屋', archive: '生活档案', settings: '设置', shop: '家具商店', furnish: '布置房间', wallet: '零钱包', photos: '房间照片', onboarding: '愿景板' });
const stationRoutes: Record<Station, HomeRoute> = { vision: 'life', journal: 'goals', shop: 'shop', archive: 'archive', future: 'future', gallery: 'gallery', wallet: 'wallet' };
const nav: [
    HomeRoute,
    string,
    string
][] = localized([['showroom', 'home', '样板间'], ['life', 'vision', '愿景板'], ['goals', 'journal', '今日手记'], ['shop', 'shop', '家具商店'], ['furnish', 'furnish', '布置房间'], ['future', 'future', '未来的家'], ['archive', 'archive', '生活档案'], ['gallery', 'gallery', '灵感小屋'], ['wallet', 'wallet', '零钱包']]);
function Icon({ name }: {
    name: string;
}) {
    const paths: Record<string, React.ReactNode> = {
        home: (<>
        <path d="m3 11 9-8 9 8M5 10v10h14V10"/>
        <path d="M10 20v-7h4v7"/>
      </>),
        vision: (<>
        <rect x="4" y="4" width="16" height="16" rx="2"/>
        <path d="m8 15 3-4 3 2 3-5M8 8h2"/>
      </>),
        journal: (<>
        <path d="M5 3h12v18H5zM9 7h5M9 11h5M9 15h3"/>
        <path d="m17 14 4-4 2 2-4 4-3 1z"/>
      </>),
        shop: (<>
        <path d="M4 9h16v12H4zM3 4h18v5H3zM9 4v5M15 4v5M10 13h4"/>
      </>),
        furnish: (<>
        <path d="M5 12V5h14v7M3 12h18v5H3zM5 17v4M19 17v4"/>
        <path d="M8 8h8"/>
      </>),
        future: (<>
        <path d="m3 11 9-8 9 8M5 10v10h14V10M10 20v-7h4v7"/>
        <path d="M18 2v4M16 4h4"/>
      </>),
        archive: (<>
        <path d="M4 5h16v5H4zM5 10v11h14V10M9 14h6"/>
      </>),
        gallery: (<>
        <path d="M3 12 8 7l5 5M5 10v10h6V10M12 6l4-4 6 6M14 6v7h6V6"/>
      </>),
        settings: (<>
        <path d="m10 3 4 0 1 3 3 1 3 3-2 3 0 3-3 3-3-2-3 0-3-3 2-3 0-3z"/>
        <circle cx="12" cy="12" r="3"/>
      </>),
        sun: (<>
        <circle cx="12" cy="12" r="4"/>
        <path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M18 18l1 1M5 19l1-1M18 6l1-1"/>
      </>),
        coin: (<>
        <circle cx="12" cy="12" r="9"/>
        <path d="m12 6 4 6-4 6-4-6z"/>
      </>),
        wallet: (<>
        <path d="M4 7V5l14-2v4M3 7h18v14H3z"/>
        <path d="M21 12h-7v5h7M17 14.5h.1"/>
      </>),
    };
    return (<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" strokeLinejoin="miter" shapeRendering="crispEdges" aria-hidden="true">
      {paths[name] ?? paths.home}
    </svg>);
}
export function RoomHome({ context, route, onSceneReady, active = true }: {
    context: Awaited<ReturnType<typeof readCurrentContext>>;
    route: HomeRoute;
    onSceneReady?: () => void;
    active?: boolean;
}) {
    const { chapter, room, wallet, meta } = context;
    const firstUseHints = useFirstUseHints(meta.activeDatasetId);
    const items = useLiveQuery(() => db.items.where('chapterId').equals(chapter.id).toArray(), [chapter.id]) ?? [];
    const completions = useLiveQuery(() => db.completions.where('chapterId').equals(chapter.id).toArray(), [chapter.id]) ?? [];
    const profile = useLiveQuery(() => db.profiles.where('chapterId').equals(chapter.id).first(), [chapter.id]);
    const preferences = useLiveQuery(() => db.preferences.get(meta.activeDatasetId), [meta.activeDatasetId]);
    const [today, setToday] = useState(localDay);
    const [activeFloor, setActiveFloor] = useState(1), [selectedId, setSelectedId] = useState<string>();
    const [previewRoom, setPreviewRoom] = useState<RoomRecord | null>(null), [previewItems, setPreviewItems] = useState<ItemRecord[]>();
    const [viewTools, setViewTools] = useState(false), [cameraMode, setCameraMode] = useState<'room' | 'house' | 'first-person'>('room');
    const [message, setMessage] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
    const [selectedPhotoId, setSelectedPhotoId] = useState<string>();
    const controls = useRef<RoomControls | null>(null);
    const furnishStart = useRef<'furniture' | 'stairs'>('furniture');
    const returnTo = useRef<Partial<Record<HomeRoute, HomeRoute>>>({});
    const panel = route === 'onboarding' ? 'life' : route, editing = panel === 'furnish', photographing = panel === 'photos', open = Boolean(panelNames[panel]);
    const todayEntries = completions.filter(row => row.localDate === today && row.status !== 'deleted');
    const todayPoints = todayEntries.reduce((sum, row) => sum + row.reward, 0);
    const reducedMotion = preferences?.reducedMotion ?? matchMedia('(prefers-reduced-motion: reduce)').matches;
    function navigate(next: HomeRoute, source?: HomeRoute) { if (next === 'furnish') furnishStart.current = 'furniture'; if (source)
        returnTo.current[next] = source; setViewTools(false); window.location.hash = `#/${next}`; }
    function closeModule() { if (busy)
        return; const target = returnTo.current[panel] ?? 'space'; delete returnTo.current[panel]; navigate(target); }
    useEffect(() => { const timer = window.setInterval(() => setToday(localDay()), 15000); return () => clearInterval(timer); }, []);
    useEffect(() => { setBusy(false); setError(''); if (!editing) {
        setPreviewRoom(null);
        setPreviewItems(undefined);
    } }, [route]);
    useEffect(() => { setActiveFloor(floor => Math.min(floor, room.floors ?? 1)); }, [room.floors]);
    useEffect(() => { grantStarterPoints().then(points => { if (points)
        setMessage(t("送你 {p0} 点，挑点喜欢的家具吧。", { p0: points })); }).catch(cause => setError(cause.message)); const notice = sessionStorage.getItem('life-new-chapter'); if (notice) {
        setMessage(notice);
        sessionStorage.removeItem('life-new-chapter');
    } }, []);
    useEffect(() => { if (!message || !active)
        return; const timer = window.setTimeout(() => setMessage(''), 6000); return () => clearTimeout(timer); }, [message, active]);
    async function capture() { if (!controls.current)
        throw new Error(t("房间还没有准备好，请稍后再拍。")); return controls.current.capture(); }
    async function moveItem(itemId: string, x: number, y: number) { try {
        await saveRoomLayout({ chapterId: chapter.id, expectedRevision: room.revision, placements: items.map(item => ({ itemId: item.id, state: item.id === itemId ? 'placed' : item.state, x: item.id === itemId ? x : item.x, y: item.id === itemId ? y : item.y, floorLevel: item.id === itemId ? activeFloor : item.floorLevel, rotation: item.rotation })) });
    }
    catch (cause) {
        setError(cause instanceof Error ? cause.message : t("家具没有保存。"));
    } }
    function chooseMode(mode: typeof cameraMode) { controls.current?.setCameraMode?.(mode); setCameraMode(mode); setViewTools(false); }
    if (panel === 'showroom') return <Showroom quality={preferences?.quality ?? 'auto'} reducedMotion={reducedMotion} onExit={() => navigate('space')}/>;
    return <div className="home-game home-refined" data-module-open={open} data-editing={editing} data-photographing={photographing} data-reduced-motion={reducedMotion}>
    {!photographing && <header className="game-hud"><a className="game-brand" href="#/space"><span className="game-brand__icon"><Icon name="home"/></span><span>{t("理想生活")}</span></a><div className="home-top-actions"><button className="home-points" onClick={() => navigate('shop')} aria-label={t("可用积分 {p0}，打开家具商店", { p0: wallet.spendable })}><Icon name="coin"/><span><small>{t("可用积分")}</small><strong>{wallet.spendable.toLocaleString()}</strong></span></button><button className="icon-button" aria-label={t("设置")} onClick={() => navigate('settings')}><Icon name="settings"/></button></div></header>}
    <main className="game-main" aria-label={t("我的三维房间")}>
      {!photographing && <button className="today-compact" onClick={() => navigate('goals')}><span>{new Date().toLocaleDateString(localeTag(), { month: 'long', day: 'numeric', weekday: 'short' })}</span><strong>{t("{p0} 件小事 ", { p0: todayEntries.length })}<i>·</i>{t(" +{p0} 点", { p0: todayPoints })}</strong></button>}
      {!profile?.idealSummary && !open && <button className="vision-continue" onClick={() => navigate('life')}>{t("写下愿景，让生活慢慢成形 →")}</button>}
      {!photographing && <div className="room-scene-heading"><h1>{t("我的房间")}</h1><span>{chapter.title} · {floorName(room, activeFloor)}</span>{!open && <button className="button showroom-entry" onClick={() => navigate('showroom')}>{t('参观样板间')} <span aria-hidden="true">↗</span></button>}</div>}
      <RoomWorld room={previewRoom && editing ? previewRoom : room} items={editing && previewItems ? previewItems : items} activeFloor={activeFloor} editing={editing} selectedId={selectedId} onSelect={setSelectedId} onPlace={moveItem} onStation={station => navigate(stationRoutes[station])} controlsRef={controls} onReady={onSceneReady} movementEnabled={active && !open} onFloorChange={setActiveFloor} quality={preferences?.quality ?? 'auto'} reducedMotion={reducedMotion} onCameraModeChange={setCameraMode}/>
      {!open && <div className="room-walk-pad" role="group" aria-label={t("小人移动方向")}>{(['up', 'left', 'down', 'right'] as const).map(direction => <button key={direction} className={`icon-button walk-${direction}`} aria-label={t("向{p0}移动", { p0: ({ up: t("上"), left: t("左"), down: t("下"), right: t("右") })[direction] })} onPointerDown={event => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); controls.current?.walk(direction, true); }} onPointerUp={() => controls.current?.walk(direction, false)} onPointerCancel={() => controls.current?.walk(direction, false)} onLostPointerCapture={() => controls.current?.walk(direction, false)}><ControlIcon name={direction}/></button>)}</div>}
      {(!open || editing || photographing) && <div className="scene-quick-tools"><button className="button" onClick={() => setViewTools(!viewTools)} aria-expanded={viewTools}>{t("视角与楼层")}</button>{!photographing && <button className="button" onClick={() => navigate('photos')}>{t("拍照")}</button>}{viewTools && <div className="scene-view-popover"><span>{t("视角")}</span><div className="module-tabs">{([['room', t("室内")], ['house', t("整栋")], ['first-person', t("第一视角")]] as const).map(([mode, label]) => <button key={mode} aria-pressed={cameraMode === mode} disabled={editing && mode !== 'room'} onClick={() => chooseMode(mode)}>{label}</button>)}</div><span>{t("楼层")}</span><div className="module-tabs">{Array.from({ length: room.floors ?? 1 }, (_, i) => <button key={i} aria-pressed={activeFloor === i + 1} onClick={() => { setActiveFloor(i + 1); setViewTools(false); }}>{i + 1}F · {floorName(room, i + 1)}</button>)}{(room.floors ?? 1) === 1 && !editing && !photographing && <button onClick={() => { navigate('furnish'); furnishStart.current = 'stairs'; }}><ControlIcon name="plus"/>{t("开启二层")}</button>}</div><div className="module-actions"><button className="button" onClick={() => controls.current?.zoom(1)}>{t("放大")}</button><button className="button" onClick={() => controls.current?.zoom(-1)}>{t("缩小")}</button><button className="button" onClick={() => { controls.current?.reset(); setViewTools(false); }}>{t("重置视角")}</button></div></div>}</div>}
    </main>
    {!editing && !photographing && <footer className="game-footer"><nav className="game-toolbar" aria-label={t("房间中的模块入口")}>{nav.map(([target, icon, label]) => <button key={target} onClick={() => navigate(target)} aria-current={panel === target ? 'page' : undefined}><Icon name={icon}/><span>{label}</span></button>)}</nav></footer>}
    {active && (message || error) && <div className={`game-toast ${error ? 'game-toast--error' : ''}`} role={error ? 'alert' : 'status'}><p>{error || message}</p><button className="icon-button" aria-label={t("关闭提示")} onClick={() => { setMessage(''); setError(''); }}><ControlIcon name="close"/></button></div>}
    {editing && <div className="furnish-dock"><FurnishPanel initialTool={furnishStart.current} room={room} items={items} chapterId={chapter.id} activeFloor={activeFloor} onFloorChange={setActiveFloor} onClose={() => navigate('space')} controlsRef={controls} onPreview={(next, nextItems) => { setPreviewRoom(next); setPreviewItems(nextItems); }} onMessage={setMessage} selectedId={selectedId} onSelect={setSelectedId} onOpenShop={() => navigate('shop')} onBusyChange={setBusy}/></div>}
      {panel === 'photos' && <PhotoPanel chapterId={chapter.id} room={room} activeFloor={activeFloor} capture={capture} getCaptureMetadata={() => controls.current?.getCaptureMetadata?.() ?? { floorLevel: activeFloor }} onClose={closeModule} onSaved={photoId => { setSelectedPhotoId(photoId); const source = returnTo.current.photos; if (source) {
        delete returnTo.current.photos;
        navigate(source);
    }
    else
        setMessage(t("房间照片已保存。")); }}/>}
    {open && !editing && !photographing && <ModuleShell title={panelNames[panel]!} onClose={closeModule} busy={busy} className={`module-shell--${panel}`}>
      {panel === 'goals' && !firstUseHints.seen.points && <FirstUseTip name={t("积分提示")} onDismiss={() => firstUseHints.dismiss('points')}><details><summary>{t("确认做过的行动后，才会计分")}</summary><p>{t(pointsHelp)}</p></details></FirstUseTip>}
      {panel === 'shop' && !firstUseHints.seen.prices && <FirstUseTip name={t("家具价格提示")} onDismiss={() => firstUseHints.dismiss('prices')}><details><summary>{t("家具用成长积分购买")}</summary><p>{t(pricesHelp)}</p></details></FirstUseTip>}
      {panel === 'future' && !firstUseHints.seen.models && <FirstUseTip name={t("AI 提示")} onDismiss={() => firstUseHints.dismiss('models')}><details><summary>{t("生成时可以离开，图片会自动保存")}</summary><p>{t("再次打开可查看原任务。连接中断时查询原结果，不会自动重新生成；服务情况可在设置的帮助中查看。")}</p></details></FirstUseTip>}
      {firstUseHints.error && ['goals', 'shop', 'future'].includes(panel) && <p className="space-error" role="alert">{firstUseHints.error}</p>}
      {panel === 'life' && <VisionPanel datasetId={meta.activeDatasetId} chapterId={chapter.id} onClose={closeModule} onSaved={() => { const source = returnTo.current.life; if (source) {
            delete returnTo.current.life;
            navigate(source);
        } }}/>}
      {panel === 'goals' && <JournalPanel datasetId={meta.activeDatasetId} chapterId={chapter.id} onOpenVision={() => navigate('life', 'goals')} onClose={closeModule}/>}
      {panel === 'shop' && <ShopPanel datasetId={meta.activeDatasetId} chapterId={chapter.id} spendable={wallet.spendable} onPlace={id => { setSelectedId(id); navigate('furnish'); }} onBusyChange={setBusy}/>}
      {panel === 'wallet' && <PocketWallet datasetId={meta.activeDatasetId} onBusyChange={setBusy}/>}
      {panel === 'archive' && <ArchivePage datasetId={meta.activeDatasetId} chapterId={chapter.id} room={room} growth={wallet.lifetimeGrowth} spendable={wallet.spendable} capture={capture} getCaptureMetadata={() => controls.current?.getCaptureMetadata?.() ?? { floorLevel: activeFloor }} onBusyChange={setBusy} onHandleAiTask={kind => navigate(kind === 'future' ? 'future' : kind === 'daily' || kind === 'daily-correction' ? 'goals' : 'life', 'archive')} onComplete={() => { sessionStorage.setItem('life-new-chapter', t("新篇章已开启。带入的物品在家具库，开始布置吧。")); navigate('space'); }}/>}
      {panel === 'gallery' && <GalleryPage datasetId={meta.activeDatasetId} chapterId={chapter.id} onOpenVision={() => navigate('life', 'gallery')}/>}
      {panel === 'future' && <FuturePage chapterId={chapter.id} selectedPhotoId={selectedPhotoId} onPhotoSelectionHandled={() => setSelectedPhotoId(undefined)} onTakePhoto={() => navigate('photos', 'future')}/>}
      {panel === 'settings' && <Suspense fallback={<p role="status">{t("正在打开设置…")}</p>}><SettingsPage revision={meta.revision} datasetId={meta.activeDatasetId} onBusyChange={setBusy}/></Suspense>}
    </ModuleShell>}
  </div>;
}
