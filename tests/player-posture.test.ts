import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createRoomPlayer } from '../src/features/home/RoomPlayer';
import { setCharacter } from '../src/features/characters/character-state';
import { STATION_DEFINITIONS } from '../src/room/house-layout';
import type { RoomRecord } from '../src/storage/db';

afterEach(() => { setCharacter('male'); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
function player() {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
  const host = { dataset: {}, closest: () => null, getBoundingClientRect: () => ({ width: 800, height: 600 }) } as unknown as HTMLElement;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  camera.position.set(12, 12, 15); camera.lookAt(0, 0, 0);
  const room: RoomRecord = { id: 'room', datasetId: 'dataset', chapterId: 'chapter', revision: 0, updatedAt: '', width: 12, height: 10, floors: 1, walls: [], stations: STATION_DEFINITIONS.map(station => ({ id: station.id, state: 'inventory', floorLevel: 1, x: 1, y: 1, rotation: 0 })) };
  const context = { room, items: [], activeFloor: 1, movementEnabled: true, onFloorChange() {} };
  const controller = createRoomPlayer({ scene, camera, host, canvas: {} as HTMLCanvasElement, getContext: () => context, getSigns: () => ({ up: null, down: null }), onTransition() {} });
  controller.update(.016);
  return controller;
}

describe('volumetric resident furniture poses', () => {
  for (const character of ['male', 'female'] as const) {
    it(`${character}: seats the hip at the furniture height and resets bent legs before lying above the mattress`, () => {
      setCharacter(character);
      const controller = player();
      const body = controller.group.children[0];
      const legs = ['left-leg', 'right-leg'].map(name => body.getObjectByName(name)!);
      expect(legs.every(Boolean)).toBe(true);
      controller.pose('sit', new THREE.Vector3(2, .67 - .53, -1), Math.PI / 2);
      controller.update(.016);
      controller.group.updateMatrixWorld(true);
      expect(legs[0].getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(.67, 5);
      expect(legs.every(leg => leg.rotation.x === -Math.PI / 2)).toBe(true);
      expect(controller.update(.016)).toBe(false);

      const mattressHeight = .63;
      controller.pose('lie', new THREE.Vector3(2, mattressHeight, -1), Math.PI / 2);
      controller.update(.016);
      expect(legs.every(leg => leg.rotation.x === 0)).toBe(true);
      const knees = legs.map(leg => leg.children.find(child => child instanceof THREE.Group)!);
      expect(knees.every(knee => knee.rotation.x === 0)).toBe(true);
      expect(body.rotation.x).toBe(-Math.PI / 2);
      controller.group.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(body);
      expect(bounds.min.y).toBeGreaterThanOrEqual(mattressHeight + .001);
      expect(bounds.min.y).toBeLessThan(mattressHeight + .06);
      expect(controller.update(.016)).toBe(false);

      controller.stand();
      expect(body.position.y).toBe(0);
      expect(body.rotation.x).toBe(0);
      expect(legs.every(leg => leg.rotation.x === 0)).toBe(true);
      controller.dispose();
    });
  }

  it('reapplies furniture alignment when appearance changes while already seated', () => {
    setCharacter('male');
    const controller = player();
    controller.pose('sit', new THREE.Vector3(0, .685 - .53, 0), 0);
    controller.update(.016);
    setCharacter('female');
    expect(controller.update(.016)).toBe(true);
    controller.group.updateMatrixWorld(true);
    const hip = controller.group.getObjectByName('left-leg')!;
    expect(hip.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(.685, 5);
    expect(hip.rotation.x).toBe(-Math.PI / 2);
    expect(controller.update(.016)).toBe(false);
    controller.dispose();
  });
});
