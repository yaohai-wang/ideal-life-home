import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getCharacter, type CharacterId } from './character-state';

const C = {
  hair: '#343033', hairDark: '#29272b', hairMid: '#403b3e', hairLight: '#4c4547',
  skin: '#e6c0a8', skinLight: '#f0d0b8', cheek: '#d3a494', eye: '#49474a', white: '#e7ddd3',
  coat: '#a0907d', coatLight: '#b5a591', coatDark: '#817568', lining: '#d1c1aa',
  cream: '#e0d1b8', creamDark: '#c4b59f', shirt: '#454044',
  cloth: '#494347', clothDark: '#373338', clothLight: '#585052',
  shoe: '#393438', sole: '#2c2a2e', metal: '#aa8b5f',
};
type Point = [number, number, number];

/** A small articulated voxel resident, lit and shadowed by the room lights. */
export function createPixelPersonModel() {
  const person = new THREE.Group();
  person.name = 'pixel-resident-3d';
  person.userData.model = 'voxel-3d';
  const body = new THREE.Group();
  person.add(body);
  const legs: THREE.Group[] = [], knees: THREE.Group[] = [], arms: THREE.Group[] = [];
  const coatTails: THREE.Group[] = [], skirtPanels: THREE.Group[] = [];
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  const materialFor = (color: string) => {
    if (!materials.has(color)) materials.set(color, new THREE.MeshStandardMaterial({ color, roughness: .96, metalness: 0, flatShading: true }));
    return materials.get(color)!;
  };
  // A faint contact shadow complements actual scene shadows. The legacy name
  // preserves the ring.visible interface for sitting and lying interactions.
  const ring = new THREE.Group();
  for (const [radius, opacity] of [[.28, .025], [.23, .035], [.17, .04]]) {
    const shadow = new THREE.Mesh(new THREE.CircleGeometry(radius, 24), new THREE.MeshBasicMaterial({ color: '#352f2b', transparent: true, opacity, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = .014 + (.28 - radius) * .004;
    ring.add(shadow);
  }
  person.add(ring);
  let current: CharacterId | undefined;
  const clearBody = () => {
    body.traverse(object => { if (object instanceof THREE.Mesh) object.geometry.dispose(); });
    body.clear(); legs.length = 0; knees.length = 0; arms.length = 0;
    coatTails.length = 0; skirtPanels.length = 0;
  };
  function build(character: CharacterId) {
    clearBody();
    const female = character === 'female';
    const batches = new Map<THREE.Group, Map<string, THREE.BufferGeometry[]>>();
    const box = (parent: THREE.Group, size: Point, position: Point, color: string, rotation: Point = [0, 0, 0]) => {
      const geometry = new THREE.BoxGeometry(...size);
      geometry.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...position), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)), new THREE.Vector3(1, 1, 1)));
      if (!batches.has(parent)) batches.set(parent, new Map());
      const colors = batches.get(parent)!;
      if (!colors.has(color)) colors.set(color, []);
      colors.get(color)!.push(geometry);
    };
    // Boots and knees use real pivot joints.
    for (const x of [-.09, .09]) {
      const leg = new THREE.Group(); leg.name = x < 0 ? 'left-leg' : 'right-leg';
      leg.position.set(x, .52, 0); body.add(leg); legs.push(leg);
      box(leg, [female ? .115 : .17, .24, female ? .145 : .205], [0, -.12, 0], female ? C.clothDark : C.cloth);
      const knee = new THREE.Group(); knee.position.y = -.24; leg.add(knee); knees.push(knee);
      box(knee, [female ? .11 : .165, .21, female ? .14 : .20], [0, -.105, 0], female ? C.clothDark : C.cloth);
      if (!female) {
        box(knee, [.025, .21, .011], [-.053, -.105, .105], C.clothLight);
        box(knee, [.17, .045, .205], [0, -.18, 0], C.clothDark);
      } else {
        box(knee, [.143, .155, .17], [0, -.14, .007], C.shoe);
        for (const y of [-.10, -.137, -.174]) box(knee, [.079, .013, .016], [0, y, .102], C.coatDark);
      }
      box(knee, [.176, .09, .265], [0, -.213, .04], C.shoe);
      box(knee, [.183, .027, .274], [0, -.257, .042], C.sole);
      box(knee, [.15, .025, .07], [0, -.181, .13], C.clothLight);
    }
    // Layered cream shirt, dark neckline, waist and bronze chain.
    box(body, [female ? .28 : .31, .38, .225], [0, .825, .006], C.cream);
    box(body, [.22, .07, .24], [0, 1.045, .005], female ? C.creamDark : C.shirt);
    box(body, [.165, .075, .16], [0, 1.1, .005], C.skin);
    box(body, [.32, .065, .25], [0, .637, .005], C.clothDark);
    box(body, [.07, .052, .022], [.025, .644, .139], C.metal);
    box(body, [.043, .026, .025], [.025, .645, .151], C.clothDark);
    for (const side of [-1, 1]) box(body, [.017, .155, .018], [side * .048, .964, .139], C.metal, [0, 0, side * .43]);
    box(body, [.04, .058, .024], [0, .874, .14], C.metal);
    box(body, [.021, .028, .027], [0, .876, .145], C.coatDark);
    for (let i = 0; i < 5; i++) box(body, [.019, .033, .019], [.145 - i * .009, .61 - i * .025, .145], C.metal, [0, 0, -.32]);
    box(body, [.38, .42, .075], [0, .836, -.13], C.coatDark);
    for (const side of [-1, 1]) {
      box(body, [.087, .405, .24], [side * .174, .837, -.009], C.coat);
      box(body, [.079, .205, .035], [side * .112, .967, .151], C.lining, [0, 0, side * -.2]);
      box(body, [.055, .22, .025], [side * .132, .767, .132], C.coatLight);
      const arm = new THREE.Group(); arm.name = side < 0 ? 'left-arm' : 'right-arm';
      arm.position.set(side * .239, .987, -.007); body.add(arm); arms.push(arm);
      box(arm, [.145, .27, .202], [side * .012, -.13, 0], C.coat);
      box(arm, [.15, .14, .18], [side * .014, -.29, .012], C.coatLight);
      box(arm, [.148, .037, .183], [side * .015, -.36, .012], C.coatDark);
      box(arm, [.095, .103, .133], [side * .014, -.414, .025], C.skin);
      box(arm, [.11, .035, .022], [side * .013, -.278, .106], C.coatDark);
      const tail = new THREE.Group(); tail.name = side < 0 ? 'coat-tail-left' : 'coat-tail-right'; tail.position.set(side * .172, .658, -.015);
      body.add(tail); coatTails.push(tail);
      box(tail, [.105, .2, .24], [side * .008, -.095, -.005], C.coat);
      box(tail, [.125, .235, .253], [side * .019, -.303, -.01], C.coat);
      box(tail, [.02, .395, .12], [-side * .052, -.206, .035], C.lining);
      box(tail, [.03, .24, .022], [side * .031, -.278, .122], C.coatLight);
    }
    const backTail = new THREE.Group(); backTail.name = 'coat-tail-back'; backTail.position.set(0, .658, -.14); body.add(backTail); coatTails.push(backTail);
    box(backTail, [.33, .41, .058], [0, -.205, 0], C.coat);
    box(backTail, [.025, .29, .01], [0, -.246, -.035], C.coatDark);
    box(body, [.325, .04, .028], [0, .729, -.178], C.coatLight);
    if (female) {
      box(body, [.275, .31, .225], [0, .494, .005], C.clothDark);
      for (let i = 0; i < 8; i++) {
        const panel = new THREE.Group(); panel.name = `skirt-panel-${i}`; panel.position.y = .69; panel.rotation.y = i * Math.PI / 4;
        body.add(panel); skirtPanels.push(panel);
        box(panel, [.113, .21, .036], [0, -.105, .128], i % 2 ? C.cloth : C.clothLight);
        box(panel, [.145, .235, .044], [0, -.32, .16], i % 2 ? C.cloth : C.clothDark, [-.10, 0, 0]);
      }
    }
    // The face is only on +Z: orbiting shows cheeks, ears and the back of hair.
    box(body, [.369, .326, .314], [0, 1.307, .018], C.skin);
    box(body, [.31, .078, .30], [0, 1.163, .028], C.skinLight);
    box(body, [.36, .224, .018], [0, 1.299, .182], C.skinLight);
    for (const side of [-1, 1]) {
      box(body, [.061, .104, .085], [side * .203, 1.271, .011], C.skin);
      box(body, [.075, .093, .014], [side * .09, 1.31, .197], C.white);
      box(body, [.043, .071, .012], [side * .079, 1.301, .209], C.eye);
      box(body, [.082, .022, .02], [side * .09, 1.362, .20], C.hairDark);
      box(body, [.045, .032, .017], [side * .152, 1.238, .197], C.cheek);
    }
    box(body, [.034, .012, .016], [0, 1.211, .195], C.cheek);
    // Stepped, grouped hair voxels retain a silhouette instead of a head cube.
    box(body, [.395, .315, .13], [0, 1.36, -.153], C.hairDark);
    box(body, [.426, .105, .347], [0, 1.512, -.012], C.hair);
    box(body, [.338, .084, .284], [-.014, 1.6, -.012], C.hairMid);
    box(body, [.21, .035, .19], [-.025, 1.656, -.01], C.hair);
    box(body, [.05, .058, .07], [-.069, 1.686, -.039], C.hairMid);
    box(body, [.075, .029, .055], [-.045, 1.722, -.042], C.hair);
    for (const side of [-1, 1]) {
      box(body, [.09, .205, .28], [side * .213, 1.416, -.015], C.hair);
      box(body, [.059, .104, .17], [side * .25, 1.405, -.01], C.hairMid);
      box(body, [.054, .085, .115], [side * .256, 1.337, -.031], C.hair);
      box(body, [.061, .108, .092], [side * .19, 1.266, .084], C.hairDark);
      box(body, [.094, .067, .07], [side * .16, 1.521, .183], C.hairMid);
      box(body, [.087, .076, .055], [side * .117, 1.486, .208], C.hair);
      box(body, [.032, .05, .025], [side * .125, 1.531, .222], C.hairLight);
    }
    box(body, [.078, .158, .068], [-.019, 1.437, .218], C.hairDark);
    box(body, [.09, .107, .063], [.055, 1.467, .209], C.hair);
    box(body, [.035, .049, .058], [-.021, 1.342, .218], C.hairDark);
    box(body, [.026, .07, .021], [.045, 1.478, .247], C.hairMid);
    box(body, [.105, .041, .09], [-.075, 1.62, .10], C.hairLight);
    if (female) {
      box(body, [.4, .29, .09], [0, 1.185, -.195], C.hairDark);
      for (const side of [-1, 1]) {
        box(body, [.092, .23, .223], [side * .227, 1.204, -.055], C.hair);
        box(body, [.063, .15, .16], [side * .26, 1.109, -.064], C.hairMid);
        box(body, [.087, .062, .126], [side * .23, 1.018, -.072], C.hair);
        box(body, [.022, .153, .026], [side * .257, 1.185, .058], C.hairLight);
      }
      box(body, [.071, .019, .021], [.16, 1.466, .244], C.metal, [0, 0, .55]);
      box(body, [.053, .017, .021], [.184, 1.45, .235], C.metal, [0, 0, .55]);
    }
    // Merge static parts sharing parent/material, retaining animated joints.
    for (const [parent, colors] of batches) for (const [color, geometries] of colors) {
      const geometry = mergeGeometries(geometries, false)!;
      geometries.forEach(part => part.dispose());
      const mesh = new THREE.Mesh(geometry, materialFor(color));
      mesh.castShadow = true; mesh.receiveShadow = true; parent.add(mesh);
    }
    body.scale.setScalar(.94);
  }
  let lastWalking = false;
  const updateAnimation = (walking: boolean, phase: number) => {
    if (!walking && !lastWalking) return false;
    coatTails.forEach((tail, i) => { tail.rotation.x = walking ? Math.sin(phase + i * 1.7) * .045 : 0; });
    skirtPanels.forEach((panel, i) => { panel.rotation.x = walking ? Math.sin(phase + i * .8) * .022 : 0; });
    person.userData.animation = walking ? 'walk' : 'idle';
    person.userData.animationFrame = walking ? Math.floor(phase / (Math.PI / 2)) % 4 : 0;
    lastWalking = walking;
    return true;
  };
  const updateAppearance = () => {
    const next = getCharacter();
    if (next === current) return false;
    current = next; person.userData.character = next;
    person.userData.animation = 'idle'; person.userData.animationFrame = 0;
    build(next); return true;
  };
  const disposeAppearance = () => {
    clearBody(); materials.forEach(material => material.dispose()); materials.clear();
    ring.traverse(object => { if (object instanceof THREE.Mesh) { object.geometry.dispose(); (object.material as THREE.Material).dispose(); } });
  };
  updateAppearance();
  return { person, body, legs, knees, arms, ring, updateAppearance, updateAnimation, disposeAppearance };
}
