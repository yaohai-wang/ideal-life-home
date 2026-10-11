import * as THREE from 'three';
import type { RoomRecord, WindowPlacement } from '../../storage/db';
import { getWindows } from '../../room/house-layout';

export type WindowSceneSelection = { windowId?: string; side: WindowPlacement['side']; offset: number; floorLevel: number };

/** Only the visible exterior wall on the active floor can be edited; shadow-only copies are ignored. */
export function pickWindowSurface(ray: THREE.Raycaster, architecture: THREE.Group, room: RoomRecord, floorLevel: number): WindowSceneSelection | undefined {
  const surfaces: THREE.Object3D[] = [];
  architecture.traverseVisible(object => {
    if (!(object instanceof THREE.Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    if (!materials.some(material => material.visible && material.colorWrite && material.opacity > 0)) return;
    let parent: THREE.Object3D | null = object;
    while (parent && !parent.userData.wallSide) parent = parent.parent;
    if (parent?.userData.floorLevel === floorLevel) surfaces.push(object);
  });
  const hit = ray.intersectObjects(surfaces, false)[0];
  if (!hit) return;
  let target: THREE.Object3D | null = hit.object, windowId: string | undefined;
  while (target && !target.userData.wallSide) { windowId ??= target.userData.windowId; target = target.parent; }
  if (!target) return;
  const side = target.userData.wallSide as WindowPlacement['side'];
  const existing = getWindows(room).find(window => window.id === windowId);
  const horizontal = side === 'north' || side === 'south';
  const length = horizontal ? room.width : room.height;
  const along = horizontal ? hit.point.x + room.width / 2 : hit.point.z + room.height / 2;
  return { windowId, side, offset: existing?.offset ?? Math.round(Math.max(.9, Math.min(length - .9, along)) * 10) / 10, floorLevel };
}
