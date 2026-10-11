import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { catalog } from '../src/config/catalog';
import { STATION_DEFINITIONS, STATION_HEIGHT, STATION_MOUNT_HEIGHT } from '../src/room/house-layout';
import { createStationModels } from '../src/features/home/StationModels';
import { createHouseArchitecture } from '../src/features/home/HouseArchitecture';
import { pickWindowSurface } from '../src/features/home/window-scene-selection';
import { disposeFurnitureModel } from '../src/features/home/FurnitureModels';
import { HousePlanEditor } from '../src/features/home/HousePlanEditor';
import { nearbyFurnitureAction, furniturePose } from '../src/room/furniture-interactions';
import { itemRect } from '../src/room/placement-geometry';
import type { RoomRecord, ItemRecord } from '../src/storage/db';

const room: RoomRecord = { id: 'room', datasetId: 'dataset', chapterId: 'chapter', width: 12, height: 10, floors: 1, revision: 0, updatedAt: '2026-10-11', windows: [], stations: STATION_DEFINITIONS.map(station => ({ id: station.id, state: 'inventory', floorLevel: 1, x: 2, y: 2, rotation: 0 })) };
const item = (catalogId: string, rotation: ItemRecord['rotation'] = 0): ItemRecord => ({ id: catalogId, catalogId, datasetId: room.datasetId, chapterId: room.chapterId, state: 'placed', x: 4, y: 4, floorLevel: 1, rotation, acquiredAt: '', purchaseOperationId: '' });
const textures = { wood: new THREE.Texture(), floor: new THREE.Texture(), wall: new THREE.Texture(), garden: new THREE.Texture() };

describe('共享空间模型与交互几何', () => {
  it('七件功能挂件四方向均保持小幅墙面尺寸并离地安装', () => {
    const built = createStationModels();
    expect([...built.models.keys()].sort()).toEqual(STATION_DEFINITIONS.map(station => station.id).sort());
    for (const definition of STATION_DEFINITIONS) {
      const model = built.models.get(definition.id)!;
      expect(model.userData.stationId).toBe(definition.id);
      for (const rotation of [0, 90, 180, 270]) {
        model.rotation.y = -rotation * Math.PI / 180;
        const bounds = new THREE.Box3().setFromObject(model), size = bounds.getSize(new THREE.Vector3());
        expect(size.toArray().every(Number.isFinite)).toBe(true);
        expect(size.y).toBeGreaterThan(.4);
        expect(bounds.min.y).toBeGreaterThanOrEqual(STATION_MOUNT_HEIGHT - STATION_HEIGHT / 2);
        expect(bounds.max.y).toBeLessThanOrEqual(STATION_MOUNT_HEIGHT + STATION_HEIGHT / 2);
        const width = rotation % 180 ? definition.depth : definition.width, depth = rotation % 180 ? definition.width : definition.depth;
        expect(Math.max(Math.abs(bounds.min.x), Math.abs(bounds.max.x)), definition.id).toBeLessThanOrEqual(width / 2 + .00001);
        expect(Math.max(Math.abs(bounds.min.z), Math.abs(bounds.max.z)), definition.id).toBeLessThanOrEqual(depth / 2 + .00001);
      }
    }
    disposeFurnitureModel(built.group);
  });
  it('平面图的旋转矩形与画作方向对应同一占地', () => {
    const sofa = item('sofa', 90);
    const html = renderToStaticMarkup(createElement(HousePlanEditor, { room, items: [sofa], activeFloor: 1, busy: false, onFloorChange() {}, onPreview() {}, onCommit: async () => true }));
    expect(html).toContain('class="owned-footprint" x="4" y="4" width="1" height="2"');
    expect(html).toContain('transform="translate(4.5 5) rotate(90)"');
  });
  it('三维拾取窗户或外墙位置，忽略错误楼层和只投影的隐藏墙', () => {
    const home = { ...room, floors: 2, windows: [{ id: 'north-window', side: 'north' as const, offset: 6, width: 2, height: 1.3, sill: 1.1, floorLevel: 1, open: false }] };
    const house = createHouseArchitecture(home, textures), camera = new THREE.PerspectiveCamera();
    camera.position.set(10, 12, 15); house.setView(1, 'room', camera); house.group.updateMatrixWorld(true);
    const walls = new Map<string, THREE.Object3D>();
    house.group.traverse(object => {
      if (object.userData.wallSide && !object.userData.shadowOnly) walls.set(`${object.userData.floorLevel}:${object.userData.wallSide}`, object);
    });
    expect(walls.size).toBe(8);
    expect(walls.get('1:north')?.visible).toBe(true);
    expect(walls.get('1:west')?.visible).toBe(true);
    expect(walls.get('1:south')?.visible).toBe(false);
    expect(walls.get('1:east')?.visible).toBe(false);
    const windowRay = new THREE.Raycaster(new THREE.Vector3(.3, 1.6, 0), new THREE.Vector3(0, 0, -1));
    expect(pickWindowSurface(windowRay, house.group, home, 1)).toMatchObject({ windowId: 'north-window', side: 'north', offset: 6, floorLevel: 1 });
    const wallRay = new THREE.Raycaster(new THREE.Vector3(-4.13, 1.6, 0), new THREE.Vector3(0, 0, -1));
    expect(pickWindowSurface(wallRay, house.group, home, 1)).toEqual({ windowId: undefined, side: 'north', offset: 1.9, floorLevel: 1 });
    expect(pickWindowSurface(windowRay, house.group, home, 2)).toBeUndefined();
    const southRay = new THREE.Raycaster(new THREE.Vector3(0, 1.6, 0), new THREE.Vector3(0, 0, 1));
    expect(pickWindowSurface(southRay, house.group, home, 1)).toBeUndefined();
    disposeFurnitureModel(house.group);
  });
  it('全部主要座椅家族可近距手动交互，旋转后坐姿仍在对应占地内', () => {
    const families = ['sofa', 'chair', 'armchair', 'corner', 'director', 'office', 'stool', 'barstool', 'pouf', 'deckchair', 'bench', 'booth'];
    for (const family of families) {
      const definition = catalog.find(entry => (entry.model ?? entry.id) === family)!;
      expect(definition, family).toBeDefined();
      for (const rotation of [0, 90, 180, 270] as const) {
        const placed = item(definition.id, rotation), rect = itemRect(placed);
        const person = { x: rect.x + rect.width / 2, y: rect.y + rect.depth + .35 };
        expect(nearbyFurnitureAction(room, [placed], 1, { x: person.x - room.width / 2, z: person.y - room.height / 2 })?.kind, family).toBe('sit');
        const pose = furniturePose(placed, 'sit', person);
        expect(Object.values(pose).every(Number.isFinite)).toBe(true);
        expect(pose.x).toBeGreaterThanOrEqual(rect.x); expect(pose.x).toBeLessThanOrEqual(rect.x + rect.width);
        expect(pose.z).toBeGreaterThanOrEqual(rect.y); expect(pose.z).toBeLessThanOrEqual(rect.y + rect.depth);
      }
    }
    expect(furniturePose(item('cottage-barstool-olive'), 'sit').y).toBeGreaterThan(furniturePose(item('cottage-stool-oak'), 'sit').y);
    const booth = item(catalog.find(entry => entry.model === 'booth')!.id), rect = itemRect(booth);
    const left = furniturePose(booth, 'sit', { x: rect.x - .5, y: rect.y }), right = furniturePose(booth, 'sit', { x: rect.x + rect.width + .5, y: rect.y });
    expect(left.x).toBeLessThan(right.x); expect(left.angle).toBeCloseTo(Math.PI / 2); expect(right.angle).toBeCloseTo(-Math.PI / 2);
    expect(nearbyFurnitureAction(room, [item('cottage-tatami')], 1, { x: -.5, z: 1.3 })?.kind).toBe('lie');
  });
});
