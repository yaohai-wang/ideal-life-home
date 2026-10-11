import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { LifeDB, ensureInitialized, type RoomRecord, type ItemRecord } from '../src/storage/db';
import { getStations, wallSegments } from '../src/room/house-layout';
import { itemFootprint } from '../src/room/placement-geometry';
import { computeRoomRegions, reconcileRegions } from '../src/room/room-regions';
import { planRoomChange } from '../src/domain/room-change-plan';
import { applyRoomChange, saveRoomEdit, inverseRoomEdit } from '../src/domain/room-edit';
import { nearbyFurnitureAction, cabinetOpeningBlocked } from '../src/room/furniture-interactions';
import { placementAtPoint } from '../src/features/home/placement-preview';
let database: LifeDB, room: RoomRecord;
beforeEach(async () => { database = new LifeDB(`space-redesign-${crypto.randomUUID()}`); await ensureInitialized(database); room = (await database.rooms.toArray())[0]; room = { ...room, width: 12, height: 10, windows: [], stations: getStations(room).map(station => ({ ...station, state: 'inventory' })) }; await database.rooms.put(room); });
afterEach(async () => database.delete());
function item(changes: Partial<ItemRecord> = {}): ItemRecord { return { id: crypto.randomUUID(), datasetId: room.datasetId, chapterId: room.chapterId, catalogId: 'sofa', state: 'placed', x: 4, y: 4, floorLevel: 1, acquiredAt: new Date().toISOString(), purchaseOperationId: crypto.randomUUID(), ...changes }; }

it('ordinary rotations share the footprint used by placement preview', () => {
  const sofa = item({ rotation: 90, x: 11, y: 5 });
  expect(itemFootprint(sofa)).toEqual({ width: 1, depth: 2 });
  expect(placementAtPoint(room, [sofa], sofa.id, 1, 5.5, 1)).toMatchObject({ x: 11, y: 5, valid: true });
});
it('door width changes real opening and preview reserves its circulation area', () => {
  const wall = { id: 'wall', floorLevel: 1, x1: 6, x2: 6, y1: 0, y2: 10, door: true, doorWidth: 2, doorOffset: 5 };
  expect(wallSegments(wall)).toMatchObject([{ y2: 4 }, { y1: 6 }]);
  const fern = item({ catalogId: 'fern' });
  expect(placementAtPoint({ ...room, walls: [wall] }, [fern], fern.id, 1, 0.5, .5).valid).toBe(false);
});
it('doors do not join closed regions; splitting inherits and merging requests a choice', () => {
  const divided = { ...room, walls: [{ id: 'wall', x1: 6, x2: 6, y1: 0, y2: 10, floorLevel: 1, door: true }] };
  expect(computeRoomRegions(divided)).toHaveLength(2);
  const first = computeRoomRegions(room).map(region => ({ ...region, wallItemId: 'material-a' }));
  const split = reconcileRegions(divided, first);
  expect(split.regions.every(region => region.wallItemId === 'material-a')).toBe(true);
  split.regions[1].wallItemId = 'material-b';
  expect(reconcileRegions(room, split.regions).merges).toHaveLength(1);
});
it('shrinking returns floor furniture and remounts functional plaques; undo restores the complete edit', async () => {
  const sofa = item({ x: 10, y: 7 }); await database.items.add(sofa);
  room.stations = room.stations!.map(station => station.id === 'wallet' ? { ...station, state: 'placed', x: 10, y: 5 } : station); await database.rooms.put(room);
  const plan = planRoomChange(room, [sofa], { width: 8 }, 'shape');
  expect(plan.errors).toEqual([]); expect(plan.returned.map(entry => entry.kind)).toEqual(['item']);
  expect(plan.room.stations?.find(station => station.id === 'wallet')).toMatchObject({ state: 'placed', x: 7.85, rotation: 90 });
  const receipt = await applyRoomChange(plan, room.revision, database);
  expect((await database.items.get(sofa.id))?.state).toBe('inventory');
  await saveRoomEdit({ chapterId: room.chapterId, expectedRevision: receipt.after.room.revision, candidate: inverseRoomEdit(receipt, receipt.after), database });
  expect((await database.items.get(sofa.id))?.state).toBe('placed');
  expect((await database.rooms.get(room.id))?.width).toBe(12);
});
it('wall edits return ordinary items but find a same-floor location for a functional item', () => {
  room.stations = room.stations!.map(station => station.id === 'wallet' ? { ...station, state: 'placed', x: 6, y: 7 } : station);
  const sofa = item({ x: 5, y: 2 });
  const plan = planRoomChange(room, [sofa], { walls: [{ id: 'wall', x1: 6, x2: 6, y1: 0, y2: 10, floorLevel: 1 }] }, 'walls');
  expect(plan.errors).toEqual([]); expect(plan.returned).toHaveLength(1); expect(plan.moved).toHaveLength(1);
  expect(plan.room.stations?.find(station => station.id === 'wallet')).toMatchObject({ state: 'placed', floorLevel: 1 });
});
it('floor closure stores structure but puts both kinds of furniture into inventory', () => {
  room.floors = 2; room.stations = room.stations!.map(station => station.id === 'wallet' ? { ...station, state: 'placed', floorLevel: 2, x: 2, y: 8 } : station);
  room.walls = [{ id: 'upstairs', x1: 6, x2: 6, y1: 0, y2: 3, floorLevel: 2 }];
  const plan = planRoomChange(room, [item({ floorLevel: 2 })], { floors: 1 }, 'shape');
  expect(plan.errors).toEqual([]); expect(plan.returned).toHaveLength(2);
  expect(plan.room.inactiveFloors?.[0].walls[0].id).toBe('upstairs');
  const reopened = planRoomChange(plan.room, plan.items, { floors: 2 }, 'shape');
  expect(reopened.room.walls?.some(wall => wall.id === 'upstairs')).toBe(true);
  expect(reopened.items[0].state).toBe('inventory');
});
it('a stair collision blocks a shrink without changing storage', async () => {
  room.floors = 2; room.stairs = { x: 10.5, y: 5, width: 1.4, run: 4, rotation: 0, material: 'oak' }; await database.rooms.put(room);
  const plan = planRoomChange(room, [], { width: 8 }, 'shape');
  expect(plan.errors.some(error => error.includes('楼梯'))).toBe(true);
  await expect(applyRoomChange(plan, room.revision, database)).rejects.toThrow('楼梯');
  expect((await database.rooms.get(room.id))?.width).toBe(12);
});

it('nearby furniture actions respect floors and solid partition walls', () => {
  const chair = item({ catalogId: 'chair', x: 6, y: 5 });
  expect(nearbyFurnitureAction(room, [chair], 1, { x: 1, z: 1.8 })?.kind).toBe('sit');
  expect(nearbyFurnitureAction(room, [chair], 2, { x: 1, z: 1.8 })).toBeNull();
  const divided = { ...room, walls: [{ id: 'screen', x1: 5.5, x2: 5.5, y1: 0, y2: 10, floorLevel: 1 }] };
  expect(nearbyFurnitureAction(divided, [chair], 1, { x: -.9, z: .5 })).toBeNull();
});
it('cabinet opening checks the swept area, nearby furniture and person', () => {
  const cabinet = item({ catalogId: 'cabinet' });
  expect(cabinetOpeningBlocked(room, [cabinet], cabinet, { x: 0, z: 3 })).toBe(false);
  expect(cabinetOpeningBlocked(room, [cabinet], cabinet, { x: -1, z: .2 })).toBe(true);
  expect(cabinetOpeningBlocked(room, [cabinet, item({ catalogId: 'fern', x: 4, y: 5 })], cabinet, { x: 0, z: 3 })).toBe(true);
});
it('one owned material covers many regions and returns only after its last reference is removed', async () => {
  const material = item({ catalogId: 'wall-sky', state: 'inventory', x: undefined, y: undefined, floorLevel: undefined }); await database.items.add(material);
  const divided = { ...room, walls: [{ id: 'divider', x1: 6, x2: 6, y1: 0, y2: 10, floorLevel: 1 }] };
  divided.regions = computeRoomRegions(divided).map(region => ({ ...region, wallItemId: material.id }));
  let receipt = await saveRoomEdit({ chapterId: room.chapterId, expectedRevision: room.revision, candidate: { room: divided, items: [material] }, database });
  expect(await database.items.count()).toBe(1); expect(receipt.after.items[0].state).toBe('wall');
  receipt.after.room.regions![0].wallItemId = undefined;
  receipt = await saveRoomEdit({ chapterId: room.chapterId, expectedRevision: receipt.after.room.revision, candidate: receipt.after, database });
  expect(receipt.after.items[0].state).toBe('wall');
  receipt.after.room.regions!.forEach(region => { region.wallItemId = undefined; });
  receipt = await saveRoomEdit({ chapterId: room.chapterId, expectedRevision: receipt.after.room.revision, candidate: receipt.after, database });
  expect(receipt.after.items[0].state).toBe('inventory');
});
it('reactivated floors recover a finish only while its material remains owned', () => {
  const material = item({ catalogId: 'wall-sky', state: 'inventory' });
  room.floors = 2; room.regions = computeRoomRegions(room).map(region => ({ ...region, wallItemId: region.floorLevel === 2 ? material.id : undefined }));
  const closed = planRoomChange(room, [material], { floors: 1 }, 'shape');
  expect(closed.room.inactiveFloors?.[0].regions[0].wallCatalogId).toBe('wall-sky');
  expect(planRoomChange(closed.room, [material], { floors: 2 }, 'shape').room.regions?.find(region => region.floorLevel === 2)?.wallItemId).toBe(material.id);
  const unavailable = planRoomChange(closed.room, [], { floors: 2 }, 'shape');
  expect(unavailable.room.regions?.find(region => region.floorLevel === 2)?.wallItemId).toBeUndefined();
  expect(unavailable.room.regions?.find(region => region.floorLevel === 2)?.wallCatalogId).toBeUndefined();
});

it('disabled staircase keeps its design without collisions, and reopening previews any new bounds conflict', async () => {
  room.floors = 2; room.stairs = { x: 10.5, y: 5, width: 1.4, run: 4, rotation: 0, material: 'stone' }; await database.rooms.put(room);
  const closed = planRoomChange(room, [], { floors: 1, width: 8 }, 'shape');
  expect(closed.errors).toEqual([]); expect(closed.room.stairs).toEqual(room.stairs);
  const receipt = await applyRoomChange(closed, room.revision, database);
  const reopened = planRoomChange(receipt.after.room, [], { floors: 2 }, 'shape');
  expect(reopened.errors.some(error => error.includes('楼梯'))).toBe(true);
  await expect(applyRoomChange(reopened, receipt.after.room.revision, database)).rejects.toThrow('楼梯');
  expect((await database.rooms.get(room.id))?.floors).toBe(1);
  const adjusted = planRoomChange(receipt.after.room, [], { floors: 2, stairs: { ...room.stairs!, x: 6.5 } }, 'shape');
  expect(adjusted.errors).toEqual([]); expect(adjusted.room.stairs?.material).toBe('stone');
});
