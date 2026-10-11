import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getCharacter, type CharacterId } from './character-state';

const C = {
  hair: '#38323a', hairDark: '#2c2931', hairMid: '#47404a', hairLight: '#59505b',
  skin: '#e7bfa7', skinLight: '#f1ceb5', cheek: '#d6a18f', eye: '#4b454c', white: '#ece3d8',
  coat: '#9e8b76', coatLight: '#b39e85', coatDark: '#7d6c5d', lining: '#d8c4a7',
  cream: '#e4d3b5', creamDark: '#c5b091', shirt: '#494148',
  cloth: '#49424c', clothDark: '#39333e', clothLight: '#5b525e',
  shoe: '#3f3540', sole: '#302c34', metal: '#b28d54',
};
type Point = [number, number, number];
type Posture = 'standing' | 'sit' | 'lie';

/** Rounded, fully volumetric residents with pixel accents and articulated limbs. */
export function createPixelPersonModel() {
  const person = new THREE.Group(); person.name = 'rounded-pixel-resident-3d';
  person.userData.model = 'rounded-chibi-3d';
  const body = new THREE.Group(); person.add(body);
  const legs: THREE.Group[] = [], knees: THREE.Group[] = [], arms: THREE.Group[] = [];
  const coatTails: THREE.Group[] = [], skirtPanels: THREE.Group[] = [];
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  const materialFor = (color: string) => {
    if (!materials.has(color)) materials.set(color, new THREE.MeshStandardMaterial({ color, roughness: .9, metalness: 0, flatShading: false }));
    return materials.get(color)!;
  };
  const ring = new THREE.Group();
  for (const [radius, opacity] of [[.28, .02], [.23, .028], [.17, .032]]) {
    const shadow = new THREE.Mesh(new THREE.CircleGeometry(radius, 24), new THREE.MeshBasicMaterial({ color: '#352f2b', transparent: true, opacity, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2; shadow.position.y = .012 + (.28 - radius) * .004; ring.add(shadow);
  }
  person.add(ring);
  let current: CharacterId | undefined, posture: Posture = 'standing', appliedPosture: Posture | undefined;
  let lastWalking = false, offsetsDirty = true;
  let offsets = { hipHeight: .53, lyingLift: .29 };
  const clearBody = () => {
    body.traverse(object => { if (object instanceof THREE.Mesh) object.geometry.dispose(); });
    body.clear(); legs.length = 0; knees.length = 0; arms.length = 0; coatTails.length = 0; skirtPanels.length = 0;
  };
  function build(character: CharacterId) {
    clearBody(); const female = character === 'female';
    const batches = new Map<THREE.Group, Map<string, THREE.BufferGeometry[]>>();
    const add = (parent: THREE.Group, geometry: THREE.BufferGeometry, position: Point, color: string, rotation: Point = [0, 0, 0], scale: Point = [1, 1, 1]) => {
      if (geometry.index) { const expanded = geometry.toNonIndexed(); geometry.dispose(); geometry = expanded; }
      geometry.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...position), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)), new THREE.Vector3(...scale)));
      if (!batches.has(parent)) batches.set(parent, new Map());
      const colors = batches.get(parent)!; if (!colors.has(color)) colors.set(color, []); colors.get(color)!.push(geometry);
    };
    const round = (parent: THREE.Group, size: Point, position: Point, color: string, radius = .025, rotation: Point = [0, 0, 0]) => add(parent, new RoundedBoxGeometry(...size, 3, Math.min(radius, ...size.map(v => v / 2))), position, color, rotation);
    const oval = (parent: THREE.Group, radii: Point, position: Point, color: string, rotation: Point = [0, 0, 0], detail = 16) => add(parent, new THREE.SphereGeometry(1, detail, Math.max(8, detail / 2)), position, color, rotation, radii);
    const taper = (parent: THREE.Group, top: number, bottom: number, height: number, position: Point, color: string, rotation: Point = [0, 0, 0], scale: Point = [1, 1, 1], sides = 12) => add(parent, new THREE.CylinderGeometry(top, bottom, height, sides), position, color, rotation, scale);
    const arc = (parent: THREE.Group, profile: [number, number][], start: number, length: number, color: string, depth = .82) => add(parent, new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), Math.max(8, Math.ceil(length * 5)), start, length), [0, 0, 0], color, [0, 0, 0], [1, 1, depth]);
    const seam = (parent: THREE.Group, points: Point[], color: string, radius = .008) => add(parent, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(point => new THREE.Vector3(...point))), 8, radius, 5, false), [0, 0, 0], color);

    for (const x of [-.087, .087]) {
      const leg = new THREE.Group(); leg.name = x < 0 ? 'left-leg' : 'right-leg'; leg.position.set(x, .53, 0); body.add(leg); legs.push(leg);
      round(leg, [female ? .115 : .169, .258, female ? .145 : .187], [0, -.12, 0], female ? C.clothDark : C.cloth, .054);
      const knee = new THREE.Group(); knee.position.y = -.245; leg.add(knee); knees.push(knee);
      taper(knee, female ? .06 : .083, female ? .054 : .075, .208, [0, -.101, 0], female ? C.clothDark : C.cloth, [0, 0, 0], [1, 1, 1.08]);
      if (female) {
        round(knee, [.151, .163, .174], [0, -.145, .008], C.shoe, .039);
        for (const y of [-.096, -.13, -.164]) round(knee, [.075, .012, .017], [0, y, .097], C.creamDark, .004);
      } else {
        round(knee, [.163, .04, .185], [0, -.179, .002], C.clothDark, .013);
        round(knee, [.024, .15, .012], [-.043, -.088, .092], C.clothLight, .005);
      }
      round(knee, [.181, .102, .278], [0, -.215, .043], C.shoe, .043);
      round(knee, [.187, .027, .285], [0, -.26, .046], C.sole, .012);
      round(knee, [.132, .019, .072], [0, -.171, .134], C.clothLight, .008);
    }

    oval(body, [female ? .164 : .175, .219, .151], [0, .822, .012], C.cream);
    round(body, [.323, .073, .277], [0, .646, .006], C.clothDark, .025);
    round(body, [.066, .048, .022], [.018, .648, .15], C.metal, .007);
    round(body, [.039, .026, .016], [.018, .648, .164], C.clothDark, .003);
    taper(body, .096, .11, .07, [0, 1.052, .008], female ? C.creamDark : C.shirt, [0, 0, 0], [1, 1, .88]);
    oval(body, [.086, .085, .082], [0, 1.101, .016], C.skin);
    arc(body, [[.184, .658], [.194, .82], [.223, .982], [.151, 1.044], [.122, 1.044], [.193, .976], [.164, .82], [.154, .658], [.184, .658]], .49, Math.PI * 2 - .98, C.coat);
    for (const side of [-1, 1]) {
      round(body, [.081, .192, .05], [side * .106, .962, .151], C.lining, .018, [-.12, side * -.17, side * -.32]);
      round(body, [.078, .085, .054], [side * .142, 1.012, .109], C.coatLight, .024, [0, side * .3, side * -.32]);
      round(body, [.012, .155, .014], [side * .047, .956, .163], C.metal, .004, [0, 0, side * .43]);
      const arm = new THREE.Group(); arm.name = side < 0 ? 'left-arm' : 'right-arm'; arm.position.set(side * .221, .996, -.006); body.add(arm); arms.push(arm);
      oval(arm, [.096, .092, .104], [side * .01, -.035, 0], C.coat);
      taper(arm, .09, .075, .287, [side * .012, -.176, .003], C.coat, [0, 0, side * .075], [1, 1, 1.05]);
      oval(arm, [.078, .082, .083], [side * .021, -.303, .012], C.coatLight);
      round(arm, [.148, .038, .165], [side * .023, -.373, .013], C.coatDark, .016);
      oval(arm, [.051, .066, .059], [side * .023, -.422, .021], C.skinLight);
      round(arm, [.075, .016, .013], [side * .026, -.285, .096], C.coatDark, .005);
    }
    round(body, [.037, .053, .025], [0, .867, .178], C.metal, .008);
    round(body, [.016, .024, .014], [0, .867, .195], C.coatDark, .004);
    seam(body, [[.132, .636, .143], [.151, .544, .15], [.13, .51, .156], [.101, .531, .16]], C.metal, .007);
    const sections: [string, number, number][] = [['coat-tail-right', .49, 1.39], ['coat-tail-back', 1.88, 2.52], ['coat-tail-left', 4.4, 1.39]];
    for (const [name, start, length] of sections) {
      const tail = new THREE.Group(); tail.name = name; tail.position.y = .66; body.add(tail); coatTails.push(tail);
      arc(tail, [[.247, -.425], [.214, -.22], [.184, 0], [.155, 0], [.185, -.22], [.218, -.425], [.247, -.425]], start, length, C.coat);
      if (name !== 'coat-tail-back') {
        const angle = name === 'coat-tail-right' ? .49 : 5.79;
        seam(tail, [[.18 * Math.sin(angle), -.006, .18 * Math.cos(angle) * .82], [.214 * Math.sin(angle), -.22, .214 * Math.cos(angle) * .82], [.245 * Math.sin(angle), -.415, .245 * Math.cos(angle) * .82]], C.lining, .013);
      }
    }
    seam(body, [[-.13, .731, -.128], [0, .719, -.166], [.13, .731, -.128]], C.coatLight, .015);
    if (female) {
      for (let i = 0; i < 8; i++) {
        const panel = new THREE.Group(); panel.name = `skirt-panel-${i}`; panel.position.y = .676; panel.userData.angle = i * Math.PI / 4 + Math.PI / 8;
        body.add(panel); skirtPanels.push(panel);
        arc(panel, [[.208, -.43], [.181, -.235], [.142, 0], [.119, 0], [.157, -.235], [.183, -.43], [.208, -.43]], i * Math.PI / 4, Math.PI / 4, i % 2 ? C.cloth : C.clothLight, .79);
        const a = i * Math.PI / 4;
        seam(panel, [[.145 * Math.sin(a), -.02, .145 * Math.cos(a) * .79], [.18 * Math.sin(a), -.225, .18 * Math.cos(a) * .79], [.207 * Math.sin(a), -.415, .207 * Math.cos(a) * .79]], C.clothDark, .005);
      }
    }

    // The face is one continuous volume; pixel details follow its curved surface.
    oval(body, [.247, .226, .22], [0, 1.322, .027], C.skinLight, [0, 0, 0], 24);
    const facePatch = (size: [number, number], center: [number, number], color: string, offset = .002, elliptical = false) => {
      const geometry = elliptical ? new THREE.RingGeometry(0, 1, 24, 5) : new THREE.PlaneGeometry(...size, 8, 8);
      const positions = geometry.getAttribute('position');
      for (let i = 0; i < positions.count; i++) {
        const x = center[0] + positions.getX(i) * (elliptical ? size[0] / 2 : 1);
        const y = center[1] + positions.getY(i) * (elliptical ? size[1] / 2 : 1);
        const z = .027 + .22 * Math.sqrt(Math.max(0, 1 - (x / .247) ** 2 - ((y - 1.322) / .226) ** 2));
        positions.setXYZ(i, x, y, z + offset);
      }
      geometry.computeVertexNormals();
      add(body, geometry, [0, 0, 0], color);
    };
    for (const side of [-1, 1]) {
      oval(body, [.043, .066, .053], [side * .241, 1.286, .008], C.skin);
      oval(body, [.022, .036, .013], [side * .267, 1.286, .038], C.cheek);
      facePatch([.077, .103], [side * .086, 1.323], C.white);
      facePatch([.039, .071], [side * .078, 1.316], C.eye, .0035);
      facePatch([.082, .02], [side * .088, 1.383], C.hairDark, .0025);
      facePatch([.09, .034], [side * .152, 1.245], '#dfb5a4', .002, true);
    }
    oval(body, [.022, .025, .031], [0, 1.28, .242], C.skin, [0, 0, 0], 12);
    facePatch([.03, .007], [0, 1.219], C.cheek);

    // A domed rear hair mass plus independent rounded locks replaces flat slabs.
    oval(body, [.266, .244, .229], [0, 1.375, -.021], C.hairDark, [0, 0, 0], 20);
    oval(body, [.219, .178, .122], [0, 1.393, -.145], C.hair);
    oval(body, [.183, .112, .17], [-.061, 1.549, -.01], C.hair, [0, 0, -.17]);
    oval(body, [.151, .119, .155], [.116, 1.521, -.032], C.hairMid, [0, -.23, .28]);
    oval(body, [.136, .065, .133], [-.076, 1.596, -.023], C.hairMid, [0, 0, -.2]);
    taper(body, .032, .006, .085, [-.063, 1.647, -.031], C.hair, [0, 0, -.62], [1, 1, .73], 8);
    for (const side of [-1, 1]) {
      oval(body, [.092, .166, .139], [side * .218, 1.411, -.026], C.hair, [0, side * .2, side * -.18]);
      oval(body, [.069, .117, .098], [side * .254, 1.354, -.016], C.hairMid, [0, 0, side * -.19]);
      round(body, [.075, .177, .103], [side * .215, 1.345, .101], C.hairDark, .035, [0, side * .13, side * -.09]);
      oval(body, [.077, .078, .095], [side * .19, 1.499, .122], C.hairMid, [0, side * .25, side * .32]);
      round(body, [.025, .039, .011], [side * .165, 1.545, .192], C.hairLight, .004, [0, 0, side * .45]);
    }
    taper(body, .072, .015, .211, [-.026, 1.443, .207], C.hairDark, [-.12, 0, -.14], [.82, 1, .63], 8);
    taper(body, .074, .021, .168, [.076, 1.478, .182], C.hair, [-.07, .1, -.62], [1, 1, .8], 8);
    taper(body, .078, .023, .175, [-.137, 1.478, .154], C.hairMid, [-.12, -.15, .67], [1, 1, .72], 8);
    if (female) {
      oval(body, [.218, .249, .112], [0, 1.224, -.151], C.hairDark);
      for (const side of [-1, 1]) {
        oval(body, [.075, .242, .109], [side * .226, 1.237, -.054], C.hair, [0, side * .15, side * -.04]);
        oval(body, [.055, .166, .077], [side * .266, 1.164, -.054], C.hairMid, [0, 0, side * -.18]);
        oval(body, [.074, .052, .101], [side * .228, 1.021, -.071], C.hair, [0, side * .2, side * -.28]);
        round(body, [.021, .109, .012], [side * .263, 1.224, .037], C.hairLight, .006, [0, 0, side * -.09]);
      }
      round(body, [.068, .018, .02], [.176, 1.469, .231], C.metal, .005, [0, .2, .54]);
      round(body, [.047, .016, .02], [.197, 1.45, .22], C.metal, .004, [0, .2, .54]);
    }
    for (const [parent, colors] of batches) for (const [color, geometries] of colors) {
      const geometry = mergeGeometries(geometries, false)!; geometries.forEach(part => part.dispose());
      const mesh = new THREE.Mesh(geometry, materialFor(color)); mesh.castShadow = true; mesh.receiveShadow = true; parent.add(mesh);
    }
    body.scale.setScalar(1); appliedPosture = undefined; offsetsDirty = true;
  }
  const setPosture = (next: Posture) => {
    posture = next; if (appliedPosture === next) return false;
    coatTails.forEach(tail => { tail.rotation.x = next === 'sit' ? tail.name === 'coat-tail-back' ? .63 : -.52 : 0; });
    skirtPanels.forEach(panel => { panel.rotation.x = next === 'sit' ? Math.cos(Number(panel.userData.angle)) > 0 ? -1.11 : .32 : 0; });
    appliedPosture = next; lastWalking = false; offsetsDirty = true;
    person.userData.animation = next === 'standing' ? 'idle' : next; person.userData.animationFrame = 0;
    return true;
  };
  const getPoseOffsets = () => {
    if (offsetsDirty) {
      const bounds = new THREE.Box3();
      body.traverse(object => {
        if (!(object instanceof THREE.Mesh)) return;
        object.geometry.computeBoundingBox(); const transform = new THREE.Matrix4();
        let node: THREE.Object3D | null = object;
        while (node && node !== body) { node.updateMatrix(); transform.premultiply(node.matrix); node = node.parent; }
        bounds.union(object.geometry.boundingBox!.clone().applyMatrix4(transform));
      });
      offsets = { hipHeight: .53, lyingLift: Math.max(0, -bounds.min.z) + .012 }; offsetsDirty = false;
    }
    return offsets;
  };
  const updateAnimation = (walking: boolean, phase: number) => {
    if (posture !== 'standing' || (!walking && !lastWalking)) return false;
    coatTails.forEach((tail, i) => { tail.rotation.x = walking ? Math.sin(phase + i * 1.7) * .04 : 0; });
    skirtPanels.forEach((panel, i) => { panel.rotation.x = walking ? Math.sin(phase + i * .8) * .019 : 0; });
    person.userData.animation = walking ? 'walk' : 'idle'; person.userData.animationFrame = walking ? Math.floor(phase / (Math.PI / 2)) % 4 : 0;
    lastWalking = walking; return true;
  };
  const updateAppearance = () => {
    const next = getCharacter(); if (next === current) return false;
    current = next; person.userData.character = next; build(next); setPosture(posture); return true;
  };
  const disposeAppearance = () => {
    clearBody(); materials.forEach(material => material.dispose()); materials.clear();
    ring.traverse(object => { if (object instanceof THREE.Mesh) { object.geometry.dispose(); (object.material as THREE.Material).dispose(); } });
  };
  updateAppearance();
  return { person, body, legs, knees, arms, ring, updateAppearance, updateAnimation, setPosture, getPoseOffsets, disposeAppearance };
}
