import * as THREE from 'three';
import { createStationModels } from '../src/features/home/StationModels';
import { catalog } from '../src/config/catalog';
import { createFurnitureModel, disposeFurnitureModel } from '../src/features/home/FurnitureModels';

/** Build-time rendering uses one WebGL context for every thumbnail. */
export function renderFurniturePreviews(onlyIds?: string[]) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(256, 192); renderer.setPixelRatio(1); renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight('#fff3dc', '#665842', 2.3));
  const sun = new THREE.DirectionalLight('#fff0ce', 3.1); sun.position.set(-3, 6, 5); sun.castShadow = true;
  sun.shadow.mapSize.set(512, 512); sun.shadow.camera.left = -3; sun.shadow.camera.right = 3; sun.shadow.camera.top = 3; sun.shadow.camera.bottom = -3; sun.shadow.bias = -.002;
  scene.add(sun);
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), new THREE.ShadowMaterial({ opacity: .16 })); plane.rotation.x = -Math.PI / 2; plane.receiveShadow = true; plane.position.y = -.004; scene.add(plane);
  const camera = new THREE.OrthographicCamera(-2, 2, 1.5, -1.5, .01, 40);
  const previews: { id: string; png: string }[] = [];
  const stationModels = createStationModels().models;
  const targets = [...catalog.filter(item => item.width > 0).map(item => ({ id: item.id, build: () => createFurnitureModel(item.id) })), ...[...stationModels].map(([id, model]) => ({ id: `station-${id}`, build: () => model }))];
  for (const item of targets.filter(target => !onlyIds || onlyIds.includes(target.id))) {
    const model = item.build(); scene.add(model);
    const bounds = new THREE.Box3().setFromObject(model), center = bounds.getCenter(new THREE.Vector3());
    camera.position.copy(center).add(item.id.startsWith('station-') ? new THREE.Vector3(1.15, .8, 5.5) : new THREE.Vector3(3.1, 3.3, 5.5)); camera.lookAt(center); camera.updateMatrixWorld();
    const view = new THREE.Box3();
    for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) for (const z of [bounds.min.z, bounds.max.z]) view.expandByPoint(new THREE.Vector3(x, y, z).applyMatrix4(camera.matrixWorldInverse));
    const zoom = Math.max((view.max.x - view.min.x) / (256 / 192), view.max.y - view.min.y) * .64;
    camera.left = -zoom * 256 / 192; camera.right = zoom * 256 / 192; camera.top = zoom; camera.bottom = -zoom; camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    previews.push({ id: item.id, png: renderer.domElement.toDataURL('image/png').split(',')[1] });
    scene.remove(model); disposeFurnitureModel(model);
  }
  plane.geometry.dispose(); (plane.material as THREE.Material).dispose(); renderer.dispose(); renderer.forceContextLoss();
  return previews;
}
