import * as THREE from 'three';
import type { ItemRecord, RoomRecord } from '../../storage/db';
import { catalogById } from '../../config/catalog';
import { regionAt } from '../../room/room-regions';
import { FLOOR_HEIGHT, staircase } from '../../room/house-layout';
import type { HouseArchitecture } from './HouseArchitecture';

export function applyRegionMaterials(architecture: HouseArchitecture, room: RoomRecord, items: ItemRecord[]) {
  const previous = architecture.group.getObjectByName('region-surfaces');
  if (previous) { previous.traverse(object => { if (object instanceof THREE.Mesh) { object.geometry.dispose(); (object.material as THREE.Material).dispose(); } }); previous.removeFromParent(); }
  if (!room.regions?.length) return;
  const group = new THREE.Group(); group.name = 'region-surfaces'; architecture.group.add(group);
  const colorFor = (region: NonNullable<RoomRecord['regions']>[number] | undefined, kind: 'wall' | 'floor') => {
    const itemId = kind === 'wall' ? region?.wallItemId : region?.floorItemId;
    const catalogId = items.find(item => item.id === itemId)?.catalogId ?? (kind === 'wall' ? region?.wallCatalogId : region?.floorCatalogId);
    return catalogById.get(catalogId ?? '')?.color ?? (kind === 'wall' ? '#ebe7dc' : '#cbb899');
  };
  const stair = staircase(room), sideways = stair.rotation % 180 === 90;
  const hole = { x: stair.x - (sideways ? stair.run : stair.width) / 2, y: stair.y - (sideways ? stair.width : stair.run) / 2, width: sideways ? stair.run : stair.width, depth: sideways ? stair.width : stair.run };
  for (const region of room.regions) {
    const position: number[] = [], uv: number[] = [];
    const add = (x: number, z: number, width: number, depth: number) => {
      if (width <= 0 || depth <= 0) return;
      const y = (region.floorLevel - 1) * FLOOR_HEIGHT + .004;
      for (const [dx, dz] of [[0, 0], [0, depth], [width, depth], [0, 0], [width, depth], [width, 0]]) { position.push(x + dx - room.width / 2, y, z + dz - room.height / 2); uv.push((x + dx) / 4, (z + dz) / 4); }
    };
    for (const cell of region.cells) {
      const [ix, iy] = cell.split(',').map(Number), x = ix / 2, y = iy / 2;
      if (region.floorLevel === 1 || x + .5 <= hole.x || x >= hole.x + hole.width || y + .5 <= hole.y || y >= hole.y + hole.depth) add(x, y, .5, .5);
      else {
        const left = Math.max(x, hole.x), right = Math.min(x + .5, hole.x + hole.width), top = Math.max(y, hole.y), bottom = Math.min(y + .5, hole.y + hole.depth);
        add(x, y, left - x, .5); add(right, y, x + .5 - right, .5); add(left, y, right - left, top - y); add(left, bottom, right - left, y + .5 - bottom);
      }
    }
    const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3)); geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geometry.computeVertexNormals();
    const map = (architecture.floors[0]?.material as THREE.MeshStandardMaterial)?.map;
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: colorFor(region, 'floor'), map, roughness: .82 }));
    mesh.receiveShadow = true; mesh.userData.regionId = region.id; mesh.userData.floorLevel = region.floorLevel; group.add(mesh);
  }
  architecture.group.updateMatrixWorld(true);
  for (const wall of architecture.walls) {
    if (wall.geometry.index) { const nonIndexed = wall.geometry.toNonIndexed(); wall.geometry.dispose(); wall.geometry = nonIndexed; }
    const positions = wall.geometry.getAttribute('position'), normals = wall.geometry.getAttribute('normal');
    const colors = new Float32Array(positions.count * 3), normalMatrix = new THREE.Matrix3().getNormalMatrix(wall.matrixWorld);
    for (let base = 0; base < positions.count; base += 3) {
      const center = new THREE.Vector3(); for (let i = base; i < base + 3; i++) center.add(new THREE.Vector3().fromBufferAttribute(positions, i)); center.divideScalar(3).applyMatrix4(wall.matrixWorld);
      const normal = new THREE.Vector3().fromBufferAttribute(normals, base).applyMatrix3(normalMatrix).normalize(); center.addScaledVector(normal, .15);
      const floor = Math.max(1, Math.min(room.floors ?? 1, Math.floor(center.y / FLOOR_HEIGHT) + 1));
      const region = regionAt(room.regions, floor, center.x + room.width / 2, center.z + room.height / 2);
      const color = new THREE.Color(colorFor(region, 'wall'));
      for (let i = base; i < base + 3; i++) colors.set([color.r, color.g, color.b], i * 3);
    }
    wall.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const material = wall.material as THREE.MeshStandardMaterial; material.color.set('#ffffff'); material.vertexColors = true; material.needsUpdate = true;
  }
}
