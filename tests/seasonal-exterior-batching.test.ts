import { expect, it } from 'vitest';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { createSeasonalExterior, mergeStaticExteriorMeshes } from '../src/features/home/SeasonalExterior';
import { disposeFurnitureModel } from '../src/features/home/FurnitureModels';
import type { RoomRecord } from '../src/storage/db';

function worldVertices(parent: THREE.Group) {
  parent.updateMatrixWorld(true);
  const buckets = new Map<string, THREE.Vector3[]>();
  parent.traverse(object => {
    if (!(object instanceof THREE.Mesh) || Array.isArray(object.material)) return;
    const key = `${object.material.uuid}:${Number(object.castShadow)}:${Number(object.receiveShadow)}`;
    const points = buckets.get(key) ?? [], positions = object.geometry.getAttribute('position'), indices = object.geometry.index;
    for (let i = 0; i < (indices?.count ?? positions.count); i++) points.push(new THREE.Vector3().fromBufferAttribute(positions, indices ? indices.getX(i) : i).applyMatrix4(object.matrixWorld));
    buckets.set(key, points);
  });
  return buckets;
}

it('静态合批保留所有三角形世界位置、材质和投射接收阴影分组', () => {
  const parent = new THREE.Group(); parent.position.set(3.1, -.7, -2.3); parent.rotation.y = .23;
  const oak = new THREE.MeshStandardMaterial({ color: '#b7aa91', roughness: .92 });
  const leaf = new THREE.MeshStandardMaterial({ color: '#71875c', roughness: .92 });
  for (let i = 0; i < 6; i++) {
    const mesh = new THREE.Mesh(i % 2 ? new RoundedBoxGeometry(.6, 1.3, .8, 2, .07) : new THREE.IcosahedronGeometry(.6, 2), i < 4 ? oak : leaf);
    mesh.position.set(i * .47, i * .18, i % 2 * .26); mesh.rotation.set(i * .11, i * -.07, i * .03); mesh.scale.set(1, .8 + i * .04, 1.1);
    mesh.castShadow = i < 3; mesh.receiveShadow = i !== 3; parent.add(mesh);
  }
  const before = worldVertices(parent);
  mergeStaticExteriorMeshes(parent);
  const after = worldVertices(parent);
  expect(parent.children).toHaveLength(3);
  expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
  for (const [key, expected] of before) {
    const actual = after.get(key)!; expect(actual).toHaveLength(expected.length);
    for (let i = 0; i < expected.length; i++) expect(actual[i].distanceTo(expected[i])).toBeLessThan(.00001);
  }
  disposeFurnitureModel(parent);
});

it('四季庭院保留独立树木遮挡、远景切换和完整几何，同时共享同色材质', () => {
  for (const season of ['spring', 'summer', 'autumn', 'winter'] as const) for (const hour of [14, 21]) {
    const room = { width: 12, height: 10, floors: 2, environment: { season, timeMode: 'manual', hour } } as RoomRecord;
    const exterior = createSeasonalExterior(room);
    const trees = exterior.group.children.filter(object => object instanceof THREE.Group && object.position.y === -.35);
    expect(trees).toHaveLength(6);
    const camera = new THREE.PerspectiveCamera(); camera.position.set(15, 15, 20);
    exterior.setView('room', camera);
    expect(trees.some(tree => tree.visible)).toBe(true); expect(trees.some(tree => !tree.visible)).toBe(true);
    const visibility = trees.map(tree => tree.visible);
    const distant = exterior.group.children[0]; expect(distant.visible).toBe(false);
    exterior.setView('first-person', camera); expect(distant.visible).toBe(true); expect(trees.every(tree => tree.visible)).toBe(true);
    exterior.setView('room', camera); expect(trees.map(tree => tree.visible)).toEqual(visibility);
    const leafMaterials = new Map<number, THREE.Material>();
    let meshes = 0;
    exterior.group.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      meshes++;
      const material = object.material as THREE.MeshStandardMaterial;
      if (material.roughness !== .92) return;
      const key = material.color.getHex();
      if (leafMaterials.has(key)) expect(material).toBe(leafMaterials.get(key));
      else leafMaterials.set(key, material);
    });
    expect(meshes).toBeLessThanOrEqual(40); expect(leafMaterials.size).toBe(3);
    expect(exterior.group.children.filter(object => object instanceof THREE.PointLight)).toHaveLength(2);
    disposeFurnitureModel(exterior.group);
  }
});
