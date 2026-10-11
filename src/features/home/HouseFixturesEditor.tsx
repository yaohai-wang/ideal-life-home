import { t, localized } from '../../i18n';
import type { WindowSceneSelection } from "./window-scene-selection";
import { useEffect, useRef, useState } from 'react';
import type { HouseEnvironment, RoomRecord, StaircaseSettings, WindowPlacement } from '../../storage/db';
import { getEnvironment, getWindows, getStations, staircase } from '../../room/house-layout';
import { validateHouseLayout } from '../../domain/actions';
import { useModuleDraft } from '../../hooks/useModuleDraft';
export type FixtureTab = 'windows' | 'stairs' | 'climate';
export type FixturePatch = Partial<RoomRecord>;
export const stairMaterialNames = localized({ oak: '橡木', stone: '石材', concrete: '清水混凝土', steel: '钢结构' });
const sideNames = localized({ north: '北墙', east: '东墙', south: '南墙', west: '西墙' });
export function HouseFixturesEditor({ room, activeFloor, busy, selected, sceneSelection, tab, onTab, onSelect, onCommit, onPreview }: {
    sceneSelection?: WindowSceneSelection & {
        requestId: number;
    };
    room: RoomRecord;
    activeFloor: number;
    busy: boolean;
    selected?: string;
    tab: FixtureTab;
    onTab: (tab: FixtureTab) => void;
    onSelect: (id: string, floor?: number) => void;
    onCommit: (patch: FixturePatch) => Promise<boolean>;
    onPreview?: (patch: FixturePatch | null) => void;
}) {
    const windows = getWindows(room);
    const chosen = windows.find(window => window.id === selected) ?? windows.find(window => window.floorLevel === activeFloor);
    const form = useModuleDraft(room.datasetId, 'house-fixtures', room.chapterId, {
        chapterId: room.chapterId, step: 0, stairsStep: 0, window: chosen as WindowPlacement | undefined,
        stairs: (({ x, y, width, run, rotation, material }) => ({ x, y, width, run, rotation, material }))(staircase(room)),
        environment: getEnvironment(room), windowEditing: false,
    });
    const draft = form.value;
    const [previewError, setPreviewError] = useState('');
    const latest = useRef({ room, onPreview });
    latest.current = { room, onPreview };
    const selectedRef = useRef<string | undefined>(undefined);
    useEffect(() => {
        if (!form.ready || selectedRef.current === selected)
            return;
        selectedRef.current = selected;
        const next = windows.find(window => window.id === selected);
        if (next)
            form.update({ ...draft, window: next, step: 0, windowEditing: false });
    }, [selected, form.ready]);
    const sceneSelectionRef = useRef<number | undefined>(undefined);
    useEffect(() => {
        if (!form.ready || !sceneSelection || sceneSelectionRef.current === sceneSelection.requestId)
            return;
        sceneSelectionRef.current = sceneSelection.requestId;
        const existing = windows.find(window => window.id === sceneSelection.windowId)
            ?? (draft.window?.id === sceneSelection.windowId ? draft.window : undefined);
        const window: WindowPlacement = existing ?? { id: crypto.randomUUID(), side: sceneSelection.side, offset: sceneSelection.offset, width: 1.8, height: 1.3, sill: 1.1, floorLevel: sceneSelection.floorLevel, open: false, frameStyle: 'slim', frameMaterial: 'oak', glass: 'clear' };
        form.update({ ...draft, window, step: 0, windowEditing: !existing });
    }, [sceneSelection?.requestId, form.ready]);
    const previewKey = JSON.stringify({ tab, window: draft.windowEditing ? draft.window : null, stairs: draft.stairs });
    useEffect(() => {
        const current = latest.current;
        const patch = tab === 'windows' && draft.windowEditing ? windowsPatch() : tab === 'stairs' ? { floors: Math.max(2, current.room.floors ?? 1), stairs: draft.stairs } : null;
        if (!patch)
            return;
        try {
            const candidate = { ...current.room, ...patch };
            validateHouseLayout(candidate, candidate.walls ?? [], getStations(candidate));
            setPreviewError('');
            current.onPreview?.(patch);
        }
        catch (error) {
            setPreviewError(error instanceof Error ? error.message : t("参数无效，请调整。"));
            current.onPreview?.(null);
        }
    }, [previewKey]);
    useEffect(() => { return () => onPreview?.(null); }, [tab]);
    function patchWindow(change: Partial<WindowPlacement>) { if (draft.window)
        form.update({ ...draft, window: { ...draft.window, ...change }, windowEditing: true }); }
    function windowsPatch(): FixturePatch { if (!draft.window)
        return {}; return { windows: [...windows.filter(window => window.id !== draft.window!.id), draft.window] }; }
    async function apply(patch: FixturePatch) { if (await onCommit(patch)) {
        await form.clear();
        onPreview?.(null);
    } }
    function addWindow() {
        const added: WindowPlacement = { id: crypto.randomUUID(), side: 'north', offset: Math.round(room.width / 2 * 10) / 10, width: 1.8, height: 1.3, sill: 1.1, floorLevel: activeFloor, open: false, frameStyle: 'slim', frameMaterial: 'oak', glass: 'clear' };
        form.update({ ...draft, window: added, step: 0, windowEditing: true });
    }
    return <section className="house-fixtures" aria-label={t("窗户楼梯与四季设置")}>
    <div className="house-fixture-tabs">{([['windows', t("窗户")], ['stairs', t("楼梯")], ['climate', t("四季日照")]] as const).map(([id, label]) => <button key={id} onClick={() => onTab(id)} aria-pressed={tab === id}>{label}</button>)}</div>
    {(form.error || previewError) && <p role="alert">{form.error || previewError}</p>}
    {tab === 'windows' && <div className="house-fixture-body">
      <small>{t("在三维房间中点外墙添加，点已有窗户编辑；也可使用下方平面定位。")}</small>
      <div className="house-fixture-row"><label>{t("选择窗户")}<select aria-label={t("选择窗户")} value={draft.window?.id ?? ''} onChange={event => { const window = windows.find(entry => entry.id === event.target.value); if (window) {
            form.update({ ...draft, window: { ...window }, step: 0, windowEditing: false });
            onSelect(window.id, window.floorLevel);
        } }}><option value="">{t("选择或添加")}</option>{windows.map((window, i) => <option key={window.id} value={window.id}>{t("{p0}F · {p1} · 窗 {p2}", { p0: window.floorLevel, p1: sideNames[window.side], p2: i + 1 })}</option>)}</select></label><button disabled={busy} onClick={addWindow}>{t("添加窗户")}</button></div>
      {draft.window && <form onSubmit={event => { event.preventDefault(); if (draft.step < 2)
                form.update({ ...draft, step: draft.step + 1 });
            else
                void apply(windowsPatch()); }}>
        <p>{t("窗户设置 · {p0}", { p0: [t("1 位置"), t("2 尺寸"), t("3 外观")][draft.step] })}</p>
        <div className="house-fixture-fields">
          {draft.step === 0 && <><WindowLocationMap room={room} window={draft.window} onChange={patchWindow}/><label>{t("朝向")}<select aria-label={t("窗户朝向")} value={draft.window.side} onChange={event => patchWindow({ side: event.target.value as WindowPlacement['side'] })}>{Object.entries(sideNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label><label>{t("中心位置 · m")}<input aria-label={t("窗户中心位置（米）")} type="number" required min="0" max={Math.max(room.width, room.height)} step=".1" value={draft.window.offset} onChange={event => patchWindow({ offset: Number(event.target.value) })}/></label><label>{t("所在楼层")}<select aria-label={t("窗户所在楼层")} value={draft.window.floorLevel} onChange={event => patchWindow({ floorLevel: Number(event.target.value) })}>{Array.from({ length: room.floors ?? 1 }, (_, index) => <option key={index} value={index + 1}>{t("{p0} 层", { p0: index + 1 })}</option>)}</select></label></>}
          {draft.step === 1 && <>{([['width', t("窗户宽度（米）"), t("窗宽"), .5, 4], ['height', t("窗户高度（米）"), t("窗高"), .5, 2.4], ['sill', t("窗台高度（米）"), t("窗台离地"), .2, 1.8]] as const).map(([key, aria, label, min, max]) => <label key={key}>{label} · m<input aria-label={aria} type="number" min={min} max={max} required step=".1" value={draft.window![key]} onChange={event => patchWindow({ [key]: Number(event.target.value) })}/></label>)}</>}
          {draft.step === 2 && <><label>{t("窗框样式")}<select value={draft.window.frameStyle ?? 'slim'} onChange={event => patchWindow({ frameStyle: event.target.value as WindowPlacement['frameStyle'] })}><option value="slim">{t("细框")}</option><option value="classic">{t("经典分格")}</option></select></label><label>{t("窗框材质")}<select value={draft.window.frameMaterial ?? 'oak'} onChange={event => patchWindow({ frameMaterial: event.target.value as WindowPlacement['frameMaterial'] })}><option value="oak">{t("浅橡木")}</option><option value="white">{t("暖白")}</option><option value="dark">{t("深灰")}</option></select></label><label>{t("玻璃")}<select value={draft.window.glass ?? 'clear'} onChange={event => patchWindow({ glass: event.target.value as WindowPlacement['glass'] })}><option value="clear">{t("透明")}</option><option value="frosted">{t("磨砂")}</option></select></label></>}
        </div>
        <div className="house-fixture-actions">{draft.step > 0 && <button type="button" onClick={() => form.update({ ...draft, step: draft.step - 1 })}>{t("上一步")}</button>}<button type="submit" disabled={busy || Boolean(previewError)}>{draft.step < 2 ? t("下一步") : t("应用窗户")}</button><button type="button" onClick={() => { onPreview?.(null); form.update({ ...draft, window: chosen, step: 0, windowEditing: false }); }}>{t("取消预览")}</button>{windows.some(window => window.id === draft.window?.id) && <button type="button" disabled={busy} onClick={() => void apply({ windows: windows.filter(window => window.id !== draft.window?.id) })}>{t("删除窗户")}</button>}</div>
      </form>}
    </div>}
    {tab === 'stairs' && <form className="house-fixture-body" onSubmit={event => { event.preventDefault(); if ((draft.stairsStep ?? 0) === 0)
            form.update({ ...draft, stairsStep: 1 });
        else
            void apply({ floors: Math.max(2, room.floors ?? 1), stairs: draft.stairs }); }}>
      <p>{t("楼梯设置 · {p0}", { p0: (draft.stairsStep ?? 0) === 0 ? t("1 位置与方向") : t("2 尺寸与材质") })}</p>
      {(room.floors ?? 1) === 1 && <p>{t("添加楼梯将同时开启二层，应用前不会修改房屋。")}</p>}
      <div className="house-fixture-fields">
      {(draft.stairsStep ?? 0) === 0 && <label>{t("方向")}<select aria-label={t("楼梯方向")} value={draft.stairs.rotation} onChange={event => form.update({ ...draft, stairs: { ...draft.stairs, rotation: Number(event.target.value) as StaircaseSettings['rotation'] } })}>{[0, 90, 180, 270].map(rotation => <option key={rotation} value={rotation}>{rotation}°</option>)}</select></label>}
      {(draft.stairsStep ?? 0) === 1 && <label>{t("材质")}<select aria-label={t("楼梯材质")} value={draft.stairs.material} onChange={event => form.update({ ...draft, stairs: { ...draft.stairs, material: event.target.value as StaircaseSettings['material'] } })}>{Object.entries(stairMaterialNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>}
      {([['x', t("楼梯中心 X（米）"), 0, room.width, .05], ['y', t("楼梯中心 Y（米）"), 0, room.height, .05], ['width', t("楼梯宽度（米）"), .9, 2.5, .1], ['run', t("楼梯水平长度（米）"), 3, 7, .5]] as const).filter((_, index) => (draft.stairsStep ?? 0) === 0 ? index < 2 : index >= 2).map(([key, label, min, max, step]) => <label key={key}>{label}<input aria-label={label} type="number" required min={min} max={max} step={step} value={draft.stairs[key]} onChange={event => form.update({ ...draft, stairs: { ...draft.stairs, [key]: Number(event.target.value) } })}/></label>)}</div>
      <p>{t("各层共用井道，两端各留 0.65 米平台。有效参数同步预览。")}</p>
      {(draft.stairsStep ?? 0) === 1 && <button type="button" onClick={() => form.update({ ...draft, stairsStep: 0 })}>{t("上一步")}</button>}<button disabled={busy || Boolean(previewError)} type="submit">{(draft.stairsStep ?? 0) === 0 ? t("下一步") : t("应用楼梯")}</button><button type="button" onClick={() => { onPreview?.(null); form.update({ ...draft, stairsStep: 0, stairs: staircase(room) }); }}>{t("恢复已应用楼梯")}</button>
    </form>}
    {tab === 'climate' && <form className="house-fixture-body" onSubmit={event => { event.preventDefault(); void apply({ environment: draft.environment }); }}>
      <label>{t("季节")}<select aria-label={t("窗外季节")} value={draft.environment.season} onChange={event => { const environment = { ...draft.environment, season: event.target.value as HouseEnvironment['season'] }; form.update({ ...draft, environment }); onPreview?.({ environment }); }}><option value="auto">{t("随本地季节")}</option><option value="spring">{t("春")}</option><option value="summer">{t("夏")}</option><option value="autumn">{t("秋")}</option><option value="winter">{t("冬")}</option></select></label>
      <label>{t("时间")}<select aria-label={t("时间模式")} value={draft.environment.timeMode ?? 'manual'} onChange={event => { const environment = { ...draft.environment, timeMode: event.target.value as 'auto' | 'manual' }; form.update({ ...draft, environment }); onPreview?.({ environment }); }}><option value="auto">{t("随本地时间")}</option><option value="manual">{t("手动时段")}</option></select></label>
      {draft.environment.timeMode !== 'auto' && <><label>{t("时刻 · {p0}:{p1}", { p0: Math.floor(draft.environment.hour).toString().padStart(2, '0'), p1: Math.round(draft.environment.hour % 1 * 60).toString().padStart(2, '0') })}<input aria-label={t("日照时刻")} type="range" min="0" max="23.5" step=".5" value={draft.environment.hour} onChange={event => { const environment = { ...draft.environment, hour: Number(event.target.value) }; form.update({ ...draft, environment }); onPreview?.({ environment }); }}/></label><div>{[[7, t("清晨")], [14, t("午后")], [17.5, t("傍晚")], [21, t("夜间")]].map(([hour, label]) => <button key={hour} type="button" onClick={() => { const environment = { ...draft.environment, hour: Number(hour) }; form.update({ ...draft, environment }); onPreview?.({ environment }); }}>{label}</button>)}</div></>}
      <button disabled={busy} type="submit">{t("应用季节与灯光")}</button><button type="button" onClick={() => { onPreview?.(null); form.update({ ...draft, environment: getEnvironment(room) }); }}>{t("恢复已应用效果")}</button>
    </form>}
  </section>;
}
function WindowLocationMap({ room, window, onChange }: {
    room: RoomRecord;
    window: WindowPlacement;
    onChange: (change: Partial<WindowPlacement>) => void;
}) {
    const point = window.side === 'north' ? [window.offset, 0] : window.side === 'south' ? [window.offset, room.height] : window.side === 'west' ? [0, window.offset] : [room.width, window.offset];
    return <div className="window-location"><small>{t("点选外墙确定位置，也可输入精确参数。")}</small><svg viewBox={`-1 -1 ${room.width + 2} ${room.height + 2}`} role="img" aria-label={t("窗户位置平面图")}><rect width={room.width} height={room.height} fill="#e9e5d7"/>{(['north', 'east', 'south', 'west'] as const).map(side => { const p = side === 'north' ? [0, 0, room.width, 0] : side === 'south' ? [0, room.height, room.width, room.height] : side === 'west' ? [0, 0, 0, room.height] : [room.width, 0, room.width, room.height]; return <line key={side} x1={p[0]} y1={p[1]} x2={p[2]} y2={p[3]} stroke="#9eab93" strokeWidth=".5" onClick={event => { const svg = event.currentTarget.ownerSVGElement!; const position = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM()!.inverse()); const along = side === 'north' || side === 'south' ? position.x : position.y, length = side === 'north' || side === 'south' ? room.width : room.height; onChange({ side, offset: Math.round(Math.max(window.width / 2, Math.min(length - window.width / 2, along)) * 10) / 10 }); }}><title>{t("{p0} · 点击定位", { p0: sideNames[side] })}</title></line>; })}<circle cx={point[0]} cy={point[1]} r=".36" fill="#466854" pointerEvents="none"/></svg></div>;
}
