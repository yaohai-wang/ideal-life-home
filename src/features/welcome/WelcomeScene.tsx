import { t } from '../../i18n';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { RoomRecord } from '../../storage/db';
import type { EntryFrame } from './entry-scene';
import { createSeasonalExterior } from '../home/SeasonalExterior';
import { createPersonModel } from '../home/RoomPlayer';
import { createFurnitureModel } from '../home/FurnitureModels';
import { spaceMaterial, SPACE_PALETTE } from '../home/SpaceMaterials';
import { resolveEnvironment } from '../../room/house-layout';
/** One continuous 3D shot: shared character walks through a real hinged door. */
export function WelcomeScene({ frame, playing, environment, onReady }: {
    frame: EntryFrame;
    playing: boolean;
    environment?: RoomRecord['environment'];
    onReady?: () => void;
}) {
    const host = useRef<HTMLDivElement>(null), current = useRef({ frame, playing, environment });
    current.current = { frame, playing, environment };
    const refreshEnvironment = useRef<() => void>(undefined);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        const element = host.current;
        if (!element)
            return;
        let renderer: THREE.WebGLRenderer;
        try {
            renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
        }
        catch {
            setFailed(true);
            onReady?.();
            return;
        }
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.1;
        element.appendChild(renderer.domElement);
        const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(42, 1, .1, 140);
        const gardenRoom = () => ({ width: 8, height: 7, floors: 1, environment: current.current.environment } as RoomRecord);
        let garden = createSeasonalExterior(gardenRoom());
        scene.add(garden.group);
        scene.background = garden.sky;
        scene.fog = new THREE.Fog(garden.sky, 32, 75);
        const sun = new THREE.DirectionalLight(garden.sunColor, garden.sunIntensity);
        sun.position.copy(garden.sunPosition);
        sun.castShadow = true;
        sun.shadow.mapSize.set(1024, 1024);
        sun.shadow.camera.left = sun.shadow.camera.bottom = -14;
        sun.shadow.camera.right = sun.shadow.camera.top = 14;
        sun.shadow.normalBias = .04;
        const ambient = new THREE.HemisphereLight('#fff4df', '#a2af92', garden.ambientIntensity);
        scene.add(sun, ambient);
        const cottage = new THREE.Group();
        scene.add(cottage);
        const box = (parent: THREE.Object3D, size: [
            number,
            number,
            number
        ], point: [
            number,
            number,
            number
        ], color: string, rounded = true) => {
            const mesh = new THREE.Mesh(rounded ? new RoundedBoxGeometry(...size, 2, Math.min(.05, Math.min(...size) * .16)) : new THREE.BoxGeometry(...size), spaceMaterial(color));
            mesh.position.set(...point);
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            parent.add(mesh);
            return mesh;
        };
        box(cottage, [8.5, .35, 7.5], [0, -.18, 0], '#b3a58f');
        for (let z = -3.4; z < 3.4; z += .42)
            box(cottage, [7.8, .08, .4], [0, .03, z], z % .84 > .42 ? '#d8c4a4' : '#cdb895');
        const shell = new THREE.Group();
        cottage.add(shell);
        box(shell, [.22, 3.2, 7], [-4, 1.6, 0], '#e3d9c7');
        box(shell, [.22, 3.2, 7], [4, 1.6, 0], '#e3d9c7');
        box(shell, [8, 3.2, .22], [0, 1.6, -3.5], '#e9dec7');
        const facade = new THREE.Group();
        cottage.add(facade);
        box(facade, [3.1, 3.2, .25], [-2.45, 1.6, 3.5], '#eee4cd');
        box(facade, [3.1, 3.2, .25], [2.45, 1.6, 3.5], '#eee4cd');
        box(facade, [1.8, .65, .25], [0, 2.875, 3.5], '#eee4cd');
        for (const x of [-2.5, 2.5]) {
            box(facade, [1.32, 1.35, .16], [x, 1.78, 3.65], SPACE_PALETTE.oak);
            const glass = box(facade, [1.1, 1.13, .07], [x, 1.78, 3.75], '#aac0b7');
            glass.material = spaceMaterial('#cddbbd', 'glass', { opacity: .84 });
            box(facade, [.055, 1.14, .08], [x, 1.78, 3.8], '#f3ead7');
            box(facade, [1.1, .055, .08], [x, 1.78, 3.8], '#f3ead7');
            box(facade, [1.65, .2, .3], [x, 1, 3.8], SPACE_PALETTE.honey);
        }
        const hinge = new THREE.Group();
        hinge.position.set(-.9, 0, 3.55);
        cottage.add(hinge);
        box(hinge, [1.75, 2.5, .13], [.875, 1.25, 0], '#9caa8c');
        for (const y of [.65, 1.7])
            box(hinge, [1.36, .66, .035], [.875, y, .085], '#aaba96');
        box(hinge, [.065, .2, .12], [1.55, 1.15, .14], SPACE_PALETTE.brass);
        const roof = new THREE.Group();
        cottage.add(roof);
        for (const side of [-1, 1])
            for (let z = -3.85; z <= 3.85; z += .35) {
                const tile = box(roof, [4.8, .2, .33], [side * 2.2, 3.95, z], Math.round(z * 20) % 3 ? '#a67558' : '#b48466');
                tile.rotation.z = -side * .35;
            }
        box(roof, [.23, .22, 8], [0, 4.78, 0], '#bd9371');
        const gableShape = new THREE.Shape();
        gableShape.moveTo(-4, 3.2);
        gableShape.lineTo(4, 3.2);
        gableShape.lineTo(0, 4.72);
        gableShape.closePath();
        for (const z of [-3.5, 3.5]) {
            const gable = new THREE.Mesh(new THREE.ShapeGeometry(gableShape), spaceMaterial('#e6dcc6', 'wood', { side: THREE.DoubleSide }));
            gable.position.z = z;
            gable.castShadow = true;
            roof.add(gable);
        }
        box(cottage, [2.4, .16, 1], [0, -.05, 4.05], '#d8cdb5');
        // Curved flagstone path, mixed beds, a low fence, and shared furniture props.
        for (let i = 0; i < 8; i++) {
            const z = 4.65 + i * .49, x = Math.sin(i * .24) * .65;
            const stone = box(scene, [1.45, .07, .4], [x, -.31, z], '#d2c5ae');
            stone.rotation.y = Math.sin(i) * .06;
        }
        for (const side of [-1, 1]) {
            for (let i = 0; i < 6; i++) {
                const x = side * (1.6 + i * .5);
                box(scene, [.08, .75, .08], [x, .05, 6.7], '#d9d1b7');
            }
            box(scene, [2.7, .08, .07], [side * 2.9, .15, 6.7], '#e0d7bf');
            for (let i = 0; i < 3; i++) {
                const plant = createFurnitureModel(i === 1 ? 'flower' : 'fern', .7, .7);
                plant.position.set(side * (2.4 + i * .75), -.33, 4.5 + (i % 2) * .75);
                scene.add(plant);
            }
        }
        const furnishings = [['sofa', -2.35, -.8, 0], ['desk', 2.5, -1.7, Math.PI], ['fern', -3.1, -2.2, 0], ['lamp', 3, 1.1, 0]] as const;
        for (const [id, x, z, angle] of furnishings) {
            const model = createFurnitureModel(id);
            model.position.set(x, .07, z);
            model.rotation.y = angle;
            cottage.add(model);
        }
        const warm = new THREE.PointLight('#ffe1ab', 20, 12, 2);
        warm.position.set(0, 2.5, 0);
        cottage.add(warm);
        const { person, legs, knees, arms, body, ring, updateAppearance, updateAnimation, disposeAppearance } = createPersonModel();
        ring.visible = false;
        scene.add(person);
        let width = 0, height = 0, resized = true, lastFrame = -1;
        const stamp = () => { element.dataset.season = garden.season; element.dataset.sunHour = String(garden.hour); };
        let environmentKey = `${garden.season}:${Math.floor(garden.hour * 60)}`;
        stamp();
        refreshEnvironment.current = () => {
            const resolved = resolveEnvironment(gardenRoom());
            const key = `${resolved.season}:${Math.floor(resolved.hour * 60)}`;
            if (key === environmentKey)
                return;
            environmentKey = key;
            garden.group.removeFromParent();
            const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
            garden.group.traverse(object => { if (object instanceof THREE.Mesh) {
                geometries.add(object.geometry);
                (Array.isArray(object.material) ? object.material : [object.material]).forEach(material => materials.add(material));
            } });
            geometries.forEach(geometry => geometry.dispose());
            materials.forEach(material => material.dispose());
            garden = createSeasonalExterior(gardenRoom());
            scene.add(garden.group);
            scene.background = garden.sky;
            (scene.fog as THREE.Fog).color.copy(garden.sky);
            sun.position.copy(garden.sunPosition);
            sun.color.set(garden.sunColor);
            sun.intensity = garden.sunIntensity;
            ambient.intensity = garden.ambientIntensity;
            resized = true;
            stamp();
        };
        const environmentTimer = window.setInterval(() => refreshEnvironment.current?.(), 15000);
        const resize = () => { resized = true; width = element.clientWidth; height = element.clientHeight; renderer.setSize(width, height); camera.aspect = width / Math.max(height, 1); camera.updateProjectionMatrix(); };
        const observer = new ResizeObserver(resize);
        observer.observe(element);
        resize();
        let request = 0, disposed = false;
        const draw = () => {
            if (disposed)
                return;
            const { frame: f, playing: moving } = current.current;
            const appearanceChanged = updateAppearance();
            element.dataset.character = String(person.userData.character);
            if (lastFrame === f.elapsed && !resized && !appearanceChanged) {
                request = requestAnimationFrame(draw);
                return;
            }
            lastFrame = f.elapsed;
            resized = false;
            const walk = THREE.MathUtils.smoothstep(f.elapsed, 150, 2400), crossing = THREE.MathUtils.smoothstep(f.elapsed, 2400, 3450), inside = f.interior.walk;
            const mobile = width < 760, start = mobile ? new THREE.Vector3(13, 11, 19) : new THREE.Vector3(12, 9, 17);
            const destination = new THREE.Vector3(.1, 2.05, 2.7);
            camera.position.copy(start.lerp(destination, crossing));
            const aim = new THREE.Vector3(mobile ? 0 : -4.3, mobile ? 3.8 : 1.8, 0).lerp(new THREE.Vector3(0, 1.1, -2.7), crossing);
            camera.lookAt(aim);
            hinge.rotation.y = -f.doorOpen * Math.PI * .52;
            roof.visible = crossing < .68;
            facade.visible = crossing < .86;
            const z = walk < 1 ? 8 - walk * 4.25 : 3.75 - crossing * 1.45 - inside * 1.65;
            person.position.set((1 - walk) * .6, -.3 + walk * .37, z);
            person.rotation.y = Math.PI;
            const stepping = moving && (f.hero.walking || (inside > 0 && inside < 1));
            const phase = f.elapsed / 120;
            legs.forEach((leg, i) => { leg.rotation.x = stepping ? Math.sin(phase + i * Math.PI) * .43 : 0; });
            knees.forEach((knee, i) => { knee.rotation.x = stepping ? Math.max(0, -Math.sin(phase + i * Math.PI)) * .28 : 0; });
            arms.forEach((arm, i) => { arm.rotation.x = stepping ? Math.sin(phase + i * Math.PI) * -.28 : 0; });
            body.position.y = stepping ? Math.abs(Math.sin(phase)) * .025 : 0;
            updateAnimation(stepping, phase);
            element.dataset.playerModel = String(person.userData.model);
            element.dataset.playerAnimation = String(person.userData.animation);
            element.dataset.playerAnimationFrame = String(person.userData.animationFrame);
            element.dataset.playerFacing = person.rotation.y.toFixed(3);
            garden.setView('first-person', camera);
            renderer.render(scene, camera);
            request = requestAnimationFrame(draw);
        };
        draw();
        onReady?.();
        return () => { disposed = true; disposeAppearance(); clearInterval(environmentTimer); refreshEnvironment.current = undefined; cancelAnimationFrame(request); observer.disconnect(); const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>(); scene.traverse(object => { if (object instanceof THREE.Mesh) {
            geometries.add(object.geometry);
            (Array.isArray(object.material) ? object.material : [object.material]).forEach(material => materials.add(material));
        } }); geometries.forEach(geometry => geometry.dispose()); materials.forEach(material => material.dispose()); renderer.dispose(); renderer.domElement.remove(); };
    }, []);
    useEffect(() => { refreshEnvironment.current?.(); }, [environment]);
    return <><div ref={host} className="welcome__scene-layers welcome__scene-3d" role="img" aria-label={playing ? t("人物沿庭院石径走向小屋，推门进入温暖的三维房间。") : t("温暖木质小屋、树木、花圃与石径组成三维庭院，人物在门前等你回家。")} data-world="garden-3d"><span hidden data-door="automatic" data-open={frame.doorOpen === 1}/><span hidden data-interior-player="you" data-steps={frame.interior.steps}/></div>{failed && <p className="welcome__asset-error" role="status">{t("场景画面暂时无法显示，仍可进屋坐坐。")}</p>}</>;
}
