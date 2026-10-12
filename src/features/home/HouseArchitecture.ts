import * as THREE from "three";
import type { RoomRecord } from "../../storage/db";
import { DOOR_WIDTH, FLOOR_HEIGHT, WALL_THICKNESS, doorCenter, getWalls, getWindows, staircase, wallSegments } from "../../room/house-layout";

export type HouseCameraMode = "room" | "house" | "first-person";
export interface HouseArchitecture {
  group: THREE.Group;
  floors: THREE.Mesh[];
  walls: THREE.Mesh[];
  setView: (floor: number, mode: HouseCameraMode, camera: THREE.Camera, targetFloor?: number | null, focus?: THREE.Vector3) => void;
}

/** All storeys share actual world elevations; the floor opening and flight are continuous. */
export function createHouseArchitecture(room: RoomRecord, textures: { wood: THREE.Texture; floor: THREE.Texture; wall: THREE.Texture; garden: THREE.Texture }): HouseArchitecture {
  const group = new THREE.Group();
  const floors: THREE.Mesh[] = [], walls: THREE.Mesh[] = [];
  type Partition = { full: THREE.Group; cutaway: THREE.Group; shadow: THREE.Group; axis: "x" | "z"; coordinate: number; start: number; end: number };
  const levels: { group: THREE.Group; outside: THREE.Group[]; shadowWalls: THREE.Group[]; ceilingShadow: THREE.Group; partitions: Partition[]; ceiling: THREE.Group; flight?: THREE.Group }[] = [];
  const W = room.width, D = room.height, count = room.floors ?? 1;
  const stair = staircase(room), sx = stair.x - W / 2, sz = stair.y - D / 2;
  const sideways = stair.rotation % 180 === 90;
  const holeWidth = sideways ? stair.run : stair.width, holeDepth = sideways ? stair.width : stair.run;
  const shadowMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  const finishes = {
    oak: { tread: "#c79862", riser: "#9e774f", rail: "#b68b5e", support: "#74523c", map: textures.wood },
    stone: { tread: "#c4c1b3", riser: "#a4a699", rail: "#9c9e8e", support: "#747a71", map: textures.wall },
    concrete: { tread: "#a4aaa5", riser: "#858e89", rail: "#525d59", support: "#68736d", map: undefined },
    steel: { tread: "#70848b", riser: "#465b61", rail: "#4e666f", support: "#364951", map: undefined },
  };
  const finish = finishes[stair.material];
  const placeStairGroup = (parent: THREE.Group) => { const child = new THREE.Group(); child.position.set(sx, 0, sz); child.rotation.y = -stair.rotation * Math.PI / 180; parent.add(child); return child; };
  function block(parent: THREE.Object3D, size: number[], position: number[], color: string, texture?: THREE.Texture, opacity = 1) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size as [number, number, number]), new THREE.MeshStandardMaterial({ color, map: texture, roughness: .88, transparent: opacity < 1, opacity, depthWrite: opacity === 1 }));
    mesh.position.set(...position as [number, number, number]);
    mesh.castShadow = opacity === 1; mesh.receiveShadow = true; parent.add(mesh); return mesh;
  }
  function beam(parent: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3, radius = .045, color = "#956239") {
    const delta = to.clone().sub(from);
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, delta.length(), 8), new THREE.MeshStandardMaterial({ color, roughness: .75 }));
    mesh.position.copy(from).add(to).multiplyScalar(.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
    mesh.castShadow = true; parent.add(mesh);
  }
  for (let level = 1; level <= count; level++) {
    const storey = new THREE.Group(); storey.position.y = (level - 1) * FLOOR_HEIGHT; group.add(storey);
    const slab = (width: number, depth: number, x: number, z: number) => {
      if (width <= 0 || depth <= 0) return;
      const mesh = block(storey, [width, .22, depth], [x, -.11, z], "#d6c5a9", textures.floor);
      // Continuous world-scale planks across the four pieces around the stairwell.
      const vertices = mesh.geometry.getAttribute("position"), normals = mesh.geometry.getAttribute("normal"), uvs = mesh.geometry.getAttribute("uv");
      for (let i = 0; i < vertices.count; i++) if (Math.abs(normals.getY(i)) > .9) uvs.setXY(i, (vertices.getX(i) + x + W / 2) / W, (vertices.getZ(i) + z + D / 2) / D);
      uvs.needsUpdate = true; floors.push(mesh);
    };
    if (level === 1) slab(W, D, 0, 0);
    else {
      // Four slabs surround a real void over the previous flight. Landings remain solid.
      const left = sx - holeWidth / 2, right = sx + holeWidth / 2, back = sz - holeDepth / 2, front = sz + holeDepth / 2;
      slab(left + W / 2, D, (-W / 2 + left) / 2, 0);
      slab(W / 2 - right, D, (right + W / 2) / 2, 0);
      slab(holeWidth, back + D / 2, sx, (-D / 2 + back) / 2);
      slab(holeWidth, D / 2 - front, sx, (D / 2 + front) / 2);
    }
    block(storey, [W + .14, .24, .16], [0, -.12, D / 2 + .02], "#958069", textures.wood);
    block(storey, [.16, .24, D + .14], [W / 2 + .02, -.12, 0], "#958069", textures.wood);
    const outside: THREE.Group[] = [], shadowWalls: THREE.Group[] = [];
    const sides = [
      { name: "north", x: 0, z: -D / 2, rotation: 0, length: W, reverse: false },
      { name: "west", x: -W / 2, z: 0, rotation: Math.PI / 2, length: D, reverse: true },
      { name: "south", x: 0, z: D / 2, rotation: Math.PI, length: W, reverse: true },
      { name: "east", x: W / 2, z: 0, rotation: -Math.PI / 2, length: D, reverse: false },
    ];
    for (const side of sides) {
      const sideGroup = new THREE.Group(); sideGroup.userData.wallSide = side.name; sideGroup.userData.floorLevel = level; storey.add(sideGroup); outside.push(sideGroup);
      sideGroup.position.set(side.x, 0, side.z); sideGroup.rotation.y = side.rotation;
      const openings = getWindows(room).filter((window) => window.floorLevel === level && window.side === side.name)
        .map((window) => ({ ...window, localX: (side.reverse ? side.length - window.offset : window.offset) - side.length / 2 })).sort((a, b) => a.localX - b.localX);
      const wallBlock = (left: number, right: number, bottom: number, top: number) => {
        if (right - left < .001 || top - bottom < .001) return;
        const mesh = block(sideGroup, [right - left, top - bottom, .16], [(left + right) / 2, (bottom + top) / 2, 0], "#f0dfc8", textures.wall);
        mesh.geometry.dispose(); mesh.geometry = new THREE.BoxGeometry(right - left, top - bottom, .16, Math.max(1, Math.ceil((right - left) * 2)), 1, 1);
        const vertices = mesh.geometry.getAttribute("position"), normals = mesh.geometry.getAttribute("normal"), uv = mesh.geometry.getAttribute("uv");
        for (let i = 0; i < vertices.count; i++) if (Math.abs(normals.getZ(i)) > .9) uv.setXY(i, (vertices.getX(i) + (left + right) / 2 + side.length / 2) / side.length, (vertices.getY(i) + (top + bottom) / 2) / FLOOR_HEIGHT);
        uv.needsUpdate = true; walls.push(mesh);
      };
      // Split both axes, so vertically stacked windows are real holes as well.
      const columns = [...new Set([-side.length / 2, side.length / 2, ...openings.flatMap((window) => [window.localX - window.width / 2, window.localX + window.width / 2])])].sort((a, b) => a - b);
      for (let i = 1; i < columns.length; i++) {
        const left = columns[i - 1], right = columns[i], middle = (left + right) / 2;
        const verticalOpenings = openings.filter((window) => middle > window.localX - window.width / 2 && middle < window.localX + window.width / 2).sort((a, b) => a.sill - b.sill);
        let height = 0;
        for (const window of verticalOpenings) { wallBlock(left, right, height, window.sill); height = Math.max(height, window.sill + window.height); }
        wallBlock(left, right, height, FLOOR_HEIGHT);
      }
      for (const window of openings) {
        const frameColor = ({ oak: "#c8b28f", white: "#eee9df", dark: "#49504d" })[window.frameMaterial ?? "oak"];
        const frame = new THREE.Group(); frame.position.set(window.localX, window.sill, 0); frame.userData.windowId = window.id; sideGroup.add(frame);
        for (const x of [-window.width / 2, window.width / 2]) block(frame, [.09, window.height + .14, .23], [x, window.height / 2, .02], frameColor, textures.wood);
        for (const y of [0, window.height]) block(frame, [window.width + .12, .09, .23], [0, y, .02], frameColor, textures.wood);
        block(frame, [window.width + .26, .1, .4], [0, -.045, .1], frameColor, textures.wood);
        for (const hinge of [-1, 1]) {
          const sash = new THREE.Group(), paneWidth = window.width / 2 - .035;
          sash.userData.hingeSign = hinge; sash.userData.windowId = window.id;
          sash.position.x = hinge * (window.width / 2 - .025); sash.position.z = .06;
          sash.rotation.y = window.open ? -hinge * Math.PI / 2.6 : 0;
          frame.add(sash);
          const centre = -hinge * paneWidth / 2;
          const glass = new THREE.Mesh(new THREE.BoxGeometry(paneWidth - .055, window.height - .11, .012), new THREE.MeshPhysicalMaterial({ color: "#c8e7e8", transparent: true, opacity: window.glass === "frosted" ? .42 : .09, roughness: window.glass === "frosted" ? .85 : .1, metalness: .05, depthWrite: false, side: THREE.DoubleSide }));
          glass.position.set(centre, window.height / 2, 0); glass.castShadow = false; glass.receiveShadow = false; sash.add(glass);
          for (const x of [0, -hinge * paneWidth]) block(sash, [.045, window.height - .04, .07], [x, window.height / 2, .005], frameColor, textures.wood);
          for (const y of window.frameStyle === "slim" ? [.035, window.height - .035] : [.035, window.height / 2, window.height - .035]) block(sash, [paneWidth, .045, .07], [centre, y, .005], frameColor, textures.wood);
          block(sash, [.03, .13, .055], [-hinge * (paneWidth - .07), window.height / 2 - .11, .065], "#80653e");
        }
      }
      block(sideGroup, [side.length, .12, .22], [0, .1, .02], "#bcaa8d", textures.wood);
      block(sideGroup, [side.length + .12, .16, .23], [0, FLOOR_HEIGHT - .1, 0], "#af9b7e", textures.wood);
      for (const x of [-side.length / 2 + .07, side.length / 2 - .07]) block(sideGroup, [.16, FLOOR_HEIGHT, .2], [x, FLOOR_HEIGHT / 2, .015], "#baa68a", textures.wood);
      const shadowWall = sideGroup.clone(true);
      shadowWall.userData.shadowOnly = true;
      shadowWall.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          if (!object.castShadow) object.visible = false; // Glass transmits light; frames cast it.
          else { object.material = shadowMaterial; object.receiveShadow = false; }
        }
      });
      storey.add(shadowWall); shadowWalls.push(shadowWall);
    }
    // Each floor has its own closed ceiling; lower ceilings leave the stairwell open.
    const ceiling = new THREE.Group(); ceiling.userData.ceiling = true; storey.add(ceiling);
    const ceilingSlab = (width: number, depth: number, x: number, z: number) => {
      if (width <= 0 || depth <= 0) return;
      block(ceiling, [width, .08, depth], [x, FLOOR_HEIGHT - (level < count ? .26 : .08), z], "#f0e8d8");
    };
    if (level === count) ceilingSlab(W, D, 0, 0);
    else {
      const left = sx - holeWidth / 2, right = sx + holeWidth / 2, back = sz - holeDepth / 2, front = sz + holeDepth / 2;
      ceilingSlab(left + W / 2, D, (-W / 2 + left) / 2, 0);
      ceilingSlab(W / 2 - right, D, (right + W / 2) / 2, 0);
      ceilingSlab(holeWidth, back + D / 2, sx, (-D / 2 + back) / 2);
      ceilingSlab(holeWidth, D / 2 - front, sx, (D / 2 + front) / 2);
    }
    const ceilingShadow = new THREE.Group(); storey.add(ceilingShadow);
    const roofShadow = (width: number, depth: number, x: number, z: number) => {
      if (width <= 0 || depth <= 0) return;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, .08, depth), shadowMaterial);
      mesh.position.set(x, FLOOR_HEIGHT - .08, z); mesh.castShadow = true; ceilingShadow.add(mesh);
    };
    if (level === count) roofShadow(W, D, 0, 0);
    else {
      const left = sx - holeWidth / 2, right = sx + holeWidth / 2, back = sz - holeDepth / 2, front = sz + holeDepth / 2;
      roofShadow(left + W / 2, D, (-W / 2 + left) / 2, 0);
      roofShadow(W / 2 - right, D, (right + W / 2) / 2, 0);
      roofShadow(holeWidth, back + D / 2, sx, (-D / 2 + back) / 2);
      roofShadow(holeWidth, D / 2 - front, sx, (D / 2 + front) / 2);
    }
    const partitions: Partition[] = [];
    for (const wall of getWalls(room).filter((entry) => entry.floorLevel === level)) {
      const full = new THREE.Group(), cutaway = new THREE.Group();
      full.userData = { wallId: wall.id, wallRepresentation: "full" };
      cutaway.userData = { wallId: wall.id, wallRepresentation: "cutaway" };
      const horizontal = wall.y1 === wall.y2, cutHeight = 1.05, capHeight = .055;
      const frameWidth = .065, frameDepth = WALL_THICKNESS + .05, headerHeight = .08, openingHeight = 2.2;
      const openingWidth = wall.doorWidth ?? DOOR_WIDTH, roughWidth = openingWidth + frameWidth * 2;
      const plaster = (parent: THREE.Group, length: number, bottom: number, top: number, x: number, z: number) => {
        const height = top - bottom, y = (bottom + top) / 2;
        const size = horizontal ? [length, height, WALL_THICKNESS] : [WALL_THICKNESS, height, length];
        const mesh = block(parent, size, [x, y, z], "#f0dfc8", textures.wall);
        mesh.geometry.dispose(); mesh.geometry = new THREE.BoxGeometry(1, 1, 1, horizontal ? Math.max(1, Math.ceil(length * 2)) : 1, 1, horizontal ? 1 : Math.max(1, Math.ceil(length * 2)));
        // Side walls and the lintel share world-scale UVs across their seams.
        const positions = mesh.geometry.getAttribute("position"), normals = mesh.geometry.getAttribute("normal"), uv = mesh.geometry.getAttribute("uv");
        for (let i = 0; i < positions.count; i++) {
          // Bake from unit coordinates so adjacent blocks store exactly the
          // same Float32 boundary, without hairline cracks above the frame.
          positions.setXYZ(i, positions.getX(i) * size[0] + x, positions.getY(i) * height + y, positions.getZ(i) * size[2] + z);
          if (Math.abs(horizontal ? normals.getZ(i) : normals.getX(i)) > .9)
            uv.setXY(i, (horizontal ? positions.getX(i) : positions.getZ(i)) / 4, positions.getY(i) / FLOOR_HEIGHT);
        }
        mesh.position.set(0, 0, 0);
        uv.needsUpdate = true; walls.push(mesh);
      };
      // Reserve the frame's volume in the plaster; overlapping door reveals
      // otherwise put wood and plaster on the same depth plane and flicker.
      // This is only the rough opening: the saved/collision width stays clear.
      for (const segment of wallSegments(wall.door ? { ...wall, doorWidth: roughWidth } : wall)) {
        const length = Math.hypot(segment.x2 - segment.x1, segment.y2 - segment.y1);
        const x = (segment.x1 + segment.x2) / 2 - W / 2, z = (segment.y1 + segment.y2) / 2 - D / 2;
        for (const [parent, height] of [[full, FLOOR_HEIGHT], [cutaway, cutHeight]] as const) {
          plaster(parent, length, 0, height, x, z);
          const trim = horizontal ? [length, .1, WALL_THICKNESS + .025] : [WALL_THICKNESS + .025, .1, length];
          block(parent, trim, [x, .05, z], "#af875d", textures.wood);
        }
        const cap = horizontal ? [length, capHeight, WALL_THICKNESS + .025] : [WALL_THICKNESS + .025, capHeight, length];
        block(cutaway, cap, [x, cutHeight + capHeight / 2, z], "#bb9161", textures.wood);
      }
      if (wall.door) {
        const center = doorCenter(wall);
        for (const [parent, height] of [[full, openingHeight], [cutaway, cutHeight + capHeight]] as const) {
          const frame = new THREE.Group(); frame.position.set(center.x - W / 2, 0, center.y - D / 2);
          frame.userData.doorWallId = wall.id;
          if (!horizontal) frame.rotation.y = Math.PI / 2;
          for (const x of [-1, 1]) block(frame, [frameWidth, height, frameDepth], [x * (openingWidth / 2 + frameWidth / 2), height / 2, 0], "#af875d", textures.wood);
          if (parent === full) {
            block(frame, [roughWidth, headerHeight, frameDepth], [0, openingHeight + headerHeight / 2, 0], "#af875d", textures.wood);
            plaster(full, roughWidth, openingHeight + headerHeight, FLOOR_HEIGHT, center.x - W / 2, center.y - D / 2);
          }
          parent.add(frame);
        }
      }
      const shadow = full.clone(true); shadow.userData.wallRepresentation = "shadow";
      shadow.traverse((object) => { if (object instanceof THREE.Mesh) { object.material = shadowMaterial; object.receiveShadow = false; } });
      cutaway.traverse((object) => { if (object instanceof THREE.Mesh) object.castShadow = false; });
      storey.add(full, cutaway, shadow);
      partitions.push({ full, cutaway, shadow, axis: horizontal ? "z" : "x", coordinate: horizontal ? wall.y1 - D / 2 : wall.x1 - W / 2,
        start: horizontal ? Math.min(wall.x1, wall.x2) - W / 2 : Math.min(wall.y1, wall.y2) - D / 2,
        end: horizontal ? Math.max(wall.x1, wall.x2) - W / 2 : Math.max(wall.y1, wall.y2) - D / 2 });
    }
    let flight: THREE.Group | undefined;
    if (level < count) {
      flight = placeStairGroup(storey);
      const tread = stair.run / stair.steps, riser = stair.rise / stair.steps;
      if (stair.material === "stone" || stair.material === "concrete") {
        // Masonry flights have a continuous supporting slab below the treads.
        const support = block(flight, [stair.width - .18, .22, Math.hypot(stair.run, stair.rise)], [0, stair.rise / 2 - .15, 0], finish.support, finish.map);
        support.rotation.x = Math.atan2(stair.rise, stair.run);
      }
      for (let step = 0; step < stair.steps; step++) {
        const top = (step + 1) * riser, z = stair.run / 2 - (step + .5) * tread;
        const thickness = stair.material === "stone" ? .11 : stair.material === "concrete" ? .1 : .065;
        block(flight, [stair.width - .15, thickness, tread + .035], [0, top - thickness / 2, z], finish.tread, finish.map);
        if (stair.material !== "steel") block(flight, [stair.width - .2, riser, .04], [0, top - riser / 2, z + tread / 2], finish.riser, finish.map);
        else for (let groove = -.07; groove <= .07; groove += .07) block(flight, [stair.width - .22, .006, .015], [0, top + .003, z + groove], "#a0b2b6");
      }
      for (const side of [-1, 1]) {
        const x = side * (stair.width / 2 - .04);
        beam(flight, new THREE.Vector3(x, .06, stair.run / 2), new THREE.Vector3(x, stair.rise - .09, -stair.run / 2), .055, finish.support);
        for (let i = 0; i <= stair.steps; i += 2) {
          const t = i / stair.steps, y = t * stair.rise, z = stair.run / 2 - t * stair.run;
          block(flight, [.055, .9, .055], [x, y + .45, z], finish.support, finish.map);
        }
        beam(flight, new THREE.Vector3(x, .94, stair.run / 2), new THREE.Vector3(x, stair.rise + .94, -stair.run / 2), .065, finish.rail);
      }
    }
    if (level > 1) {
      const guards = placeStairGroup(storey);
      if (level === count) {
        block(guards, [stair.width, .075, .075], [0, 1, stair.run / 2], finish.rail, finish.map);
        for (const offset of [-.35, 0, .35]) block(guards, [.035, .98, .035], [offset * stair.width, .49, stair.run / 2], finish.support, finish.map);
      }
      for (const side of [-1, 1]) {
        const x = side * stair.width / 2;
        block(guards, [.075, .075, stair.run], [x, 1, 0], finish.rail, finish.map);
        for (let z = -stair.run / 2; z <= stair.run / 2; z += .5) block(guards, [.035, .98, .035], [x, .49, z], finish.support, finish.map);
      }
    }
    if (flight && stair.material === "steel") flight.traverse((object) => { if (object instanceof THREE.Mesh) { const material = object.material as THREE.MeshStandardMaterial; material.metalness = .55; material.roughness = .45; } });
    levels.push({ group: storey, outside, shadowWalls, ceilingShadow, ceiling, partitions, flight });
  }
  return { group, floors, walls, setView(floor, mode, camera, targetFloor, focus = new THREE.Vector3(0, (floor - 1) * FLOOR_HEIGHT + 1, 0)) {
    for (const surface of group.getObjectByName("region-surfaces")?.children ?? []) surface.visible = mode === "house" || mode === "first-person" || Number(surface.userData.floorLevel) <= Math.max(floor, targetFloor ?? floor);
    for (let index = 0; index < levels.length; index++) {
      const level = levels[index], firstPerson = mode === "first-person";
      level.group.visible = mode === "house" || firstPerson || index + 1 <= Math.max(floor, targetFloor ?? floor);
      level.ceiling.visible = firstPerson;
      level.ceilingShadow.visible = !firstPerson;
      level.outside.forEach((wall, side) => {
        wall.visible = firstPerson || (side === 0 ? camera.position.z > -D / 2 : side === 1 ? camera.position.x > -W / 2 : side === 2 ? camera.position.z < D / 2 : camera.position.x < W / 2);
        level.shadowWalls[side].visible = !wall.visible;
      });
      for (const partition of level.partitions) {
        const axis = partition.axis, other = axis === "x" ? "z" : "x";
        const from = camera.position[axis] - partition.coordinate, to = focus[axis] - partition.coordinate;
        const fraction = Math.abs(from - to) > .0001 ? from / (from - to) : -1;
        const intersection = camera.position[other] + (focus[other] - camera.position[other]) * fraction;
        const blocksFocus = from * to <= .001 && Math.abs(from) > .2 && fraction >= 0 && fraction <= 1.001 && intersection >= partition.start - .2 && intersection <= partition.end + .2;
        const cut = !firstPerson && blocksFocus;
        partition.full.visible = !cut;
        partition.cutaway.visible = cut;
        partition.shadow.visible = cut;
      }
      if (level.flight) level.flight.visible = mode === "house" || index + 1 <= floor;
    }
  } };
}
