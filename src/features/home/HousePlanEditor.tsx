import { t, localized } from '../../i18n';
import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import type { HouseEnvironment, InteriorWall, ItemRecord, RoomRecord, StaircaseSettings, StationId, StationPlacement, WindowPlacement } from "../../storage/db";
import { itemRect } from "../../room/placement-geometry";
import { catalogById } from "../../config/catalog";
import { floorName } from "../../domain/room-settings";
import { doorCenter, doorOffsetBounds, getEnvironment, getStations, getWalls, getWindows, snapPlan, staircase, stationOnWall, stationWallSide, STATION_DEFINITIONS, wallSegments } from "../../room/house-layout";
import { ControlIcon } from "../../components/ControlIcon";
import { PlanFurnitureArt, PlanPixelGlyph } from "./PlanPixelArt";
import { HouseFixturesEditor, type FixtureTab, stairMaterialNames } from "./HouseFixturesEditor";
import { WallDoorEditor } from "./WallDoorEditor";
export interface HousePlan {
    walls: InteriorWall[];
    stations: StationPlacement[];
    windows?: WindowPlacement[];
    stairs?: StaircaseSettings;
    environment?: HouseEnvironment;
}
type Point = {
    x: number;
    y: number;
};
type Tool = "select" | "wall" | "door";
const stationWallNames = localized({ north: "北墙", east: "东墙", south: "南墙", west: "西墙" });
export function HousePlanEditor({ room, items, activeFloor, busy, onFloorChange, onCommit, onPreview, onUndo, canUndo, onFixtureSelect }: {
    room: RoomRecord;
    items: ItemRecord[];
    activeFloor: number;
    busy: boolean;
    onFloorChange: (floor: number) => void;
    onCommit: (plan: HousePlan) => Promise<boolean>;
    onPreview: (plan: HousePlan | null) => void;
    onUndo?: () => void;
    canUndo?: boolean;
    onFixtureSelect?: (kind: "windows" | "stairs", id?: string) => void;
}) {
    const svg = useRef<SVGSVGElement>(null);
    const gridId = useId().replaceAll(":", "");
    const [tool, setTool] = useState<Tool>("select");
    const [selected, setSelected] = useState<string>();
    const [start, setStart] = useState<Point | null>(null);
    const [end, setEnd] = useState<Point | null>(null);
    const [moving, setMoving] = useState<StationPlacement | null>(null);
    const [movingStations, setMovingStations] = useState<StationPlacement[] | null>(null);
    const [fixtureTab, setFixtureTab] = useState<FixtureTab>("windows");
    const [movingStair, setMovingStair] = useState<StaircaseSettings | null>(null);
    const [movingWindow, setMovingWindow] = useState<WindowPlacement | null>(null);
    const [movingWall, setMovingWall] = useState<InteriorWall | null>(null);
    const wallDragging = useRef<{
        original: InteriorWall;
        start: Point;
        handle: "whole" | "start" | "end";
        moved: boolean;
    } | null>(null);
    const [movingDoor, setMovingDoor] = useState<InteriorWall | null>(null);
    const doorDragging = useRef<{
        original: InteriorWall;
        start: Point;
        moved: boolean;
    } | null>(null);
    const fixtureDragging = useRef<{
        kind: "stairs";
        original: StaircaseSettings;
        start: Point;
        moved: boolean;
    } | {
        kind: "window";
        original: WindowPlacement;
        start: Point;
        moved: boolean;
    } | null>(null);
    const dragging = useRef<{
        id: StationId;
        offset: Point;
        original: StationPlacement;
        moved: boolean;
    } | null>(null);
    const [history, setHistory] = useState<HousePlan[]>([]);
    const [notice, setNotice] = useState(t("拖动功能挂件可自动贴墙，或用画墙工具划分房间。"));
    const committing = useRef(false);
    const walls = getWalls(room).map((wall) => movingWall?.id === wall.id ? movingWall : movingDoor?.id === wall.id ? movingDoor : wall);
    const stations = movingStations ?? getStations(room, items);
    const selectedStation = stations.find((station) => station.id === selected);
    const selectedStationSide = selectedStation ? stationWallSide(selectedStation) : "north";
    const selectedStationOffset = selectedStation ? selectedStationSide === "north" || selectedStationSide === "south" ? selectedStation.x : selectedStation.y : 0;
    const selectedWall = walls.find((wall) => wall.id === selected && wall.floorLevel === activeFloor);
    const selectionDefinition = STATION_DEFINITIONS.find((definition) => definition.id === selected);
    const currentWalls = walls.filter((wall) => wall.floorLevel === activeFloor);
    const stair = { ...staircase(room), ...(movingStair ?? {}) };
    const windows = getWindows(room).map((window) => movingWindow?.id === window.id ? movingWindow : window);
    const metre = (value: number) => Number(value.toFixed(2)).toString();
    function cancelGesture() {
        wallDragging.current = null;
        setMovingWall(null);
        dragging.current = null;
        fixtureDragging.current = null;
        doorDragging.current = null;
        setMoving(null);
        setMovingStations(null);
        setMovingStair(null);
        setMovingWindow(null);
        setMovingDoor(null);
        setStart(null);
        setEnd(null);
        onPreview(null);
    }
    useEffect(() => { cancelGesture(); }, [activeFloor, room.width, room.height]);
    useEffect(() => {
        const cancel = (event: KeyboardEvent) => { if (event.key === "Escape")
            cancelGesture(); };
        window.addEventListener("keydown", cancel);
        return () => { window.removeEventListener("keydown", cancel); onPreview(null); };
    }, []);
    useEffect(() => { setHistory([]); }, [room.width, room.height, room.floors]);
    async function commit(next: HousePlan, remember = true) {
        if (busy || committing.current)
            return false;
        committing.current = true;
        try {
            const { rise: _rise, steps: _steps, ...stairs } = staircase(room);
            const before = { walls: getWalls(room), stations: getStations(room, items), windows: getWindows(room), stairs: next.stairs !== undefined ? stairs : room.stairs, environment: getEnvironment(room) };
            const result = await onCommit({ ...before, ...next });
            if (result) {
                if (remember)
                    setHistory((entries) => [...entries.slice(-19), before]);
                setNotice(t("已保存 · 三维房间已同步"));
            }
            return result;
        }
        finally {
            committing.current = false;
        }
    }
    function changeTool(next: Tool) {
        cancelGesture();
        setTool(next);
        setSelected(undefined);
        setNotice(next === "wall" ? t("点一下起点，再点终点；自动对齐横墙或竖墙。") : next === "door" ? t("在能保留两端各 0.25 米的隔墙上点选门位；门宽可在下方调整。") : t("拖动功能挂件可自动贴墙；选中后可换墙或沿墙微调。"));
    }
    function point(event: PointerEvent<SVGElement>, precise = false): Point {
        const p = svg.current!.createSVGPoint();
        p.x = event.clientX;
        p.y = event.clientY;
        const transform = svg.current!.getScreenCTM();
        const world = transform ? p.matrixTransform(transform.inverse()) : p;
        return { x: Math.max(0, Math.min(room.width, precise ? world.x : snapPlan(world.x))), y: Math.max(0, Math.min(room.height, precise ? world.y : snapPlan(world.y))) };
    }
    function snappedDoor(wall: InteriorWall, position: Point): InteriorWall {
        const bounds = doorOffsetBounds(wall);
        const distance = wall.y1 === wall.y2 ? position.x - Math.min(wall.x1, wall.x2) : position.y - Math.min(wall.y1, wall.y2);
        return { ...wall, door: true, doorOffset: Math.max(bounds.min, Math.min(bounds.max, Math.round(distance * 10) / 10)) };
    }
    function doorDown(event: PointerEvent<SVGGElement>, wall: InteriorWall) {
        if (tool !== "select" || busy || event.button !== 0)
            return;
        event.stopPropagation();
        event.preventDefault();
        setSelected(wall.id);
        doorDragging.current = { original: wall, start: point(event, true), moved: false };
        svg.current?.setPointerCapture(event.pointerId);
        setNotice(t("沿墙拖动门洞，松开保存；Esc 取消。下方也可以输入精确距离。"));
    }
    function aligned(from: Point, to: Point) {
        return Math.abs(to.x - from.x) >= Math.abs(to.y - from.y) ? { x: to.x, y: from.y } : { x: from.x, y: to.y };
    }
    function stationDown(event: PointerEvent<SVGGElement>, station: StationPlacement) {
        if (tool !== "select" || busy || event.button !== 0)
            return;
        event.stopPropagation();
        event.preventDefault();
        const p = point(event, true);
        setSelected(station.id);
        dragging.current = { id: station.id, offset: { x: p.x - station.x, y: p.y - station.y }, original: station, moved: false };
        svg.current?.setPointerCapture(event.pointerId);
        setNotice(t("拖到另一面墙可换墙，松开保存；Esc 取消。"));
    }
    function fixtureDown(event: PointerEvent<SVGGElement>, window?: WindowPlacement) {
        if (tool !== "select" || busy || event.button !== 0)
            return;
        event.stopPropagation();
        event.preventDefault();
        if (window) {
            setSelected(window.id);
            setFixtureTab("windows");
            fixtureDragging.current = { kind: "window", original: window, start: point(event), moved: false };
        }
        else {
            const { rise: _rise, steps: _steps, ...settings } = staircase(room);
            setSelected("stairs");
            setFixtureTab("stairs");
            fixtureDragging.current = { kind: "stairs", original: settings, start: point(event), moved: false };
        }
        svg.current?.setPointerCapture(event.pointerId);
    }
    function pointerDown(event: PointerEvent<SVGSVGElement>) {
        if (busy || event.button !== 0 || tool !== "wall")
            return;
        const p = point(event);
        if (!start) {
            svg.current?.setPointerCapture(event.pointerId);
            setStart(p);
            setEnd(p);
            setNotice(t("再点一下终点。Esc 可取消这面墙。"));
        }
        else {
            const finish = aligned(start, p);
            if (finish.x === start.x && finish.y === start.y)
                return;
            const wall: InteriorWall = { id: crypto.randomUUID(), x1: start.x, y1: start.y, x2: finish.x, y2: finish.y, floorLevel: activeFloor };
            setStart(null);
            setEnd(null);
            void commit({ walls: [...walls, wall], stations }).then((saved) => { if (saved) {
                setSelected(wall.id);
                setTool("select");
            } });
        }
    }
    function pointerMove(event: PointerEvent<SVGSVGElement>) {
        const wallDrag = wallDragging.current;
        if (wallDrag) {
            const p = point(event), dx = p.x - wallDrag.start.x, dy = p.y - wallDrag.start.y, original = wallDrag.original;
            let next = { ...original };
            if (wallDrag.handle === "whole") {
                next.x1 += dx;
                next.x2 += dx;
                next.y1 += dy;
                next.y2 += dy;
            }
            else if (wallDrag.handle === "start") {
                if (original.x1 === original.x2)
                    next.y1 = p.y;
                else
                    next.x1 = p.x;
            }
            else {
                if (original.x1 === original.x2)
                    next.y2 = p.y;
                else
                    next.x2 = p.x;
            }
            wallDrag.moved = JSON.stringify(next) !== JSON.stringify(original);
            setMovingWall(next);
            onPreview({ walls: getWalls(room).map(wall => wall.id === next.id ? next : wall), stations });
            return;
        }
        const doorDrag = doorDragging.current;
        if (doorDrag) {
            const p = point(event, true), center = doorCenter(doorDrag.original);
            const delta = doorDrag.original.y1 === doorDrag.original.y2 ? p.x - doorDrag.start.x : p.y - doorDrag.start.y;
            // Returning to the starting point keeps legacy midpoints such as 1.25m exact.
            if (Math.abs(delta) < .05) {
                doorDrag.moved = false;
                setMovingDoor(null);
                return;
            }
            const next = snappedDoor(doorDrag.original, { x: center.x + p.x - doorDrag.start.x, y: center.y + p.y - doorDrag.start.y });
            const originalOffset = doorDrag.original.doorOffset ?? Math.hypot(doorDrag.original.x2 - doorDrag.original.x1, doorDrag.original.y2 - doorDrag.original.y1) / 2;
            doorDrag.moved = next.doorOffset !== originalOffset;
            setMovingDoor(next);
            onPreview({ walls: walls.map(wall => wall.id === next.id ? next : wall), stations });
            return;
        }
        const p = point(event);
        if (start)
            setEnd(aligned(start, p));
        const fixtureDrag = fixtureDragging.current;
        if (fixtureDrag) {
            const dx = p.x - fixtureDrag.start.x, dy = p.y - fixtureDrag.start.y;
            if (dx || dy)
                fixtureDrag.moved = true;
            if (fixtureDrag.kind === "stairs")
                setMovingStair({ ...fixtureDrag.original, x: Math.round((fixtureDrag.original.x + dx) * 100) / 100, y: Math.round((fixtureDrag.original.y + dy) * 100) / 100 });
            else {
                const alongX = fixtureDrag.original.side === "north" || fixtureDrag.original.side === "south";
                setMovingWindow({ ...fixtureDrag.original, offset: Math.round((fixtureDrag.original.offset + (alongX ? dx : dy)) * 10) / 10 });
            }
            return;
        }
        const drag = dragging.current;
        if (!drag)
            return;
        const precise = point(event, true);
        const candidate = { ...drag.original, x: Math.round((precise.x - drag.offset.x) * 10) / 10, y: Math.round((precise.y - drag.offset.y) * 10) / 10 };
        const normalized = getStations({ ...room, stations: getStations(room, items).map(station => station.id === candidate.id ? candidate : station) }, items);
        const next = normalized.find(station => station.id === candidate.id)!;
        drag.moved = next.x !== drag.original.x || next.y !== drag.original.y || next.rotation !== drag.original.rotation;
        setMoving(next);
        setMovingStations(normalized);
        onPreview({ walls, stations: normalized });
    }
    function pointerUp() {
        const wallDrag = wallDragging.current;
        wallDragging.current = null;
        if (wallDrag?.moved && movingWall)
            void commit({ walls, stations });
        setMovingWall(null);
        if (tool === "wall" && start && end && (start.x !== end.x || start.y !== end.y)) {
            const wall: InteriorWall = { id: crypto.randomUUID(), x1: start.x, y1: start.y, x2: end.x, y2: end.y, floorLevel: activeFloor };
            setStart(null);
            setEnd(null);
            void commit({ walls: [...walls, wall], stations }).then(ok => { if (ok) {
                setSelected(wall.id);
                setTool("select");
            } });
        }
        const doorDrag = doorDragging.current;
        doorDragging.current = null;
        if (doorDrag?.moved && movingDoor)
            void commit({ walls, stations });
        setMovingDoor(null);
        const fixtureDrag = fixtureDragging.current;
        fixtureDragging.current = null;
        if (fixtureDrag?.moved) {
            if (fixtureDrag.kind === "stairs" && movingStair)
                void commit({ walls, stations, stairs: movingStair });
            if (fixtureDrag.kind === "window" && movingWindow)
                void commit({ walls, stations, windows });
        }
        if (fixtureDrag && !fixtureDrag.moved)
            onFixtureSelect?.(fixtureDrag.kind === "window" ? "windows" : "stairs", fixtureDrag.kind === "window" ? fixtureDrag.original.id : undefined);
        setMovingStair(null);
        setMovingWindow(null);
        const drag = dragging.current;
        dragging.current = null;
        if (drag?.moved && moving)
            void commit({ walls, stations });
        setMoving(null);
        setMovingStations(null);
        onPreview(null);
    }
    function updateStation(change: Partial<StationPlacement>) {
        if (!selectedStation)
            return;
        void commit({ walls, stations: getStations({ ...room, stations: stations.map((station) => station.id === selected ? { ...station, ...change } : station) }, items) });
    }
    function moveStationOnWall(side: keyof typeof stationWallNames, offset: number) {
        if (!selectedStation)
            return;
        const length = side === "north" || side === "south" ? room.width : room.height;
        updateStation(stationOnWall(room, selectedStation, side, Math.max(.5, Math.min(length - .5, offset))));
    }
    function wallDown(event: PointerEvent<SVGElement>, wall: InteriorWall, handle: "whole" | "start" | "end" = "whole") {
        if (tool !== "select" || busy || event.button !== 0)
            return;
        event.stopPropagation();
        event.preventDefault();
        setSelected(wall.id);
        wallDragging.current = { original: wall, start: point(event), handle, moved: false };
        svg.current?.setPointerCapture(event.pointerId);
    }
    function chooseWall(wall: InteriorWall, position: Point) {
        if (busy || tool === "wall")
            return;
        setSelected(wall.id);
        if (tool === "door")
            void commit({ walls: walls.map((entry) => entry.id === wall.id ? snappedDoor(entry, position) : entry), stations });
    }
    return <section className="house-planner" aria-label={t("户型设计工作台")}>
    <div className="house-plan-heading">
      <div><span className="house-eyebrow">{t("把未来的家，先住一遍")}</span><h3>{t("从一张平面图开始")}</h3></div>
      <div className="house-area"><strong>{metre(room.width * room.height)}</strong><span>{t("m² / 层")}</span></div>
    </div>
    <div className="house-plan-floors" role="group" aria-label={t("选择设计楼层")}>
      {Array.from({ length: room.floors ?? 1 }, (_, index) => <button key={index} aria-pressed={activeFloor === index + 1} onClick={() => onFloorChange(index + 1)}><b>{index + 1}F</b> {floorName(room, index + 1)}</button>)}
    </div>
    <div className="house-plan-tools" role="group" aria-label={t("平面图工具")}>
      {([["select", t("选择与移动")], ["wall", t("画墙")], ["door", t("留门洞")]] as const).map(([id, label]) => <button key={id} aria-pressed={tool === id} onClick={() => changeTool(id)} disabled={busy}><PlanPixelGlyph name={id}/>{label}</button>)}
      <button aria-label={t("撤销上一步")} title={t("撤销上一步")} disabled={busy || (onUndo ? !canUndo : !history.length)} onClick={() => { if (onUndo) {
        onUndo();
        return;
    } const previous = history.at(-1); if (previous)
        void commit(previous, false).then((ok) => { if (ok)
            setHistory((entries) => entries.slice(0, -1)); }); }}><ControlIcon name="reset"/></button>
    </div>
    <div className={`house-plan-paper house-plan-paper--${tool}`}>
      <svg ref={svg} viewBox={`-1 -1 ${room.width + 2} ${room.height + 2}`} role="img" aria-label={t("户型平面图")} data-width={room.width} data-height={room.height} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={cancelGesture} onLostPointerCapture={() => { if (dragging.current || fixtureDragging.current || doorDragging.current || wallDragging.current)
        cancelGesture(); }}>
        <defs>
          <pattern id={`${gridId}-wood`} width="2" height="1" patternUnits="userSpaceOnUse">
            <path fill="#ecd092" d="M0 0h2v1H0z"/><path fill="#e4c285" d="M0 .5h2V1H0z"/>
            <path d="M0 .03h2M0 .53h2" stroke="#fff0bc" strokeWidth=".04"/><path d="M1 0v.5M0 .5V1M2 .5V1" stroke="#c19b65" strokeWidth=".025"/>
            <path fill="#cfa76c" d="M.2 .2h.32v.035H.2zM1.4 .32h.22v.035H1.4zM.65 .7h.4v.035H.65zM1.55 .83h.17v.035h-.17z"/>
          </pattern>
          <pattern id={`${gridId}-small`} width=".5" height=".5" patternUnits="userSpaceOnUse"><path d="M .5 0 L 0 0 0 .5" fill="none" stroke="#b28c56" strokeWidth=".018"/></pattern>
          <pattern id={`${gridId}-grid`} width="1" height="1" patternUnits="userSpaceOnUse"><rect width="1" height="1" fill={`url(#${gridId}-small)`}/><path d="M 1 0 L 0 0 0 1" fill="none" stroke="#a6804a" strokeWidth=".025"/></pattern>
        </defs>
        <rect className="plan-floor-shadow" x=".12" y=".17" width={room.width} height={room.height}/>
        <rect className="plan-floor-wood" x="0" y="0" width={room.width} height={room.height} fill={`url(#${gridId}-wood)`}/>
        <rect className="plan-floor-grid" x="0" y="0" width={room.width} height={room.height} fill={`url(#${gridId}-grid)`}/>
        <path className="plan-floor-highlight" d={`M 0 ${room.height} V 0 H ${room.width}`}/>
        <g className="house-dimension"><path d={`M 0 -.4 H ${room.width} M 0 -.55 V -.25 M ${room.width} -.55 V -.25`}/><text x={room.width / 2} y="-.56">{room.width} m</text><text transform={`translate(-.48 ${room.height / 2}) rotate(-90)`}>{room.height} m</text></g>
        {(room.floors ?? 1) > 1 && <g data-plan-stairs="true" data-x={stair.x} data-y={stair.y} data-rotation={stair.rotation} className={`house-plan-stair house-plan-stair--${stair.material}${selected === "stairs" ? " is-selected" : ""}`} transform={`translate(${stair.x} ${stair.y}) rotate(${stair.rotation})`} onPointerDown={(event) => fixtureDown(event)}>
          <title>{t("{p0}楼梯 · 拖动移动", { p0: stairMaterialNames[stair.material] })}</title><rect className="stair-landings" x={-stair.width / 2} y={-stair.run / 2 - .65} width={stair.width} height={stair.run + 1.3}/>
          {Array.from({ length: stair.steps }, (_, index) => <g key={index}><rect className="stair-tread" x={-stair.width / 2 + .08} y={-stair.run / 2 + index * stair.run / stair.steps + .02} width={stair.width - .16} height={stair.run / stair.steps - .04}/><path d={`M ${-stair.width / 2 + .08} ${-stair.run / 2 + index * stair.run / stair.steps + .025} h ${stair.width - .16}`}/></g>)}
          <path className="stair-arrow" d={`M 0 ${stair.run / 2 + .3} V ${-stair.run / 2 - .3} h -.1 v .1 h -.1 v .1 m .4 0 v -.1 h -.1 v -.1`}/><text transform={`translate(0 ${stair.run / 2 + .99}) rotate(${-stair.rotation})`}>{t("楼梯")}</text>
        </g>}
        {windows.filter((window) => window.floorLevel === activeFloor).map((window) => {
            const x = window.side === "west" ? 0 : window.side === "east" ? room.width : window.offset;
            const y = window.side === "north" ? 0 : window.side === "south" ? room.height : window.offset;
            return <g key={window.id} data-window-id={window.id} data-open={window.open} className={`house-plan-window${selected === window.id ? " is-selected" : ""}`} transform={`translate(${x} ${y}) rotate(${{ north: 0, east: 90, south: 180, west: 270 }[window.side]})`} onPointerDown={(event) => fixtureDown(event, window)}><title>{t("{p0} 层窗户 · {p1} × {p2} 米 · {p3}", { p0: window.floorLevel, p1: window.width, p2: window.height, p3: window.open ? t("打开") : t("关闭") })}</title><rect className="window-hit" x={-window.width / 2 - .08} y="-.34" width={window.width + .16} height=".68"/><rect className="window-frame" x={-window.width / 2} y="-.13" width={window.width} height=".26"/><path className="window-glass" d={`M ${-window.width / 2 + .07} 0 h ${window.width - .14}`}/>{window.open ? <path className="window-open-leaf" d={`M ${-window.width / 2} 0 l ${window.width * .22} -.48 M ${window.width / 2} 0 l ${-window.width * .22} -.48`}/> : <path className="window-mullion" d="M 0 -.13 V .13"/>}</g>;
        })}
        {items.filter((item) => item.state === "placed" && (item.floorLevel ?? 1) === activeFloor).map((item) => {
            const def = catalogById.get(item.catalogId);
            if (!def)
                return null;
            const rect = itemRect(item);
            return <g key={item.id} className="house-plan-owned" data-item-id={item.id}><title>{def.name}</title><rect className="owned-footprint" x={rect.x} y={rect.y} width={rect.width} height={rect.depth}/><g transform={`translate(${rect.x + rect.width / 2} ${rect.y + rect.depth / 2}) rotate(${item.rotation ?? 0})`}><PlanFurnitureArt kind={def.model ?? item.catalogId} x={-def.width / 2} y={-def.height / 2} width={def.width} height={def.height}/></g><text x={rect.x + rect.width / 2} y={rect.y + rect.depth + .31}>{def.name}</text></g>;
        })}
        {currentWalls.map((wall) => <g key={wall.id} data-wall-id={wall.id} data-door={Boolean(wall.door)} data-door-offset={wall.doorOffset ?? Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1) / 2} className={`house-plan-wall${wall.id === selected ? " is-selected" : ""}`} onPointerDown={(event) => { if (tool !== "wall" && event.button === 0) {
            event.stopPropagation();
            chooseWall(wall, point(event, true));
            if (tool === "select")
                wallDown(event, wall);
        } }}>
          <path className="wall-hit" d={`M ${wall.x1} ${wall.y1} L ${wall.x2} ${wall.y2}`}/>
          {wallSegments(wall).map((segment, index) => <g key={index}><path className="wall-shadow" d={`M ${segment.x1 + .1} ${segment.y1 + .1} L ${segment.x2 + .1} ${segment.y2 + .1}`}/><path className="wall-solid" d={`M ${segment.x1} ${segment.y1} L ${segment.x2} ${segment.y2}`}/><path className="wall-cap" d={`M ${segment.x1} ${segment.y1} L ${segment.x2} ${segment.y2}`}/></g>)}
          {wall.id === selected && tool === "select" && <><circle cx={wall.x1} cy={wall.y1} r=".16" fill="#527862" onPointerDown={event => wallDown(event, wall, "start")}/><circle cx={wall.x2} cy={wall.y2} r=".16" fill="#527862" onPointerDown={event => wallDown(event, wall, "end")}/></>}
          {wall.door && <g transform={`translate(${doorCenter(wall).x} ${doorCenter(wall).y}) rotate(${wall.y1 === wall.y2 ? 0 : 90}) scale(${wall.doorWidth ?? 1})`} className="wall-door" onPointerDown={(event) => doorDown(event, wall)}><title>{t("门洞 · 沿墙拖动调整位置")}</title><rect className="door-hit" x="-.55" y="-.35" width="1.1" height=".7"/><path className="door-swing" d="M -.5 0 V -1 H -.1 V -.9 H .1 V -.75 H .3 V -.5 H .45 V -.25 H .5 V 0"/><path className="door-leaf" d="M -.5 0 V -1"/><path className="door-threshold" d="M -.4 0 H .4"/></g>}
        </g>)}
        <g data-station-hit-targets="true">{stations.filter(station => station.state !== "inventory" && station.floorLevel === activeFloor).map(station => {
            const definition = STATION_DEFINITIONS.find(entry => entry.id === station.id)!;
            return <g key={station.id} className="house-plan-station" transform={`translate(${station.x} ${station.y}) rotate(${station.rotation ?? 0})`} onPointerDown={event => stationDown(event, station)}><rect data-station-hit={station.id} x={-definition.width / 2} y={-definition.depth / 2} width={definition.width} height={definition.depth} fill="transparent" stroke="transparent" strokeWidth="36" vectorEffect="non-scaling-stroke" pointerEvents="all"/></g>;
        })}</g>
        {stations.filter((station) => station.state !== "inventory" && station.floorLevel === activeFloor).map((station) => {
            const definition = STATION_DEFINITIONS.find((entry) => entry.id === station.id)!;
            const rotation = station.rotation ?? 0;
            const iconSize = Math.max(.52, room.width * .03);
            const title = t("{p0} · {p1} · 壁挂", { p0: definition.label, p1: stationWallNames[stationWallSide(station)] });
            return <g key={station.id} data-station-id={station.id} data-x={station.x} data-y={station.y} data-wall-side={stationWallSide(station)} data-rotation={rotation} className={`house-plan-station${selected === station.id ? " is-selected" : ""}`} transform={`translate(${station.x} ${station.y}) rotate(${rotation})`} onPointerDown={(event) => stationDown(event, station)}>
            <title>{title}</title>
            <rect className="station-footprint" x={-definition.width / 2} y={-definition.depth / 2} width={definition.width} height={definition.depth}/>
            <path d={`M 0 ${definition.depth / 2} V ${iconSize / 2 + .1}`} stroke="#8e704b" strokeWidth=".035" pointerEvents="none"/>
            <g transform={`translate(0 ${iconSize / 2 + .16}) rotate(${-rotation})`}>
              <rect x={-iconSize / 2 - .05} y={-iconSize / 2 - .05} width={iconSize + .1} height={iconSize + .1} rx=".08" fill={selected === station.id ? "#e7edc7" : "#fff2ce"} stroke={selected === station.id ? "#527533" : "#9d794b"} strokeWidth={selected === station.id ? .065 : .035}/>
              <StationWallGlyph id={station.id} size={iconSize}/>
            </g>
          </g>;
        })}
        {start && end && <g className="house-wall-preview"><path d={`M ${start.x} ${start.y} L ${end.x} ${end.y}`}/><rect x={start.x - .1} y={start.y - .1} width=".2" height=".2"/><rect x={end.x - .1} y={end.y - .1} width=".2" height=".2"/><text x={(start.x + end.x) / 2 + .2} y={(start.y + end.y) / 2 - .2}>{metre(Math.hypot(end.x - start.x, end.y - start.y))} m</text></g>}
      </svg>
      <div className="house-plan-legend"><span><i />{t("功能挂件")}</span><span><i />{t("已购家具")}</span><span>{t("小格 0.5 m")}</span></div>
    </div>
    <p className="house-plan-help" aria-live="polite">{busy ? t("正在保存布置…") : notice}</p>
    {start && <button className="house-plan-cancel" onClick={cancelGesture}>{t("取消这面墙")}</button>}
    {selectedStation && selectionDefinition && <div className="house-plan-inspector">
      <div className="house-inspector-title"><strong>{selectionDefinition.label}</strong><span>{t("壁挂")} · {selectionDefinition.width} m</span></div>
      <div className="house-station-controls">
        <label>{t("所在墙面")}<select disabled={busy} value={selectedStationSide} onChange={event => moveStationOnWall(event.target.value as keyof typeof stationWallNames, selectedStationOffset)}>{Object.entries(stationWallNames).map(([side, label]) => <option key={side} value={side}>{label}</option>)}</select></label>
        <label>{t("所在楼层")}<select disabled={busy} value={selectedStation.floorLevel} onChange={(event) => updateStation({ floorLevel: Number(event.target.value) })}>{Array.from({ length: room.floors ?? 1 }, (_, index) => <option key={index} value={index + 1}>{t("{p0} 层", { p0: index + 1 })}</option>)}</select></label>
        <div className="house-nudge" role="group" aria-label={t("沿墙移动")} style={{ width: "100%", flexWrap: "wrap" }}>{[-.5, -.1, .1, .5].map(delta => {
            const horizontal = selectedStationSide === "north" || selectedStationSide === "south";
            const direction = horizontal ? delta < 0 ? "left" : "right" : delta < 0 ? "up" : "down";
            const label = horizontal ? delta < 0 ? t("左") : t("右") : delta < 0 ? t("上") : t("下");
            const length = horizontal ? room.width : room.height;
            return <button key={delta} disabled={busy || selectedStationOffset + delta < .5 - .001 || selectedStationOffset + delta > length - .5 + .001} aria-label={t("沿墙向{p0}移动 {p1} 米", { p0: label, p1: Math.abs(delta) })} onClick={() => moveStationOnWall(selectedStationSide, selectedStationOffset + delta)}><ControlIcon name={direction}/>{Math.abs(delta)} m</button>;
        })}</div>
      </div>
      <small>{t("沿墙位置 {p0} m", { p0: metre(selectedStationOffset) })}<br/>{t("功能挂件挂在墙上，不占用地面。可按 0.1 或 0.5 米沿墙调整。")}</small>
    </div>}
    {selectedWall && <div className="house-plan-inspector">
      <div className="house-inspector-title"><strong>{selectedWall.door ? t("带门洞的隔墙") : t("室内隔墙")}</strong><span>{metre(Math.hypot(selectedWall.x2 - selectedWall.x1, selectedWall.y2 - selectedWall.y1))} m</span></div>
      <div className="house-wall-actions"><button disabled={busy} onClick={() => { void commit({ walls: walls.map((wall) => wall.id === selected ? { ...wall, door: !wall.door } : wall), stations }); }}>{selectedWall.door ? t("封上门洞") : selectedWall.doorOffset !== undefined ? t("恢复门洞") : t("在中央留门洞")}</button><button className="house-delete" disabled={busy} onClick={() => void commit({ walls: walls.filter((wall) => wall.id !== selected), stations }).then((ok) => { if (ok)
            setSelected(undefined); })}>{t("删除这面墙")}</button></div>
      <WallGeometryEditor wall={selectedWall} busy={busy} onSave={wall => commit({ walls: walls.map(entry => entry.id === wall.id ? wall : entry), stations })}/>
      {selectedWall.door && <WallDoorEditor wall={selectedWall} busy={busy} onSave={(doorOffset, doorWidth) => commit({ walls: walls.map((wall) => wall.id === selected ? { ...wall, doorOffset, doorWidth: doorWidth ?? wall.doorWidth } : wall), stations })}/>}
    </div>}
    <HouseFixturesEditor room={room} activeFloor={activeFloor} busy={busy} selected={selected} tab={fixtureTab} onTab={setFixtureTab} onSelect={(id, floor) => { changeTool("select"); setSelected(id); const window = getWindows(room).find((entry) => entry.id === id); if (floor ?? window?.floorLevel)
        onFloorChange(floor ?? window!.floorLevel); }} onCommit={(patch) => commit({ walls, stations, ...patch })}/>
    <div className="house-station-shelf"><div className="house-shelf-heading"><h4>{t("家里的功能挂件")}</h4><span>{t("可换墙或沿墙移动")}</span></div><div className="house-station-list">{STATION_DEFINITIONS.map((definition) => {
            const station = stations.find((entry) => entry.id === definition.id)!;
            if (station.state === "inventory")
                return null;
            return <button key={definition.id} aria-label={t("选择{p0}", { p0: definition.label })} aria-pressed={selected === definition.id} onClick={() => { changeTool("select"); setSelected(definition.id); onFloorChange(station.floorLevel); }}><span className="house-station-sprite"><StationWallGlyph id={definition.id} size={26} centered={false}/></span><strong>{definition.label}<small>{t("{p0}F · {p1}", { p0: station.floorLevel, p1: stationWallNames[stationWallSide(station)] })}</small></strong></button>;
        })}</div></div>
    <p className="house-plan-footnote">{t("保存后关闭布置面板，切换第一视角，走进自己设计的家。")}</p>
  </section>;
}
function StationWallGlyph({ id, size, centered = true }: { id: StationId; size: number; centered?: boolean }) {
    const paths: Record<StationId, string> = {
        vision: "M4 3h16v18H4zM7 7l2 2 3-3M14 7h3M7 14h10M7 17h7",
        journal: "M3 5h7l2 2 2-2h7v15h-7l-2 2-2-2H3zM12 7v15M6 9h3M15 9h3M6 13h3M15 13h3",
        shop: "M4 8h16v13H4zM8 8V6a4 4 0 0 1 8 0v2M8 12h1M15 12h1",
        archive: "M3 5h7l2 3h9v13H3zM3 11h18M7 15h10M7 18h7",
        future: "M2 11l10-9 10 9M5 9v12h14V9M10 21v-7h4v7",
        gallery: "M3 4h18v17H3zM4 17l5-6 4 4 3-3 4 5M15 8h2v2h-2z",
        wallet: "M3 5h17v16H3zM3 8h17M15 12h6v5h-6zM17 14h1",
    };
    return <svg x={centered ? -size / 2 : undefined} y={centered ? -size / 2 : undefined} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="#785d37" strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true" focusable="false"><path d={paths[id]}/></svg>;
}
function WallGeometryEditor({ wall, busy, onSave }: {
    wall: InteriorWall;
    busy: boolean;
    onSave: (wall: InteriorWall) => Promise<boolean>;
}) {
    const [draft, setDraft] = useState(wall);
    useEffect(() => setDraft(wall), [JSON.stringify(wall)]);
    return <form className="house-wall-geometry" onSubmit={event => { event.preventDefault(); void onSave(draft); }}><details><summary>{t("精确位置与长度")}</summary><div className="house-fixture-fields">{(["x1", "y1", "x2", "y2"] as const).map(key => <label key={key}>{key}<input type="number" required step=".5" min="0" value={draft[key]} onChange={event => setDraft({ ...draft, [key]: Number(event.target.value) })}/></label>)}</div><button disabled={busy} type="submit">{t("应用墙体参数")}</button></details></form>;
}
