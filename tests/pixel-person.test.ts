import { afterEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createPixelPersonModel } from '../src/features/characters/PixelPerson';
import { setCharacter } from '../src/features/characters/character-state';
import { createShadowUpdateCache } from '../src/features/home/ShadowUpdateCache';
import { createRoomPlayer, type WalkDirection } from '../src/features/home/RoomPlayer';
import { STATION_DEFINITIONS } from '../src/room/house-layout';
import type { RoomRecord } from '../src/storage/db';

afterEach(() => { setCharacter('male'); vi.unstubAllGlobals(); });

it.each(['male', 'female'] as const)('%s is a grounded 3D character with lit, shadow-casting articulated parts', character => {
  setCharacter(character);
  const model = createPixelPersonModel();
  const bounds = new THREE.Box3().setFromObject(model.body), size = bounds.getSize(new THREE.Vector3());
  expect(size.y).toBeGreaterThan(1.5); expect(size.y).toBeLessThan(1.7);
  expect(bounds.min.y).toBeGreaterThanOrEqual(0); expect(bounds.min.y).toBeLessThan(.025);
  expect(size.z).toBeGreaterThan(.3);
  expect(model.legs).toHaveLength(2); expect(model.arms).toHaveLength(2); expect(model.knees).toHaveLength(2);
  expect(model.knees[0].parent).toBe(model.legs[0]);
  let meshes = 0;
  model.body.traverse(object => {
    expect(object).not.toBeInstanceOf(THREE.Sprite);
    if (!(object instanceof THREE.Mesh)) return;
    meshes++;
    expect(object.geometry.type).not.toBe('PlaneGeometry');
    expect(object.castShadow).toBe(true); expect(object.receiveShadow).toBe(true);
    expect(object.material).toBeInstanceOf(THREE.MeshStandardMaterial);
    const material = object.material as THREE.MeshStandardMaterial;
    expect(material.map).toBeNull(); expect(material.roughness).toBeGreaterThan(.9);
    expect(material.flatShading).toBe(true);
    expect(material.emissive.getHex()).toBe(0);
  });
  expect(meshes).toBeLessThan(90);
  expect(model.person.userData.model).toBe('voxel-3d');
  model.disposeAppearance();
});

it('switches model identity without replacing the movement root or joint arrays', () => {
  setCharacter('male');
  const model = createPixelPersonModel(), root = model.person, legs = model.legs;
  root.position.set(2, 3, -1); root.rotation.y = Math.PI;
  setCharacter('female');
  expect(model.updateAppearance()).toBe(true);
  expect(model.person).toBe(root); expect(model.legs).toBe(legs);
  expect(root.position.toArray()).toEqual([2, 3, -1]); expect(root.rotation.y).toBe(Math.PI);
  expect(root.getObjectByName('skirt-panel-7')).toBeDefined();
  expect(model.updateAppearance()).toBe(false);
  model.disposeAppearance();
});

it('only animates clothing while walking and preserves the shadow cache when idle', () => {
  const model = createPixelPersonModel(), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(), sun = new THREE.DirectionalLight();
  scene.add(model.person, sun, sun.target);
  const cache = createShadowUpdateCache();
  const check = () => cache.needsUpdate(scene, camera, sun, THREE.PCFShadowMap);
  expect(check()).toBe(true); expect(check()).toBe(false);
  for (let frame = 0; frame < 20; frame++) {
    expect(model.updateAnimation(false, frame)).toBe(false);
    expect(check()).toBe(false);
  }
  expect(model.updateAnimation(true, 1)).toBe(true); expect(check()).toBe(true);
  expect(model.person.userData.animation).toBe('walk');
  expect(model.updateAnimation(false, 0)).toBe(true); expect(check()).toBe(true);
  expect(model.updateAnimation(false, 0)).toBe(false); expect(check()).toBe(false);
  model.disposeAppearance();
});

it('four-direction room movement turns the actual body and animates its joints', () => {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
  const host = { dataset: {}, closest: () => null, getBoundingClientRect: () => ({ width: 800, height: 600 }) } as unknown as HTMLElement;
  const room: RoomRecord = { id: 'room', datasetId: 'dataset', chapterId: 'chapter', revision: 0, updatedAt: '', width: 12, height: 10, floors: 1, walls: [], stations: STATION_DEFINITIONS.map(station => ({ id: station.id, state: 'inventory', floorLevel: 1, x: 1, y: 1, rotation: 0 })) };
  const camera = new THREE.PerspectiveCamera(); camera.position.set(0, 3, 6); camera.lookAt(0, 0, 0);
  const player = createRoomPlayer({ scene: new THREE.Scene(), camera, host, canvas: {} as HTMLCanvasElement, getContext: () => ({ room, items: [], activeFloor: 1, movementEnabled: true, onFloorChange() {} }), getSigns: () => ({ up: null, down: null }), onTransition() {} });
  const directions: [WalkDirection, number][] = [['up', Math.PI], ['right', Math.PI / 2], ['down', 0], ['left', -Math.PI / 2]];
  for (const [direction, angle] of directions) {
    player.press(direction, true); player.update(.02);
    expect(Math.cos(player.group.rotation.y)).toBeCloseTo(Math.cos(angle));
    expect(Math.sin(player.group.rotation.y)).toBeCloseTo(Math.sin(angle));
    expect(player.group.getObjectByName('left-leg')!.rotation.x).not.toBe(0);
    expect(player.group.getObjectByName('right-arm')!.rotation.x).not.toBe(0);
    expect(host.dataset.playerAnimation).toBe('walk');
    player.stop(); player.update(.02);
    expect(player.group.getObjectByName('left-leg')!.rotation.x).toBe(0);
    expect(host.dataset.playerAnimation).toBe('idle');
  }
  player.dispose();
});
