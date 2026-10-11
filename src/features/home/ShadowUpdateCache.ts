import * as THREE from 'three';

/** Reuse the directional depth map while only the viewing camera moves.
 * The room uses rigid groups; animated skin/morph meshes conservatively refresh every frame.
 */
export function createShadowUpdateCache() {
  let previous: number[] | undefined;
  return {
    needsUpdate(scene: THREE.Scene, camera: THREE.Camera, sun: THREE.DirectionalLight, type: THREE.ShadowMapType) {
      scene.updateMatrixWorld(true); sun.target.updateWorldMatrix(true, false);
      const shadow = sun.shadow;
      const state: number[] = [camera.layers.mask, type, Number(sun.castShadow), shadow.mapSize.x, shadow.mapSize.y, shadow.bias, shadow.normalBias, shadow.radius, ...sun.matrixWorld.elements, ...sun.target.matrixWorld.elements, ...shadow.camera.projectionMatrix.elements];
      let dynamic = false;
      scene.traverseVisible(object => {
        if (!(object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points) || !(object.castShadow || (object.receiveShadow && type === THREE.VSMShadowMap)) || !object.layers.test(camera.layers)) return;
        const geometry = object.geometry;
        const position = geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
        const normal = geometry.getAttribute('normal') as THREE.BufferAttribute | undefined;
        state.push(object.id, geometry.id, position?.version ?? 0, normal?.version ?? 0, geometry.index?.version ?? 0, geometry.drawRange.start, geometry.drawRange.count, Number(object.frustumCulled), ...object.matrixWorld.elements);
        for (const group of geometry.groups) state.push(group.start, group.count, group.materialIndex ?? 0);
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
          const surface = material as THREE.MeshStandardMaterial;
          state.push(material.id, material.version, Number(material.visible), material.side, material.shadowSide ?? -1, material.opacity, material.alphaTest, Number(material.alphaHash), surface.map?.id ?? -1, surface.map?.version ?? -1, surface.alphaMap?.id ?? -1, surface.alphaMap?.version ?? -1, surface.displacementMap?.id ?? -1, surface.displacementMap?.version ?? -1, surface.displacementScale ?? 0, surface.displacementBias ?? 0);
        }
        if (object instanceof THREE.InstancedMesh) state.push(object.count, object.instanceMatrix.version);
        if (object instanceof THREE.SkinnedMesh || (object instanceof THREE.Mesh && object.morphTargetInfluences?.length)) dynamic = true;
      });
      const changed = dynamic || !previous || state.length !== previous.length || state.some((value, index) => value !== previous![index]);
      previous = state;
      return changed;
    },
    invalidate() { previous = undefined; },
  };
}
