import { describe, expect, it } from 'vitest';
import { wallStationPlacement } from '../src/room/wall-station-placement';
import { getStations, stationOnWall, stationMountHeight, STATION_MIN_MOUNT_HEIGHT, STATION_MAX_MOUNT_HEIGHT, STATION_DEFINITIONS, type StationWallSide } from '../src/room/house-layout';
import type { ItemRecord, RoomRecord, StationId } from '../src/storage/db';

const room = (): RoomRecord => ({
    id: 'room', datasetId: 'data', chapterId: 'chapter', width: 12, height: 10, floors: 1,
    revision: 0, updatedAt: '2026-10-11', windows: [], walls: [],
    stations: STATION_DEFINITIONS.map(entry => ({ id: entry.id, x: 1, y: 1, floorLevel: 1, state: 'inventory' })),
});

describe('精确壁挂候选校验', () => {
    it.each([
        ['north', 4.3, .15, 0], ['east', 11.85, 4.3, 90],
        ['south', 4.3, 9.85, 180], ['west', .15, 4.3, 270],
    ] as const)('沿 %s 墙按0.1米吸附，候选由收纳变为本层已摆放', (side, x, y, rotation) => {
        const result = wallStationPlacement(room(), [], 'vision', 1, side, 4.26);
        expect(result).toEqual({ station: { id: 'vision', x, y, rotation, floorLevel: 1, state: 'placed' }, valid: true });
    });

    it('窗洞处保持用户所选墙与坐标并报错，绝不自动寻找旁边空位', () => {
        const house = room();
        house.windows = [{ id: 'window', side: 'north', offset: 1.2, width: 1.8, height: 1.3, sill: 1.1, floorLevel: 1, open: false }];
        const result = wallStationPlacement(house, [], 'vision', 1, 'north', .5);
        expect(result).toMatchObject({ station: { x: .5, y: .15, rotation: 0 }, valid: false, reason: expect.stringContaining('窗户') });
        expect(wallStationPlacement(house, [], 'vision', 1, 'north', 2.6).valid).toBe(true);
        house.windows[0].sill = .2; house.windows[0].height = .5;
        expect(wallStationPlacement(house, [], 'vision', 1, 'north', .5).valid).toBe(true);
    });

    it('同层其他挂件阻止重叠，失败不移动任何邻居或更改输入', () => {
        const house = room();
        house.stations![1] = stationOnWall(house, { ...house.stations![1], state: 'placed' }, 'west', 3);
        const before = structuredClone(house);
        const result = wallStationPlacement(house, [], 'vision', 1, 'west', 3.1);
        expect(result).toMatchObject({ station: { x: .15, y: 3.1, rotation: 270 }, valid: false, reason: expect.stringContaining('其他功能挂件') });
        expect(house).toEqual(before);
        expect(getStations(house)).toEqual(getStations(before));
        expect(wallStationPlacement(house, [], 'vision', 1, 'west', 3.8).valid).toBe(true);
    });

    it('当前挂件不与自身碰撞，收纳和不同层挂件、窗户不阻挡候选', () => {
        const house = { ...room(), floors: 2 };
        house.stations![0] = stationOnWall(house, { ...house.stations![0], state: 'placed' }, 'west', 3);
        house.stations![1] = stationOnWall(house, { ...house.stations![1], state: 'placed', floorLevel: 2 }, 'west', 3);
        house.windows = [{ id: 'upstairs', side: 'west', offset: 3, width: 2, height: 1, sill: 1, floorLevel: 2, open: false }];
        expect(wallStationPlacement(house, [], 'vision', 1, 'west', 3).valid).toBe(true);
        expect(wallStationPlacement(house, [], 'vision', 2, 'west', 3)).toMatchObject({ valid: false, reason: expect.stringContaining('窗户') });
    });

    it('隔墙端点和楼梯占用处直接拒绝，其他楼层隔墙无影响', () => {
        const house = room();
        house.walls = [{ id: 'partition', x1: 3, y1: 0, x2: 3, y2: 4, floorLevel: 1 }];
        expect(wallStationPlacement(house, [], 'vision', 1, 'north', 3)).toMatchObject({ valid: false, reason: expect.stringContaining('隔墙') });
        house.floors = 2;
        expect(wallStationPlacement(house, [], 'vision', 2, 'north', 3).valid).toBe(true);
        house.stairs = { x: 11.3, y: 5, width: 1.4, run: 4, rotation: 0, material: 'oak' };
        expect(wallStationPlacement(house, [], 'vision', 1, 'east', 5)).toMatchObject({ valid: false, reason: expect.stringContaining('楼梯') });
    });

    it('门洞附近保留净空，普通家具可以摆在挂件下方', () => {
        const house = room();
        house.walls = [{ id: 'door', x1: 0, y1: .5, x2: 4, y2: .5, floorLevel: 1, door: true, doorOffset: 1 }];
        expect(wallStationPlacement(house, [], 'vision', 1, 'north', 1)).toMatchObject({ valid: false, reason: expect.stringContaining('门洞') });
        house.walls = [];
        const furniture: ItemRecord = { id: 'cabinet', datasetId: house.datasetId, chapterId: house.chapterId, catalogId: 'cabinet', state: 'placed', x: 1, y: 0, floorLevel: 1, purchaseOperationId: 'purchase', acquiredAt: house.updatedAt };
        expect(wallStationPlacement(house, [furniture], 'vision', 1, 'north', 1).valid).toBe(true);
    });

    it('高度输入按0.1米吸附，未设置的旧记录精确保留1.65米', () => {
        const house = room();
        const old = wallStationPlacement(house, [], 'vision', 1, 'north', 4);
        expect(old.station.mountHeight).toBeUndefined();
        expect(stationMountHeight(old.station)).toBe(1.65);
        const raised = wallStationPlacement(house, [], 'vision', 1, 'north', 4, 2.26);
        expect(raised).toMatchObject({ valid: true, station: { mountHeight: 2.3 } });
        house.stations![0] = raised.station;
        expect(wallStationPlacement(house, [], 'vision', 1, 'north', 5).station.mountHeight).toBe(2.3);
        for (const height of [STATION_MIN_MOUNT_HEIGHT, STATION_MAX_MOUNT_HEIGHT])
            expect(wallStationPlacement(room(), [], 'vision', 1, 'north', 4, height).valid).toBe(true);
        for (const height of [.3, 2.5, Infinity, NaN])
            expect(wallStationPlacement(room(), [], 'vision', 1, 'north', 4, height)).toMatchObject({ valid: false, reason: expect.stringContaining('高度') });
    });

    it('同墙同一横向位置可上下叠挂，但高度范围相交时直接拒绝', () => {
        const house = room();
        house.stations![1] = stationOnWall(house, { ...house.stations![1], state: 'placed', mountHeight: 1 }, 'north', 3);
        expect(wallStationPlacement(house, [], 'vision', 1, 'north', 3, 1.7)).toMatchObject({ valid: true, station: { x: 3, mountHeight: 1.7 } });
        expect(wallStationPlacement(house, [], 'vision', 1, 'north', 3, 1.6)).toMatchObject({ valid: false, reason: expect.stringContaining('其他功能挂件') });
        const candidate = wallStationPlacement(house, [], 'vision', 1, 'north', 3, 1.7).station;
        house.stations![0] = candidate;
        expect(getStations(house)[0]).toEqual(candidate);
        expect(getStations(house)[1]).toEqual(house.stations![1]);
    });

    it('相邻墙角的挂件也检查实际厚度，但上下错开可同时放置', () => {
        const house = room();
        house.stations![1] = stationOnWall(house, { ...house.stations![1], state: 'placed', mountHeight: 1 }, 'north', .5);
        expect(wallStationPlacement(house, [], 'vision', 1, 'west', .5, 1)).toMatchObject({ valid: false, reason: expect.stringContaining('其他功能挂件') });
        expect(wallStationPlacement(house, [], 'vision', 1, 'west', .5, 2).valid).toBe(true);
    });

    it('窗洞碰撞同时检查高度，窗下和窗上有空间时保持原横向位置', () => {
        const house = room();
        house.windows = [{ id: 'small-window', side: 'north', offset: 3, width: 1.8, height: .5, sill: 1, floorLevel: 1, open: false }];
        expect(wallStationPlacement(house, [], 'vision', 1, 'north', 3, 1.2)).toMatchObject({ valid: false, reason: expect.stringContaining('窗户') });
        for (const height of [.5, 2]) {
            const result = wallStationPlacement(house, [], 'vision', 1, 'north', 3, height);
            expect(result).toMatchObject({ valid: true, station: { x: 3, mountHeight: height } });
            expect(getStations({ ...house, stations: [result.station, ...house.stations!.slice(1)] })[0]).toEqual(result.station);
        }
    });

    it('边界、无效楼层/编号/墙面和非有限位置均安全返回无效候选', () => {
        const house = room();
        for (const offset of [.4, 11.6, -1, 20, Infinity, NaN])
            expect(wallStationPlacement(house, [], 'vision', 1, 'north', offset).valid).toBe(false);
        for (const floor of [0, 2, 1.5, NaN])
            expect(wallStationPlacement(house, [], 'vision', floor, 'north', 3).valid).toBe(false);
        expect(wallStationPlacement(house, [], 'missing' as StationId, 1, 'north', 3).valid).toBe(false);
        expect(wallStationPlacement(house, [], 'vision', 1, 'ceiling' as StationWallSide, 3).valid).toBe(false);
        expect(wallStationPlacement(house, [], 'vision', 1, 'north', .49)).toMatchObject({ valid: true, station: { x: .5 } });
    });
});
