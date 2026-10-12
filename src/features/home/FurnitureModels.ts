import { t } from '../../i18n';
import * as THREE from 'three';
import { SPACE_PALETTE, spaceMaterial } from './SpaceMaterials';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { catalogById } from '../../config/catalog';
import type { FurnitureKind } from '../../config/cottage-furniture';
import { createBathroomModel } from './BathroomModels';
type Vec = [
    number,
    number,
    number
];
const { oak: OAK, edge: EDGE, honey: HONEY, cream: CREAM, metal: METAL, brass: BRASS, leaf: LEAF } = SPACE_PALETTE;
const legacy: Record<string, FurnitureKind> = { sofa: 'sofa', desk: 'desk', bed: 'bed', bookshelf: 'bookshelf', chair: 'chair', table: 'roundtable', lamp: 'lamp', cabinet: 'cabinet', fern: 'plant', cactus: 'plant', monstera: 'plant', flower: 'flowers', clock: 'clock', rug: 'rug', painting: 'painting', cushion: 'pouf' };
/** All shop previews, room meshes and the GLB export are built from this same model. */
export function createFurnitureModel(id: string, width?: number, depth?: number): THREE.Group {
    const def = catalogById.get(id);
    if (!def || (!def.model && !legacy[id]))
        throw new Error(t("没有家具模型：{p0}", { p0: id }));
    const kind = def.model ?? legacy[id];
    const w = width ?? def.width * .9, d = depth ?? def.height * .9;
    const variant = def.variant ?? (id === 'cactus' ? 'cactus' : id === 'monstera' ? 'palm' : '');
    const main = id === 'sofa' ? '#627c48' : def.color;
    const accent = id === 'sofa' ? '#3e542e' : def.accent;
    const g = new THREE.Group();
    g.name = id;
    g.userData = { catalogId: id, name: def.name, category: def.category, collection: def.collection ?? t("基础家具"), price: def.price, footprint: { width: def.width, depth: def.height }, modelVersion: 2 };
    const dynamicNodes: THREE.Group[] = [];
    const materials = new Map<string, THREE.MeshStandardMaterial>();
    const mat = (color: string, finish: 'cloth' | 'wood' | 'metal' | 'glass' | 'glow' = 'wood') => {
        const key = `${color}-${finish}`;
        if (!materials.has(key))
            materials.set(key, spaceMaterial(color, finish));
        return materials.get(key)!;
    };
    const mesh = (geometry: THREE.BufferGeometry, pos: Vec, color: string, finish: Parameters<typeof mat>[1] = 'wood') => {
        const m = new THREE.Mesh(geometry, mat(color, finish));
        m.position.set(...pos);
        m.castShadow = finish !== 'glass';
        m.receiveShadow = true;
        g.add(m);
        return m;
    };
    const box = (size: Vec, pos: Vec, color = OAK, finish: Parameters<typeof mat>[1] = 'wood') => mesh(Math.min(...size) > .035 ? new RoundedBoxGeometry(...size, 2, Math.min(.018, Math.min(...size) * .12)) : new THREE.BoxGeometry(...size), pos, color, finish);
    const soft = (size: Vec, pos: Vec, color = main) => mesh(new RoundedBoxGeometry(...size, 3, Math.min(...size) * .23), pos, color, 'cloth');
    const cyl = (r: number, h: number, pos: Vec, color = OAK, bottom = r, finish: Parameters<typeof mat>[1] = 'wood') => mesh(new THREE.CylinderGeometry(r, bottom, h, 12), pos, color, finish);
    const ball = (pos: Vec, scale: Vec, color = LEAF) => { const m = mesh(new THREE.IcosahedronGeometry(1, 2), pos, color); m.scale.set(...scale); return m; };
    const ring = (r: number, tube: number, pos: Vec, color = HONEY, horizontal = true) => {
        const m = mesh(new THREE.TorusGeometry(r, tube, 4, 24), pos, color);
        if (horizontal)
            m.rotation.x = Math.PI / 2;
        return m;
    };
    const rod = (a: Vec, b: Vec, radius = .025, color = EDGE, finish: Parameters<typeof mat>[1] = 'wood') => {
        const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b), delta = end.clone().sub(start);
        const m = cyl(radius, delta.length(), start.clone().add(end).multiplyScalar(.5).toArray() as Vec, color, radius, finish);
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
        return m;
    };
    const board = (size: Vec, pos: Vec, color = OAK) => {
        const m = box(size, pos, color);
        // Small geometric grain marks survive GLB export without image textures.
        if (size[0] > .3 && size[2] > .15)
            for (let i = 0; i < 5; i++)
                box([size[0] * (.12 + (i % 3) * .06), .002, .008], [pos[0] + (i % 3 - 1) * size[0] * .2, pos[1] + size[1] / 2 + .002, pos[2] + (i - 2) * size[2] * .16], i % 2 ? HONEY : EDGE);
        return m;
    };
    const legs = (h: number, fw = w, fd = d, radius = .045, color = EDGE) => {
        for (const x of [-1, 1])
            for (const z of [-1, 1])
                cyl(radius, h, [x * (fw / 2 - .11), h / 2, z * (fd / 2 - .11)], color, radius * .85);
    };
    const handle = (x: number, y: number, z: number, length = .16) => { rod([x - length / 2, y, z], [x + length / 2, y, z], .018, BRASS, 'metal'); };
    const drawer = (x: number, y: number, fw: number, fh: number, z: number) => {
        box([fw, fh, .055], [x, y, z], HONEY);
        box([fw - .08, fh - .065, .025], [x, y, z + .035], OAK);
        handle(x, y + .01, z + .064);
    };
    const plant = (x: number, y: number, z: number, scale = .7, type = '') => {
        const p = scale;
        cyl(.19 * p, .3 * p, [x, y + .15 * p, z], '#ad7148', .14 * p);
        ring(.185 * p, .025 * p, [x, y + .3 * p, z], HONEY);
        cyl(.17 * p, .015, [x, y + .305 * p, z], '#473a26');
        if (type === 'cactus') {
            ball([x, y + .62 * p, z], [.13 * p, .33 * p, .13 * p], main);
            for (const side of [-1, 1]) {
                rod([x, y + .49 * p, z], [x + side * .21 * p, y + .49 * p, z], .055 * p, main);
                rod([x + side * .21 * p, y + .49 * p, z], [x + side * .21 * p, y + .7 * p, z], .055 * p, main);
            }
            for (let i = 0; i < 5; i++)
                box([.015, .035, .01], [x + .1 * p, y + (.39 + .1 * i) * p, z + .06 * p], CREAM);
        }
        else if (type === 'bamboo') {
            for (let i = 0; i < 3; i++) {
                const bx = x + (i - 1) * .1 * p, h = (1 + i * .2) * p;
                rod([bx, y + .3 * p, z], [bx, y + h, z], .028 * p, '#729447');
                for (let k = 0; k < 4; k++) {
                    ring(.03 * p, .01 * p, [bx, y + (.45 + k * .2) * p, z], '#bfd17c');
                    ball([bx + (k % 2 ? -.15 : .15) * p, y + (.5 + k * .2) * p, z], [.2 * p, .04 * p, .05 * p]);
                }
            }
        }
        else {
            for (let i = 0; i < 8; i++) {
                const a = i * Math.PI / 4, top: Vec = [x + Math.cos(a) * .22 * p, y + (.62 + (i % 3) * .12) * p, z + Math.sin(a) * .22 * p];
                rod([x, y + .3 * p, z], top, .012 * p, '#56723b');
                const l = ball(top, [.13 * p, .23 * p, .07 * p], i % 2 ? '#83a34c' : LEAF);
                l.rotation.z = -Math.cos(a) * .65;
                l.rotation.y = -a;
            }
        }
    };
    const bloom = (x: number, y: number, z: number, color = main) => {
        rod([x, y - .24, z], [x, y, z], .014, LEAF);
        for (let i = 0; i < 5; i++)
            ball([x + Math.cos(i * 1.257) * .065, y, z + Math.sin(i * 1.257) * .065], [.055, .045, .055], color);
        ball([x, y + .035, z], [.04, .035, .04], '#e2b45c');
    };
    const bottle = (x: number, y: number, z: number, color = '#556842') => {
        cyl(.055, .19, [x, y + .095, z], color);
        cyl(.022, .095, [x, y + .23, z], color);
        cyl(.025, .026, [x, y + .29, z], BRASS);
        box([.073, .08, .012], [x, y + .11, z + .051], CREAM);
    };
    const books = (x: number, y: number, z: number, fw: number, count = 7) => {
        for (let i = 0; i < count; i++) {
            const bw = fw / (count + 1), h = .24 + (i % 3) * .045, bx = x - fw / 2 + bw * (i + .6);
            box([bw * .8, h, .27], [bx, y + h / 2, z], ['#6b7d58', '#986052', '#bfa266', '#587a87', '#d0ba91'][i % 5]);
            for (const band of [.045, h - .04])
                box([bw * .68, .012, .01], [bx, y + band, z + .14], CREAM);
        }
    };
    const cabinet = (fw: number, fd: number, h: number, doors = true) => {
        legs(.15, fw, fd);
        board([fw, .12, fd], [0, h, 0]);
        box([fw, h - .15, .055], [0, (h + .15) / 2, -fd / 2 + .03], EDGE);
        for (const side of [-1, 1])
            board([.07, h - .15, fd], [side * (fw / 2 - .035), (h + .15) / 2, 0]);
        board([fw, .07, fd], [0, .16, 0]);
        if (doors)
            for (const side of [-1, 1]) {
                const start = g.children.length;
                box([fw * .46, h - .25, .055], [side * fw * .24, (h + .1) / 2, fd / 2], OAK);
                box([fw * .37, h - .38, .027], [side * fw * .24, (h + .1) / 2, fd / 2 + .035], HONEY);
                cyl(.025, .04, [side * .085, h * .52, fd / 2 + .065], BRASS).rotation.x = Math.PI / 2;
                const hinge = new THREE.Group();
                hinge.position.set(side * fw * .47, 0, fd / 2);
                hinge.name = `door-${side}`;
                hinge.userData.hingeSign = side;
                for (const part of g.children.slice(start)) {
                    part.position.sub(hinge.position);
                    hinge.add(part);
                }
                g.add(hinge);
                dynamicNodes.push(hinge);
            }
    };
    const tabletop = (h: number, fw = w, fd = d) => {
        legs(h - .08, fw, fd);
        board([fw, .12, fd], [0, h, 0]);
        box([fw - .17, .14, .07], [0, h - .12, fd / 2 - .08], EDGE);
    };
    const pillow = (x: number, y: number, z: number, fw: number, fd: number) => { soft([fw, .13, fd], [x, y, z], CREAM); box([fw * .8, .004, .014], [x, y + .067, z + fd * .27], '#c7bb9d'); };
    const seat = (fw: number, fd: number, cx = 0, cz = 0, back = true) => {
        for (const x of [-1, 1])
            for (const z of [-1, 1])
                box([.08, .19, .08], [cx + x * (fw / 2 - .12), .095, cz + z * (fd / 2 - .12)], EDGE);
        board([fw, .16, fd], [cx, .24, cz], EDGE);
        const n = Math.max(1, Math.round(fw / .8));
        for (let i = 0; i < n; i++) {
            const sx = cx - fw / 2 + .14 + (i + .5) * (fw - .28) / n;
            soft([(fw - .3) / n - .025, .22, fd * .72], [sx, .46, cz + fd * .07]);
            if (back) {
                soft([(fw - .3) / n - .02, .56, .19], [sx, .8, cz - fd * .35]);
                for (const row of [.71, .87])
                    ball([sx, row, cz - fd * .35 + .104], [.015, .015, .009], accent);
            }
        }
        for (const x of [-1, 1])
            soft([.15, .47, fd], [cx + x * (fw / 2 - .065), .6, cz], accent);
    };
    const bathroom = kind.startsWith('bath-');
    if (bathroom)
        g.add(createBathroomModel(kind, variant, w, d, main, accent));
    else
        switch (kind) {
            case 'bed':
            case 'bunk': {
                const bunk = kind === 'bunk';
                legs(.24);
                board([w, .17, d], [0, .26, 0]);
                const levels = bunk ? [.4, 1.5] : [.4];
                for (const y of levels) {
                    board([w, .13, d], [0, y - .06, 0]);
                    soft([w * .9, .18, d * .92], [0, y + .08, 0], CREAM);
                    soft([w * .91, .085, d * .64], [0, y + .21, d * .13]);
                    box([w * .92, .22, .045], [0, y + .1, d * .46], main);
                    const np = w > 1.1 ? 2 : 1;
                    for (let i = 0; i < np; i++)
                        pillow((i - (np - 1) / 2) * w * .45, y + .23, -d * .3, w * .72 / np, d * .19);
                    if (variant === 'plaid' || variant === 'stripe')
                        for (let i = 0; i < 6; i++)
                            box([.018, .003, d * .62], [-w * .39 + i * w * .156, y + .255, d * .13], '#b5bc96');
                    if (variant === 'plaid')
                        for (let i = 0; i < 7; i++)
                            box([w * .88, .003, .015], [0, y + .257, -d * .14 + i * d * .09], '#a6af8b');
                    if (variant === 'stars')
                        for (let i = 0; i < 8; i++) {
                            const x = ((i % 3) - 1) * w * .28, z = -d * .08 + Math.floor(i / 3) * d * .19;
                            box([.045, .004, .012], [x, y + .26, z], '#ddc785');
                            box([.012, .004, .045], [x, y + .26, z], '#ddc785');
                        }
                    if (variant === 'heart') {
                        const z = d * .12;
                        const a = box([.1, .004, .17], [-.04, y + .26, z], CREAM);
                        a.rotation.y = -.7;
                        const b = box([.1, .004, .17], [.04, y + .26, z], CREAM);
                        b.rotation.y = .7;
                    }
                }
                const bh = bunk ? 2 : .95;
                for (const x of [-1, 1])
                    for (const z of [-1, 1]) {
                        box([.08, bh, .08], [x * (w / 2 - .04), bh / 2, z * (d / 2 - .04)], OAK);
                        ball([x * (w / 2 - .04), bh, z * (d / 2 - .04)], [.06, .06, .06], HONEY);
                    }
                board([w, .26, .09], [0, bunk ? 1.82 : .84, -d / 2 + .04]);
                board([w, .13, .09], [0, bunk ? 1.64 : .4, d / 2 - .04]);
                if (bunk) {
                    for (const z of [-d * .14, d * .16])
                        box([.045, 1.76, .055], [w * .48, .9, z], EDGE);
                    for (let i = 0; i < 7; i++)
                        rod([w * .48, .18 + i * .24, -d * .14], [w * .48, .18 + i * .24, d * .16], .025, HONEY);
                }
                break;
            }
            case 'tatami': {
                board([w, .12, d], [0, .08, 0], EDGE);
                box([w * .94, .035, d * .94], [0, .16, 0], main);
                for (let i = 0; i < 20; i++)
                    box([w * .92, .003, .009], [0, .18, -d * .45 + i * d * .047], accent);
                box([.045, .005, d * .94], [0, .185, 0], EDGE);
                soft([w * .63, .13, d * .7], [0, .26, .08], CREAM);
                pillow(0, .39, -d * .19, w * .47, d * .19);
                break;
            }
            case 'chair':
            case 'director': {
                const fw = Math.min(w, .8), fd = Math.min(d, .8);
                legs(.54, fw, fd);
                board([fw, .09, fd], [0, .57, 0]);
                soft([fw * .82, .07, fd * .82], [0, .65, .01]);
                for (const x of [-1, 1])
                    box([.06, .69, .065], [x * fw * .44, .94, -fd * .4], EDGE);
                board([fw, .09, .09], [0, 1.24, -fd * .4]);
                if (kind === 'director') {
                    soft([fw * .86, .32, .045], [0, 1.06, -fd * .4]);
                    for (const x of [-1, 1])
                        rod([x * fw * .43, .05, -fd * .36], [x * fw * .43, .52, fd * .36], .027);
                }
                else
                    for (let i = 0; i < 4; i++)
                        box([.045, .44, .04], [-fw * .3 + i * fw * .2, .98, -fd * .4], HONEY);
                break;
            }
            case 'armchair':
            case 'sofa':
            case 'corner': {
                const fd = Math.min(d, .94);
                if (variant !== 'rattan')
                    seat(w, fd, 0, kind === 'corner' ? -d * .23 : 0);
                if (kind === 'corner') {
                    seat(w * .31, d * .62, -w * .34, d * .19, false);
                }
                if (variant === 'rattan') {
                    const r = Math.min(w, fd) * .43;
                    legs(.34, r * 1.65, r * 1.65, .03);
                    cyl(r, .09, [0, .38, 0], OAK);
                    cyl(r * .84, .09, [0, .47, 0], '#62794b', r * .84, 'cloth');
                    for (let i = 0; i < 17; i++) {
                        const a = Math.PI + i * Math.PI / 16, x = Math.cos(a) * r, z = Math.sin(a) * r, top = .67 - Math.sin(a) * .42;
                        rod([x, .39, z], [x, top, z], .015, HONEY);
                        if (i > 0) {
                            const pa = Math.PI + (i - 1) * Math.PI / 16;
                            rod([Math.cos(pa) * r, .67 - Math.sin(pa) * .42, Math.sin(pa) * r], [x, top, z], .03, EDGE);
                        }
                    }
                    for (let i = 0; i < 5; i++) {
                        const m = mesh(new THREE.TorusGeometry(r, .008, 4, 24, Math.PI), [0, .5 + i * .05, 0], HONEY);
                        m.rotation.x = Math.PI / 2;
                    }
                }
                if (w > 1.1) {
                    const m = soft([.28, .28, .1], [w * .3, .74, -fd * .18], CREAM);
                    m.rotation.z = -.15;
                }
                break;
            }
            case 'office': {
                cyl(.055, .46, [0, .3, 0], METAL, .055, 'metal');
                for (let i = 0; i < 5; i++) {
                    const a = i * Math.PI * .4;
                    rod([0, .16, 0], [Math.cos(a) * .33, .07, Math.sin(a) * .33], .027, METAL, 'metal');
                    ball([Math.cos(a) * .33, .055, Math.sin(a) * .33], [.055, .055, .035], '#303837');
                }
                soft([w * .7, .13, d * .75], [0, .56, .02]);
                soft([w * .67, .58, .13], [0, .94, -d * .28]);
                for (const x of [-1, 1]) {
                    rod([x * w * .35, .52, 0], [x * w * .35, .78, 0], .025, METAL, 'metal');
                    soft([.09, .07, .38], [x * w * .35, .78, .01], accent);
                }
                break;
            }
            case 'stool':
            case 'barstool':
            case 'pouf': {
                const radius = Math.min(w, d) * .38, h = kind === 'barstool' ? .92 : kind === 'pouf' ? .36 : .5;
                if (kind !== 'pouf') {
                    legs(h - .08, radius * 1.65, radius * 1.65, .035);
                    ring(radius * .65, .018, [0, h * .36, 0], kind === 'barstool' ? METAL : EDGE);
                }
                cyl(radius, kind === 'pouf' ? h : .11, [0, kind === 'pouf' ? h / 2 : h, 0], main, radius * .98, 'cloth');
                ring(radius * .98, .013, [0, h - .02, 0], accent);
                if (variant === 'rattan')
                    for (let i = 0; i < 8; i++)
                        ring(radius, .009, [0, .04 + i * .04, 0], accent);
                else if (kind === 'pouf')
                    for (let i = 0; i < 8; i++) {
                        const a = i * Math.PI / 4;
                        rod([0, h + .003, 0], [Math.cos(a) * radius * .95, h + .003, Math.sin(a) * radius * .95], .006, accent);
                    }
                break;
            }
            case 'deckchair': {
                legs(.27, w * .85, d * .83);
                board([w * .9, .09, d * .95], [0, .32, 0]);
                soft([w * .81, .08, d * .59], [0, .41, d * .16]);
                const back = soft([w * .81, .09, d * .46], [0, .64, -d * .32]);
                back.rotation.x = .65;
                if (variant === 'stripe')
                    for (let i = 0; i < 4; i++) {
                        box([w * .065, .006, d * .58], [-w * .3 + i * w * .2, .455, d * .16], CREAM);
                        const m = box([w * .065, .006, d * .45], [-w * .3 + i * w * .2, .68, -d * .32], CREAM);
                        m.rotation.x = .65;
                    }
                break;
            }
            case 'bench': {
                legs(.47);
                board([w, .12, d * .85], [0, .51, 0]);
                soft([w * .94, .085, d * .72], [0, .61, .03]);
                for (const x of [-1, 1])
                    box([.065, 1.13, .065], [x * (w / 2 - .09), .57, -d * .36], EDGE);
                board([w, .25, .07], [0, 1.02, -d * .36]);
                break;
            }
            case 'booth': {
                for (const x of [-1, 1]) {
                    box([w * .23, .35, d], [x * w * .365, .2, 0], EDGE);
                    soft([w * .22, .17, d * .88], [x * w * .365, .45, 0]);
                    soft([.15, .65, d], [x * w * .47, .78, 0]);
                }
                cyl(.12, .69, [0, .36, 0], EDGE);
                board([w * .4, .13, d * .86], [0, .82, 0]);
                plant(0, .9, 0, .38);
                break;
            }
            case 'table':
            case 'roundtable':
            case 'desk':
            case 'workbench': {
                const fd = Math.min(d, kind === 'desk' || kind === 'workbench' ? .9 : d), h = variant === 'low' ? .46 : .88;
                if (kind === 'roundtable') {
                    const r = Math.min(w, fd) * .49;
                    cyl(r, .11, [0, h, 0]);
                    ring(r * .95, .017, [0, h + .056, 0], HONEY);
                    legs(h - .07, r * 1.5, r * 1.5);
                    plant(0, h + .06, 0, .38);
                }
                else
                    tabletop(h, w, fd);
                if (variant === 'gingham') {
                    box([w * .9, .013, fd * .9], [0, h + .07, 0], CREAM);
                    for (let i = 0; i < 9; i++) {
                        box([.052, .004, fd * .9], [-w * .4 + i * w * .1, h + .079, 0], main);
                        box([w * .9, .004, .052], [0, h + .082, -fd * .4 + i * fd * .1], main);
                    }
                    plant(0, h + .09, 0, .38);
                }
                else if (kind === 'table' && variant !== 'low')
                    plant(0, h + .07, 0, .45);
                if (kind === 'desk') {
                    for (const x of [-1, 1]) {
                        box([w * .3, .55, fd * .84], [x * w * .32, .47, 0], EDGE);
                        for (let i = 0; i < 2; i++)
                            drawer(x * w * .32, .36 + i * .24, w * .29, .21, fd * .43);
                    }
                    if (variant === 'computer') {
                        box([.59, .4, .055], [0, h + .34, -fd * .2], '#303b3b');
                        box([.52, .32, .015], [0, h + .35, -fd * .2 + .036], '#789b9f', 'glow');
                        rod([0, h, -fd * .2], [0, h + .15, -fd * .2], .025, METAL);
                        box([.5, .026, .17], [0, h + .09, fd * .18], '#687573');
                    }
                    else if (variant === 'vanity') {
                        const mirror = cyl(.34, .04, [0, h + .54, -fd * .24], '#a1bfc2', .34, 'metal');
                        mirror.rotation.x = Math.PI / 2;
                        ring(.35, .037, [0, h + .54, -fd * .21], OAK, false);
                        rod([0, h, -fd * .24], [0, h + .22, -fd * .24], .037);
                        bottle(w * .3, h + .07, 0, '#aa837b');
                    }
                    else {
                        box([w * .32, .02, fd * .45], [-w * .12, h + .075, 0], CREAM);
                        for (let i = 0; i < 4; i++)
                            box([w * .22, .003, .009], [-w * .12, h + .087, -.1 + i * .055], '#a39b83');
                        plant(w * .32, h + .065, -fd * .2, .36);
                    }
                }
                if (kind === 'workbench') {
                    if (variant === 'drafting') {
                        box([w * .65, .013, fd * .65], [0, h + .075, 0], '#4c7c96');
                        for (let i = 0; i < 8; i++) {
                            box([.008, .003, fd * .61], [-w * .28 + i * w * .08, h + .085, 0], '#8baebe');
                            box([w * .6, .003, .008], [0, h + .085, -fd * .26 + i * fd * .07], '#8baebe');
                        }
                    }
                    else if (variant === 'sewing') {
                        box([.6, .07, .32], [0, h + .13, 0], '#cecbbc');
                        box([.13, .33, .23], [.23, h + .31, 0], '#c7c5b6');
                        box([.52, .13, .22], [0, h + .48, 0], '#d9d5c6');
                        rod([-.23, h + .15, 0], [-.23, h + .42, 0], .01, METAL);
                        box([.3, .012, .3], [-.2, h + .12, .1], main);
                    }
                    else {
                        box([w, .75, .075], [0, h + .5, -fd * .45], EDGE);
                        for (let i = 0; i < 5; i++) {
                            const x = -w * .35 + i * w * .17;
                            rod([x, h + .15, -fd * .4], [x, h + .59, -fd * .4], .022, METAL, 'metal');
                            box([.1, .04, .025], [x, h + .56, -fd * .36], HONEY);
                        }
                    }
                }
                break;
            }
            case 'cabinet':
            case 'drawers':
            case 'wardrobe': {
                const fd = Math.min(d, .76), h = kind === 'wardrobe' ? 2.1 : variant === 'tall' ? 1.75 : variant === 'glass' ? 1.85 : variant === 'tv' ? .52 : .9;
                const open = variant === 'open' || variant === 'glass';
                cabinet(w, fd, h, kind !== 'drawers' && !open);
                if (open) {
                    for (const x of [-1, 1])
                        board([.095, h, fd], [x * (w / 2 - .04), h / 2, 0]);
                    if (variant === 'open') {
                        rod([-w * .41, h * .81, 0], [w * .41, h * .81, 0], .022, METAL, 'metal');
                        for (let i = 0; i < 5; i++) {
                            const x = -w * .32 + i * w * .16;
                            rod([x, h * .81, 0], [x, h * .7, 0], .012, BRASS);
                            soft([w * .13, h * .35, .13], [x, h * .51, 0], ['#bdb18b', '#64774f', '#59758b', '#996148', '#c2a57e'][i]);
                        }
                        board([w, .08, fd], [0, .25, 0]);
                    }
                    else {
                        for (let i = 0; i < 3; i++) {
                            const y = .25 + i * .48;
                            board([w, .07, fd], [0, y, 0]);
                            for (let k = 0; k < 4; k++) {
                                const x = -w * .32 + k * w * .21;
                                cyl(.095, .09, [x, y + .1, 0], CREAM);
                                ring(.08, .012, [x, y + .155, 0], '#8eaba3');
                            }
                        }
                        box([w * .86, h - .2, .018], [0, h / 2, fd / 2 + .02], '#a9c0bd', 'glass');
                        box([.045, h, .03], [0, h / 2, fd / 2 + .04], OAK);
                    }
                }
                if (kind === 'drawers') {
                    const cols = variant === 'nine' ? 3 : 1, rows = variant === 'tall' ? 5 : variant === 'nine' ? 3 : 2;
                    for (let i = 0; i < cols; i++)
                        for (let j = 0; j < rows; j++)
                            drawer((i - (cols - 1) / 2) * w * .94 / cols, .17 + (j + .5) * (h - .23) / rows, w * .9 / cols, (h - .27) / rows, fd / 2);
                    if (variant === 'plant')
                        plant(0, h + .06, 0, .5);
                }
                if (variant === 'tv') {
                    const screenWidth = w * .73, screenHeight = screenWidth * 9 / 16;
                    const screenBottom = h + .18, screenZ = -fd * .08;
                    for (const side of [-1, 1]) {
                        rod([side * screenWidth * .29, screenBottom + .04, screenZ], [side * screenWidth * .34, h + .08, screenZ + .12], .027, METAL, 'metal');
                        box([.22, .026, .19], [side * screenWidth * .34, h + .077, screenZ + .035], METAL, 'metal');
                    }
                    box([screenWidth, screenHeight, .065], [0, screenBottom + screenHeight / 2, screenZ], '#283537', 'metal');
                    box([screenWidth - .075, screenHeight - .075, .012], [0, screenBottom + screenHeight / 2, screenZ + .04], '#496468', 'metal');
                    // Quiet geometric scenery makes the screen readable without an image texture.
                    box([screenWidth - .09, screenHeight * .26, .006], [0, screenBottom + screenHeight * .19, screenZ + .049], '#63796b');
                    box([screenWidth - .09, screenHeight * .10, .007], [0, screenBottom + screenHeight * .10, screenZ + .054], '#92a491');
                    const sun = cyl(screenHeight * .075, .007, [screenWidth * .28, screenBottom + screenHeight * .75, screenZ + .051], '#d8c998');
                    sun.rotation.x = Math.PI / 2;
                    box([.009, .009, .004], [screenWidth * .43, screenBottom + .018, screenZ + .035], '#aad09f', 'glow');
                    box([.09, .023, .22], [w * .39, h + .075, fd * .15], METAL, 'metal');
                    plant(-w * .41, h + .06, fd * .03, .35);
                }
                break;
            }
            case 'bookshelf':
            case 'shelf': {
                const fd = Math.min(d, .68), h = variant === 'low' ? .96 : variant === 'wine' ? 1.34 : 2.05, rows = variant === 'low' ? 2 : 4;
                box([w, h, .07], [0, h / 2, -fd * .46], EDGE);
                for (const x of [-1, 1])
                    board([.1, h, fd], [x * (w / 2 - .04), h / 2, 0], variant === 'metal' ? METAL : OAK);
                for (let i = 0; i <= rows; i++) {
                    const y = .08 + i * (h - .14) / rows;
                    board([w, .08, fd], [0, y, 0]);
                    if (i === rows)
                        continue;
                    if (kind === 'bookshelf')
                        books(0, y + .04, .04, w * .82, w > 1 ? 9 : 5);
                    else if (variant === 'wine') {
                        for (const side of [-1, 1])
                            rod([side * w * .43, y + .07, 0], [-side * w * .43, y + (h - .14) / rows - .05, 0], .025);
                        for (let k = 0; k < 3; k++)
                            bottle(-w * .25 + k * w * .25, y + .05, .1);
                    }
                    else if (i % 2 === 0 && variant !== 'jars') {
                        for (let k = 0; k < 2; k++) {
                            box([w * .34, .24, fd * .7], [(-.23 + k * .46) * w, y + .17, 0], '#b39a70');
                            handle((-.23 + k * .46) * w, y + .17, fd * .36, .13);
                        }
                    }
                    else
                        for (let k = 0; k < 5; k++)
                            bottle(-w * .35 + k * w * .17, y + .045, 0, ['#798460', '#b19a66', '#638585'][k % 3]);
                }
                break;
            }
            case 'chest':
            case 'basket': {
                const fw = w * .83, fd = d * .8, h = .55;
                board([fw, h, fd], [0, h / 2, 0], main);
                board([fw * 1.04, .09, fd * 1.04], [0, h, 0], HONEY);
                if (kind === 'chest') {
                    for (const x of [-1, 1]) {
                        box([.07, h, fd + .014], [x * fw * .28, h / 2, 0], METAL);
                        box([.07, .01, fd], [x * fw * .28, h + .055, 0], METAL);
                    }
                    box([.11, .15, .04], [0, h * .68, fd / 2 + .03], BRASS);
                }
                else {
                    for (let i = 0; i < 9; i++) {
                        box([fw + .015, .015, fd + .015], [0, .04 + i * .052, 0], accent);
                    }
                    for (let i = 0; i < 8; i++)
                        box([.018, h, .025], [-fw * .44 + i * fw * .125, h / 2, fd / 2 + .02], HONEY);
                    box([fw * .82, .012, fd * .82], [0, h + .047, 0], EDGE);
                }
                break;
            }
            case 'coatrack': {
                cyl(.24, .07, [0, .04, 0], EDGE);
                rod([0, .08, 0], [0, 1.83, 0], .035);
                for (let i = 0; i < 6; i++) {
                    const a = i * Math.PI / 3, h = i % 2 ? 1.58 : 1.79;
                    rod([0, h - .18, 0], [Math.cos(a) * .24, h, Math.sin(a) * .24], .024);
                    ball([Math.cos(a) * .24, h, Math.sin(a) * .24], [.039, .039, .039], HONEY);
                }
                soft([.19, .56, .08], [.15, 1.12, .07], '#9d865c');
                break;
            }
            case 'mirror':
            case 'painting': {
                const fw = w * .81, h = kind === 'mirror' ? 1.77 : 1.05;
                box([fw, h, .09], [0, h / 2 + .1, 0], EDGE);
                box([fw - .07, h - .07, .03], [0, h / 2 + .1, .05], HONEY);
                box([fw - .14, h - .15, .02], [0, h / 2 + .1, .074], kind === 'mirror' ? '#a9c3c6' : '#aec2bd', kind === 'mirror' ? 'metal' : 'wood');
                if (kind === 'mirror') {
                    const r = box([.055, h * .72, .005], [fw * .17, h / 2 + .15, .088], '#d5e2dd');
                    r.rotation.z = -.14;
                    for (const x of [-1, 1])
                        box([.07, .22, .27], [x * fw * .42, .11, 0], EDGE);
                }
                else {
                    ball([fw * .2, h * .74, .09], [.085, .085, .01], '#dec78a');
                    box([fw * .81, h * .29, .013], [0, h * .35, .09], '#6b8552');
                    for (let i = 0; i < 3; i++) {
                        const m = box([.25, .24, .01], [-fw * .21 + i * fw * .2, h * .44, .095], ['#829986', '#8ca69c', '#5f7864'][i]);
                        m.rotation.z = .6;
                    }
                    box([fw * .8, .075, .018], [0, h * .19, .1], '#b6a16d');
                }
                break;
            }
            case 'screen': {
                for (let i = 0; i < 3; i++) {
                    const panel = new THREE.Group();
                    const start = g.children.length, px = (i - 1) * w * .32, pw = w * .315;
                    box([pw, 1.7, .07], [0, .9, 0], EDGE);
                    box([pw - .08, 1.59, .08], [0, .9, 0], main);
                    for (let j = 0; j < 5; j++)
                        box([pw - .05, .02, .09], [0, .25 + j * .3, 0], HONEY);
                    for (const x of [-1, 1])
                        box([.025, 1.6, .09], [x * pw * .22, .9, 0], HONEY);
                    const parts = g.children.slice(start);
                    parts.forEach(part => panel.add(part));
                    panel.position.x = px;
                    panel.rotation.y = i === 1 ? -.16 : .17;
                    g.add(panel);
                }
                break;
            }
            case 'sink':
            case 'counter':
            case 'coffee': {
                const fd = Math.min(d, .92);
                cabinet(w, fd, .9);
                if (kind === 'sink') {
                    box([w * .56, .032, fd * .69], [-w * .14, .986, 0], METAL, 'metal');
                    box([w * .49, .035, fd * .61], [-w * .14, 1, 0], '#83999a', 'metal');
                    box([w * .4, .014, fd * .5], [-w * .14, 1.02, 0], '#526c71');
                    rod([-w * .14, .98, -fd * .3], [-w * .14, 1.28, -fd * .3], .028, '#a9b9b5', 'metal');
                    rod([-w * .14, 1.28, -fd * .3], [-w * .14, 1.28, -.02], .028, '#a9b9b5', 'metal');
                    plant(w * .32, .97, 0, .35);
                }
                else if (kind === 'coffee') {
                    box([w * .53, .38, .38], [-w * .1, 1.2, -.08], '#77817c', 'metal');
                    box([w * .46, .22, .026], [-w * .1, 1.18, .125], METAL);
                    for (const x of [-.2, .12]) {
                        cyl(.055, .045, [x, 1.32, .16], '#d1d3bb').rotation.x = Math.PI / 2;
                        cyl(.062, .09, [x, 1.04, .19], CREAM);
                    }
                    box([w * .56, .035, .26], [-w * .1, .99, .14], '#97a39b', 'metal');
                    for (let i = 0; i < 3; i++)
                        cyl(.06, .09, [-w * .29 + i * .17, 1.45, -.1], CREAM);
                    bottle(w * .35, .97, -.05);
                }
                else if (variant === 'checkout') {
                    box([.45, .08, .36], [-w * .23, 1.02, .04], METAL);
                    box([.42, .31, .06], [-w * .23, 1.2, -.08], '#303a38');
                    box([.35, .22, .014], [-w * .23, 1.23, -.04], '#7e9e98', 'glow');
                    plant(w * .3, .97, 0, .38);
                }
                else if (variant === 'bar')
                    for (let i = 0; i < 8; i++)
                        bottle(-w * .37 + i * w * .11, .97, -.12, ['#536a41', '#986546', '#7b9b91'][i % 3]);
                else {
                    board([w * .4, .04, fd * .58], [-w * .15, .99, 0], HONEY);
                    plant(w * .32, .97, 0, .38);
                    box([.25, .025, .085], [-w * .14, 1.03, .08], '#b3bab0', 'metal').rotation.y = -.45;
                }
                break;
            }
            case 'stove': {
                box([w * .96, .91, d * .9], [0, .48, 0], main, 'metal');
                box([w, .065, d], [0, .96, 0], '#293131', 'metal');
                for (const x of [-1, 1])
                    for (const z of [-1, 1]) {
                        ring(w * .13, .02, [x * w * .23, 1, z * d * .23], '#68716a');
                        ring(w * .07, .012, [x * w * .23, 1, z * d * .23], '#101919');
                    }
                box([w * .78, .36, .025], [0, .43, d * .46], '#232e2d');
                box([w * .62, .22, .015], [0, .43, d * .48], '#8d673f', 'glow');
                handle(0, .68, d * .5, w * .65);
                for (let i = 0; i < 4; i++)
                    cyl(.04, .027, [-w * .31 + i * w * .21, .83, d * .48], '#9baba5', .04, 'metal').rotation.x = Math.PI / 2;
                break;
            }
            case 'fridge': {
                const fw = w * .92, fd = Math.min(d, .86);
                if (variant === 'glass') {
                    box([fw, 1.94, .045], [0, .99, -fd / 2], accent, 'metal');
                    for (const side of [-1, 1])
                        box([.045, 1.94, fd], [side * fw / 2, .99, 0], main, 'metal');
                    for (const y of [.07, 1.94])
                        box([fw, .11, fd], [0, y, 0], main, 'metal');
                    box([fw * .82, 1.57, .027], [0, 1.06, fd / 2 + .015], '#adc7c4', 'glass');
                    for (let i = 0; i < 4; i++) {
                        box([fw * .83, .035, fd * .75], [0, .3 + i * .38, 0], '#c4ccc0', 'metal');
                        for (let j = 0; j < 4; j++)
                            bottle(-fw * .29 + j * fw * .19, .32 + i * .38, .06, ['#b28157', '#709590', '#a8776b', '#819a6d'][j]);
                    }
                    handle(fw * .35, 1, fd * .53, .04);
                }
                else {
                    box([fw, 1.94, fd], [0, .99, 0], main, 'metal');
                    for (const [y, h] of [[.72, 1.32], [1.71, .61]]) {
                        box([fw * .94, h, .06], [0, y, fd / 2 + .025], '#e1e0d4', 'metal');
                        rod([fw * .32, y - .16, fd / 2 + .07], [fw * .32, y + .16, fd / 2 + .07], .017, METAL, 'metal');
                    }
                }
                break;
            }
            case 'display':
            case 'aquarium': {
                const fd = Math.min(d, .86), aquarium = kind === 'aquarium';
                cabinet(w, fd, .42);
                const y = .51, h = aquarium ? .85 : .6;
                for (const x of [-1, 1])
                    for (const z of [-1, 1])
                        rod([x * w * .48, y, z * fd * .47], [x * w * .48, y + h, z * fd * .47], .025, METAL, 'metal');
                box([w * .96, h, .018], [0, y + h / 2, fd * .47], '#accbca', 'glass');
                box([w * .96, .025, fd], [0, y + h, 0], '#c0d3ce', 'glass');
                for (const x of [-1, 1])
                    box([.018, h, fd], [x * w * .48, y + h / 2, 0], '#b1cbc7', 'glass');
                if (aquarium) {
                    box([w * .94, .05, fd * .9], [0, y + .01, 0], '#c6ad71');
                    box([w * .94, h * .92, .025], [0, y + h / 2, -fd * .44], '#659eaa');
                    for (let i = 0; i < 7; i++) {
                        const x = -w * .4 + i * w * .13;
                        rod([x, y, 0], [x, y + .22 + (i % 3) * .12, 0], .018, LEAF);
                    }
                    for (let i = 0; i < 4; i++) {
                        const x = -w * .32 + i * w * .2, fy = y + .35 + (i % 2) * .2;
                        ball([x, fy, .13], [.1, .055, .035], i % 2 ? '#d9a34b' : '#d9864b');
                        ball([x - .12, fy, .13], [.045, .075, .015], '#d3ae5a');
                    }
                    board([w, .06, fd], [0, y + h + .015, 0], METAL);
                }
                else {
                    for (let j = 0; j < 2; j++) {
                        const sy = y + .08 + j * .27;
                        box([w * .94, .027, fd * .94], [0, sy, 0], '#c4d2c8', 'metal');
                        for (let i = 0; i < 4; i++) {
                            const x = -w * .34 + i * w * .23;
                            cyl(.14, .017, [x, sy + .025, .05], CREAM);
                            cyl(.115, .11, [x, sy + .08, .05], variant === 'deli' ? ['#bc735e', '#77954b', '#ba9960', '#bd8880'][i] : ['#c6ad77', '#8b6049', '#cc9a80', '#e0c6a4'][i]);
                            if (variant !== 'deli') {
                                cyl(.116, .03, [x, sy + .15, .05], CREAM);
                                ball([x, sy + .18, .05], [.035, .035, .035], '#b05a43');
                            }
                        }
                    }
                }
                break;
            }
            case 'cart': {
                for (const x of [-1, 1])
                    for (const z of [-1, 1]) {
                        rod([x * w * .39, .1, z * d * .39], [x * w * .39, 1.06, z * d * .39], .025, METAL, 'metal');
                        const m = cyl(.06, .055, [x * w * .39, .07, z * d * .39], '#303b38');
                        m.rotation.z = Math.PI / 2;
                    }
                for (let i = 0; i < 3; i++)
                    board([w * .86, .06, d * .86], [0, .19 + i * .37, 0]);
                bottle(-w * .2, .97, 0);
                cyl(.1, .12, [w * .2, 1.03, 0], CREAM);
                break;
            }
            case 'fireplace': {
                const fd = Math.min(d, .85), h = variant === 'oven' ? 1.8 : 1.6;
                box([w, .18, fd], [0, .09, 0], accent);
                box([w * .79, h * .72, fd * .8], [0, h * .45, -.035], '#383c34');
                for (const side of [-1, 1])
                    for (let i = 0; i < 6; i++)
                        box([w * .19, h / 6 - .014, fd], [side * w * .405, .24 + i * h / 6, 0], i % 2 ? main : '#b2a88e');
                board([w, .16, fd], [0, h, 0], '#b8a284');
                box([w * .58, .39, .016], [0, .49, fd * .37], '#573c25');
                for (let i = 0; i < 5; i++) {
                    const x = (i - 2) * w * .09;
                    rod([x - .09, .29, .1], [x + .09, .29, .32], .05, EDGE);
                    ball([x, .46 + (i % 3) * .065, .21], [.055, .16 + i * .012, .04], i % 2 ? '#e4ad4f' : '#c87837');
                }
                box([.25, .38, .25], [0, h + .18, -.14], accent);
                break;
            }
            case 'plant':
            case 'flowers':
            case 'planter':
            case 'bonsai': {
                if (kind === 'plant') {
                    if (variant === 'stand') {
                        legs(.32, .55, .55, .023);
                        board([.55, .055, .55], [0, .34, 0]);
                        plant(0, .36, 0, .91);
                    }
                    else
                        plant(0, 0, 0, variant === 'palm' ? 1.4 : variant === 'bamboo' ? 1.2 : 1.05, variant);
                }
                else if (kind === 'flowers') {
                    plant(0, 0, 0, .65);
                    for (let i = 0; i < 7; i++)
                        bloom(Math.cos(i * 2.4) * .17, .63 + (i % 3) * .07, Math.sin(i * 2.4) * .15);
                }
                else if (kind === 'bonsai') {
                    box([w * .77, .16, d * .65], [0, .1, 0], '#4e5145');
                    rod([-.12, .19, 0], [.1, .63, 0], .05);
                    rod([.05, .53, 0], [-.24, .72, .06], .026);
                    for (let i = 0; i < 5; i++)
                        ball([(i % 3 - 1) * .16, .67 + Math.floor(i / 3) * .19, (i % 2) * .08], [.21, .1, .17], i % 2 ? '#809943' : LEAF);
                }
                else {
                    board([w, .34, d * .82], [0, .2, 0]);
                    for (let i = 0; i < 3; i++)
                        box([w + .008, .015, d * .83], [0, .1 + i * .1, 0], EDGE);
                    for (let i = 0; i < 10; i++) {
                        const x = -w * .42 + i * w * .09, y = .5 + (i % 3) * .06;
                        ball([x, y, -.04], [.16, .23, .17], i % 2 ? '#809d45' : LEAF);
                        if (variant === 'flowers' && i % 2 === 0)
                            bloom(x, y + .19, d * .21, i % 3 ? '#cb8864' : '#d2ac5d');
                    }
                }
                break;
            }
            case 'lamp':
            case 'lantern': {
                const h = variant === 'banker' ? .87 : kind === 'lantern' ? .88 : 1.77;
                cyl(.21, .055, [0, .04, 0], EDGE);
                rod([0, .06, 0], [0, h - .3, 0], .023, BRASS, 'metal');
                if (kind === 'lantern') {
                    box([.44, .56, .44], [0, .49, 0], main, 'glow');
                    for (const x of [-1, 1])
                        for (const z of [-1, 1])
                            box([.037, .72, .037], [x * .23, .5, z * .23], EDGE);
                    for (const y of [.18, .48, .8])
                        board([.51, .06, .51], [0, y, 0], EDGE);
                }
                else if (variant === 'banker') {
                    soft([.53, .21, .24], [0, h - .07, 0], main);
                    box([.41, .017, .2], [0, h - .183, 0], CREAM, 'glow');
                }
                else if (variant === 'paper') {
                    ball([0, h - .13, 0], [.28, .34, .28], CREAM);
                    for (let i = 0; i < 7; i++)
                        ring(.28 * Math.sin((i + 1) * Math.PI / 8), .007, [0, h - .4 + i * .09, 0], HONEY);
                }
                else {
                    cyl(.2, .4, [0, h, 0], CREAM, .34, 'glow');
                    ring(.34, .012, [0, h - .2, 0], HONEY);
                    ring(.2, .012, [0, h + .2, 0], HONEY);
                    for (let i = 0; i < 12; i++) {
                        const a = i * Math.PI / 6;
                        rod([Math.cos(a) * .34, h - .19, Math.sin(a) * .34], [Math.cos(a) * .2, h + .19, Math.sin(a) * .2], .004, '#cbb588');
                    }
                }
                break;
            }
            case 'rug':
            case 'roundrug': {
                if (kind === 'roundrug') {
                    const r = Math.min(w, d) * .48;
                    cyl(r, .015, [0, .015, 0], main);
                    for (let i = 1; i < 14; i++)
                        ring(r * i / 14, .006, [0, .025, 0], accent);
                }
                else {
                    box([w, .018, d], [0, .016, 0], accent);
                    box([w * .93, .006, d * .91], [0, .029, 0], CREAM);
                    box([w * .87, .008, d * .84], [0, .036, 0], main);
                    for (let i = 0; i < 12; i++) {
                        const x = -w * .47 + i * w * .085;
                        for (const side of [-1, 1])
                            box([.024, .012, .075], [x, .021, side * (d / 2 + .026)], CREAM);
                    }
                    for (let i = 0; i < 3; i++) {
                        const m = box([w * .13, .008, d * .16], [(i - 1) * w * .26, .046, 0], accent);
                        m.rotation.y = Math.PI / 4;
                    }
                    box([w * .75, .003, .012], [0, .047, -d * .32], HONEY);
                    box([w * .75, .003, .012], [0, .047, d * .32], HONEY);
                }
                break;
            }
            case 'clock': {
                const r = Math.min(w, d) * .37;
                const m = cyl(r, .1, [0, r + .07, 0], OAK);
                m.rotation.x = Math.PI / 2;
                const face = cyl(r * .84, .018, [0, r + .07, .059], CREAM);
                face.rotation.x = Math.PI / 2;
                ring(r * .95, .017, [0, r + .07, .06], HONEY, false);
                for (let i = 0; i < 12; i++) {
                    const a = i * Math.PI / 6;
                    ball([Math.sin(a) * r * .69, r + .07 + Math.cos(a) * r * .69, .078], [.01, .01, .004], EDGE);
                }
                rod([0, r + .07, .082], [0, r + .07 + r * .54, .082], .009);
                rod([0, r + .07, .084], [r * .43, r + .07, .084], .011);
                break;
            }
            case 'vase': {
                const points = [[0, 0], [.12, .02], [.21, .2], [.23, .37], [.13, .52], [.085, .59], [.095, .76], [.12, .78]].map(([x, y]) => new THREE.Vector2(x, y));
                mesh(new THREE.LatheGeometry(points, 16), [0, 0, 0], main);
                ring(.11, .015, [0, .78, 0], accent);
                for (let i = 0; i < 3; i++)
                    ring(.225 - i * .024, .012, [0, .24 + i * .1, 0], accent);
                break;
            }
            case 'fountain': {
                cyl(.39, .2, [0, .12, 0], accent);
                cyl(.36, .1, [0, .26, 0], main);
                cyl(.29, .015, [0, .32, 0], '#70a4a3');
                ring(.35, .04, [0, .31, 0], '#b2b4a1');
                cyl(.06, .51, [0, .56, 0], main);
                cyl(.22, .065, [0, .8, 0], main);
                ring(.2, .018, [0, .84, 0], accent);
                for (const x of [-1, 1])
                    rod([x * .15, .8, 0], [x * .19, .34, 0], .008, '#aad3ce');
                break;
            }
            case 'arcade': {
                box([w * .85, 1.62, d * .8], [0, .83, 0], main);
                box([w * .86, .28, d * .92], [0, 1.81, 0], accent);
                box([w * .69, .5, .035], [0, 1.36, d * .42], '#253637');
                box([w * .59, .39, .013], [0, 1.36, d * .445], '#4b8292', 'glow');
                box([w * .78, .065, d * .32], [0, .96, d * .33], METAL);
                rod([-.16, .99, d * .35], [-.16, 1.09, d * .35], .015);
                ball([-.16, 1.12, d * .35], [.045, .045, .045], '#a45d47');
                for (let i = 0; i < 3; i++)
                    cyl(.029, .018, [.05 + i * .07, 1.01, d * .36], ['#bd9454', '#bf6d5e', '#75935d'][i]);
                box([w * .31, .12, .025], [0, .45, d * .42], METAL);
                break;
            }
        }
    // Merge each material's parts: the detailed furniture costs a handful of draw calls.
    g.updateMatrixWorld(true);
    const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
    g.traverse(part => {
        if (!(part instanceof THREE.Mesh) || dynamicNodes.some(node => { let ancestor: THREE.Object3D | null = part; while (ancestor) {
            if (ancestor === node)
                return true;
            ancestor = ancestor.parent;
        } return false; }))
            return;
        const material = part.material as THREE.Material;
        const geometry = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone();
        geometry.applyMatrix4(part.matrixWorld);
        const list = batches.get(material) ?? [];
        list.push(geometry);
        batches.set(material, list);
        part.geometry.dispose();
    });
    g.clear();
    dynamicNodes.forEach(node => g.add(node));
    for (const [material, parts] of batches) {
        const merged = mergeGeometries(parts)!;
        const geometry = mergeVertices(merged);
        merged.dispose();
        parts.forEach(part => part.dispose());
        const m = new THREE.Mesh(geometry, material);
        m.name = `${id}-part-${g.children.length + 1}`;
        m.castShadow = !(material as THREE.MeshStandardMaterial).transparent;
        m.receiveShadow = true;
        g.add(m);
    }
    const bounds = new THREE.Box3().setFromObject(g), size = bounds.getSize(new THREE.Vector3());
    // Keep visible geometry inside the same footprint used for dragging and collisions.
    g.scale.set(Math.min(1, w / size.x), 1, Math.min(1, d / size.z));
    // Wall cabinets, mirrors and floating vanities keep their modeled mounting height.
    const baseElevation = bathroom ? Math.max(0, bounds.min.y) : 0;
    for (const part of g.children)
        part.position.y += baseElevation - bounds.min.y;
    g.userData.baseElevation = baseElevation;
    g.userData.kind = kind;
    if (["lamp", "lantern"].includes(kind)) {
        const light = new THREE.PointLight("#ffe2b3", 2.4, 4, 2);
        light.position.set(0, Math.max(.5, bounds.max.y - .2), 0);
        light.name = "furniture-light";
        g.add(light);
    }
    return g;
}
export function disposeFurnitureModel(model: THREE.Object3D) {
    const materials = new Set<THREE.Material>();
    model.traverse(part => { if (part instanceof THREE.Mesh || part instanceof THREE.LineSegments) {
        part.geometry.dispose();
        (Array.isArray(part.material) ? part.material : [part.material]).forEach(material => materials.add(material));
    } });
    materials.forEach(material => material.dispose());
}
