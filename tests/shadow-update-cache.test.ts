import { afterEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createShadowUpdateCache } from '../src/features/home/ShadowUpdateCache';
import { createRoomPlayer } from '../src/features/home/RoomPlayer';
import { STATION_DEFINITIONS } from '../src/room/house-layout';
import type { RoomRecord } from '../src/storage/db';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
it('只移动观察镜头复用阴影；人物、父组、门窗、楼层和拖放可见性变化立即重绘', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(), sun = new THREE.DirectionalLight(); scene.add(sun, sun.target);
  const cache = createShadowUpdateCache(), parent = new THREE.Group(); scene.add(parent);
  const caster = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), new THREE.MeshStandardMaterial()); caster.castShadow = true; parent.add(caster);
  const check = () => cache.needsUpdate(scene, camera, sun, THREE.PCFShadowMap);
  expect(check()).toBe(true); expect(check()).toBe(false);
  for (let i = 0; i < 10; i++) { camera.position.set(i, 12, 15); camera.lookAt(0, 1, 0); expect(check()).toBe(false); }
  caster.position.x = 2; expect(check()).toBe(true); expect(check()).toBe(false);
  parent.rotation.y = Math.PI / 2; expect(check()).toBe(true); expect(check()).toBe(false);
  parent.visible = false; expect(check()).toBe(true); expect(check()).toBe(false);
  parent.visible = true; expect(check()).toBe(true);
  caster.visible = false; expect(check()).toBe(true);
  caster.visible = true; expect(check()).toBe(true);
  caster.castShadow = false; expect(check()).toBe(true); expect(check()).toBe(false);
  caster.castShadow = true; expect(check()).toBe(true);
  parent.remove(caster); expect(check()).toBe(true); expect(check()).toBe(false);
});
it('季节灯位、光源目标、阴影质量和深度材质或几何变化失效，非投影预览不增加重绘', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(), sun = new THREE.DirectionalLight(); scene.add(sun, sun.target);
  const cache = createShadowUpdateCache(), material = new THREE.MeshStandardMaterial(), mesh = new THREE.Mesh(new THREE.BoxGeometry(), material); mesh.castShadow = true; scene.add(mesh);
  const check = () => cache.needsUpdate(scene, camera, sun, THREE.PCFShadowMap);
  expect(check()).toBe(true); expect(check()).toBe(false);
  sun.position.x = 12; expect(check()).toBe(true); expect(check()).toBe(false);
  sun.target.position.y = 2; expect(check()).toBe(true);
  sun.shadow.mapSize.set(2048, 2048); expect(check()).toBe(true);
  sun.shadow.camera.right = 12; sun.shadow.camera.updateProjectionMatrix(); expect(check()).toBe(true);
  material.visible = false; expect(check()).toBe(true); expect(check()).toBe(false);
  material.visible = true; material.alphaTest = .4; expect(check()).toBe(true);
  const position = mesh.geometry.getAttribute('position'); position.setX(0, 2); position.needsUpdate = true; expect(check()).toBe(true);
  const ghost = new THREE.Mesh(new THREE.BoxGeometry(), material); scene.add(ghost); expect(check()).toBe(false);
  ghost.position.x = 5; expect(check()).toBe(false);
  cache.invalidate(); expect(check()).toBe(true);
});
it('静止坐躺只在姿势变化时请求重绘，移动起身仍恢复更新', () => {
  const fakeWindow = new EventTarget(), fakeDocument = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('window', fakeWindow); vi.stubGlobal('document', fakeDocument);
  const host = { dataset: {}, closest: () => null, getBoundingClientRect: () => ({ width: 800, height: 600 }) } as unknown as HTMLElement;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(); camera.position.set(12, 12, 15); camera.lookAt(0, 0, 0);
  const room: RoomRecord = { id: 'room', datasetId: 'dataset', chapterId: 'chapter', revision: 0, updatedAt: '', width: 12, height: 10, floors: 1, walls: [], stations: STATION_DEFINITIONS.map(station => ({ id: station.id, state: 'inventory', floorLevel: 1, x: 1, y: 1, rotation: 0 })) };
  const context = { room, items: [], activeFloor: 1, movementEnabled: true, onFloorChange() {} };
  const player = createRoomPlayer({ scene, camera, host, canvas: {} as HTMLCanvasElement, getContext: () => context, getSigns: () => ({ up: null, down: null }), onTransition() {} });
  player.update(.016); expect(player.update(.016)).toBe(false);
  for (const posture of ['sit', 'lie'] as const) {
    player.pose(posture, new THREE.Vector3(0, .1, 0), 0);
    expect(player.update(.016)).toBe(true);
    expect(player.update(.016)).toBe(false); expect(player.update(.016)).toBe(false);
  }
  player.press('down', true); expect(player.posture).toBeNull();
  for (let i = 0; i < 15; i++) player.update(.02);
  expect(host.dataset.playerPosture).toBe('standing'); expect(host.dataset.playerWalking).toBe('true');
  player.dispose();
});
