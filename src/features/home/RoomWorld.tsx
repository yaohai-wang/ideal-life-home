import { t, localized, useLocale } from '../../i18n';
import { createShadowUpdateCache } from "./ShadowUpdateCache";
import { pickWindowSurface, type WindowSceneSelection } from "./window-scene-selection";
import { pickWallStationSurface } from "./wall-station-scene";
import { wallStationPlacement } from "../../room/wall-station-placement";
import { createStationModels } from "./StationModels";
import { nearbyFurnitureAction, cabinetOpeningBlocked, furniturePose } from "../../room/furniture-interactions";
import { saveRoomEdit, type EditSnapshot } from "../../domain/room-edit";
import { getWindows } from "../../room/house-layout";
import { applyRegionMaterials } from "./RegionMaterials";
import { itemFootprint } from "../../room/placement-geometry";
import { useEffect, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { catalogById } from "../../config/catalog";
import type { ItemRecord, PhotoCamera, RoomRecord, StationPlacement } from "../../storage/db";
import { createCottageTexture } from "./RoomTextures";
import { createFurnitureModel as furniture } from "./FurnitureModels";
import { placementAtPoint } from "./placement-preview";
import { createRoomPlayer, type WalkDirection } from "./RoomPlayer";
import { ControlIcon } from "../../components/ControlIcon";
import { FLOOR_HEIGHT, getSeason, getStations, resolveEnvironment, STATION_DEFINITIONS, STATION_MOUNT_HEIGHT, stationMountHeight } from "../../room/house-layout";
import { createHouseArchitecture, type HouseArchitecture, type HouseCameraMode } from "./HouseArchitecture";
import "./house-scene.css";
import { createSeasonalExterior } from "./SeasonalExterior";
import { nearestStation } from "../../room/station-proximity";

export type Station =
  "vision" | "journal" | "shop" | "archive" | "future" | "gallery" | "wallet";
/** Capture values rather than live Three.js vectors, including first-person orientation. */
export function capturePhotoCamera(camera: THREE.PerspectiveCamera, orbitTarget: THREE.Vector3, mode: HouseCameraMode): PhotoCamera {
  const position = camera.getWorldPosition(new THREE.Vector3());
  const quaternion = camera.getWorldQuaternion(new THREE.Quaternion());
  const target = mode === 'first-person'
    ? position.clone().add(camera.getWorldDirection(new THREE.Vector3()))
    : orbitTarget.clone();
  return { position: position.toArray(), target: target.toArray(), mode, fov: camera.fov, aspect: camera.aspect, quaternion: quaternion.toArray() };
}
/** Both animation frames and the shutter restore visibility after cancelling previews. */
export function updateRoomModelVisibility(furniture: THREE.Group, stations: THREE.Group, stationWalls: ReadonlyMap<string, THREE.Object3D>, state: {
  mode: HouseCameraMode; floor: number; transitionFloor: number | null; hiddenItemId?: string; hiddenStationId?: string;
}) {
  const topFloor = Math.max(state.floor, state.transitionFloor ?? 1);
  for (const model of furniture.children) model.visible = (state.mode === 'house' || Number(model.userData.floorLevel ?? state.floor) <= topFloor)
    && !(state.hiddenItemId !== undefined && model.userData.itemId === state.hiddenItemId);
  for (const model of stations.children) {
    const wall = stationWalls.get(`${model.userData.floorLevel}:${model.userData.wallSide}`);
    model.visible = !(state.hiddenStationId !== undefined && model.userData.station === state.hiddenStationId) && !model.userData.inInventory && Boolean(wall?.visible)
      && (state.mode === 'house' || Number(model.userData.floorLevel) <= topFloor);
  }
}
export interface RoomControls {
  reset: () => void;
  beginStationPlacement?: (stationId: Station, onCommit: (station: StationPlacement) => Promise<boolean>, onEnd: () => void) => boolean;
  cancelStationPlacement?: () => void;
  setWindowSelectHandler?: (handler?: (selection: WindowSceneSelection) => void) => void;
  setRegionSelectHandler?: (handler?: (id: string) => void) => void;
  setEditHandler?: (handler?: (id: string, x: number, y: number) => void) => void;
  setCameraMode?: (mode: HouseCameraMode) => void;
  getCaptureMetadata?: () => { camera?: PhotoCamera; floorLevel: number; resolvedEnvironment?: { season: string; hour: number } };
  zoom: (direction: number) => void;
  capture: () => Promise<Blob>;
  previewPlacement: (
    itemId: string,
    clientX: number,
    clientY: number,
  ) => {
    inside: boolean;
    valid: boolean;
    reason?: string;
  };
  finishPlacement: (commit: boolean) => void;
  walk: (direction: WalkDirection, active: boolean) => void;
}
const stationInfo: {
  id: Station;
  title: string;
  subtitle: string;
  icon: string;
}[] = localized([
  { id: "vision", title: "愿景板", subtitle: "未来 1–2 年", icon: "✦" },
  { id: "journal", title: "今日手记", subtitle: "把今天告诉 AI", icon: "✎" },
  { id: "shop", title: "家具商店", subtitle: "让家一点点长大", icon: "▧" },
  { id: "archive", title: "生活档案", subtitle: "每一步都算数", icon: "▤" },
  { id: "future", title: "未来的家", subtitle: "看见理想生活", icon: "⌂" },
  { id: "gallery", title: "邻居的家", subtitle: "看看别人的灵感", icon: "❀" },
  { id: "wallet", title: "零钱包", subtitle: "记下生活收支", icon: "◉" },
]);

export function RoomWorld({
  room,
  items,
  activeFloor,
  editing,
  selectedId,
  onSelect,
  onPlace,
  onStation,
  controlsRef,
  onReady,
  movementEnabled,
  onFloorChange,
  quality = "auto", reducedMotion = false, planView = false, onEdit, initialPlayerPosition, onCameraModeChange,
}: {
  room: RoomRecord;
  items: ItemRecord[];
  activeFloor: number;
  editing: boolean;
  selectedId?: string;
  onSelect: (id: string) => void;
  onPlace: (id: string, x: number, y: number) => void;
  onStation: (station: Station) => void;
  controlsRef: RefObject<RoomControls | null>;
  onReady?: () => void;
  movementEnabled: boolean;
  onFloorChange: (floor: number) => void;
  quality?: "auto" | "high" | "standard"; reducedMotion?: boolean;
  /** A fitted overhead view for furnished floor-plan showcases. */
  planView?: boolean;
  /** Preview scenes can handle interactions without writing to the active save. */
  onEdit?: (candidate: EditSnapshot) => Promise<unknown>;
  initialPlayerPosition?: { x: number; z: number };
  onCameraModeChange?: (mode: HouseCameraMode) => void;
}) {
  const geometrySignature = JSON.stringify({ walls: room.walls ?? [], stairs: room.stairs, windows: room.windows?.map(({ open: _open, ...window }) => window) });
  const cameraMemory = useRef<{ position: THREE.Vector3; target: THREE.Vector3; mode: HouseCameraMode; fov: number } | null>(null);
  const windowSelect = useRef<((selection: WindowSceneSelection) => void) | undefined>(undefined);
  const regionSelect = useRef<((id: string) => void) | undefined>(undefined);
  const playerMemory = useRef<{ floor: number; x: number; z: number } | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const pins = useRef(new Map<Station, HTMLButtonElement>());
  const api = useRef({
    room,
    items,
    editing,
    activeFloor,
    selectedId,
    onSelect,
    onPlace,
    onStation,
    onReady,
    movementEnabled,
    onFloorChange,
    planView, onEdit, onCameraModeChange,
  });
  api.current = {
    room,
    items,
    editing,
    activeFloor,
    selectedId,
    onSelect,
    onPlace,
    onStation,
    onReady,
    movementEnabled,
    onFloorChange,
    planView, onEdit, onCameraModeChange,
  };
  const sceneRef = useRef<{
    scene: THREE.Scene;
    furniture: THREE.Group;
    stations: THREE.Group;
    stationModels: Map<Station, THREE.Group>;
    anchors: Map<Station, THREE.Vector3>;
    architecture: HouseArchitecture;
    woodTexture: THREE.Texture;

    grid: THREE.GridHelper;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    invalidate: () => void;
    cancelPlacement: () => void;
    setMode: (mode: HouseCameraMode) => void;
    stopPlayer: () => void;
    standPlayer: () => void;
    updateEnvironment: () => void;
  } | null>(null);
  const locale = useLocale();
  useEffect(() => {
    sceneRef.current?.renderer.domElement.setAttribute('aria-label', t('可旋转的三维房间'));
  }, [locale]);
  const [error, setError] = useState("");
  const [interactionHint, setInteractionHint] = useState("");
  const [interactionShortcut, setInteractionShortcut] = useState("E");
  const actionRef = useRef<(() => void) | undefined>(undefined);
  const editHandler = useRef<((id: string, x: number, y: number) => void) | undefined>(undefined);
  const [cameraMode, setCameraMode] = useState<HouseCameraMode>("room");
  const upSign = useRef<HTMLElement>(null);
  const downSign = useRef<HTMLElement>(null);
  const [changingFloor, setChangingFloor] = useState<number | null>(null);
  const [placementFeedback, setPlacementFeedback] = useState<{
    valid: boolean;
    text: string;
  } | null>(null);
  useEffect(() => {
    if (!host.current) return;
    setChangingFloor(null);
    const element = host.current;
    const scene = new THREE.Scene();
    const W = room.width,
      H = room.height;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: quality !== "standard",
        alpha: true,
        preserveDrawingBuffer: true,
      });
    } catch {
      setError("当前浏览器无法显示三维房间，请在支持 WebGL 的浏览器中打开。");
      api.current.onReady?.();
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.domElement.setAttribute("aria-label", t("可旋转的三维房间"));
    renderer.domElement.setAttribute("role", "img");
    renderer.domElement.tabIndex = 0;
    element.prepend(renderer.domElement);
    let dirty = true;
    const camera = new THREE.PerspectiveCamera(35, 1, 0.04, 200);
    let viewMode: HouseCameraMode = "room";
    let yaw = 0, pitch = -.04;
    let viewHeight = (api.current.activeFloor - 1) * FLOOR_HEIGHT;
    const fitted = new THREE.Vector3();
    const span = Math.max(W, H);
    const initial = new THREE.Vector3(span * 1.12, span * 1.06, span * 1.45);
    camera.position.copy(initial);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1 + viewHeight, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.075;
    controls.minPolarAngle = 0.35;
    controls.maxPolarAngle = 1.38;
    controls.minDistance = 12;
    controls.maxDistance = Math.max(60, span * 5);
    controls.enablePan = true;
    controls.panSpeed = 0.6;
    controls.rotateSpeed = 0.55;
    controls.maxTargetRadius = span;
    let exterior = createSeasonalExterior(room);
    scene.add(exterior.group);
    const exteriorFog = new THREE.Fog(exterior.sky, 58, 145);
    element.dataset.season = exterior.season;
    element.dataset.sunHour = String(exterior.hour);
    const ambient = new THREE.HemisphereLight("#f3f0e6", "#9c8e77", exterior.ambientIntensity); scene.add(ambient);
    const sun = new THREE.DirectionalLight(exterior.sunColor, exterior.sunIntensity);
    sun.position.copy(exterior.sunPosition);
    sun.target.position.set(0, ((room.floors ?? 1) - 1) * FLOOR_HEIGHT / 2, 0);
    sun.position.y += sun.target.position.y;
    scene.add(sun.target);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -span / 2 - 8;
    sun.shadow.camera.right = span / 2 + 8;
    sun.shadow.camera.top = span / 2 + 8;
    sun.shadow.camera.bottom = -span / 2 - 8;
    sun.shadow.camera.far = 220;
    sun.shadow.normalBias = .008;
    // Shadow bias is in clip-depth units: .001 over this range leaked light
    // through roughly 22 cm at ceiling/wall junctions.
    sun.shadow.bias = -0.00003;
    scene.add(sun);
    sun.shadow.autoUpdate = false;
    const shadowCache = createShadowUpdateCache();
    function renderScene() {
      const shadowChanged = shadowCache.needsUpdate(scene, camera, sun, renderer.shadowMap.type);
      sun.shadow.needsUpdate = sun.shadow.needsUpdate || !sun.shadow.map || shadowChanged;
      renderer.render(scene, camera);
    }
    let environmentKey = "";
    function updateEnvironment() {
      const resolved = resolveEnvironment(api.current.room);
      const key = `${resolved.season}:${Math.floor(resolved.hour * 60)}`;
      if (environmentKey === key) return; environmentKey = key;
      exterior.group.removeFromParent();
      const mats = new Set<THREE.Material>(); exterior.group.traverse(object => { if (object instanceof THREE.Mesh) { object.geometry.dispose(); (Array.isArray(object.material) ? object.material : [object.material]).forEach(material => mats.add(material)); } }); mats.forEach(material => material.dispose());
      exterior = createSeasonalExterior(api.current.room); scene.add(exterior.group);
      sun.position.copy(exterior.sunPosition); sun.position.y += sun.target.position.y; sun.color.set(exterior.sunColor); sun.intensity = exterior.sunIntensity; ambient.intensity = exterior.ambientIntensity;
      exteriorFog.color.copy(exterior.sky); if (viewMode === "first-person") scene.background = exterior.sky;
      element.dataset.season = exterior.season; element.dataset.sunHour = String(exterior.hour); dirty = true;
    }

    const woodTexture = createCottageTexture("wood");
    const floorTexture = createCottageTexture("planks");
    floorTexture.generateMipmaps = true;
    floorTexture.minFilter = THREE.LinearMipmapLinearFilter;
    floorTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const wallTexture = createCottageTexture("plaster");
    const gardenTexture = createCottageTexture("garden");
    const architecture = createHouseArchitecture(room, { wood: woodTexture, floor: floorTexture, wall: wallTexture, garden: gardenTexture });
    scene.add(architecture.group);
    const stationWalls = new Map<string, THREE.Object3D>();
    architecture.group.traverse(object => {
      if (object.userData.wallSide && !object.userData.shadowOnly) stationWalls.set(`${object.userData.floorLevel}:${object.userData.wallSide}`, object);
    });
    const { group: stations, models: stationModels } = createStationModels({ wood: woodTexture, garden: gardenTexture });
    scene.add(stations);
    const anchors = new Map<Station, THREE.Vector3>();
    const player = createRoomPlayer({
      scene, camera, host: element, canvas: renderer.domElement,
      initialPosition: playerMemory.current?.floor === api.current.activeFloor ? playerMemory.current : initialPlayerPosition,
      getContext: () => api.current,
      getSigns: () => ({ up: upSign.current, down: downSign.current }),
      onTransition: setChangingFloor,
    });
    let nearbyStation: Station | null = null;
    let interactionKey = "";
    let interacting = false;
    function updateInteraction() {
      if (!api.current.movementEnabled || api.current.editing) { if (interactionKey) { interactionKey = ""; setInteractionHint(""); actionRef.current = undefined; } return; }
      if (player.posture) { nearbyStation = null; if (interactionKey !== "stand") { interactionKey = "stand"; setInteractionHint("起身"); setInteractionShortcut("E"); actionRef.current = () => { player.stand(); dirty = true; }; } return; }
      const action = nearbyFurnitureAction(api.current.room, api.current.items, api.current.activeFloor, { x: player.group.position.x, z: player.group.position.z });
      // Keep a wall feature accessible even when its plaque hangs above usable furniture.
      const shortcut = nearbyStation ? "F" : "E";
      const key = action ? `${action.id}:${action.label}:${shortcut}` : "";
      if (key === interactionKey) return; interactionKey = key; setInteractionHint(action?.label ?? ""); setInteractionShortcut(shortcut);
      actionRef.current = action ? () => {
        if (interacting) return;
        const state = api.current, item = state.items.find(item => item.id === action.id);
        if ((action.kind === "sit" || action.kind === "lie") && item) {
          const pose = furniturePose(item, action.kind, { x: player.group.position.x + state.room.width / 2, y: player.group.position.z + state.room.height / 2 });
          const anchor = new THREE.Vector3(pose.x - state.room.width / 2, (state.activeFloor - 1) * FLOOR_HEIGHT + pose.y, pose.z - state.room.height / 2);
          player.pose(action.kind, anchor, pose.angle, item.id); dirty = true; return;
        }
        if (action.kind === "door" && item && !item.interaction?.doorOpen && cabinetOpeningBlocked(state.room, state.items, item, { x: player.group.position.x, z: player.group.position.z })) { setError("柜门前没有足够空间，请退开或调整附近家具。"); return; }
        interacting = true;
        const candidateRoom = action.kind === "window" ? { ...state.room, windows: getWindows(state.room).map(window => window.id === action.id ? { ...window, open: !window.open } : window) } : state.room;
        const candidateItems = item ? state.items.map(entry => entry.id === item.id ? { ...entry, interaction: { ...entry.interaction, ...(action.kind === "door" ? { doorOpen: !entry.interaction?.doorOpen } : { lightOn: entry.interaction?.lightOn === false }) } } : entry) : state.items;
        const candidate = { room: candidateRoom, items: candidateItems };
        const save = state.onEdit ? state.onEdit(candidate) : saveRoomEdit({ chapterId: state.room.chapterId, expectedRevision: state.room.revision, candidate });
        void save.catch(cause => setError(cause.message)).finally(() => { interacting = false; interactionKey = ""; dirty = true; });
      } : undefined;
    }
    const furnitureGroup = new THREE.Group();
    scene.add(furnitureGroup);
    const grid = new THREE.GridHelper(
      Math.max(W, H),
      Math.max(W, H),
      "#758b70",
      "#b9baa0",
    );
    grid.position.y = 0.082;
    grid.visible = false;
    scene.add(grid);
    const ray = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(api.current.activeFloor - 1) * FLOOR_HEIGHT);
    let gesture: { pointerId: number; x: number; y: number; lastX: number; lastY: number } | null = null;
    let nativeDrag: {
      itemId: string;
      offset: THREE.Vector3;
      started: boolean;
    } | null = null;
    let placement: {
      itemId: string;
      floorLevel: number;
      group: THREE.Group;
      fill: THREE.MeshBasicMaterial;
      outline: THREE.LineBasicMaterial;
      inside: boolean;
      valid: boolean;
      x: number;
      y: number;
      clientX: number;
      clientY: number;
      offset?: THREE.Vector3;
    } | null = null;
    let wallPlacement: {
      id: Station; floor: number; ghost: THREE.Group; outline: THREE.BoxHelper;
      candidate?: ReturnType<typeof wallStationPlacement>; saving: boolean;
      client?: { x: number; y: number };
      onCommit: (station: StationPlacement) => Promise<boolean>; onEnd: () => void;
    } | null = null;
    const feedback = (valid: boolean, text: string) => {
      setPlacementFeedback((previous) =>
        previous?.valid === valid && previous.text === text
          ? previous
          : { valid, text },
      );
    };
    const cast = (clientX: number, clientY: number) => {
      plane.constant = -(api.current.activeFloor - 1) * FLOOR_HEIGHT;
      const bounds = renderer.domElement.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return false;
      pointer.set(
        ((clientX - bounds.left) / bounds.width) * 2 - 1,
        (-(clientY - bounds.top) / bounds.height) * 2 + 1,
      );
      ray.setFromCamera(pointer, camera);
      return (
        clientX >= bounds.left &&
        clientX <= bounds.right &&
        clientY >= bounds.top &&
        clientY <= bounds.bottom
      );
    };
    const disposePreview = (group: THREE.Group) => {
      group.traverse((object) => {
        if (!(
          object instanceof THREE.Mesh || object instanceof THREE.LineSegments
        ))
          return;
        object.geometry.dispose();
        for (const mat of Array.isArray(object.material)
          ? object.material
          : [object.material])
          mat.dispose();
      });
      scene.remove(group);
    };
    function finishPlacement(commit: boolean) {
      const candidate = placement;
      if (candidate && commit) {
        // Recheck the current inventory before writing: another tab may have changed the layout.
        const check = placementAtPoint(
          api.current.room,
          api.current.items,
          candidate.itemId,
          candidate.floorLevel,
          candidate.group.position.x,
          candidate.group.position.z,
        );
        candidate.valid =
          candidate.valid &&
          check.valid &&
          candidate.floorLevel === api.current.activeFloor &&
          api.current.editing;
      }
      placement = null;
      nativeDrag = null;
      const pointerId = gesture?.pointerId;
      gesture = null;
      if (
        pointerId !== undefined &&
        renderer.domElement.hasPointerCapture(pointerId)
      )
        renderer.domElement.releasePointerCapture(pointerId);
      if (candidate) disposePreview(candidate.group);
      for (const model of furnitureGroup.children) model.visible = true;
      controls.enabled = viewMode !== "first-person";
      renderer.domElement.style.cursor = api.current.editing ? "grab" : "";
      delete element.dataset.placementState;
      delete element.dataset.placementItem;
      delete element.dataset.placementX;
      delete element.dataset.placementY;
      setPlacementFeedback(null);
      dirty = true;
      if (commit && candidate?.inside && candidate.valid)
        (editHandler.current ?? api.current.onPlace)(candidate.itemId, candidate.x, candidate.y);
    }
    function finishStationPlacement() {
      const pending = wallPlacement;
      if (!pending) return;
      wallPlacement = null;
      scene.remove(pending.ghost, pending.outline);
      pending.ghost.traverse(object => {
        if (object instanceof THREE.Mesh) for (const mat of Array.isArray(object.material) ? object.material : [object.material]) mat.dispose();
      });
      pending.outline.geometry.dispose();
      (pending.outline.material as THREE.Material).dispose();
      delete element.dataset.wallPlacement;
      delete element.dataset.wallPlacementState;
      delete element.dataset.wallPlacementSide;
      delete element.dataset.wallPlacementOffset;
      delete element.dataset.wallPlacementHeight;
      renderer.domElement.style.cursor = api.current.editing ? "grab" : "";
      controls.enabled = viewMode !== "first-person";
      gesture = null;
      setPlacementFeedback(null);
      dirty = true;
      pending.onEnd();
    }
    function updateStationPreview(clientX: number, clientY: number) {
      const pending = wallPlacement;
      if (!pending || pending.saving) return;
      pending.client = { x: clientX, y: clientY };
      pending.candidate = undefined;
      pending.ghost.visible = pending.outline.visible = false;
      element.dataset.wallPlacementState = "invalid";
      delete element.dataset.wallPlacementSide;
      delete element.dataset.wallPlacementOffset;
      delete element.dataset.wallPlacementHeight;
      if (!api.current.editing || pending.floor !== api.current.activeFloor) { finishStationPlacement(); return; }
      const surface = cast(clientX, clientY) && pickWallStationSurface(ray, [architecture.group, furnitureGroup, stations, player.group], api.current.room, api.current.activeFloor, pending.id);
      if (!surface) { feedback(false, t("点击当前楼层可见的墙面，避开窗户和遮挡。")); dirty = true; return; }
      const result = wallStationPlacement(api.current.room, api.current.items, pending.id, pending.floor, surface.side, surface.offset, surface.mountHeight);
      pending.candidate = result;
      pending.ghost.position.set(result.station.x - api.current.room.width / 2, (pending.floor - 1) * FLOOR_HEIGHT + stationMountHeight(result.station) - STATION_MOUNT_HEIGHT, result.station.y - api.current.room.height / 2);
      pending.ghost.rotation.y = -(result.station.rotation ?? 0) * Math.PI / 180;
      pending.ghost.visible = pending.outline.visible = true;
      pending.ghost.updateMatrixWorld(true);
      pending.outline.update();
      (pending.outline.material as THREE.LineBasicMaterial).color.set(result.valid ? "#76b760" : "#d05d4e");
      pending.ghost.traverse(object => { if (object instanceof THREE.Mesh) for (const mat of Array.isArray(object.material) ? object.material : [object.material]) {
        if (mat instanceof THREE.MeshStandardMaterial) { mat.emissive.set(result.valid ? "#315629" : "#a22416"); mat.emissiveIntensity = .18; }
      } });
      element.dataset.wallPlacementState = result.valid ? "valid" : "invalid";
      element.dataset.wallPlacementSide = surface.side;
      element.dataset.wallPlacementOffset = String(surface.side === "north" || surface.side === "south" ? result.station.x : result.station.y);
      element.dataset.wallPlacementHeight = String(stationMountHeight(result.station));
      feedback(result.valid, result.valid ? t("点击放在这里 · Esc 取消") : result.reason ?? t("点击当前楼层可见的墙面，避开窗户和遮挡。"));
      dirty = true;
    }
    function beginStationPlacement(id: Station, onCommit: (station: StationPlacement) => Promise<boolean>, onEnd: () => void) {
      if (!api.current.editing || !stationModels.has(id)) return false;
      finishPlacement(false);
      finishStationPlacement();
      const ghost = stationModels.get(id)!.clone(true);
      ghost.traverse(object => { if (object instanceof THREE.Mesh) {
        object.material = Array.isArray(object.material) ? object.material.map(mat => mat.clone()) : object.material.clone();
        object.castShadow = false;
        for (const mat of Array.isArray(object.material) ? object.material : [object.material]) { mat.transparent = true; mat.opacity = .74; mat.depthWrite = false; }
      } });
      const outline = new THREE.BoxHelper(ghost, "#76b760");
      ghost.visible = outline.visible = false;
      scene.add(ghost, outline);
      wallPlacement = { id, floor: api.current.activeFloor, ghost, outline, saving: false, onCommit, onEnd };
      element.dataset.wallPlacement = id;
      element.dataset.wallPlacementState = "waiting";
      renderer.domElement.style.cursor = "crosshair";
      feedback(true, t("移动鼠标预览，点击墙面放置；拖动画面转向，Esc 取消。"));
      dirty = true;
      return true;
    }
    async function commitStationPlacement(clientX: number, clientY: number) {
      const pending = wallPlacement;
      if (!pending || pending.saving) return;
      // Recast and validate against current room state immediately before saving.
      updateStationPreview(clientX, clientY);
      if (!pending.candidate?.valid) return;
      pending.saving = true;
      controls.enabled = false;
      feedback(true, t("保存中…"));
      try {
        const saved = await pending.onCommit(pending.candidate.station);
        if (wallPlacement !== pending) return;
        if (saved) finishStationPlacement();
        else { pending.saving = false; controls.enabled = true; feedback(false, t("保存失败，修改尚未生效。")); }
      } catch {
        if (wallPlacement === pending) { pending.saving = false; controls.enabled = true; feedback(false, t("保存失败，修改尚未生效。")); }
      }
    }
    function previewPlacement(
      itemId: string,
      clientX: number,
      clientY: number,
      offset?: THREE.Vector3,
    ) {
      const item = api.current.items.find((entry) => entry.id === itemId);
      const definition = item && catalogById.get(item.catalogId);
      if (
        !api.current.editing ||
        !definition ||
        !definition.width ||
        !definition.height
      ) {
        finishPlacement(false);
        return {
          inside: false,
          valid: false,
          reason: t("请在布置房间中拖入家具。"),
        };
      }
      if (placement && placement.itemId !== itemId) finishPlacement(false);
      const footprint = itemFootprint(item!);
      if (!placement) {
        const group = new THREE.Group();
        const ghost = furniture(
          item!.catalogId,
          definition.width * 0.9,
          definition.height * 0.9,
        );
        ghost.traverse((object) => {
          if (object instanceof THREE.Mesh) {
            object.castShadow = false;
            for (const mat of Array.isArray(object.material)
              ? object.material
              : [object.material]) {
              mat.transparent = true;
              mat.opacity = 0.62;
              mat.depthWrite = false;
            }
          }
          if (object instanceof THREE.Light) object.intensity = 0;
        });
        ghost.rotation.y = -(item!.rotation ?? 0) * Math.PI / 180;
        group.add(ghost);
        const fill = new THREE.MeshBasicMaterial({
          color: "#67b85a",
          transparent: true,
          opacity: 0.34,
          depthWrite: false,
        });
        const plate = new THREE.Mesh(
          new THREE.PlaneGeometry(footprint.width, footprint.depth),
          fill,
        );
        plate.rotation.x = -Math.PI / 2;
        plate.position.y = 0.11;
        group.add(plate);
        const outline = new THREE.LineBasicMaterial({
          color: "#a9ef7c",
          depthTest: false,
          transparent: true,
          opacity: 0.95,
        });
        const borderGeometry = new THREE.BoxGeometry(
          footprint.width,
          0.035,
          footprint.depth,
        );
        const edges = new THREE.EdgesGeometry(borderGeometry);
        borderGeometry.dispose();
        const border = new THREE.LineSegments(edges, outline);
        border.position.y = 0.12;
        border.renderOrder = 10;
        group.add(border);
        scene.add(group);
        placement = {
          itemId,
          floorLevel: api.current.activeFloor,
          group,
          fill,
          outline,
          inside: false,
          valid: false,
          x: 0,
          y: 0,
          clientX,
          clientY,
        };
      }
      const insideCanvas =
        cast(clientX, clientY) &&
        document.elementFromPoint(clientX, clientY) === renderer.domElement;
      const point = ray.ray.intersectPlane(plane, new THREE.Vector3());
      const inside = insideCanvas && Boolean(point);
      placement.clientX = clientX;
      placement.clientY = clientY;
      placement.offset = offset?.clone();
      placement.inside = inside;
      placement.group.visible = inside;
      controls.enabled = false;
      renderer.domElement.style.cursor = "grabbing";
      for (const model of furnitureGroup.children)
        if (model.userData.itemId === itemId) model.visible = !inside;
      if (!inside || !point) {
        placement.valid = false;
        element.dataset.placementState = "outside";
        element.dataset.placementItem = itemId;
        delete element.dataset.placementX;
        delete element.dataset.placementY;
        feedback(false, t("拖到房间的空位，松手即可放入 · Esc 取消"));
        dirty = true;
        return { inside: false, valid: false, reason: t("请拖到房间内的空位。") };
      }
      if (offset) point.add(offset);
      const result = placementAtPoint(
        api.current.room,
        api.current.items,
        itemId,
        api.current.activeFloor,
        point.x,
        point.z,
      );
      placement.x = result.x;
      placement.y = result.y;
      placement.valid = result.valid;
      placement.group.position.set(
        result.x + footprint.width / 2 - W / 2,
        (api.current.activeFloor - 1) * FLOOR_HEIGHT,
        result.y + footprint.depth / 2 - H / 2,
      );
      placement.fill.color.set(result.valid ? "#67b85a" : "#e05247");
      placement.outline.color.set(result.valid ? "#b7f38d" : "#ff8877");
      element.dataset.placementState = result.valid ? "valid" : "invalid";
      element.dataset.placementItem = itemId;
      element.dataset.placementX = String(result.x);
      element.dataset.placementY = String(result.y);
      feedback(
        result.valid,
        result.valid ? t("松手放在这里 · Esc 取消") : result.reason!,
      );
      dirty = true;
      return { inside: true, valid: result.valid, reason: result.reason };
    }
    const cancel = () => { finishPlacement(false); finishStationPlacement(); };
    function updateSceneVisibility() {
      architecture.setView(api.current.activeFloor, viewMode, camera, player.transitionFloor, controls.target);
      exterior.setView(viewMode, camera);
      exterior.group.visible = viewMode !== "room" || !api.current.planView;
      updateRoomModelVisibility(furnitureGroup, stations, stationWalls, {
        mode: viewMode, floor: api.current.activeFloor, transitionFloor: player.transitionFloor,
        hiddenItemId: placement?.inside ? placement.itemId : undefined,
        hiddenStationId: wallPlacement?.ghost.visible ? wallPlacement.id : undefined,
      });
    }
    const lostCapture = (event: PointerEvent) => {
      if (!wallPlacement && event.pointerId === gesture?.pointerId) cancel();
    };
    function fitPlanView() {
      controls.minPolarAngle = .001;
      controls.target.set(0, viewHeight, 0);
      const halfHeight = Math.max(H / 2 + 1, (W / 2 + 1) / camera.aspect);
      const distance = halfHeight / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      camera.position.set(0, viewHeight + distance, distance * .035);
      controls.update();
    }
    function changeMode(mode: HouseCameraMode) {
      cancel();
      player.stop(); viewMode = mode;
      element.dataset.cameraMode = mode;
      controls.enabled = mode !== "first-person";
      controls.minPolarAngle = .35;
      player.group.visible = mode !== "first-person";
      scene.background = mode === "first-person" ? exterior.sky : null;
      scene.fog = mode === "first-person" ? exteriorFog : null;
      camera.fov = mode === "first-person" ? 70 : 35;
      camera.updateProjectionMatrix();
      if (mode === "first-person") {
        yaw = 0; pitch = -.04;
      } else {
        viewHeight = mode === "house" ? ((api.current.room.floors ?? 1) - 1) * FLOOR_HEIGHT / 2 : (api.current.activeFloor - 1) * FLOOR_HEIGHT;
        controls.target.set(0, viewHeight + 1, 0);
        camera.position.copy(fitted).add(new THREE.Vector3(0, viewHeight, 0));
        if (mode === "house") {
          const offset = camera.position.clone().sub(controls.target).multiplyScalar(1.12);
          offset.y = Math.hypot(offset.x, offset.z) * .3;
          camera.position.copy(controls.target).add(offset);
        }
        controls.update();
        if (mode === "room" && api.current.planView) fitPlanView();
      }
      dirty = true;
    }
    sceneRef.current = {
      updateEnvironment,
      stopPlayer: player.stop,
      standPlayer: player.stand,
      setMode: changeMode,
      scene,
      furniture: furnitureGroup,
      stations, stationModels, anchors, architecture,
      woodTexture,
      grid,
      camera,
      renderer,
      controls,
      invalidate: () => {
        dirty = true;
      },
      cancelPlacement: cancel,
    };
    controlsRef.current = {
      beginStationPlacement,
      cancelStationPlacement: finishStationPlacement,
      setWindowSelectHandler: handler => { windowSelect.current = handler; },
      setRegionSelectHandler: handler => { regionSelect.current = handler; },
      setEditHandler: (handler) => { editHandler.current = handler; },
      setCameraMode: (mode) => { changeMode(mode); setCameraMode(mode); },
      getCaptureMetadata: () => ({ camera: capturePhotoCamera(camera, controls.target, viewMode), floorLevel: api.current.activeFloor, resolvedEnvironment: resolveEnvironment(api.current.room) }),
      walk: player.press,
      previewPlacement,
      finishPlacement,
      reset: () => changeMode(viewMode),
      zoom: (direction) => {
        cancel();
        if (viewMode === "first-person") {
          camera.fov = Math.max(45, Math.min(95, camera.fov * (direction > 0 ? .88 : 1.12)));
          camera.updateProjectionMatrix(); dirty = true; return;
        }
        camera.position
          .sub(controls.target)
          .multiplyScalar(direction > 0 ? 0.88 : 1.12)
          .add(controls.target);
        controls.update();
      },
      capture: () =>
        new Promise((resolve, reject) => {
          cancel();
          updateSceneVisibility();
          const background = scene.background;
          scene.background = new THREE.Color("#ecdfbc");
          renderScene();
          renderer.domElement.toBlob(
            (blob) =>
              blob ? resolve(blob) : reject(new Error(t("房间截图失败。"))),
            "image/png",
          );
          scene.background = background;
          dirty = true;
        }),
    };
    const resize = () => {
      finishPlacement(false);
      if (wallPlacement) { wallPlacement.ghost.visible = wallPlacement.outline.visible = false; wallPlacement.candidate = undefined; wallPlacement.client = undefined; renderer.domElement.style.cursor = "crosshair"; feedback(true, t("移动鼠标预览，点击墙面放置；拖动画面转向，Esc 取消。")); }
      const { width, height } = element.getBoundingClientRect();
      if (!width || !height) return;
      renderer.setSize(width, height);
      camera.aspect = width / height;
      if (viewMode !== "first-person") {
        camera.position.copy(initial).add(new THREE.Vector3(0, viewHeight, 0))
          .sub(controls.target).multiplyScalar(Math.max(1, 1.22 / camera.aspect)).add(controls.target);
        fitted.copy(camera.position).y -= viewHeight;
        if (viewMode === "room" && api.current.planView) fitPlanView();
      }
      camera.updateProjectionMatrix();
      dirty = true;
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    const findData = (
      object: THREE.Object3D,
      key: string,
    ): string | undefined => {
      let target: THREE.Object3D | null = object;
      while (target) {
        if (target.userData[key]) return target.userData[key];
        target = target.parent;
      }
      return undefined;
    };
    const start = (event: PointerEvent) => {
      if (event.button !== 0 || !event.isPrimary) return;
      if (placement) cancel();
      gesture = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY, lastX: event.clientX, lastY: event.clientY,
      };
      if (wallPlacement) { updateStationPreview(event.clientX, event.clientY); return; }
      if (viewMode === "first-person") { renderer.domElement.setPointerCapture(event.pointerId); return; }
      cast(event.clientX, event.clientY);
      if (!api.current.editing || windowSelect.current) return;
      const hit = ray
        .intersectObjects(furnitureGroup.children.filter((child) => child.userData.floorLevel === api.current.activeFloor), true)
        .find((intersection) =>
          Boolean(findData(intersection.object, "itemId")),
        );
      const itemId = hit && findData(hit.object, "itemId");
      if (!itemId) return;
      const model = furnitureGroup.children.find(
        (child) => child.userData.itemId === itemId,
      );
      const point = ray.ray.intersectPlane(plane, new THREE.Vector3());
      if (!model || !point) return;
      nativeDrag = {
        itemId,
        offset: model.position.clone().sub(point),
        started: false,
      };
      api.current.onSelect(itemId);
      controls.enabled = false;
      renderer.domElement.setPointerCapture(event.pointerId);
    };
    const move = (event: PointerEvent) => {
      if (wallPlacement) { updateStationPreview(event.clientX, event.clientY); return; }
      if (viewMode === "first-person" && gesture && gesture.pointerId === event.pointerId && api.current.movementEnabled) {
        yaw -= (event.clientX - gesture.lastX) * .005;
        pitch = Math.max(-1.15, Math.min(1.15, pitch - (event.clientY - gesture.lastY) * .004));
        gesture.lastX = event.clientX; gesture.lastY = event.clientY; dirty = true; return;
      }
      if (!gesture || gesture.pointerId !== event.pointerId || !nativeDrag)
        return;
      if (
        Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 6 &&
        !nativeDrag.started
      )
        return;
      nativeDrag.started = true;
      previewPlacement(
        nativeDrag.itemId,
        event.clientX,
        event.clientY,
        nativeDrag.offset,
      );
    };
    const end = (event: PointerEvent) => {
      if (!gesture || gesture.pointerId !== event.pointerId) return;
      const moved = Math.hypot(
        event.clientX - gesture.x,
        event.clientY - gesture.y,
      );
      if (wallPlacement) {
        gesture = null;
        if (moved <= 6) void commitStationPlacement(event.clientX, event.clientY);
        return;
      }
      if (nativeDrag) {
        if (nativeDrag.started) {
          previewPlacement(
            nativeDrag.itemId,
            event.clientX,
            event.clientY,
            nativeDrag.offset,
          );
          finishPlacement(true);
        } else cancel();
        return;
      }
      gesture = null;
      if (moved > 6) return;
      if (api.current.editing && windowSelect.current) {
        cast(event.clientX, event.clientY);
        const selection = pickWindowSurface(ray, architecture.group, api.current.room, api.current.activeFloor);
        if (selection) windowSelect.current(selection);
        return;
      }
      if (api.current.editing && api.current.selectedId) {
        previewPlacement(api.current.selectedId, event.clientX, event.clientY);
        finishPlacement(true);
        return;
      }
      cast(event.clientX, event.clientY);
      if (api.current.editing) {
        const region = ray.intersectObjects(architecture.group.getObjectByName("region-surfaces")?.children ?? [], false).find(hit => hit.object.visible && hit.object.userData.floorLevel === api.current.activeFloor);
        if (region) regionSelect.current?.(region.object.userData.regionId);
        return;
      }
      const hit = ray.intersectObjects(stations.children.filter((child) => child.visible && child.userData.floorLevel === api.current.activeFloor), true)[0];
      const picked = hit && findData(hit.object, "station");
      if (picked && picked === nearbyStation) api.current.onStation(picked as Station);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Home") { event.preventDefault(); controlsRef.current?.reset(); }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === (nearbyStation ? "f" : "e") && !event.repeat && actionRef.current && api.current.movementEnabled && !api.current.editing && !event.ctrlKey && !event.metaKey && !event.altKey && !(event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable=true]"))) { event.preventDefault(); actionRef.current(); return; }
      if (event.key.toLowerCase() === "e" && !event.repeat && nearbyStation && api.current.movementEnabled && !api.current.editing && !event.ctrlKey && !event.metaKey && !event.altKey && !(event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable=true]"))) {
        event.preventDefault(); api.current.onStation(nearbyStation); return;
      }
      if (event.key === "Escape" && viewMode === "first-person" && api.current.movementEnabled) { changeMode("room"); setCameraMode("room"); return; }
      if (event.key === "Escape" && (placement || nativeDrag || wallPlacement)) {
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }
    };
    renderer.domElement.addEventListener("pointerdown", start, true);
    renderer.domElement.addEventListener("pointermove", move);
    renderer.domElement.addEventListener("pointerup", end);
    renderer.domElement.addEventListener("pointercancel", cancel);
    renderer.domElement.addEventListener("lostpointercapture", lostCapture);
    renderer.domElement.addEventListener("keydown", key);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", escape, true);
    let frame = 0;
    let reportedReady = false;
    let lastTime = performance.now();
    const tick = () => {
      const now = performance.now();
      updateEnvironment();
      const delta = Math.min((now - lastTime) / 1000, .05);
      lastTime = now;
      frame = requestAnimationFrame(tick);
      const changed = viewMode !== "first-person" && controls.update();
      const playerChanged = player.update(delta);
      const previousStation = nearbyStation;
      nearbyStation = player.transitionFloor === null && !api.current.editing ? nearestStation(api.current.room, api.current.items, api.current.activeFloor, { x: player.group.position.x, z: player.group.position.z }) : null;
      updateInteraction();
      if (nearbyStation !== previousStation) dirty = true;
      let cameraChanged = false;
      if (viewMode === "first-person" && !player.posture) {
        camera.position.copy(player.group.position).add(new THREE.Vector3(0, 1.55, 0));
        camera.rotation.order = "YXZ"; camera.rotation.set(pitch, yaw, 0);
        element.dataset.cameraYaw = yaw.toFixed(3);
      } else if (viewMode === "room" && !player.posture) {
        const desired = player.group.position.y;
        const step = (desired - viewHeight) * Math.min(1, delta * 7);
        if (Math.abs(step) > .0001) { viewHeight += step; camera.position.y += step; controls.target.y += step; cameraChanged = true; }
      }
      if (!changed && !dirty && !playerChanged && !cameraChanged) return;
      dirty = false;
      updateSceneVisibility();
      element.dataset.nearbyStation = nearbyStation ?? "";
      if (viewMode === "house") { if (upSign.current) upSign.current.style.visibility = "hidden"; if (downSign.current) downSign.current.style.visibility = "hidden"; }
      if (wallPlacement?.client && changed) updateStationPreview(wallPlacement.client.x, wallPlacement.client.y);
      renderScene();
      if (!reportedReady) {
        reportedReady = true;
        api.current.onReady?.();
      }
      const placedPins: {
        x: number;
        y: number;
        width: number;
        height: number;
      }[] = [];
      const bounds = element.getBoundingClientRect();
      for (const [id, anchor] of anchors) {
        const pin = pins.current.get(id);
        if (!pin) continue;
        if (id !== nearbyStation) { pin.style.visibility = "hidden"; continue; }
        // At eye level a tall cabinet's top can be outside the camera even when
        // its front is within reach. Keep its single interaction hint accessible.
        if (viewMode === "first-person") {
          pin.style.left = "50%";
          pin.style.top = `${Math.max(120, bounds.height - (bounds.width <= 760 ? 210 : 88))}px`;
          pin.style.visibility = "visible";
          continue;
        }
        const v = anchor.clone().project(camera);
        const width = pin.offsetWidth,
          height = pin.offsetHeight;
        let x = Math.max(
          width / 2 + 8,
          Math.min(
            bounds.width - width / 2 - 8,
            ((v.x + 1) / 2) * bounds.width,
          ),
        );
        let y = ((-v.y + 1) / 2) * bounds.height;
        for (let attempt = 0; attempt < 6; attempt++) {
          const collision = placedPins.find(
            (other) =>
              Math.abs(x - other.x) < (width + other.width) / 2 + 6 &&
              Math.abs(y - other.y) < (height + other.height) / 2 + 8,
          );
          if (!collision) break;
          const candidate =
            collision.x +
            (x < collision.x ? -1 : 1) * ((width + collision.width) / 2 + 7);
          if (
            candidate > width / 2 + 8 &&
            candidate < bounds.width - width / 2 - 8
          )
            x = candidate;
          else y -= height + 12;
        }
        y = Math.max(height + 10, y);
        placedPins.push({ x, y, width, height });
        pin.style.left = `${x}px`;
        pin.style.top = `${y}px`;
        pin.style.visibility =
          Math.abs(v.x) < 0.95 &&
          Math.abs(v.y) < 0.92 &&
          !api.current.editing &&
          nearbyStation === id &&
          stationModels.get(id)?.visible &&
          player.transitionFloor === null &&
          stationModels.get(id)?.userData.floorLevel === api.current.activeFloor &&
          v.z < 1
            ? "visible"
            : "hidden";
      }
    };
    if (cameraMemory.current) { const memory = cameraMemory.current; changeMode(memory.mode); camera.position.copy(memory.position); camera.fov = memory.fov; camera.updateProjectionMatrix(); controls.target.copy(memory.target); controls.update(); }
    // Render after the furniture effects have populated the scene. This also
    // cancels StrictMode's temporary mount before it compiles GPU programs.
    frame = requestAnimationFrame(tick);
    return () => {
      cameraMemory.current = { position: camera.position.clone(), target: controls.target.clone(), mode: viewMode, fov: camera.fov };
      cancel();
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      const restore = player.restorePosition;
      playerMemory.current = { floor: Number(element.dataset.playerFloor ?? api.current.activeFloor), ...restore };
      player.dispose();
      renderer.domElement.removeEventListener("pointerdown", start, true);
      renderer.domElement.removeEventListener("pointermove", move);
      renderer.domElement.removeEventListener("pointerup", end);
      renderer.domElement.removeEventListener("pointercancel", cancel);
      renderer.domElement.removeEventListener(
        "lostpointercapture",
        lostCapture,
      );
      renderer.domElement.removeEventListener("keydown", key);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", escape, true);
      const disposedTextures = new Set<THREE.Texture>();
      const disposedGeometry = new Set<THREE.BufferGeometry>();
      const disposedMaterials = new Set<THREE.Material>();
      scene.traverse((object) => {
        if (
          object instanceof THREE.Mesh ||
          object instanceof THREE.LineSegments
        ) {
          if (!disposedGeometry.has(object.geometry)) { object.geometry.dispose(); disposedGeometry.add(object.geometry); }
          for (const m of Array.isArray(object.material)
            ? object.material
            : [object.material]) {
            for (const value of Object.values(m))
              if (
                value instanceof THREE.Texture &&
                !disposedTextures.has(value)
              ) {
                value.dispose();
                disposedTextures.add(value);
              }
            if (!disposedMaterials.has(m)) { m.dispose(); disposedMaterials.add(m); }
          }
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
      sceneRef.current = null;
      controlsRef.current = null;
    };
  }, [room.width, room.height, room.floors, geometrySignature, controlsRef]);
  useEffect(() => { sceneRef.current?.setMode(cameraMode); }, [cameraMode, planView]);
  useEffect(() => { api.current.onCameraModeChange?.(cameraMode); }, [cameraMode]);
  useEffect(() => { sceneRef.current?.updateEnvironment(); }, [room.environment]);
  useEffect(() => { const current = sceneRef.current; if (!current) return; current.renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality === "standard" ? 1 : 2)); current.controls.enableDamping = !reducedMotion; current.scene.traverse(object => { if (object instanceof THREE.DirectionalLight) { const resolution = quality === "standard" ? 1024 : 2048; if (object.shadow.mapSize.x !== resolution) { object.shadow.mapSize.set(resolution, resolution); object.shadow.map?.dispose(); object.shadow.map = null; } } }); current.invalidate(); }, [quality, reducedMotion]);
  useEffect(() => { if (editing && cameraMode !== "room") setCameraMode("room"); }, [editing, cameraMode]);
  useEffect(() => {
    sceneRef.current?.cancelPlacement();
    sceneRef.current?.stopPlayer();
  }, [activeFloor, editing, room.id, movementEnabled]);
  useEffect(() => {
    const current = sceneRef.current;
    if (!current) return;
    const group = current.furniture;
    if (editing) current.standPlayer();
    current.architecture.group.traverse(object => { if (object.userData.windowId && object.userData.hingeSign) { const window = getWindows(room).find(window => window.id === object.userData.windowId); if (window) object.rotation.y = window.open ? -Number(object.userData.hingeSign) * Math.PI / 2.6 : 0; } });
    for (const station of getStations(room, items)) {
      const model = current.stationModels.get(station.id)!;
      model.userData.inInventory = station.state === "inventory";
      model.visible = station.state !== "inventory";
      model.position.set(station.x - room.width / 2, (station.floorLevel - 1) * FLOOR_HEIGHT + stationMountHeight(station) - STATION_MOUNT_HEIGHT, station.y - room.height / 2);
      model.rotation.y = -(station.rotation ?? 0) * Math.PI / 180;
      model.userData.wallSide = ({ 0: 'north', 90: 'east', 180: 'south', 270: 'west' } as Record<number, string>)[((station.rotation ?? 0) % 360 + 360) % 360];
      model.userData.floorLevel = station.floorLevel;
      current.anchors.set(station.id, model.position.clone().add(new THREE.Vector3(0, Number(model.userData.anchorHeight), 0)));
    }
    const placed = new Map(items.filter(item => item.state === "placed").map(item => [item.id, item]));
    // Retain unchanged models and GPU programs while selecting or moving furniture.
    // Rebuilding the whole furnished apartment made every edit recompile its shaders.
    for (const child of [...group.children]) {
      const item = placed.get(child.userData.itemId);
      if (item && child.userData.catalogId === item.catalogId) continue;
      child.traverse((object) => {
        if (
          object instanceof THREE.Mesh ||
          object instanceof THREE.LineSegments
        ) {
          object.geometry.dispose();
          for (const m of Array.isArray(object.material)
            ? object.material
            : [object.material])
            m.dispose();
        }
      });
      group.remove(child);
    }
    const wall = items.find((item) => item.state === "wall");
    const floor = items.find((item) => item.state === "floor");
    for (const mesh of current.architecture.floors) (mesh.material as THREE.MeshStandardMaterial).color.set(catalogById.get(floor?.catalogId ?? "")?.color ?? "#d6c5a9");
    for (const mesh of current.architecture.walls) (mesh.material as THREE.MeshStandardMaterial).color.set(catalogById.get(wall?.catalogId ?? "")?.color ?? "#f0dfc8");
    for (const item of items.filter(
      (item) =>
        item.state === "placed",
    )) {
      const def = catalogById.get(item.catalogId);
      if (!def) continue;
      const existing = group.children.find(child => child.userData.itemId === item.id);
      const model = existing ?? furniture(
        item.catalogId,
        def.width * 0.9,
        def.height * 0.9,
      );
      const footprint = itemFootprint(item);
      model.rotation.y = -(item.rotation ?? 0) * Math.PI / 180;
      model.position.set(
        (item.x ?? 0) + footprint.width / 2 - room.width / 2,
        ((item.floorLevel ?? 1) - 1) * FLOOR_HEIGHT,
        (item.y ?? 0) + footprint.depth / 2 - room.height / 2,
      );
      model.traverse(object => {
        if (object.userData.hingeSign) object.rotation.y = item.interaction?.doorOpen ? Number(object.userData.hingeSign) * Math.PI * .48 : 0;
        if (object instanceof THREE.PointLight) object.intensity = item.interaction?.lightOn === false ? 0 : 2.4;
        if (object instanceof THREE.Mesh && item.interaction?.lightOn === false) (object.material as THREE.MeshStandardMaterial).emissiveIntensity = 0;
      });
      model.userData.itemId = item.id;
      model.userData.floorLevel = item.floorLevel ?? 1;
      model.userData.footprint = { width: footprint.width, height: footprint.depth };
      if (!existing) group.add(model);
      if (item.id === selectedId && editing && (item.floorLevel ?? 1) === activeFloor) {
        const helper = new THREE.BoxHelper(model, "#d39b48");
        group.add(helper);
      }
    }
    applyRegionMaterials(current.architecture, room, items);
    current.grid.visible = editing;
    current.grid.position.y = (activeFloor - 1) * FLOOR_HEIGHT + .025;
    current.invalidate();
  }, [items, activeFloor, selectedId, editing, room.width, room.height, room.floors, room.stations, room.walls, room.regions, room.windows, geometrySignature]);
  return (
    <div
      className={`room-world ${editing ? "room-world--editing" : ""}`}
      ref={host}
      data-floor={activeFloor}
      data-camera-mode={cameraMode}
      data-furnished-count={
        items.filter(
          (item) =>
            item.state === "placed" && (item.floorLevel ?? 1) === activeFloor,
        ).length
      }
    >
      {!error && <div className="house-camera-controls" aria-label={t("房屋视角")}>
        {([['room', '室内'], ['house', '整栋'], ['first-person', '第一视角']] as const).map(([mode, label]) => <button key={mode} type="button" className={cameraMode === mode ? "is-active" : ""} aria-pressed={cameraMode === mode} disabled={editing && mode !== "room"} onClick={() => setCameraMode(mode)}>{t(label)}</button>)}
      </div>}
      {cameraMode === "first-person" && <div className="first-person-guide"><span className="first-person-guide__desktop">{t("拖动画面环顾 · WASD / 方向键行走 · Esc 返回")}</span><span className="first-person-guide__mobile">{t("手指拖动画面环顾 · 方向按钮行走")}</span></div>}
      {movementEnabled && interactionHint && <button className="room-object-action" onClick={() => actionRef.current?.()}>{t(interactionHint)} <small>{interactionShortcut}</small></button>}
      {movementEnabled && !error && <>
        {activeFloor < (room.floors ?? 1) && <span className="stair-sign" ref={upSign}><ControlIcon name="up" /><span>{t("{p0} 层", { p0: activeFloor + 1 })}</span></span>}
        {activeFloor > 1 && <span className="stair-sign stair-sign--down" ref={downSign}><ControlIcon name="down" /><span>{t("{p0} 层", { p0: activeFloor - 1 })}</span></span>}
      </>}
      {changingFloor !== null && <div className="room-floor-transition" role="status"><span>{t("走向 {p0} 层", { p0: changingFloor })}</span></div>}
      {placementFeedback && (
        <div
          className={`room-placement-feedback ${placementFeedback.valid ? "is-valid" : "is-invalid"}`}
          role="status"
        >
          {placementFeedback.text}
        </div>
      )}
      {error && (
        <div className="room-webgl-error" role="alert">
          {t(error)}
        </div>
      )}
      {!error &&
        stationInfo.filter((entry) => getStations(room, items).some((station) => station.state !== "inventory" && station.id === entry.id && station.floorLevel === activeFloor)).map((station) => (
          <button
            key={station.id}
            ref={(node) => {
              if (node) pins.current.set(station.id, node);
              else pins.current.delete(station.id);
            }}
            className={`room-pin room-pin--${station.id}`}
            onClick={() => onStation(station.id)}
            aria-label={station.title}
            title={station.subtitle}
          >
            <span className="room-pin__icon">{station.icon}</span>
            <span>
              <strong>{station.title}</strong>
              <small>{station.subtitle}</small>
              <small className="room-pin__interact">{t("点击使用")}<span> · E</span></small>
            </span>
            <span className="room-pin__arrow">↗</span>
          </button>
        ))}
    </div>
  );
}
