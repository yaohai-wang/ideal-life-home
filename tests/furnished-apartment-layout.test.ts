import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createFurnishedApartmentLayout, createLivingWallApartmentLayout } from '../src/config/furnished-apartment';
import { catalogById } from '../src/config/catalog';
import { validateHouseLayout } from '../src/domain/actions';
import { doorCenter, getPlacedStations, rectsOverlap, stairsOnFloor, stationMountHeight, stationRect, stationWallSide, STATION_HEIGHT } from '../src/room/house-layout';
import { itemRect } from '../src/room/placement-geometry';
import { canStandAt, movePlayer, walkingObstacles } from '../src/room/player-movement';
import { regionAt } from '../src/room/room-regions';
import { wallStationPlacement } from '../src/room/wall-station-placement';
import { nearestStation } from '../src/room/station-proximity';
import { createFurnitureModel } from '../src/features/home/FurnitureModels';
import { createHouseArchitecture } from '../src/features/home/HouseArchitecture';
import type { ItemRecord, RoomRecord } from '../src/storage/db';

function fixture(build = createLivingWallApartmentLayout) {
  const layout = build();
  const room: RoomRecord = { ...layout.room, id: 'apartment-room', chapterId: 'apartment-chapter', datasetId: 'apartment-data', revision: 0, updatedAt: '2026-10-11T00:00:00Z' };
  const items: ItemRecord[] = layout.furniture.map(({ key, ...placement }) => ({
    ...placement, id: key, chapterId: room.chapterId, datasetId: room.datasetId,
    purchaseOperationId: 'apartment-fixture', acquiredAt: room.updatedAt, state: 'placed',
  }));
  return { ...layout, room, items };
}

describe('正式房间的单层参考户型', () => {
  it('修订只改两处淋浴摆位、七挂画与两西窗，保留隔墙、家政间和全部53件家具身份', () => {
    const baseline = createFurnishedApartmentLayout();
    const original = fixture(() => baseline);
    const revised = fixture();
    expect(() => validateHouseLayout(original.room, original.room.walls!, original.room.stations!, original.items)).not.toThrow();
    expect(original.room.stations!.some(station => stationWallSide(station) !== 'west')).toBe(true);
    expect(original.zones.find(zone => zone.id === 'south-bath')).toMatchObject({ y: 12.5, depth: 5 });
    expect(original.zones.find(zone => zone.id === 'laundry')).toMatchObject({ y: 9, depth: 3.5 });
    expect(revised.furniture).toHaveLength(53);
    expect(revised.furniture.map(({ key, catalogId }) => ({ key, catalogId }))).toEqual(original.furniture.map(({ key, catalogId }) => ({ key, catalogId })));
    const changedItems = revised.furniture.filter(item => JSON.stringify(item) !== JSON.stringify(original.furniture.find(old => old.key === item.key))).map(item => item.key).sort();
    expect(changedItems).toEqual(['guest-shower', 'south-bath-shower']);
    expect(revised.room.walls).toEqual(original.room.walls);
    expect(revised.room.regions).toEqual(original.room.regions);
    expect(revised.zones).toEqual(original.zones);
    expect(revised.spawn).toEqual(original.spawn);
    const changedWindows = revised.room.windows!.filter(window => JSON.stringify(window) !== JSON.stringify(original.room.windows!.find(old => old.id === window.id))).map(window => window.id).sort();
    expect(changedWindows).toEqual(['apartment-dining-window', 'apartment-living-window']);
    expect(createFurnishedApartmentLayout()).toEqual(baseline);
  });

  it.each([false, true])('浴室窗打开=%s 时两处淋浴均避让实际三维窗框、窗扇和窗台', (open) => {
    const textures = { wood: new THREE.Texture(), floor: new THREE.Texture(), wall: new THREE.Texture(), garden: new THREE.Texture() };
    const fixtures = [fixture(createFurnishedApartmentLayout), fixture()];
    const collisions = fixtures.map(({ room, items }) => {
      const bathroomWindowIds = ['apartment-guest-bath-window', 'apartment-south-bath-window'];
      const house = createHouseArchitecture({ ...room, windows: room.windows!.filter(window => bathroomWindowIds.includes(window.id)).map(window => ({ ...window, open })) }, textures);
      house.group.updateMatrixWorld(true);
      const frames: Array<{ windowId: string; bounds: THREE.Box3 }> = [];
      house.group.traverse(object => {
        if (!(object instanceof THREE.Mesh) || Array.isArray(object.material) || object.material instanceof THREE.MeshPhysicalMaterial || !object.material.colorWrite) return;
        let parent: THREE.Object3D | null = object;
        while (parent && !parent.userData.windowId) parent = parent.parent;
        if (parent) frames.push({ windowId: parent.userData.windowId, bounds: new THREE.Box3().setFromObject(object) });
      });
      const result = items.filter(item => item.id === 'guest-shower' || item.id === 'south-bath-shower').map(item => {
        const model = createFurnitureModel(item.catalogId);
        const rect = itemRect(item);
        model.rotation.y = -(item.rotation ?? 0) * Math.PI / 180;
        model.position.set(rect.x + rect.width / 2 - room.width / 2, 0, rect.y + rect.depth / 2 - room.height / 2);
        const bounds = new THREE.Box3().setFromObject(model);
        const windowId = item.id === 'guest-shower' ? 'apartment-guest-bath-window' : 'apartment-south-bath-window';
        const collides = frames.some(frame => frame.windowId === windowId && bounds.intersectsBox(frame.bounds));
        model.traverse(object => {
          if (!(object instanceof THREE.Mesh)) return;
          object.geometry.dispose();
          for (const material of Array.isArray(object.material) ? object.material : [object.material]) material.dispose();
        });
        return collides;
      });
      house.group.traverse(object => {
        if (!(object instanceof THREE.Mesh)) return;
        object.geometry.dispose();
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) material.dispose();
      });
      return result;
    });
    Object.values(textures).forEach(texture => texture.dispose());
    expect(collisions[0]).toEqual([true, true]);
    expect(collisions[1]).toEqual([false, false]);
  });

  it('保留矩形外轮廓、三卧双卫及全部功能区，不存在楼梯或其他楼层', () => {
    const { room, items, zones } = fixture();
    expect(room).toMatchObject({ width: 12, height: 24, floors: 1, floorNames: ['一层'] });
    expect(room.stairs).toBeUndefined();
    expect(stairsOnFloor(room, 1)).toEqual([]);
    expect(zones.filter(zone => zone.kind === 'bedroom')).toHaveLength(3);
    expect(zones.filter(zone => zone.kind === 'bathroom')).toHaveLength(2);
    expect(zones.map(zone => zone.kind)).toEqual(expect.arrayContaining(['kitchen', 'dining', 'living', 'laundry', 'entrance']));
    expect(room.walls!.every(wall => wall.floorLevel === 1)).toBe(true);
    expect(room.windows!.every(window => window.floorLevel === 1)).toBe(true);
    expect(items.every(item => item.floorLevel === 1)).toBe(true);
    expect(getPlacedStations(room)).toHaveLength(7);
    expect(room.regions!.reduce((area, region) => area + region.cells.length / 4, 0)).toBe(12 * 24);
    expect(room.regions).toHaveLength(8);
    for (const zone of zones) {
      expect(regionAt(room.regions!, 1, zone.entry.x, zone.entry.y)?.floorCatalogId)
        .toBe(zone.kind === 'bedroom' ? 'floor-oak' : 'floor-stone');
    }
  });

  it('七件功能挂画全部放置，原位符合真实墙面规则且不被家具模型遮住', () => {
    const { room, items } = fixture();
    const stations = getPlacedStations(room);
    expect(stations.map(station => station.id).sort()).toEqual(['archive', 'future', 'gallery', 'journal', 'shop', 'vision', 'wallet']);
    expect(stations).toEqual(room.stations);
    expect(stations.every(station => stationWallSide(station) === 'west')).toBe(true);
    const offsets = stations.map(station => station.y).sort((a, b) => a - b);
    expect(offsets).toEqual([9.2, 10.1, 11, 11.9, 12.8, 13.7, 14.6]);
    for (let index = 1; index < offsets.length; index++) expect(offsets[index] - offsets[index - 1]).toBeCloseTo(.9);
    for (const station of stations) {
      const side = stationWallSide(station);
      const offset = side === 'east' || side === 'west' ? station.y : station.x;
      const candidate = wallStationPlacement(room, items, station.id, 1, side, offset);
      expect(candidate.valid, `${station.id}: ${candidate.reason ?? ''}`).toBe(true);
      expect(candidate.station).toEqual(station);
      for (const item of items.filter(item => rectsOverlap(stationRect(station), itemRect(item)))) {
        const model = createFurnitureModel(item.catalogId);
        const bounds = new THREE.Box3().setFromObject(model);
        expect(bounds.max.y, `${item.id} 不应遮住 ${station.id}`).toBeLessThan(stationMountHeight(station) - STATION_HEIGHT / 2);
        model.traverse(object => {
          if (!(object instanceof THREE.Mesh)) return;
          object.geometry.dispose();
          for (const material of Array.isArray(object.material) ? object.material : [object.material]) material.dispose();
        });
      }
    }
  });

  it('所有家具来自真实商城目录，遵守游戏现有的墙体、门洞、边界和家具碰撞规则', () => {
    const { room, items, furniture } = fixture();
    expect(new Set(furniture.map(item => item.key)).size).toBe(furniture.length);
    expect(items.every(item => catalogById.has(item.catalogId))).toBe(true);
    expect(() => validateHouseLayout(room, room.walls!, room.stations!, items)).not.toThrow();
    expect(items.filter(item => item.catalogId === 'cottage-bed-cream')).toHaveLength(3);
    expect(items.filter(item => item.catalogId === 'cottage-bath-toilet')).toHaveLength(2);
    expect(items.filter(item => item.catalogId === 'cottage-bath-shower-enclosure')).toHaveLength(2);
    expect(items.filter(item => item.id.startsWith('dining-chair-'))).toHaveLength(6);
    expect(items.some(item => item.catalogId === 'cottage-tv-console')).toBe(true);
  });

  it('角色能从玄关沿真实移动碰撞规则到达每间房、每扇门及主要家具前方', () => {
    const { room, items, zones, spawn } = fixture();
    // Add 10 cm of breathing space on each side beyond the controller's own
    // radius, so an apparent route cannot rely on squeezing through a sliver.
    const obstacles = walkingObstacles(room, items, 1).map(obstacle => ({
      ...obstacle, width: obstacle.width + .2, depth: obstacle.depth + .2,
    }));
    const world = (x: number, y: number) => ({ x: x - room.width / 2, z: y - room.height / 2 });
    const tick = .1;
    const key = (x: number, y: number) => `${x},${y}`;
    const queue: Array<[number, number]> = [[Math.round(spawn.x / tick), Math.round(spawn.y / tick)]];
    const visited = new Set([key(...queue[0])]);
    expect(canStandAt(room, obstacles, world(spawn.x, spawn.y))).toBe(true);
    for (let index = 0; index < queue.length; index++) {
      const [x, y] = queue[index];
      const from = world(x * tick, y * tick);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy, next = key(nx, ny);
        if (visited.has(next)) continue;
        const target = world(nx * tick, ny * tick);
        if (!canStandAt(room, obstacles, target)) continue;
        // The actual controller subdivides each step and prevents crossing walls.
        const moved = movePlayer(room, obstacles, from, dx * tick, dy * tick);
        if (Math.abs(moved.x - target.x) > 1e-6 || Math.abs(moved.z - target.z) > 1e-6) continue;
        visited.add(next);
        queue.push([nx, ny]);
      }
    }
    for (const zone of zones) {
      expect(visited.has(key(Math.round(zone.entry.x / tick), Math.round(zone.entry.y / tick))), `${zone.name} 需要可从玄关进入`).toBe(true);
    }
    for (const wall of room.walls!.filter(wall => wall.door)) {
      const center = doorCenter(wall);
      expect(visited.has(key(Math.round(center.x / tick), Math.round(center.y / tick))), `${wall.id} 门洞需要可通行`).toBe(true);
    }
    for (const item of items.filter(item => /bed$|shower$|toilet$|vanity$|washer$|dryer$|tv-console$/.test(item.id))) {
      const rect = itemRect(item);
      const nearby = queue.some(([x, y]) => {
        const dx = Math.max(rect.x - x * tick, 0, x * tick - rect.x - rect.width);
        const dy = Math.max(rect.y - y * tick, 0, y * tick - rect.y - rect.depth);
        return Math.hypot(dx, dy) < .7;
      });
      expect(nearby, `${item.id} 周围需要可到达的使用位置`).toBe(true);
    }
    for (const station of getPlacedStations(room)) {
      const rect = stationRect(station);
      const usable = queue.some(([x, y]) => {
        const dx = Math.max(rect.x - x * tick, 0, x * tick - rect.x - rect.width);
        const dy = Math.max(rect.y - y * tick, 0, y * tick - rect.y - rect.depth);
        if (Math.hypot(dx, dy) > 1.6) return false;
        return nearestStation(room, items, 1, world(x * tick, y * tick)) === station.id;
      });
      expect(usable, `${station.id} 必须能走到并触发，不能隔墙或被相邻挂画抢占`).toBe(true);
    }
  });

  it('每次创建互不影响，房间编辑不会修改初始布置', () => {
    const first = createLivingWallApartmentLayout();
    first.room.walls![0].x1 = 99;
    first.room.regions![0].cells.length = 0;
    first.furniture[0].x = 99;
    first.zones[0].entry.x = 99;
    const second = createLivingWallApartmentLayout();
    expect(second.room.walls![0].x1).toBe(4.5);
    expect(second.room.regions![0].cells.length).toBeGreaterThan(0);
    expect(second.furniture[0].x).toBe(1);
    expect(second.zones[0].entry.x).toBe(2);
  });
});
