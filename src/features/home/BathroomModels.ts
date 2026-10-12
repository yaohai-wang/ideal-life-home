import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

type Vec = [number, number, number];
type Finish = 'wood' | 'ceramic' | 'metal' | 'glass' | 'cloth';

const PORCELAIN = '#f1ead7', IVORY = '#d9d2bc', OAK = '#9b6a3f', HONEY = '#be925b';
const BRASS = '#c2a05c', DARK = '#394847', SAGE = '#778c6a', AQUA = '#a0c3bb';

/** Bathroom pieces share the room's metre-like scale; +Z is the usable front. */
export function createBathroomModel(kind: string, variant: string, width: number, depth: number, main: string, accent: string): THREE.Group {
  const g = new THREE.Group();
  const w = width, d = depth;
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  const mat = (color: string, finish: Finish) => {
    const key = `${color}-${finish}`;
    if (!materials.has(key)) materials.set(key, new THREE.MeshStandardMaterial({
      color, roughness: finish === 'metal' ? .33 : finish === 'glass' ? .14 : finish === 'ceramic' ? .32 : .85,
      metalness: finish === 'metal' ? .58 : 0,
      transparent: finish === 'glass', opacity: finish === 'glass' ? .29 : 1,
      side: finish === 'glass' ? THREE.DoubleSide : THREE.FrontSide,
      depthWrite: finish !== 'glass',
    }));
    return materials.get(key)!;
  };
  const mesh = (geo: THREE.BufferGeometry, pos: Vec, color: string, finish: Finish = 'wood') => {
    const m = new THREE.Mesh(geo, mat(color, finish));
    m.position.set(...pos); m.castShadow = finish !== 'glass'; m.receiveShadow = true; g.add(m); return m;
  };
  const box = (size: Vec, pos: Vec, color = main, finish: Finish = 'wood') => mesh(new THREE.BoxGeometry(...size), pos, color, finish);
  const soft = (size: Vec, pos: Vec, color = PORCELAIN, finish: Finish = 'ceramic') => mesh(new RoundedBoxGeometry(...size, 1, Math.min(...size) * .22), pos, color, finish);
  const cyl = (r: number, h: number, pos: Vec, color = PORCELAIN, bottom = r, finish: Finish = 'ceramic') => mesh(new THREE.CylinderGeometry(r, bottom, h, 20), pos, color, finish);
  const ring = (r: number, tube: number, pos: Vec, color = PORCELAIN, horizontal = true, finish: Finish = 'ceramic') => {
    const m = mesh(new THREE.TorusGeometry(r, tube, 6, 28), pos, color, finish);
    if (horizontal) m.rotation.x = Math.PI / 2;
    return m;
  };
  const rod = (a: Vec, b: Vec, radius = .018, color = BRASS, finish: Finish = 'metal') => {
    const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b), delta = end.clone().sub(start);
    const m = cyl(radius, delta.length(), start.clone().add(end).multiplyScalar(.5).toArray() as Vec, color, radius, finish);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize()); return m;
  };
  const lathe = (points: [number, number][], pos: Vec, scale: Vec, color = PORCELAIN, finish: Finish = 'ceramic') => {
    const m = mesh(new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), 28), pos, color, finish);
    m.scale.set(...scale); return m;
  };
  const handle = (x: number, y: number, z: number, length = .16) => {
    for (const side of [-1, 1]) rod([x + side * length / 2, y, z - .025], [x + side * length / 2, y, z], .013);
    rod([x - length / 2, y, z], [x + length / 2, y, z], .014);
  };
  const feet = (fw: number, fd: number, h = .12, color = OAK) => {
    for (const x of [-1, 1]) for (const z of [-1, 1]) cyl(.035, h, [x * fw * .39, h / 2, z * fd * .38], color, .028, 'wood');
  };
  const towel = (x: number, y: number, z: number, fw = .26, fd = .20, color = PORCELAIN) => {
    soft([fw, .055, fd], [x, y + .0275, z], color, 'cloth');
    box([fw * .87, .003, .017], [x, y + .057, z + fd * .28], SAGE, 'cloth');
  };
  const bottle = (x: number, y: number, z: number, color = SAGE, scale = 1) => {
    soft([.085 * scale, .18 * scale, .07 * scale], [x, y + .09 * scale, z], color, 'ceramic');
    box([.056 * scale, .062 * scale, .005], [x, y + .085 * scale, z + .037 * scale], PORCELAIN);
    cyl(.019 * scale, .035 * scale, [x, y + .195 * scale, z], BRASS, .019 * scale, 'metal');
    rod([x, y + .217 * scale, z], [x + .039 * scale, y + .217 * scale, z], .009 * scale);
  };
  const tap = (x: number, y: number, z: number, scale = 1) => {
    cyl(.043 * scale, .017 * scale, [x, y + .009 * scale, z], BRASS, .043 * scale, 'metal');
    rod([x, y, z], [x, y + .21 * scale, z], .022 * scale);
    rod([x, y + .21 * scale, z], [x, y + .21 * scale, z + .13 * scale], .022 * scale);
    rod([x, y + .21 * scale, z + .13 * scale], [x, y + .17 * scale, z + .13 * scale], .024 * scale);
    rod([x + .04 * scale, y + .08 * scale, z], [x + .095 * scale, y + .12 * scale, z], .013 * scale);
  };
  const bowl = (x: number, y: number, z: number, rx: number, rz: number, height = .17) => {
    // A closed lathed shell supplies a real cavity, inner surface and broad ceramic rim.
    lathe([[0, 0], [.54, 0], [.72, .13], [.91, .55], [1, .85], [1, 1], [.9, 1], [.84, .62], [.63, .25], [0, .23]], [x, y, z], [rx, height, rz]);
    cyl(.023, .005, [x, y + height * .245, z], DARK, .023, 'metal');
  };
  const door = (x: number, y: number, z: number, fw: number, fh: number, color = main) => {
    box([fw, fh, .045], [x, y, z], color);
    box([fw - .07, fh - .08, .015], [x, y, z + .029], accent);
    handle(x, y + fh * .24, z + .06, Math.min(.20, fw * .42));
  };
  const cabinetShell = (fw: number, fd: number, base: number, height: number, color = main) => {
    box([fw, .06, fd], [0, base + .03, 0], color);
    box([fw, .06, fd], [0, base + height - .03, 0], color);
    box([fw, height, .045], [0, base + height / 2, -fd / 2 + .0225], color);
    for (const side of [-1, 1]) box([.05, height, fd], [side * (fw / 2 - .025), base + height / 2, 0], color);
  };
  const shelfContents = (y: number, fw: number, z = .06) => {
    towel(-fw * .22, y, z, fw * .35, .18);
    towel(-fw * .22, y + .055, z, fw * .35, .18, IVORY);
    bottle(fw * .18, y, z, SAGE, .85); bottle(fw * .33, y, z, HONEY, .65);
  };

  switch (kind) {
    case 'bath-basin': {
      const pedestal = variant === 'pedestal';
      if (pedestal) {
        lathe([[0, 0], [.18, 0], [.20, .035], [.135, .16], [.095, .63], [.16, .78], [0, .78]], [0, 0, -.015], [1, 1, 1], main);
        soft([w * .81, .045, d * .65], [0, .795, -d * .04], PORCELAIN);
        bowl(0, .81, d * .045, w * .35, d * .265, .15);
        tap(0, .82, -d * .255, .8);
      } else {
        const floating = variant === 'floating', base = floating ? .43 : .13;
        const fw = w * .91, fd = d * .85, h = .77 - base;
        if (!floating) feet(fw, fd, .13);
        cabinetShell(fw, fd, base, h);
        for (const side of [-1, 1]) door(side * fw * .245, base + h / 2, fd / 2 - .028, fw * .47, h - .055);
        soft([w * .96, .075, d * .93], [0, .8075, 0], PORCELAIN);
        bowl(0, .85, d * .055, Math.min(w * .25, .36), d * .275, .16);
        tap(0, .85, -d * .275, .9);
        bottle(w * .35, .85, -d * .2, SAGE, .75);
        soft([.20, .024, .115], [-w * .34, .86, -d * .07], IVORY);
        soft([.12, .035, .07], [-w * .34, .888, -d * .07], accent);
      }
      break;
    }
    case 'bath-toilet': {
      if (variant === 'squat') {
        soft([w * .90, .07, d * .90], [0, .035, 0], main);
        bowl(0, .07, d * .04, w * .205, d * .34, .065);
        for (const side of [-1, 1]) {
          soft([w * .205, .04, d * .65], [side * w * .325, .088, d * .025], PORCELAIN);
          for (let i = 0; i < 8; i++) box([w * .155, .005, .018], [side * w * .325, .111, d * (-.21 + i * .064)], IVORY);
        }
        rod([0, .10, -d * .37], [0, .75, -d * .37], .025, BRASS);
        soft([w * .53, .33, d * .16], [0, .885, -d * .37], main);
        soft([w * .56, .04, d * .19], [0, 1.07, -d * .37], PORCELAIN);
        cyl(.024, .01, [0, 1.095, -d * .37], BRASS, .024, 'metal');
      } else {
        lathe([[0, 0], [.16, 0], [.19, .03], [.13, .20], [.21, .36], [0, .37]], [0, 0, d * .055], [1, 1, 1.15], main);
        bowl(0, .33, d * .09, w * .32, d * .36, .22);
        const seat = ring(w * .286, .027, [0, .564, d * .09]); seat.scale.y = d * .324 / (w * .286);
        soft([w * .66, .43, d * .22], [0, .64, -d * .30], main);
        soft([w * .70, .055, d * .255], [0, .875, -d * .30], PORCELAIN);
        cyl(.035, .01, [0, .909, -d * .30], BRASS, .035, 'metal');
        for (const side of [-1, 1]) cyl(.015, .012, [side * w * .22, .041, d * .065], BRASS, .015, 'metal');
        box([w * .33, .04, .065], [0, .56, -d * .21], IVORY);
      }
      break;
    }
    case 'bath-paper-holder': {
      cyl(w * .18, .055, [0, .0275, 0], OAK, w * .20, 'wood');
      rod([w * .11, .05, 0], [w * .11, .70, 0], .024);
      rod([-w * .12, .67, 0], [w * .11, .67, 0], .021);
      const roll = lathe([[.031, -.10], [.10, -.10], [.10, .10], [.031, .10], [.031, -.10]], [-w * .035, .67, 0], [1, 1, 1]);
      roll.rotation.z = Math.PI / 2;
      soft([.18, .16, .008], [-w * .035, .574, .098], PORCELAIN, 'cloth');
      ring(w * .145, .008, [0, .057, 0], BRASS, true, 'metal');
      break;
    }
    case 'bath-bin': {
      const r = Math.min(w, d) * .25;
      lathe([[0, 0], [r * .78, 0], [r, .445], [r * .89, .445], [r * .70, .065], [0, .065]], [0, 0, 0], [1, 1, 1], main);
      cyl(r * 1.025, .045, [0, .467, 0], accent, r * 1.025);
      ring(r * .83, .012, [0, .491, 0], BRASS, true, 'metal');
      box([r * .8, .025, .065], [0, .036, r * .91], BRASS, 'metal');
      for (let i = 0; i < 12; i++) {
        const a = i * Math.PI / 6;
        rod([Math.cos(a) * r * .84, .08, Math.sin(a) * r * .84], [Math.cos(a) * r * .98, .39, Math.sin(a) * r * .98], .006, accent, 'wood');
      }
      break;
    }
    case 'bath-brush': {
      lathe([[0, 0], [.105, 0], [.12, .25], [.094, .25], [.077, .045], [0, .045]], [0, 0, 0], [1, 1, 1], main);
      cyl(.085, .018, [0, .265, 0], accent);
      rod([0, .23, 0], [0, .61, 0], .019);
      cyl(.025, .12, [0, .64, 0], OAK, .025, 'wood');
      ring(.111, .009, [0, .232, 0], BRASS, true, 'metal');
      break;
    }
    case 'bath-storage': {
      if (variant === 'niche') {
        const fw = w * .80, fh = .83, fd = d * .27, base = .92;
        box([fw, fh, .028], [0, base + fh / 2, -fd / 2], accent);
        for (const side of [-1, 1]) box([.055, fh + .04, fd], [side * fw / 2, base + fh / 2, 0], main);
        for (const y of [base, base + fh]) box([fw + .08, .055, fd], [0, y, 0], main);
        box([fw, .033, fd * .96], [0, base + .39, 0], HONEY);
        bottle(-fw * .24, base + .42, 0); bottle(0, base + .42, 0, HONEY, .8);
        towel(0, base + .031, .015, fw * .66, fd * .75); towel(0, base + .086, .015, fw * .66, fd * .75, IVORY);
      } else if (variant === 'shelves') {
        const fw = w * .91, fd = d * .38;
        for (const y of [1.02, 1.42, 1.82]) {
          box([fw, .06, fd], [0, y, 0], main);
          for (const side of [-1, 1]) {
            rod([side * fw * .34, y - .18, -fd * .42], [side * fw * .34, y - .045, fd * .31], .016);
            box([.035, .20, .035], [side * fw * .34, y - .085, -fd * .42], BRASS, 'metal');
          }
          shelfContents(y + .03, fw * .73, 0);
        }
      } else if (variant === 'wall') {
        const fw = w * .83, fd = d * .37, base = 1.06, h = .82;
        cabinetShell(fw, fd, base, h);
        for (const side of [-1, 1]) door(side * fw * .244, base + h / 2, fd / 2 - .026, fw * .47, h - .055);
        box([fw * .93, .035, fd * .94], [0, base - .21, 0], OAK);
        for (const side of [-1, 1]) box([.035, .22, fd * .91], [side * fw * .43, base - .105, 0], OAK);
        towel(0, base - .193, 0, fw * .64, fd * .72);
      } else {
        const tall = variant === 'tall', fw = w * (tall ? .74 : .84), fd = d * .76, base = .12, h = tall ? 1.69 : .72;
        feet(fw, fd, base); cabinetShell(fw, fd, base, h);
        if (tall) {
          door(0, .44, fd / 2 - .025, fw - .07, .55);
          for (const y of [.77, 1.13, 1.49]) {
            box([fw - .075, .045, fd - .055], [0, y, 0], OAK);
            shelfContents(y + .025, fw * .88, fd * .10);
          }
        } else {
          for (let i = 0; i < 2; i++) door(0, .30 + i * .30, fd / 2 - .025, fw - .07, .27);
          towel(-fw * .19, base + h, 0, fw * .40, fd * .44); bottle(fw * .26, base + h, -fd * .15, SAGE, .8);
        }
      }
      break;
    }
    case 'bath-basket': {
      const fw = w * .64, fd = d * .63, h = .62;
      soft([fw, .055, fd], [0, .03, 0], HONEY, 'wood');
      for (const side of [-1, 1]) {
        box([.03, h, fd], [side * (fw / 2 - .015), h / 2, 0], main);
        box([fw, h, .03], [0, h / 2, side * (fd / 2 - .015)], main);
      }
      for (let i = 0; i < 10; i++) {
        const y = .07 + i * .054;
        for (const side of [-1, 1]) {
          box([fw + .01, .013, .017], [0, y, side * fd / 2], HONEY);
          box([.017, .013, fd], [side * fw / 2, y, 0], HONEY);
        }
      }
      for (let i = 0; i < 7; i++) for (const side of [-1, 1]) box([.01, h - .04, .014], [-fw * .41 + i * fw * .137, h / 2, side * (fd / 2 + .011)], accent);
      for (const side of [-1, 1]) {
        box([fw + .025, .045, .038], [0, h, side * fd / 2], IVORY, 'cloth');
        box([.038, .045, fd], [side * fw / 2, h, 0], IVORY, 'cloth');
        handle(0, .48, side * (fd / 2 + .034), fw * .28);
      }
      towel(-fw * .10, h - .045, .01, fw * .73, fd * .68);
      const drape = soft([fw * .39, .24, .035], [fw * .17, h - .075, fd / 2 + .033], SAGE, 'cloth'); drape.rotation.z = -.08;
      break;
    }
    case 'bath-appliance': {
      const fw = w * .88, fd = d * .77;
      const laundryUnit = (base: number, dryer: boolean) => {
        const h = .97;
        soft([fw, h, fd], [0, base + h / 2, 0], main);
        soft([fw * .94, h * .74, .033], [0, base + .395, fd / 2 + .016], PORCELAIN);
        box([fw * .92, .125, .024], [0, base + .859, fd / 2 + .02], accent);
        const dial = cyl(.046, .031, [-fw * .13, base + .86, fd / 2 + .045], BRASS, .046, 'metal'); dial.rotation.x = Math.PI / 2;
        box([fw * .23, .052, .012], [fw * .235, base + .859, fd / 2 + .04], DARK);
        for (let i = 0; i < 3; i++) box([.019, .008, .006], [fw * .17 + i * .035, base + .862, fd / 2 + .05], AQUA);
        box([fw * .20, .061, .014], [-fw * .345, base + .86, fd / 2 + .038], PORCELAIN);
        const radius = fw * .285, cy = base + .43, cz = fd / 2 + .037;
        const drum = cyl(radius, .035, [0, cy, cz], DARK, radius, 'metal'); drum.rotation.x = Math.PI / 2;
        ring(radius, .032, [0, cy, cz + .013], IVORY, false, 'metal');
        ring(radius * .79, .014, [0, cy, cz + .031], BRASS, false, 'metal');
        for (let i = 0; i < 3; i++) {
          const cloth = soft([radius * .66, radius * .36, .025], [(i - 1) * radius * .37, cy - radius * .37 + (i % 2) * .035, cz + .025], i % 2 ? SAGE : IVORY, 'cloth');
          cloth.rotation.z = (i - 1) * .36;
        }
        const glass = cyl(radius * .79, .012, [0, cy, cz + .048], AQUA, radius * .79, 'glass'); glass.rotation.x = Math.PI / 2;
        rod([radius * .82, cy - .05, cz + .046], [radius * .82, cy + .06, cz + .046], .017, DARK, 'metal');
        for (let i = 0; i < (dryer ? 5 : 3); i++) box([fw * .035, .028, .014], [-fw * .15 + i * fw * .075, base + .084, fd / 2 + .024], IVORY);
        if (dryer) for (let i = 0; i < 3; i++) {
          const wave = mesh(new THREE.TorusGeometry(.017, .004, 4, 12, Math.PI), [-fw * .345 + i * .031, base + .86, fd / 2 + .051], BRASS, 'metal'); wave.rotation.z = Math.PI / 2;
        }
      };
      if (variant === 'top') {
        feet(fw, fd, .07, DARK);
        soft([fw, .82, fd], [0, .47, 0], main);
        soft([fw * .83, .039, fd * .68], [0, .896, fd * .065], accent);
        soft([fw * .66, .02, fd * .49], [0, .924, fd * .065], DARK);
        soft([fw * .58, .013, fd * .41], [0, .941, fd * .065], AQUA, 'glass');
        handle(0, .957, fd * .31, fw * .22);
        soft([fw * .93, .135, fd * .16], [0, .952, -fd * .405], accent);
        const dial = cyl(.038, .018, [-fw * .25, 1.028, -fd * .405], BRASS, .038, 'metal'); dial.rotation.z = .03;
        box([fw * .29, .01, fd * .07], [fw * .14, 1.025, -fd * .405], DARK);
        for (let i = 0; i < 3; i++) box([fw * .8, .007, .004], [0, .19 + i * .025, fd / 2 + .003], IVORY);
      } else {
        feet(fw, fd, .07, DARK);
        laundryUnit(.07, variant === 'dryer');
        if (variant === 'tower') {
          box([fw * .98, .035, fd * .98], [0, 1.0575, 0], OAK);
          laundryUnit(1.075, true);
        } else if (variant === 'dryer') {
          towel(-fw * .12, 1.04, -.06, fw * .50, fd * .45); towel(-fw * .12, 1.095, -.06, fw * .50, fd * .45, IVORY);
        } else bottle(fw * .29, 1.04, -fd * .24, SAGE, .8);
      }
      break;
    }
    case 'bath-mirror': {
      const r = Math.min(w * .40, .37), cy = 1.59;
      const mirror = cyl(r, .027, [0, cy, 0], AQUA, r, 'metal'); mirror.rotation.x = Math.PI / 2;
      ring(r, .028, [0, cy, .019], main, false, 'metal');
      const reflection = box([r * .075, r * 1.2, .003], [-r * .28, cy + .025, .019], PORCELAIN); reflection.rotation.z = -.42;
      box([w * .76, .046, d * .26], [0, 1.10, .045], OAK);
      bottle(-w * .23, 1.124, .045, SAGE, .65);
      break;
    }
    case 'bath-towel-rack': {
      const fw = w * .78, fd = d * .51;
      for (const side of [-1, 1]) {
        rod([side * fw / 2, .03, -fd / 2], [side * fw / 2, .97, -fd / 2], .025);
        rod([side * fw / 2, .03, fd / 2], [side * fw / 2, .78, fd / 2], .025);
        rod([side * fw / 2, .035, -fd / 2 - .03], [side * fw / 2, .035, fd / 2 + .03], .035, OAK, 'wood');
      }
      for (const [y, z] of [[.97, -fd / 2], [.78, fd / 2]]) {
        rod([-fw / 2, y, z], [fw / 2, y, z], .025);
        soft([fw * .68, .40, .035], [0, y - .19, z + .025], z < 0 ? PORCELAIN : SAGE, 'cloth');
        soft([fw * .68, .11, .035], [0, y - .045, z - .025], z < 0 ? PORCELAIN : SAGE, 'cloth');
        box([fw * .64, .018, .004], [0, y - .347, z + .045], z < 0 ? SAGE : IVORY, 'cloth');
      }
      break;
    }
    case 'bath-shower': {
      soft([w * .96, .065, d * .96], [0, .0325, 0], PORCELAIN);
      box([w * .82, .012, d * .81], [0, .071, 0], IVORY);
      const drain = cyl(.052, .006, [w * .25, .081, -d * .19], DARK, .052, 'metal');
      for (let i = 0; i < 3; i++) box([.07, .002, .007], [drain.position.x, .085, drain.position.z + (i - 1) * .023], BRASS, 'metal');
      for (const x of [-w * .445, w * .445]) rod([x, .06, -d * .44], [x, 1.94, -d * .44], .019);
      box([w * .86, 1.83, .017], [0, 1.0, -d * .44], AQUA, 'glass');
      box([.017, 1.83, d * .84], [-w * .445, 1.0, -d * .015], AQUA, 'glass');
      rod([-w * .445, .06, d * .41], [-w * .445, 1.94, d * .41], .019);
      rod([-w * .445, 1.94, -d * .44], [w * .445, 1.94, -d * .44], .019);
      rod([-w * .445, 1.94, -d * .44], [-w * .445, 1.94, d * .41], .019);
      rod([w * .10, .72, -d * .35], [w * .10, 1.83, -d * .35], .022);
      rod([w * .10, 1.83, -d * .35], [w * .10, 1.83, -d * .08], .023);
      cyl(w * .15, .035, [w * .10, 1.81, -d * .08], BRASS, w * .15, 'metal');
      cyl(w * .13, .008, [w * .10, 1.789, -d * .08], DARK, w * .13, 'metal');
      rod([-w * .09, .91, -d * .33], [w * .26, .91, -d * .33], .035);
      const hose = new THREE.CatmullRomCurve3([new THREE.Vector3(w * .08, .88, -d * .31), new THREE.Vector3(w * .26, .51, -d * .25), new THREE.Vector3(w * .34, .66, -d * .24), new THREE.Vector3(w * .31, 1.19, -d * .29)]);
      mesh(new THREE.TubeGeometry(hose, 18, .012, 6, false), [0, 0, 0], BRASS, 'metal');
      rod([w * .31, 1.12, -d * .29], [w * .28, 1.31, -d * .24], .028);
      box([w * .30, .025, d * .18], [-w * .23, 1.10, -d * .31], OAK);
      bottle(-w * .27, 1.1125, -d * .30, SAGE, .7); bottle(-w * .13, 1.1125, -d * .30, HONEY, .6);
      if (variant === 'enclosed') {
        // Sliding glass leaves keep the shower's usable footprint within its two-by-two cells.
        box([.017, 1.83, d * .84], [w * .445, 1.0, -d * .015], AQUA, 'glass');
        rod([w * .445, .06, d * .41], [w * .445, 1.94, d * .41], .019);
        rod([w * .445, 1.94, -d * .44], [w * .445, 1.94, d * .41], .019);
        for (const y of [.10, 1.94]) rod([-w * .445, y, d * .41], [w * .445, y, d * .41], .022);
        for (const side of [-1, 1]) {
          const z = d * .405 + side * .012;
          box([w * .43, 1.79, .017], [side * w * .215, 1.02, z], AQUA, 'glass');
          rod([side * .018, .14, z], [side * .018, 1.91, z], .012);
          rod([side * .075, .91, z + .04], [side * .075, 1.13, z + .04], .017);
          for (const y of [.91, 1.13]) rod([side * .075, y, z], [side * .075, y, z + .04], .012);
        }
      }
      break;
    }
    case 'bath-tub': {
      for (const x of [-1, 1]) for (const z of [-1, 1]) {
        cyl(.055, .025, [x * w * .29, .0125, z * d * .24], BRASS, .06, 'metal');
        rod([x * w * .29, .02, z * d * .24], [x * w * .26, .21, z * d * .22], .045, BRASS);
      }
      lathe([[0, 0], [.68, 0], [.85, .17], [.98, .72], [1, .9], [1, 1], [.91, 1], [.85, .68], [.71, .23], [0, .22]], [0, .16, 0], [w * .46, .46, d * .43], main);
      cyl(.025, .007, [-w * .22, .264, 0], DARK, .025, 'metal');
      tap(-w * .34, .62, -d * .25, 1.0);
      box([w * .13, .035, d * .81], [w * .22, .637, 0], OAK);
      towel(w * .22, .656, d * .08, w * .11, d * .33);
      cyl(.045, .06, [w * .22, .684, -d * .24], PORCELAIN, .045);
      break;
    }
  }

  return g;
}
