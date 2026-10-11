import * as THREE from 'three';

export const SPACE_PALETTE = { oak: '#b19a77', edge: '#73604c', honey: '#d0b78f', cream: '#eee7d8', metal: '#434c4c', brass: '#c2a05c', leaf: '#55783a' };
export type SpaceFinish = 'cloth' | 'wood' | 'metal' | 'glass' | 'glow';
/** Material response is shared across furniture, functional stations and courtyard props. */
export function spaceMaterial(color: string, finish: SpaceFinish = 'wood', extra: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: finish === 'metal' ? .31 : finish === 'glass' ? .12 : finish === 'cloth' ? .96 : .73,
    metalness: finish === 'metal' ? .55 : 0, transparent: finish === 'glass', opacity: finish === 'glass' ? .23 : 1,
    side: finish === 'glass' ? THREE.DoubleSide : THREE.FrontSide, emissive: finish === 'glow' ? color : '#000000', emissiveIntensity: finish === 'glow' ? .45 : 0, ...extra });
}
