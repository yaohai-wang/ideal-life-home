import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { RoomRecord } from "../../storage/db";
import { FLOOR_HEIGHT, resolveEnvironment } from "../../room/house-layout";
import type { HouseCameraMode } from "./HouseArchitecture";

/** Batch only static siblings. Their parent remains intact for per-tree and horizon visibility. */
export function mergeStaticExteriorMeshes(parent: THREE.Group) {
  const batches = new Map<string, THREE.Mesh[]>();
  for (const object of parent.children) {
    if (!(object instanceof THREE.Mesh) || Array.isArray(object.material)) continue;
    const key = `${object.material.uuid}:${Number(object.castShadow)}:${Number(object.receiveShadow)}`;
    const siblings = batches.get(key) ?? []; siblings.push(object); batches.set(key, siblings);
  }
  for (const siblings of batches.values()) {
    if (siblings.length < 2) continue;
    const geometries = siblings.map(mesh => {
      mesh.updateMatrix();
      const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      return geometry.applyMatrix4(mesh.matrix);
    });
    const geometry = mergeGeometries(geometries, false);
    geometries.forEach(part => part.dispose());
    if (!geometry) continue;
    geometry.computeBoundingBox(); geometry.computeBoundingSphere();
    const first = siblings[0], mesh = new THREE.Mesh(geometry, first.material);
    mesh.name = 'static-exterior-batch'; mesh.castShadow = first.castShadow; mesh.receiveShadow = first.receiveShadow;
    for (const sibling of siblings) { parent.remove(sibling); sibling.geometry.dispose(); }
    parent.add(mesh);
  }
}

/** Shared, softly bevelled garden geometry for the home and courtyard. */
export function createSeasonalExterior(room: RoomRecord) {
  const group = new THREE.Group(), distant = new THREE.Group(); group.add(distant);
  const environment = resolveEnvironment(room), season = environment.season, W = room.width, D = room.height;
  const palettes = {
    spring: { grass: "#98af67", light: "#d7e6a1", leaves: ["#e5a5aa", "#f3c5c5", "#aac37a"], sky: "#b8dbe3", mountain: "#a4bbb0", sun: "#fff0cf", peak: 51 },
    summer: { grass: "#739552", light: "#a9c578", leaves: ["#628643", "#85a44c", "#a5bd62"], sky: "#9dcedd", mountain: "#8baa97", sun: "#fff0c5", peak: 65 },
    autumn: { grass: "#b6a266", light: "#d9bd7a", leaves: ["#b9793b", "#d69b44", "#daba65"], sky: "#bbd2d7", mountain: "#aea788", sun: "#ffe2a8", peak: 43 },
    winter: { grass: "#dbe6e2", light: "#f1f4e9", leaves: ["#dce8e5", "#f2f1e4", "#b9cbc9"], sky: "#b8cdd8", mountain: "#b0bec1", sun: "#fff0d9", peak: 29 },
  };
  const palette = palettes[season], hour = environment.hour;
  const daylight = hour >= 6 && hour <= 18;
  const phase = Math.max(0, Math.min(1, (hour - 6) / 12));
  const elevation = Math.max(.09, Math.sin(phase * Math.PI) * palette.peak * Math.PI / 180);
  const distance = Math.max(18, Math.max(W, D) * 1.7);
  const sunPosition = daylight
    ? new THREE.Vector3(Math.cos(phase * Math.PI) * distance, Math.tan(elevation) * distance, Math.sin(phase * Math.PI) * distance * .9)
    : new THREE.Vector3(-distance * .6, distance * .8, -distance);
  const sky = new THREE.Color(daylight ? palette.sky : "#334b68");
  if (daylight && (hour < 8 || hour > 16)) sky.lerp(new THREE.Color("#e7b48f"), .45);
  const materialCache = new Map<string, THREE.MeshStandardMaterial>();
  const materialFor = (color: string, roughness = 1) => {
    const key = `${color}:${roughness}`;
    let material = materialCache.get(key);
    if (!material) { material = new THREE.MeshStandardMaterial({ color, roughness }); materialCache.set(key, material); }
    return material;
  };
  const cube = (parent: THREE.Group, dimensions: number[], position: number[], color: string, shadow = true) => {
    const material = materialFor(color);
    const mesh = new THREE.Mesh(new RoundedBoxGeometry(...dimensions as [number, number, number], 2, Math.min(.12, Math.min(...dimensions) * .16)), material);
    mesh.position.set(...position as [number, number, number]); mesh.castShadow = shadow; mesh.receiveShadow = true; parent.add(mesh); return mesh;
  };
  const gardenPad = new THREE.Group(); group.add(gardenPad);
  cube(gardenPad, [W + 8, .18, D + 8], [0, -.46, 0], palette.grass, false);
  cube(gardenPad, [W + .5, .16, D + .5], [0, -.33, 0], season === "winter" ? "#bec8c2" : "#b9a783", false);
  // An irregular pixel edge makes the garden feel like part of the same diorama.
  for (let x = -W / 2 - 4; x < W / 2 + 4; x += 1) for (const sign of [-1, 1]) {
    if (Math.floor(x * 2) % 3 === 0) cube(gardenPad, [1, .1, .6], [x + .5, -.52, sign * (D / 2 + 4.25)], palette.grass, false);
  }
  let seed = 62431;
  const random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  for (let i = 0; i < 95; i++) {
    const x = (random() - .5) * (W + 7.4), z = (random() - .5) * (D + 7.4);
    if (Math.abs(x) < W / 2 + .6 && Math.abs(z) < D / 2 + .6) continue;
    cube(gardenPad, [.16 + random() * .3, .025, .16 + random() * .3], [x, -.35, z], i % 3 ? palette.light : palette.leaves[i % 3], false);
    if (season === "spring" && i % 4 === 0) { cube(gardenPad, [.035, .21, .035], [x, -.24, z], "#6b894e", false); cube(gardenPad, [.14, .07, .14], [x, -.1, z], "#eed1c2", false); }
  }
  const trees: THREE.Group[] = [];
  const tree = (x: number, z: number, scale: number) => {
    const object = new THREE.Group(); object.position.set(x, -.35, z); object.scale.setScalar(scale); group.add(object); trees.push(object);
    cube(object, [.32, 3.25, .32], [0, 1.625, 0], "#826442");
    for (const sign of [-1, 1]) { cube(object, [.75, .2, .2], [sign * .32, 2.4, 0], "#826442"); cube(object, [.16, .7, .16], [sign * .62, 2.72, 0], "#826442"); }
    for (const [index, pos] of [[0, [0, 3.5, 0]], [1, [-.7, 3.03, .12]], [2, [.7, 3.2, -.12]], [3, [.08, 2.9, -.7]], [4, [.1, 3.18, .67]], [5, [0, 4.1, 0]]] as [number, number[]][]) {
      const size = index === 5 ? .88 : 1.35;
      const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(size * .65, 2), materialFor(palette.leaves[index % 3], .92));
      crown.position.set(...pos as [number, number, number]); crown.scale.y = index === 5 ? .62 : .9; crown.castShadow = true; crown.receiveShadow = true; object.add(crown);
      if (season === "winter") cube(object, [size + .04, .12, size + .04], [pos[0], pos[1] + (index === 5 ? .3 : .54), pos[2]], "#f5f5eb");
    }
  };
  for (const fraction of [-.35, .22]) tree(W * fraction, -D / 2 - 3, 1.15 + random() * .25);
  tree(-W / 2 - 2.7, D * .12, 1.25); tree(W / 2 + 2.9, -D * .24, 1.35);
  tree(-W / 2 - 2.5, D / 2 + 2.5, .85); tree(W / 2 + 2.8, D / 2 + 2.4, .9);
  // The horizon is only needed at eye level; it never clutters the planning view.
  cube(distant, [160, .08, 160], [0, -.58, 0], palette.grass, false);
  const hillColors = [0, .18, .32].map((amount) => `#${new THREE.Color(palette.mountain).lerp(new THREE.Color(palette.sky), amount).getHexString()}`);
  for (let i = 0; i < 12; i++) {
    const angle = i * Math.PI * 2 / 12, radius = 44 + random() * 8;
    const h = 2.4 + random() * 1.8, x = Math.cos(angle) * radius, z = Math.sin(angle) * radius;
    // Wide, stepped silhouettes keep sky visible through windows at eye level.
    let base = -.6;
    for (const [tier, dimensions] of [[0, [16, h * .45, 12]], [1, [11, h * .32, 9]], [2, [6, h * .23, 5]]] as [number, number[]][]) {
      cube(distant, dimensions, [x, base + dimensions[1] / 2, z], hillColors[tier], false);
      base += dimensions[1];
    }
  }
  if (daylight) {
    for (let i = 0; i < 9; i++) {
      const x = (random() - .5) * 85, z = (random() - .5) * 85, y = 13 + random() * 4;
      cube(distant, [5, .7, 2], [x, y, z], "#edf0de", false);
      cube(distant, [2.6, .8, 2], [x - .2, y + .55, z], "#f8f5e8", false);
    }
  } else {
    const starMaterial = new THREE.MeshBasicMaterial({ color: "#ffeabc" });
    for (let i = 0; i < 35; i++) {
      const star = new THREE.Mesh(new THREE.BoxGeometry(.15, .15, .15), starMaterial);
      star.position.set((random() - .5) * 100, 18 + random() * 17, (random() - .5) * 100); distant.add(star);
    }
  }
  mergeStaticExteriorMeshes(gardenPad); mergeStaticExteriorMeshes(distant);
  trees.forEach(mergeStaticExteriorMeshes);
  for (let floor = 1; floor <= (room.floors ?? 1); floor++) {
    const lamp = new THREE.PointLight("#ffd994", daylight ? 1.4 : 22, Math.max(W, D) * 1.5, 2);
    lamp.position.set(0, (floor - 1) * FLOOR_HEIGHT + 2.7, 0); group.add(lamp);
  }
  return { group, season, hour, sky, sunPosition, sunColor: daylight ? (hour < 8 || hour > 16 ? "#ffc58c" : palette.sun) : "#bad7e7", sunIntensity: daylight ? 2.6 : .65, ambientIntensity: daylight ? 1.35 : 1.25,
    setView(mode: HouseCameraMode, camera: THREE.Camera) {
      distant.visible = mode === "first-person";
      for (const object of trees) object.visible = mode === "first-person" || object.position.x * camera.position.x + object.position.z * camera.position.z < 0;
    },
  };
}
