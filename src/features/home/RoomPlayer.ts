import * as THREE from "three";
import { createPixelPersonModel as createPersonModel } from '../characters/PixelPerson';
import { movePlayer, safePlayerPosition, stairAt, stairLandings, stairFlightObstacle, walkingObstacles, WALK_SPEED, type Position } from "../../room/player-movement";
import type { ItemRecord, RoomRecord } from "../../storage/db";
import { FLOOR_HEIGHT, staircase, stairPlanToLocal, stairLocalToPlan } from "../../room/house-layout";

export type WalkDirection = "up" | "down" | "left" | "right";
export interface PlayerContext {
  room: RoomRecord;
  items: ItemRecord[];
  activeFloor: number;
  movementEnabled: boolean;
  onFloorChange: (floor: number) => void;
}

export { createPersonModel };

export function createRoomPlayer(input: {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  host: HTMLElement;
  canvas: HTMLCanvasElement;
  getContext: () => PlayerContext;
  getSigns: () => { up: HTMLElement | null; down: HTMLElement | null };
  onTransition: (floor: number | null) => void;
  initialPosition?: Position;
}) {
  const { scene, camera, host, canvas, getContext } = input;
  const model = createPersonModel() as ReturnType<typeof createPersonModel> & {
    setPosture?: (posture: 'standing' | 'sit' | 'lie') => boolean;
    getPoseOffsets?: () => { hipHeight: number; lyingLift: number };
  };
  const { person, body, legs, knees, arms, ring, updateAppearance, updateAnimation, disposeAppearance } = model;
  function measurePoseOffsets() {
    // Geometry is measured in body coordinates so camera yaw, floors and an
    // already active sitting/lying rotation cannot change mattress clearance.
    body.updateWorldMatrix(true, true);
    const inverse = body.matrixWorld.clone().invert();
    const bounds = new THREE.Box3();
    body.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      object.geometry.computeBoundingBox();
      if (object.geometry.boundingBox) bounds.union(object.geometry.boundingBox.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverse, object.matrixWorld)));
    });
    return { hipHeight: legs[0].position.y * body.scale.y, lyingLift: Math.max(0, -bounds.min.z * body.scale.z) + .008 };
  }
  let fallbackPoseOffsets = measurePoseOffsets();
  const poseOffsets = () => model.getPoseOffsets?.() ?? fallbackPoseOffsets;
  const resetJoints = () => { legs.forEach(leg => leg.rotation.set(0, 0, 0)); knees.forEach(knee => knee.rotation.set(0, 0, 0)); arms.forEach(arm => arm.rotation.set(0, 0, 0)); };
  scene.add(person);
  const directions = new Set<WalkDirection>();
  const keyDirections: Record<string, WalkDirection> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", w: "up", s: "down", a: "left", d: "right", W: "up", S: "down", A: "left", D: "right" };
  const positions = new Map<number, Position>();
  let currentFloor = getContext().activeFloor;
  let position: Position = input.initialPosition ?? { x: .1, z: .8 };
  let previousItems: ItemRecord[] | undefined;
  let previousRoom: RoomRecord | undefined;
  let obstacles = walkingObstacles(getContext().room, getContext().items, currentFloor);
  let stairArmed = true;
  let poseKind: "sit" | "lie" | null = null;
  let poseDirty = false;
  let poseAnchor: THREE.Vector3 | null = null, poseAngle = 0;
  let standDelay = 0;
  let poseSource: string | undefined, posePlacement = '';
  const placementSignature = (id: string | undefined, items: ItemRecord[]) => { const item = items.find(item => item.id === id); return item ? JSON.stringify([item.state, item.x, item.y, item.floorLevel, item.rotation]) : ''; };
  function stand() { poseSource = undefined; poseKind = null; poseAnchor = null; standDelay = .22; position = safePlayerPosition(getContext().room, walkingObstacles(getContext().room, getContext().items, currentFloor), position); body.rotation.set(0, 0, 0); body.position.set(0, 0, 0); resetJoints(); updateAnimation(false, 0); model.setPosture?.('standing'); ring.visible = true; }
  let walkPhase = 0;
  let wasWalking = false;
  let transition: { source: number; target: number; elapsed: number; from: Position; stair: "up" | "down" } | null = null;
  const enabled = () => getContext().movementEnabled && !host.closest("[inert]") && !document.hidden;
  const stop = () => { directions.clear(); };
  const press = (direction: WalkDirection, active: boolean) => {
    if (!active) { directions.delete(direction); return; }
    if (enabled() && !transition) { if (poseKind) stand(); directions.add(direction); }
  };
  const keyDown = (event: KeyboardEvent) => {
    const direction = keyDirections[event.key];
    if (!direction || !enabled() || event.altKey || event.ctrlKey || event.metaKey ||
      (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable=true], [role=textbox]"))) return;
    event.preventDefault();
    if (!event.repeat) press(direction, true);
  };
  const keyUp = (event: KeyboardEvent) => { const direction = keyDirections[event.key]; if (direction) directions.delete(direction); };
  const blur = () => stop();
  window.addEventListener("keydown", keyDown);
  window.addEventListener("keyup", keyUp);
  window.addEventListener("blur", blur);
  document.addEventListener("visibilitychange", blur);

  const withFlightObstacle = (room: RoomRecord) => {
    return (room.floors ?? 1) > 1 ? [...obstacles, stairFlightObstacle(room)] : obstacles;
  };

  function update(delta: number) {
    const context = getContext();
    let changed = updateAppearance();
    if (changed) fallbackPoseOffsets = measurePoseOffsets();
    host.dataset.character = String(person.userData.character);
    host.dataset.playerModel = String(person.userData.model);
    if (context.items !== previousItems || context.activeFloor !== currentFloor || context.room !== previousRoom) {
      if (poseKind && (context.activeFloor !== currentFloor || posePlacement !== placementSignature(poseSource, context.items))) stand();
      if (context.activeFloor !== currentFloor) {
        positions.set(currentFloor, transition ? { ...transition.from } : { ...position });
        currentFloor = context.activeFloor;
        position = positions.get(currentFloor) ?? { x: .1, z: .8 };
        transition = null; input.onTransition(null); stop(); stairArmed = false;
      }
      obstacles = walkingObstacles(context.room, context.items, currentFloor);
      if (!transition) position = safePlayerPosition(context.room, withFlightObstacle(context.room), position);
      previousItems = context.items; previousRoom = context.room; changed = true;
    }
    let walking = false;
    if (poseKind && poseAnchor) {
      updateAnimation(false, 0);
      person.position.copy(poseAnchor); person.rotation.y = poseAngle;
      body.rotation.set(poseKind === "lie" ? -Math.PI / 2 : 0, 0, 0);
      // Furniture anchors historically subtract a .53 m hip. Preserve that
      // contract while letting each character supply its own proportions.
      ring.visible = false;
      if (poseDirty || changed) {
        resetJoints();
        if (poseKind === "sit") { legs.forEach(leg => leg.rotation.x = -Math.PI / 2); knees.forEach(knee => knee.rotation.x = Math.PI / 2); arms.forEach(arm => arm.rotation.x = -.25); }
      }
      const clothingChanged = model.setPosture?.(poseKind) ?? false;
      const offsets = poseOffsets();
      body.position.set(0, poseKind === "lie" ? offsets.lyingLift : .53 - offsets.hipHeight, 0);
      host.dataset.playerPosture = poseKind; host.dataset.playerWalking = "false";
      const changedPose = poseDirty; poseDirty = false; return changed || changedPose || clothingChanged;
    }
    host.dataset.playerPosture = "standing";
    if (standDelay > 0) { standDelay -= delta; return true; }
    if (!enabled()) stop();
    if (transition && enabled()) {
      const flight = staircase(context.room), landings = stairLandings(context.room);
      transition.elapsed += delta;
      const progress = Math.min(1, transition.elapsed / (Math.hypot(flight.run + .7, flight.rise) / 1.67));
      const destination = transition.stair === "up" ? landings.down : landings.up;
      const startLocal = stairPlanToLocal(context.room, { x: transition.from.x + context.room.width / 2, y: transition.from.z + context.room.height / 2 });
      const endY = (transition.stair === "up" ? -1 : 1) * (flight.run / 2 + .35);
      const onFlight = stairLocalToPlan(context.room, { x: startLocal.x * (1 - Math.min(1, progress * 5)), y: startLocal.y + (endY - startLocal.y) * progress });
      position = { x: onFlight.x - context.room.width / 2, z: onFlight.y - context.room.height / 2 };
      const local = stairPlanToLocal(context.room, { x: position.x + context.room.width / 2, y: position.z + context.room.height / 2 });
      const along = Math.max(0, Math.min(1, (flight.run / 2 - local.y) / flight.run));
      // Follow the complete flight, including all 18 risers, then walk onto the solid landing.
      const treadProgress = along * flight.steps;
      const rise = Math.min(flight.steps, Math.floor(treadProgress) + Math.min(1, (treadProgress % 1) * 3)) / flight.steps * flight.rise;
      const lowerFloor = Math.min(transition.source, transition.target);
      person.position.set(position.x, (lowerFloor - 1) * FLOOR_HEIGHT + rise, position.z);
      person.rotation.y = Math.atan2(destination.x - transition.from.x, destination.z - transition.from.z);
      walking = true; changed = true;
      host.dataset.stairProgress = progress.toFixed(3);
      if (progress === 1) {
        const target = transition.target;
        positions.set(transition.source, { ...transition.from });
        positions.set(target, { ...destination });
        position = { ...destination };
        currentFloor = target;
        obstacles = walkingObstacles(context.room, context.items, currentFloor);
        transition = null; input.onTransition(null); stairArmed = false;
        context.onFloorChange(target);
      }
    } else if (!transition && directions.size && enabled()) {
      const forward = camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
      const right = new THREE.Vector3(-forward.z, 0, forward.x);
      const movement = forward.multiplyScalar(Number(directions.has("up")) - Number(directions.has("down")))
        .add(right.multiplyScalar(Number(directions.has("right")) - Number(directions.has("left"))));
      if (movement.lengthSq()) {
        movement.normalize().multiplyScalar(WALK_SPEED * Math.min(delta, .05));
        const next = movePlayer(context.room, withFlightObstacle(context.room), position, movement.x, movement.z);
        walking = Math.hypot(next.x - position.x, next.z - position.z) > .0001;
        position = next;
        person.rotation.y = Math.atan2(movement.x, movement.z);
      }
      const stair = stairAt(context.room, currentFloor, position);
      if (!stair) stairArmed = true;
      if (walking && stairArmed && stair) {
        const target = currentFloor + (stair === "up" ? 1 : -1);
        transition = { source: currentFloor, target, elapsed: 0, from: { ...position }, stair };
        stairArmed = false; stop(); input.onTransition(target);
      }
      changed = true;
    }
    if (!transition) { person.position.set(position.x, (currentFloor - 1) * FLOOR_HEIGHT, position.z); delete host.dataset.stairProgress; }
    if (walking || wasWalking) {
      walkPhase += delta * 10;
      const amount = walking ? Math.sin(walkPhase) * .5 : 0;
      legs[0].rotation.x = amount; legs[1].rotation.x = -amount;
      knees[0].rotation.x = walking ? Math.max(0, -Math.sin(walkPhase)) * .32 : 0;
      knees[1].rotation.x = walking ? Math.max(0, Math.sin(walkPhase)) * .32 : 0;
      arms[0].rotation.x = -amount * .65; arms[1].rotation.x = amount * .65;
      body.position.y = walking ? Math.abs(Math.sin(walkPhase)) * .025 : 0;
      changed = true;
    }
    wasWalking = walking;
    if (updateAnimation(walking, walkPhase)) changed = true;
    host.dataset.playerAnimation = String(person.userData.animation);
    host.dataset.playerAnimationFrame = String(person.userData.animationFrame);
    host.dataset.playerFacing = person.rotation.y.toFixed(3);
    host.dataset.playerX = position.x.toFixed(3);
    host.dataset.playerZ = position.z.toFixed(3);
    host.dataset.playerY = person.position.y.toFixed(3);
    host.dataset.playerFloor = String(currentFloor);
    host.dataset.playerWalking = String(walking);
    const signs = input.getSigns(), landings = stairLandings(context.room), bounds = host.getBoundingClientRect();
    for (const direction of ["up", "down"] as const) {
      const sign = signs[direction]; if (!sign) continue;
      const landing = landings[direction];
      const projected = new THREE.Vector3(landing.x, (currentFloor - 1) * FLOOR_HEIGHT + .85, landing.z).project(camera);
      sign.style.left = `${Math.max(48, Math.min(bounds.width - 48, (projected.x + 1) / 2 * bounds.width))}px`;
      sign.style.top = `${Math.max(30, (1 - projected.y) / 2 * bounds.height)}px`;
      sign.style.visibility = enabled() && !transition && projected.z < 1 && Math.abs(projected.x) < .98 && Math.abs(projected.y) < .95 ? "visible" : "hidden";
    }
    return changed;
  }
  return {
    group: person, update, stop, press, stand,
    get posture() { return poseKind; },
    pose(kind: "sit" | "lie", anchor: THREE.Vector3, angle: number, sourceId?: string) { stop(); poseSource = sourceId; posePlacement = placementSignature(sourceId, getContext().items); poseKind = kind; poseAnchor = anchor.clone(); poseAngle = angle; poseDirty = true; },
    get transitionFloor() { return transition?.target ?? null; },
    get restorePosition() { return { ...(transition?.from ?? position) }; },
    dispose() {
      disposeAppearance();
      stop(); window.removeEventListener("keydown", keyDown); window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", blur); document.removeEventListener("visibilitychange", blur);
    },
  };
}
