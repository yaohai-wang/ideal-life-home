import * as THREE from 'three';
import type { RoomRecord, StationId } from '../../storage/db';
import { FLOOR_HEIGHT, type StationWallSide } from '../../room/house-layout';

export interface WallStationSurface { side: StationWallSide; offset: number; floorLevel: number; mountHeight: number }
const inward: Record<StationWallSide, THREE.Vector3> = {
  north: new THREE.Vector3(0, 0, 1), east: new THREE.Vector3(-1, 0, 0),
  south: new THREE.Vector3(0, 0, -1), west: new THREE.Vector3(1, 0, 0),
};

/** Use the nearest visible physical surface, so furniture/windows cannot be clicked through. */
export function pickWallStationSurface(ray: THREE.Raycaster, roots: THREE.Object3D[], room: Pick<RoomRecord, 'width' | 'height'>, floorLevel: number, ignoredStation?: StationId): WallStationSurface | undefined {
  const meshes: THREE.Mesh[] = [];
  for (const root of roots) root.traverseVisible(object => {
    if (!(object instanceof THREE.Mesh)) return;
    let parent: THREE.Object3D | null = object;
    while (parent) {
      if (parent.userData.shadowOnly || (ignoredStation && parent.userData.station === ignoredStation)) return;
      parent = parent.parent;
    }
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    if (materials.some(material => material.visible && material.colorWrite && material.opacity > 0)) meshes.push(object);
  });
  const hit = ray.intersectObjects(meshes, false)[0];
  if (!hit?.face) return;
  let wall: THREE.Object3D | null = hit.object;
  while (wall) {
    if (wall.userData.windowId || wall.userData.station) return;
    if (wall.userData.wallSide) break;
    wall = wall.parent;
  }
  if (!wall || wall.userData.floorLevel !== floorLevel || !(wall.userData.wallSide in inward)) return;
  const side = wall.userData.wallSide as StationWallSide;
  const normal = hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld));
  // Tops, frame edges and exterior back faces are not interior mounting surfaces.
  if (normal.dot(inward[side]) < .9) return;
  return { side, offset: side === 'north' || side === 'south' ? hit.point.x + room.width / 2 : hit.point.z + room.height / 2, floorLevel, mountHeight: hit.point.y - (floorLevel - 1) * FLOOR_HEIGHT };
}
