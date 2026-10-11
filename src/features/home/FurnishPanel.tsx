import { t } from '../../i18n';
import { wallStationPlacement } from '../../room/wall-station-placement';
import type { WindowSceneSelection } from "./window-scene-selection";
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { ItemRecord, RoomRecord, StationPlacement } from '../../storage/db';
import { catalogById } from '../../config/catalog';
import { getStations, validRoomSize, STATION_DEFINITIONS, stationWallSide, stationMountHeight, STATION_MIN_MOUNT_HEIGHT, STATION_MAX_MOUNT_HEIGHT } from '../../room/house-layout';
import { reconcileRegions } from '../../room/room-regions';
import { planRoomChange, chooseMergedMaterial, type RoomChangePlan } from '../../domain/room-change-plan';
import { useModuleDraft } from '../../hooks/useModuleDraft';
import { useRoomEditSession } from './useRoomEditSession';
import { useFurnitureDrag } from './useFurnitureDrag';
import { HousePlanEditor } from './HousePlanEditor';
import { HouseFixturesEditor, type FixtureTab } from './HouseFixturesEditor';
import { FurniturePreview } from './FurniturePreview';
import type { RoomControls } from './RoomWorld';
import './furnish-workbench.css';
export interface FurnishPanelProps {
    room: RoomRecord;
    items: ItemRecord[];
    chapterId?: string;
    activeFloor: number;
    onFloorChange: (floor: number) => void;
    onClose: () => void;
    controlsRef: RefObject<RoomControls | null>;
    onPreview: (room: RoomRecord | null, items?: ItemRecord[]) => void;
    onMessage: (message: string) => void;
    selectedId?: string;
    onSelect: (id?: string) => void;
    onOpenShop?: () => void;
    onBusyChange?: (busy: boolean) => void;
    initialTool?: 'furniture' | 'stairs';
}
type Tool = 'furniture' | 'plan' | 'materials' | 'windows' | 'stairs' | 'house' | 'climate';
export function FurnishPanel(props: FurnishPanelProps) {
    const { room, items, activeFloor, onFloorChange, controlsRef, onSelect, selectedId, onMessage } = props;
    const [tool, setTool] = useState<Tool>(props.initialTool ?? 'furniture');
    const [category, setCategory] = useState('all'), [inventory, setInventory] = useState('all');
    const [windowSelection, setWindowSelection] = useState<(WindowSceneSelection & {
        requestId: number;
    }) | undefined>();
    const [stationId, setStationId] = useState<string>();
    const [regionId, setRegionId] = useState<string>();
    const [pending, setPending] = useState<RoomChangePlan | null>(null);
    const [collapsed, setCollapsed] = useState(false);
    const [wallPlacing, setWallPlacing] = useState(false);
    const session = useRoomEditSession(room, items, onMessage);
    const latest = useRef({ props, session });
    latest.current = { props, session };
    const form = useModuleDraft(room.datasetId, 'room-settings', room.chapterId, { chapterId: room.chapterId, width: room.width, height: room.height, floors: room.floors ?? 1, floorNames: room.floorNames ?? [t("日常小屋"), t("自由工作室"), t("梦想阁楼")] });
    const stations = getStations(room, items), selected = items.find(item => item.id === selectedId);
    const regions = room.regions?.length ? room.regions : reconcileRegions(room).regions;
    const selectedRegion = regions.find(region => region.id === regionId && region.floorLevel === activeFloor) ?? regions.find(region => region.floorLevel === activeFloor);
    const drag = useFurnitureDrag({ controls: controlsRef, enabled: tool === 'furniture', floor: activeFloor, disabled: session.busy, onSelect, onMessage });
    useEffect(() => { props.onBusyChange?.(session.busy); }, [session.busy]);
    useEffect(() => {
        controlsRef.current?.setEditHandler?.((id, x, y) => {
            const { props: current, session: editor } = latest.current;
            const candidate = { room: current.room, items: current.items.map(item => item.id === id ? { ...item, state: 'placed' as const, x, y, floorLevel: current.activeFloor } : item) };
            void editor.commit(candidate);
        });
        return () => { controlsRef.current?.setEditHandler?.(); controlsRef.current?.cancelStationPlacement?.(); latest.current.props.onPreview(null); };
    }, [controlsRef, room.id]);
    useEffect(() => {
        if (selected && ['wallpaper', 'floor'].includes(catalogById.get(selected.catalogId)?.category ?? ''))
            setTool('materials');
    }, [selectedId]);
    useEffect(() => { controlsRef.current?.setRegionSelectHandler?.(tool === "materials" ? id => setRegionId(id) : undefined); return () => controlsRef.current?.setRegionSelectHandler?.(); }, [tool, room.id]);
    useEffect(() => {
        controlsRef.current?.setWindowSelectHandler?.(tool === 'windows' ? selection => {
            setWindowSelection({ ...selection, requestId: performance.now() });
            onSelect(undefined);
        } : undefined);
        return () => controlsRef.current?.setWindowSelectHandler?.();
    }, [tool, room.id]);
    const shapePreviewKey = JSON.stringify({ tool, form: form.value, revision: room.revision });
    useEffect(() => {
        if (tool !== 'house' || !validRoomSize(form.value.width, form.value.height))
            return;
        const current = latest.current.props;
        const plan = planRoomChange(current.room, current.items, form.value, 'shape');
        setPending(plan);
        current.onPreview(plan.room, plan.items);
    }, [shapePreviewKey]);
    function changeTool(next: Tool) { controlsRef.current?.cancelStationPlacement?.(); setWallPlacing(false); setWindowSelection(undefined); setPending(null); props.onPreview(null); setTool(next); onSelect(undefined); setStationId(undefined); }
    function preview(plan: RoomChangePlan) { setPending(plan); props.onPreview(plan.room, plan.items); }
    async function submit(plan: RoomChangePlan) {
        if (plan.errors.length || plan.merges.length) {
            preview(plan);
            return false;
        }
        const saved = await session.commit(plan);
        if (saved) {
            setPending(null);
            props.onPreview(null);
        }
        return saved;
    }
    async function change(patch: Partial<RoomRecord>, policy: 'shape' | 'walls' | 'edit' = 'edit') {
        const plan = planRoomChange(room, items, patch, policy);
        if (plan.returned.length || plan.moved.length || plan.removed.length || plan.merges.length || plan.errors.length) {
            preview(plan);
            return false;
        }
        return submit(plan);
    }
    async function updateItem(patch: Partial<ItemRecord>) {
        if (!selected)
            return;
        const saved = await session.commit({ room, items: items.map(item => item.id === selected.id ? { ...item, ...patch } : item) });
        if (saved && patch.state === 'inventory') {
            onSelect(undefined);
            setInventory('inventory');
        }
    }
    async function updateStation(station: StationPlacement, patch: Partial<StationPlacement>) {
        const saved = await change({ stations: stations.map(entry => entry.id === station.id ? { ...entry, ...patch } : entry) });
        if (saved && patch.state === 'inventory') {
            setStationId(undefined);
            setInventory('inventory');
            setCategory('stations');
        }
    }
    function placeOnWall(station: StationPlacement) {
        onSelect(undefined);
        const started = controlsRef.current?.beginStationPlacement?.(station.id, async placed => {
            const { props: current, session: editor } = latest.current;
            if (editor.busy) return false;
            return editor.commit({ room: { ...current.room, stations: getStations(current.room, current.items).map(entry => entry.id === placed.id ? placed : entry) }, items: current.items });
        }, () => setWallPlacing(false));
        if (started) setWallPlacing(true);
        else onMessage(t("三维场景尚未准备好，请稍后重试或使用平面图。"));
    }
    const currentStation = stations.find(station => station.id === stationId);
    const list = items.filter(item => {
        const def = catalogById.get(item.catalogId);
        if (!def || ['wallpaper', 'floor'].includes(def.category))
            return false;
        return (category === 'all' || def.category === category) && (inventory === 'all' || inventory === 'inventory' ? inventory === 'all' || item.state === 'inventory' : item.state === 'placed' && (item.floorLevel ?? 1) === activeFloor);
    });
    return <section className={`furnish-workbench${collapsed ? ' is-collapsed' : ''}`} aria-label={t("布置工作台")} data-tool={tool} data-wall-placement={wallPlacing}>
    <div className="furnish-workbench__top"><span>{activeFloor}F · {session.busy ? t("保存中…") : t("动作完成即保存")}</span><button disabled={!session.canUndo || session.busy} onClick={() => void session.undo()}>{t("撤销")}</button><button onClick={() => setCollapsed(!collapsed)}>{collapsed ? t("展开工具") : t("收起工具")}</button><button disabled={session.busy} onClick={() => { session.clearHistory(); controlsRef.current?.finishPlacement(false); props.onPreview(null); props.onClose(); }}>{t("完成布置")}</button></div>
    {wallPlacing && <div className="wall-placement-instructions" role="status"><strong>{t("正在选择墙面位置")}</strong>{session.error && <p role="alert">{session.error}</p>}<span>{t("移动鼠标预览，点击墙面放置；拖动画面转向，Esc 取消。")}</span><small>{t("点击墙面选择位置和高度。")}</small><button disabled={session.busy} onClick={() => controlsRef.current?.cancelStationPlacement?.()}>{t("取消放置")}</button></div>}
    {!collapsed && !wallPlacing && <><nav className="furnish-workbench__tools" aria-label={t("布置工具")}>{([['furniture', t("家具")], ['plan', t("墙与门")], ['materials', t("墙地材质")], ['windows', t("窗户")], ['stairs', t("楼梯")], ['house', t("房屋")], ['climate', t("季节灯光")]] as const).map(([id, label]) => <button aria-pressed={tool === id} key={id} onClick={() => changeTool(id)}>{label}</button>)}</nav>
      {(session.error || form.error) && <p role="alert">{session.error || form.error}</p>}
      {pending && <div className="structure-review" aria-label={t("修改影响预览")}><strong>{t("修改预览")}</strong>
        {pending.returned.length > 0 && <p>{t("回到家具库：{p0}", { p0: pending.returned.map(item => item.name).join('、') })}</p>}
        {pending.moved.length > 0 && <p>{t("同层移动：{p0}", { p0: pending.moved.map(item => `${item.name} → (${item.to.x}, ${item.to.y})`).join('、') })}</p>}
        {pending.removed.length > 0 && <p>{t("移除：{p0}", { p0: pending.removed.join('、') })}</p>}
        {pending.errors.map((error, i) => <p key={i} role="alert">{error}</p>)}
        {pending.merges.map(merge => <div key={merge.regionId}><p>{t("合并房间请选择统一材质")}</p>{merge.previous.map((region, index) => <button key={region.id} onClick={() => preview(chooseMergedMaterial(pending, merge.regionId, region))}>{t("保留原房间 {p0} 材质", { p0: index + 1 })}</button>)}</div>)}
        <button disabled={session.busy || Boolean(pending.errors.length || pending.merges.length)} onClick={() => void submit(pending)}>{t("确认并应用")}</button><button onClick={() => { setPending(null); props.onPreview(null); }}>{t("取消修改")}</button>
      </div>}
      {tool === 'furniture' && <>
        {selected ? <div className="furnish-action-strip"><strong>{catalogById.get(selected.catalogId)?.name}</strong><button disabled={session.busy} onClick={() => void updateItem({ rotation: (((selected.rotation ?? 0) + 90) % 360) as 0 | 90 | 180 | 270 })}>{t("旋转 90°")}</button><button disabled={session.busy} onClick={() => void updateItem({ state: 'inventory', x: undefined, y: undefined, floorLevel: undefined })}>{t("收回家具库")}</button><span>{t("拖动家具或点房间空位移动")}</span><button onClick={() => onSelect(undefined)}>{t("取消选择")}</button></div> : !currentStation ? <>
          <div className="furnish-filters"><select aria-label={t("家具分类")} value={category} onChange={event => setCategory(event.target.value)}><option value="all">{t("全部家具")}</option><option value="furniture">{t("家具")}</option><option value="plant">{t("植物")}</option><option value="decor">{t("装饰")}</option><option value="stations">{t("功能挂件")}</option></select><select aria-label={t("家具状态")} value={inventory} onChange={event => setInventory(event.target.value)}><option value="all">{t("全部状态")}</option><option value="inventory">{t("家具库")}</option><option value="placed">{t("本层已摆放")}</option></select><button onClick={props.onOpenShop}>{t("家具商店")}</button></div>
          {category !== 'stations' && <div className="furnish-tray">{list.map(item => <button key={item.id} onPointerDown={event => drag.start(event, item)} onClick={() => { if (!drag.consumeClick(item.id))
                    onSelect(item.id); }}><FurniturePreview catalogId={item.catalogId}/><strong>{catalogById.get(item.catalogId)?.name}</strong><small>{item.state === 'inventory' ? t("家具库") : t("{p0}F · 已摆放", { p0: item.floorLevel ?? 1 })}</small></button>)}</div>}
          {category === 'stations' && <div className="furnish-tray">{stations.filter(station => inventory === 'all' || (inventory === 'inventory' ? station.state === 'inventory' : station.state !== 'inventory' && station.floorLevel === activeFloor)).map(station => <button key={station.id} onClick={() => setStationId(station.id)}><img className="furniture-model-preview" src={`/models/previews/station-${station.id}.png`} width={180} height={110} alt="" loading="lazy" draggable={false}/><strong>{STATION_DEFINITIONS.find(entry => entry.id === station.id)?.label}</strong><small>{station.state === 'inventory' ? t("家具库") : t("{p0}F · 已摆放", { p0: station.floorLevel })}</small></button>)}</div>}
        </> : null}
        {currentStation && <StationActions room={room} items={items} station={currentStation} floor={activeFloor} busy={session.busy} onUpdate={patch => updateStation(currentStation, patch)} onCancel={() => setStationId(undefined)} onPlan={() => changeTool('plan')} onPlace={() => placeOnWall(currentStation)}/>}

      </>}
      {tool === 'plan' && <HousePlanEditor room={room} items={items} activeFloor={activeFloor} busy={session.busy} onFloorChange={onFloorChange} onPreview={plan => props.onPreview(plan ? { ...room, ...plan } : null)} onCommit={plan => change(plan, 'walls')} onUndo={() => void session.undo()} canUndo={session.canUndo} onFixtureSelect={(kind, id) => { setTool(kind); setStationId(id); props.onPreview(null); }}/>}
      {(['windows', 'stairs', 'climate'] as string[]).includes(tool) && <HouseFixturesEditor sceneSelection={windowSelection} room={room} activeFloor={activeFloor} busy={session.busy} selected={stationId} tab={tool as FixtureTab} onTab={tab => changeTool(tab)} onSelect={(id, floor) => { setStationId(id); if (floor)
            onFloorChange(floor); }} onCommit={patch => change(patch, patch.floors ? 'shape' : 'edit')} onPreview={patch => props.onPreview(patch ? { ...room, ...patch } : null)}/>}
      {tool === 'house' && <form className="house-settings-short" onSubmit={event => { event.preventDefault(); preview(planRoomChange(room, items, form.value, 'shape')); }}><label>{t("宽度 · 米")}<input type="number" min="6" max="30" step=".5" value={form.value.width} onChange={event => form.update({ ...form.value, width: Number(event.target.value) })}/></label><label>{t("进深 · 米")}<input type="number" min="6" max="30" step=".5" value={form.value.height} onChange={event => form.update({ ...form.value, height: Number(event.target.value) })}/></label><label>{t("楼层")}<select value={form.value.floors} onChange={event => form.update({ ...form.value, floors: Number(event.target.value) })}>{[1, 2, 3].map(floor => <option key={floor}>{floor}</option>)}</select></label><label>{t("本层名字")}<input maxLength={20} value={form.value.floorNames[activeFloor - 1] ?? ''} onChange={event => form.update({ ...form.value, floorNames: Array.from({ length: 3 }, (_, i) => i === activeFloor - 1 ? event.target.value : form.value.floorNames[i] ?? t("{p0}层", { p0: i + 1 })) })}/></label><small>{t("有效参数同步预览，确认并应用后保存。")}</small></form>}
      {tool === 'materials' && <div className="material-workbench"><svg className="region-map" viewBox={`0 0 ${room.width} ${room.height}`} role="img" aria-label={t("选择房间材质区域")}>{regions.filter(region => region.floorLevel === activeFloor).map((region, index) => <g key={region.id} onClick={() => setRegionId(region.id)}>{region.cells.map(cell => { const [x, y] = cell.split(",").map(Number); return <rect key={cell} x={x / 2} y={y / 2} width=".5" height=".5" fill={selectedRegion?.id === region.id ? "#719980" : index % 2 ? "#e4d9c4" : "#d5c6ae"}/>; })}</g>)}</svg><label>{t("本层房间")}<select value={selectedRegion?.id ?? ''} onChange={event => setRegionId(event.target.value)}>{regions.filter(region => region.floorLevel === activeFloor).map((region, index) => <option key={region.id} value={region.id}>{t("房间 {p0} · {p1} m²", { p0: index + 1, p1: region.cells.length / 4 })}</option>)}</select></label><div className="furnish-action-strip"><button onClick={() => { if (selectedRegion)
            preview(planRoomChange(room, items, { regions: regions.map(region => region.id === selectedRegion.id ? { ...region, wallItemId: undefined, wallCatalogId: undefined } : region) })); }}>{t("恢复基础墙面")}</button><button onClick={() => { if (selectedRegion)
            preview(planRoomChange(room, items, { regions: regions.map(region => region.id === selectedRegion.id ? { ...region, floorItemId: undefined, floorCatalogId: undefined } : region) })); }}>{t("恢复基础地面")}</button></div><div className="furnish-tray">{items.filter(item => ['wallpaper', 'floor'].includes(catalogById.get(item.catalogId)?.category ?? '')).map(item => <button key={item.id} onClick={() => { if (!selectedRegion)
            return; const key = catalogById.get(item.catalogId)?.category === 'wallpaper' ? 'wallItemId' : 'floorItemId'; preview(planRoomChange(room, items, { regions: regions.map(region => region.id === selectedRegion.id ? { ...region, [key]: item.id } : region) })); }}><FurniturePreview catalogId={item.catalogId}/><strong>{catalogById.get(item.catalogId)?.name}</strong><small>{t("预览应用")}</small></button>)}</div></div>}
    </>}
  </section>;
}
function StationActions({ room, items, station, floor, busy, onUpdate, onCancel, onPlan, onPlace }: {
    room: RoomRecord;
    items: ItemRecord[];
    station: StationPlacement;
    floor: number;
    busy: boolean;
    onUpdate: (patch: Partial<StationPlacement>) => Promise<void>;
    onCancel: () => void;
    onPlan: () => void;
    onPlace: () => void;
}) {
    const [side, setSide] = useState(() => stationWallSide(station));
    const [offset, setOffset] = useState(() => (station.rotation ?? 0) % 180 === 0 ? station.x : station.y);
    const [height, setHeight] = useState(() => stationMountHeight(station));
    useEffect(() => { const wall = stationWallSide(station); setSide(wall); setOffset(wall === 'north' || wall === 'south' ? station.x : station.y); setHeight(stationMountHeight(station)); }, [station.id, station.x, station.y, station.rotation, station.mountHeight]);
    const length = side === 'north' || side === 'south' ? room.width : room.height;
    const invalid = !Number.isFinite(offset) || offset < .45 || offset > length - .45 || !Number.isFinite(height) || height < STATION_MIN_MOUNT_HEIGHT || height > STATION_MAX_MOUNT_HEIGHT;
    const changedHeight = height === stationMountHeight(station) ? undefined : height;
    const candidate = wallStationPlacement(room, items, station.id, station.floorLevel, side, offset, changedHeight);
    const floorCandidate = wallStationPlacement(room, items, station.id, floor, side, offset, changedHeight);
    const placement = () => ({ ...candidate.station, state: station.state });
    return <div className="furnish-action-strip">
      <strong>{STATION_DEFINITIONS.find(entry => entry.id === station.id)?.label} · {t("壁挂")}</strong>
      <button className="station-wall-place" disabled={busy} onClick={onPlace}>{station.state === "inventory" ? t("放到墙上") : t("重新放置")}</button>
      <label>{t("墙面")}<select value={side} disabled={busy} onChange={event => setSide(event.target.value as typeof side)}>{(['north', 'east', 'south', 'west'] as const).map(wall => <option key={wall} value={wall}>{t({ north: '北墙', east: '东墙', south: '南墙', west: '西墙' }[wall])}</option>)}</select></label>
      <label>{t("沿墙位置 · 米")}<input type="number" min=".45" max={length - .45} step=".1" value={offset} onChange={event => setOffset(Number(event.target.value))}/></label>
      <label>{t("中心离地 · 米")}<input type="number" min={STATION_MIN_MOUNT_HEIGHT} max={STATION_MAX_MOUNT_HEIGHT} step=".1" value={height} onChange={event => setHeight(Number(event.target.value))}/></label>
      <button disabled={busy || invalid || !candidate.valid} onClick={() => void onUpdate(placement())}>{t("应用位置")}</button>
      <button disabled={busy || invalid || !floorCandidate.valid} onClick={() => void onUpdate(floorCandidate.station)}>{t("挂到本层")}</button>
      <button disabled={busy} onClick={() => void onUpdate({ state: 'inventory' })}>{t("回库")}</button>
      <button onClick={onPlan}>{t("在平面图移动")}</button><button onClick={onCancel}>{t("取消选择")}</button>
      <small>{t("功能挂件贴墙摆放，不占用地面。")}</small>
      {!candidate.valid && <small role="alert">{candidate.reason}</small>}
    </div>;
}
