import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { pickWallStationSurface } from '../src/features/home/wall-station-scene';

const room = { width: 12, height: 10 };
function setup() {
  const scene = new THREE.Group();
  const wall = new THREE.Group(); wall.userData = { wallSide: 'north', floorLevel: 1 };
  const face = new THREE.Mesh(new THREE.BoxGeometry(12, 3.2, .16), new THREE.MeshStandardMaterial());
  face.position.set(0, 1.6, -5); wall.add(face); scene.add(wall);
  const ray = new THREE.Raycaster(new THREE.Vector3(-2, 1.65, 3), new THREE.Vector3(0, 0, -1));
  const pick = (floor = 1, ignore?: 'vision') => { scene.updateMatrixWorld(true); return pickWallStationSurface(ray, [scene], room, floor, ignore); };
  return { scene, wall, face, ray, pick };
}

describe('3D wall station picking', () => {
  it('returns the horizontal location of the visible interior wall', () => {
    expect(setup().pick()).toEqual({ side: 'north', offset: 4, floorLevel: 1, mountHeight: 1.65 });
  });
  it('returns local mounting height above the selected floor', () => {
    const { wall, ray, pick } = setup();
    wall.userData.floorLevel = 2; wall.position.y = 3.2;
    ray.set(new THREE.Vector3(-2, 5.5, 3), new THREE.Vector3(0, 0, -1));
    const hit = pick(2)!;
    expect(hit).toMatchObject({ side: 'north', offset: 4, floorLevel: 2 });
    expect(hit.mountHeight).toBeCloseTo(2.3);
  });
  it('does not select a cut-away wall, a shadow copy, or another floor', () => {
    const { wall, pick } = setup();
    wall.visible = false; expect(pick()).toBeUndefined();
    wall.visible = true; wall.userData.shadowOnly = true; expect(pick()).toBeUndefined();
    delete wall.userData.shadowOnly; expect(pick(2)).toBeUndefined();
  });
  it('rejects exterior back faces and horizontal top faces', () => {
    const { ray, pick } = setup();
    ray.set(new THREE.Vector3(-2, 1.65, -8), new THREE.Vector3(0, 0, 1)); expect(pick()).toBeUndefined();
    ray.set(new THREE.Vector3(-2, 6, -5), new THREE.Vector3(0, -1, 0)); expect(pick()).toBeUndefined();
  });
  it('cannot click through foreground furniture or another wall-mounted item', () => {
    const { scene, pick } = setup();
    const blocker = new THREE.Mesh(new THREE.BoxGeometry(1, 2, .4), new THREE.MeshStandardMaterial());
    blocker.position.set(-2, 1.5, -2); scene.add(blocker);
    expect(pick()).toBeUndefined();
    blocker.userData.station = 'vision';
    expect(pick(1, 'vision')).toEqual({ side: 'north', offset: 4, floorLevel: 1, mountHeight: 1.65 });
    blocker.userData = { station: 'journal', wallSide: 'north', floorLevel: 1 }; expect(pick(1, 'vision')).toBeUndefined();
    blocker.visible = false; expect(pick()).toBeDefined();
  });
  it('blocks transparent window glass and frame surfaces rather than placing through them', () => {
    const { wall, pick } = setup();
    const window = new THREE.Group(); window.userData.windowId = 'window';
    const glass = new THREE.Mesh(new THREE.BoxGeometry(1, 1, .02), new THREE.MeshStandardMaterial({ transparent: true, opacity: .09 }));
    glass.position.set(-2, 1.65, -4.8); window.add(glass); wall.add(window);
    expect(pick()).toBeUndefined();
  });
  it('ignores non-rendered shadow-only surfaces in front of a valid wall', () => {
    const { scene, pick } = setup();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ colorWrite: false }));
    mesh.position.set(-2, 1.65, 0); scene.add(mesh);
    expect(pick()).toEqual({ side: 'north', offset: 4, floorLevel: 1, mountHeight: 1.65 });
  });
});
