import 'fake-indexeddb/auto';
import * as THREE from 'three';
import JSZip from 'jszip';
import { afterEach, describe, expect, it } from 'vitest';
import { capturePhotoCamera, updateRoomModelVisibility } from '../src/features/home/RoomWorld';
import { ensureInitialized, LifeDB } from '../src/storage/db';
import { captureRoomPhoto, saveRoomPhoto } from '../src/domain/photos';
import { exportBackup, restoreBackup, validateBackupData, type BackupPreview } from '../src/domain/backup';

const databases: LifeDB[] = [];
afterEach(async () => { await Promise.all(databases.splice(0).map(database => database.delete())); });
const png = () => new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), new Uint8Array(300)], { type: 'image/png' });
async function databaseWithPhoto() {
  const database = new LifeDB(`photo-camera-${crypto.randomUUID()}`);
  databases.push(database);
  await ensureInitialized(database);
  const meta = (await database.meta.get('singleton'))!;
  const camera = new THREE.PerspectiveCamera(70, 16 / 9);
  camera.position.set(2, 1.55, 3);
  camera.rotation.set(.1, .6, 0, 'YXZ');
  const metadata = capturePhotoCamera(camera, new THREE.Vector3(), 'first-person');
  const draft = await captureRoomPhoto({ chapterId: meta.currentChapterId, expectedRevision: 0, capture: async () => png(), camera: metadata, floorLevel: 1 }, database);
  camera.position.set(99, 99, 99); camera.rotation.set(0, 0, 0); camera.fov = 95;
  const { photo } = await saveRoomPhoto({ draft, name: '相机测试照片' }, database);
  return { database, photo, metadata };
}
async function preview(database: LifeDB): Promise<BackupPreview> {
  const result = await exportBackup(database);
  const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
  const data = JSON.parse(await zip.file('data.json')!.async('string'));
  const imageBlobs = new Map<string, Blob>();
  for (const image of result.manifest.images) imageBlobs.set(image.id, new Blob([await zip.file(image.path)!.async('arraybuffer')], { type: image.mimeType }));
  return { data, manifest: result.manifest, imageBlobs };
}

describe('frozen photo camera geometry', () => {
  it('reads metadata after the layout transaction and freezes it immediately before the shutter', async () => {
    const database = new LifeDB(`photo-shutter-${crypto.randomUUID()}`);
    databases.push(database); await ensureInitialized(database);
    const meta = (await database.meta.get('singleton'))!;
    let layoutRead = false, metadataRead = false;
    const current = { floorLevel: 1, camera: { position: [1, 2, 3], target: [0, 0, 0], fov: 35 }, resolvedEnvironment: { season: 'spring', hour: 8 } };
    database.rooms.hook('reading', room => { layoutRead = true; current.camera.fov = 70; return room; });
    const draft = await captureRoomPhoto({
      chapterId: meta.currentChapterId, expectedRevision: 0, floorLevel: 3, camera: { position: [9, 9, 9], target: [0, 0, 0], fov: 20 },
      getCaptureMetadata: () => { expect(layoutRead).toBe(true); metadataRead = true; return current; },
      capture: async () => { expect(metadataRead).toBe(true); current.camera.position[0] = 99; current.camera.fov = 95; current.resolvedEnvironment.hour = 22; return png(); },
    }, database);
    expect(draft).toMatchObject({ floorLevel: 1, camera: { position: [1, 2, 3], fov: 70 }, resolvedEnvironment: { season: 'spring', hour: 8 } });
  });

  it('removes upper-floor furniture from a room photo after preview cancellation reveals every model', () => {
    const furniture = new THREE.Group(), stations = new THREE.Group();
    const lower = new THREE.Object3D(), upper = new THREE.Object3D(), hiddenPlaque = new THREE.Object3D(), upperPlaque = new THREE.Object3D();
    lower.userData = { floorLevel: 1 }; upper.userData = { floorLevel: 2 };
    hiddenPlaque.userData = { floorLevel: 1, wallSide: 'south' }; upperPlaque.userData = { floorLevel: 2, wallSide: 'north' };
    furniture.add(lower, upper); stations.add(hiddenPlaque, upperPlaque);
    const cutawayWall = new THREE.Object3D(), upperWall = new THREE.Object3D(); cutawayWall.visible = false;
    const walls = new Map([['1:south', cutawayWall], ['2:north', upperWall]]);
    for (const model of furniture.children) model.visible = true;
    updateRoomModelVisibility(furniture, stations, walls, { mode: 'room', floor: 1, transitionFloor: null });
    expect(lower.visible).toBe(true); expect(upper.visible).toBe(false);
    expect(hiddenPlaque.visible).toBe(false); expect(upperPlaque.visible).toBe(false);
    updateRoomModelVisibility(furniture, stations, walls, { mode: 'room', floor: 2, transitionFloor: null });
    expect(lower.visible && upper.visible && upperPlaque.visible).toBe(true);
    updateRoomModelVisibility(furniture, stations, walls, { mode: 'house', floor: 1, transitionFloor: null });
    expect(lower.visible && upper.visible && upperPlaque.visible).toBe(true);
    expect(hiddenPlaque.visible).toBe(false);
  });

  it('uses world orientation for first-person target even when the orbit target is stale', () => {
    const parent = new THREE.Group();
    parent.position.set(7, 0, 0); parent.rotation.y = Math.PI / 2;
    const camera = new THREE.PerspectiveCamera(70, 1.5);
    camera.position.set(0, 1.55, 0); parent.add(camera);
    const metadata = capturePhotoCamera(camera, new THREE.Vector3(50, 50, 50), 'first-person');
    expect(metadata.position).toEqual([7, 1.55, 0]);
    expect(metadata.target[0]).toBeCloseTo(6);
    expect(metadata.target[1]).toBeCloseTo(1.55);
    expect(metadata.target[2]).toBeCloseTo(0);
    expect(metadata.fov).toBe(70); expect(metadata.aspect).toBe(1.5);
    expect(metadata.quaternion).toEqual(camera.getWorldQuaternion(new THREE.Quaternion()).toArray());
  });

  it('freezes orbit target and projection values without retaining mutable scene vectors', () => {
    const camera = new THREE.PerspectiveCamera(35, 2);
    camera.position.set(10, 12, 8);
    const target = new THREE.Vector3(0, 4.2, 0);
    camera.lookAt(target);
    const metadata = capturePhotoCamera(camera, target, 'house');
    const frozen = structuredClone(metadata);
    target.set(4, 5, 6); camera.position.set(0, 0, 0); camera.rotation.set(0, 0, 0); camera.fov = 70; camera.aspect = 1;
    expect(metadata).toEqual(frozen);
    expect(metadata.target).toEqual([0, 4.2, 0]);
  });

  it('retains the shutter camera after moving the scene and through backup restore', async () => {
    const { database, photo, metadata } = await databaseWithPhoto();
    expect((await database.roomPhotos.get(photo.id))?.camera).toEqual(metadata);
    expect(metadata.fov).toBe(70);
    const backup = await preview(database);
    expect(() => validateBackupData(backup.data, backup.manifest.images)).not.toThrow();
    await restoreBackup(backup, (await database.meta.get('singleton'))!.revision, database);
    const restored = (await database.roomPhotos.toArray())[0];
    expect(restored.id).not.toBe(photo.id);
    expect(restored.camera).toEqual(metadata);
  });

  it('accepts legacy camera records while rejecting malformed optional projection data', async () => {
    const { database } = await databaseWithPhoto();
    const backup = await preview(database);
    const photo = backup.data.roomPhotos![0];
    const camera = { position: [10, 12, 8], target: [0, 0, 0] };
    photo.camera = camera;
    expect(() => validateBackupData(backup.data, backup.manifest.images)).not.toThrow();
    for (const invalid of [{ fov: 180 }, { fov: NaN }, { aspect: 0 }, { quaternion: [0, 0, 0, 0] }, { quaternion: [0, 0, 1] }]) {
      photo.camera = { ...camera, ...invalid };
      expect(() => validateBackupData(backup.data, backup.manifest.images)).toThrow('照片相机参数无效');
    }
    photo.camera = undefined;
    expect(() => validateBackupData(backup.data, backup.manifest.images)).not.toThrow();
  });
});
