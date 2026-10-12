import { describe, expect, it } from "vitest";
import * as THREE from "three";
import type { InteriorWall, RoomRecord } from "../src/storage/db";
import { createHouseArchitecture } from "../src/features/home/HouseArchitecture";
import { doorCenter } from "../src/room/house-layout";

const room: RoomRecord = {
  id: "room", datasetId: "dataset", chapterId: "chapter", width: 12, height: 10,
  floors: 1, revision: 0, updatedAt: "2026-10-07",
  windows: [
    { id: "lower", side: "north", offset: 6, width: 2, sill: .3, height: .8, floorLevel: 1, open: false },
    { id: "upper", side: "north", offset: 6.4, width: 1.2, sill: 1.7, height: .8, floorLevel: 1, open: false },
  ],
};
const textures = { wood: new THREE.Texture(), floor: new THREE.Texture(), wall: new THREE.Texture(), garden: new THREE.Texture() };

function visibleMeshes(root: THREE.Object3D) {
  const meshes: THREE.Mesh[] = [];
  root.traverseVisible((object) => {
    if (object instanceof THREE.Mesh && (object.material as THREE.Material).colorWrite) meshes.push(object);
  });
  return meshes;
}

describe("房屋开窗与采光几何", () => {
  it("横向重叠的上下窗都保留真实洞口，窗间与窗侧保留实墙", () => {
    const house = createHouseArchitecture(room, textures);
    house.group.updateMatrixWorld(true);
    const hits = (x: number, y: number) => new THREE.Raycaster(new THREE.Vector3(x, y, 0), new THREE.Vector3(0, 0, -1)).intersectObjects(house.walls, false);
    expect(hits(.4, .7)).toHaveLength(0);
    expect(hits(.4, 2.1)).toHaveLength(0);
    expect(hits(.4, 1.4).length).toBeGreaterThan(0);
    expect(hits(-.8, 2.1).length).toBeGreaterThan(0);
  });

  it("剖面被隐藏的外墙仍遮挡日光，玻璃不投实心影", () => {
    const house = createHouseArchitecture(room, textures), camera = new THREE.PerspectiveCamera();
    camera.position.set(10, 12, 15);
    house.setView(1, "room", camera);
    house.group.updateMatrixWorld(true);
    const shadows: THREE.Mesh[] = [], glass: THREE.Mesh[] = [];
    house.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const material = object.material as THREE.Material;
      if (material instanceof THREE.MeshPhysicalMaterial) glass.push(object);
      if (material.colorWrite || !object.castShadow) return;
      for (let parent: THREE.Object3D | null = object; parent; parent = parent.parent) if (!parent.visible) return;
      shadows.push(object);
    });
    expect(glass.length).toBeGreaterThan(0);
    expect(glass.every((mesh) => !mesh.castShadow)).toBe(true);
    const southSun = new THREE.Raycaster(new THREE.Vector3(0, 1.5, 8), new THREE.Vector3(0, 0, -1));
    expect(southSun.intersectObjects(shadows, false).some((hit) => Math.abs(hit.point.z - 5) < .2)).toBe(true);
    const overheadSun = new THREE.Raycaster(new THREE.Vector3(0, 8, 0), new THREE.Vector3(0, -1, 0));
    expect(overheadSun.intersectObjects(shadows, false).length).toBeGreaterThan(0);
  });

  it("四面外墙上的两扇窗都朝室外打开，不侵入室内步行空间", () => {
    const sides = ["north", "east", "south", "west"] as const;
    const house = createHouseArchitecture({ ...room, windows: sides.map((side) => ({
      id: side, side, offset: (side === "north" || side === "south" ? room.width : room.height) / 2,
      width: 2, height: 1.3, sill: 1.1, floorLevel: 1, open: true,
    })) }, textures);
    house.group.updateMatrixWorld(true);
    const panePositions = new Map<string, THREE.Vector3[]>();
    house.group.traverse((object) => {
      if (!object.visible || !(object instanceof THREE.Mesh) || !(object.material instanceof THREE.MeshPhysicalMaterial)) return;
      const side = object.parent!.parent!.userData.windowId as string;
      panePositions.set(side, [...(panePositions.get(side) ?? []), object.getWorldPosition(new THREE.Vector3())]);
    });
    for (const side of sides) {
      const panes = panePositions.get(side)!;
      expect(panes).toHaveLength(2);
      for (const pane of panes) {
        if (side === "north") expect(pane.z).toBeLessThan(-room.height / 2);
        if (side === "south") expect(pane.z).toBeGreaterThan(room.height / 2);
        if (side === "west") expect(pane.x).toBeLessThan(-room.width / 2);
        if (side === "east") expect(pane.x).toBeGreaterThan(room.width / 2);
      }
    }
  });
});

describe("门框接缝与门洞净空", () => {
  const cases: { name: string; wall: InteriorWall }[] = [
    { name: "水平墙", wall: { id: "door", x1: 3, y1: 5, x2: 9, y2: 5, floorLevel: 1, door: true, doorWidth: 1, doorOffset: 1.4 } },
    { name: "反向水平墙", wall: { id: "door", x1: 9, y1: 5, x2: 3, y2: 5, floorLevel: 1, door: true, doorWidth: 1.4, doorOffset: 2 } },
    { name: "竖直墙", wall: { id: "door", x1: 6, y1: 2, x2: 6, y2: 8, floorLevel: 1, door: true, doorWidth: .8, doorOffset: 1.4 } },
    { name: "反向竖直墙", wall: { id: "door", x1: 6, y1: 8, x2: 6, y2: 2, floorLevel: 1, door: true, doorWidth: 1.2, doorOffset: 2 } },
  ];

  for (const mode of ["first-person", "room"] as const) {
    it.each(cases)(`${mode} 下 $name 的门框不与墙体争夺表面，保留净空和连续接缝`, ({ wall }) => {
      const house = createHouseArchitecture({ ...room, windows: [], walls: [wall] }, textures);
      const horizontal = wall.y1 === wall.y2, doorway = doorCenter(wall);
      const center = new THREE.Vector3(doorway.x - room.width / 2, 0, doorway.y - room.height / 2);
      const along = horizontal ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
      const normal = horizontal ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
      const camera = new THREE.PerspectiveCamera();
      camera.position.copy(center).addScaledVector(normal, 3); camera.position.y = 5;
      house.setView(1, mode, camera, undefined, center.clone().addScaledVector(normal, -2));
      house.group.updateMatrixWorld(true);
      let partition: THREE.Object3D | undefined;
      house.group.traverseVisible((object) => {
        if (object.userData.wallId === wall.id && object.userData.wallRepresentation === (mode === "room" ? "cutaway" : "full")) partition = object;
      });
      expect(partition).toBeDefined();
      const meshes = visibleMeshes(partition!);
      const point = (offset: number, height: number, depth = 0) => center.clone().addScaledVector(along, offset).addScaledVector(normal, depth).setY(height);
      const hits = (origin: THREE.Vector3, direction: THREE.Vector3, distance = 2) => new THREE.Raycaster(origin, direction, 0, distance).intersectObjects(meshes, false);
      const nearestSurface = (intersections: THREE.Intersection[]) => {
        expect(intersections.length).toBeGreaterThan(0);
        // A triangle edge may hit twice on one mesh; two meshes at the same
        // depth instead mean competing visible surfaces and flickering.
        const nearest = intersections.filter(hit => Math.abs(hit.distance - intersections[0].distance) < 1e-5);
        expect(new Set(nearest.map(hit => hit.object.uuid)).size).toBe(1);
        return intersections[0];
      };
      const halfWidth = wall.doorWidth! / 2;
      for (const sign of [-1, 1]) {
        const jamb = nearestSurface(hits(point(0, .75), along.clone().multiplyScalar(sign)));
        expect(jamb.distance).toBeCloseTo(halfWidth, 6);
        for (const side of [-1, 1]) {
          const direction = normal.clone().multiplyScalar(-side);
          for (const height of mode === "first-person" ? [.025, 2.18, 2.22, 2.3] : [.025, .75])
            nearestSurface(hits(point(sign * (halfWidth + .03), height, side), direction));
          expect(hits(point(sign * (halfWidth - .005), mode === "first-person" ? 2.19 : .75, side), direction)).toHaveLength(0);
        }
      }
      if (mode === "first-person") {
        const header = nearestSurface(hits(point(0, .75), new THREE.Vector3(0, 1, 0)));
        expect(header.point.y).toBeCloseTo(2.2, 6);
        nearestSurface(hits(point(0, 2.6, 1), normal.clone().negate()));
      } else {
        expect(hits(point(0, .75), new THREE.Vector3(0, 1, 0))).toHaveLength(0);
      }

      const frameMeshes = new Set<THREE.Mesh>();
      partition!.traverseVisible(object => {
        if (object.userData.doorWallId === wall.id) visibleMeshes(object).forEach(mesh => frameMeshes.add(mesh));
      });
      expect(frameMeshes.size).toBeGreaterThan(0);
      // Timber may meet plaster, trim and other frame pieces at an edge, but
      // none of the doorway pieces should occupy the same physical volume.
      const bounds = meshes.map(mesh => new THREE.Box3().setFromObject(mesh));
      for (let i = 0; i < meshes.length; i++) for (let j = i + 1; j < meshes.length; j++) {
        if (!frameMeshes.has(meshes[i]) && !frameMeshes.has(meshes[j])) continue;
        const overlap = bounds[i].clone().intersect(bounds[j]).getSize(new THREE.Vector3());
        expect(overlap.x > 1e-6 && overlap.y > 1e-6 && overlap.z > 1e-6).toBe(false);
      }
      if (mode === "room") {
        const top = new THREE.Box3().setFromObject(partition!).max.y;
        for (const frame of frameMeshes) expect(new THREE.Box3().setFromObject(frame).max.y).toBeCloseTo(top, 6);
      }
    });
  }
});

describe("内墙封顶与视角剖切", () => {
  const divided: RoomRecord = { ...room, windows: [], walls: [
    { id: "vertical", x1: 6, y1: 3, x2: 6, y2: 7, floorLevel: 1 },
    { id: "horizontal", x1: 6, y1: 3, x2: 9, y2: 3, floorLevel: 1 },
  ] };

  it("第一视角是单片不透明实墙，连到天花且不保留腰线处的剖切帽条", () => {
    const house = createHouseArchitecture(divided, textures), camera = new THREE.PerspectiveCamera();
    camera.position.set(.8, 1.55, .8);
    house.setView(1, "first-person", camera); house.group.updateMatrixWorld(true);
    const visible = visibleMeshes(house.group);
    for (const height of [.85, 1.55, 3.05]) {
      const hits = new THREE.Raycaster(new THREE.Vector3(.8, height, 0), new THREE.Vector3(-1, 0, 0), 0, 1).intersectObjects(visible, false);
      // A ray on the boundary of two half-metre triangles reports two hits on
      // the same mesh/point. Multiple physical surfaces would still fail here.
      const surfaces = new Set(hits.map(hit => `${hit.object.uuid}:${hit.point.toArray().map(value => value.toFixed(6)).join(',')}`));
      expect(surfaces.size).toBe(1);
      expect(new Set(hits.map(hit => hit.object.uuid)).size).toBe(1);
      const material = hits[0].object instanceof THREE.Mesh ? hits[0].object.material as THREE.MeshStandardMaterial : undefined;
      expect(material?.opacity).toBe(1);
      expect(material?.transparent).toBe(false);
    }
    const ceiling = new THREE.Raycaster(new THREE.Vector3(.8, 1.55, .8), new THREE.Vector3(0, 1, 0)).intersectObjects(visible, false)[0];
    expect(ceiling.point.y).toBeCloseTo(3.08);
    house.group.traverse((object) => {
      if (object.userData.wallRepresentation === "cutaway" || object.userData.wallRepresentation === "shadow") expect(object.visible).toBe(false);
    });
  });

  it("第三视角只切开遮挡观察中心的墙，远侧墙保持完整且不使用透明叠层", () => {
    const house = createHouseArchitecture(divided, textures), camera = new THREE.PerspectiveCamera();
    camera.position.set(13, 12, 17); house.setView(1, "room", camera);
    const representations = new Map<string, THREE.Object3D>();
    house.group.traverse((object) => {
      if (object.userData.wallId) representations.set(`${object.userData.wallId}-${object.userData.wallRepresentation}`, object);
    });
    expect(representations.get("vertical-full")?.visible).toBe(false);
    expect(representations.get("vertical-cutaway")?.visible).toBe(true);
    expect(representations.get("vertical-shadow")?.visible).toBe(true);
    expect(representations.get("horizontal-full")?.visible).toBe(true);
    expect(representations.get("horizontal-cutaway")?.visible).toBe(false);
    for (const mesh of visibleMeshes(house.group)) expect((mesh.material as THREE.Material).transparent).toBe(false);
  });

  it("从北侧或西侧观察时，南墙和东墙依据各自正边界正确保留", () => {
    const house = createHouseArchitecture(divided, textures), camera = new THREE.PerspectiveCamera();
    camera.position.set(-12, 10, 0); house.setView(1, "room", camera);
    const side = (name: string) => house.group.children[0].children.find((object) => object.userData.wallSide === name && object instanceof THREE.Group && visibleMeshes(object).length > 0);
    expect(side("south")?.visible).toBe(true);
    expect(side("east")?.visible).toBe(true);
  });

  it("两层第一视角的吊顶紧贴上层楼板且保留楼梯井通道", () => {
    const house = createHouseArchitecture({ ...divided, floors: 2 }, textures), camera = new THREE.PerspectiveCamera();
    camera.position.set(.8, 1.55, .8); house.setView(1, "first-person", camera); house.group.updateMatrixWorld(true);
    const visible = visibleMeshes(house.group);
    const ceiling = new THREE.Raycaster(new THREE.Vector3(.8, 1.55, .8), new THREE.Vector3(0, 1, 0)).intersectObjects(visible, false)[0];
    expect(ceiling.point.y).toBeCloseTo(3.2 - .22 - .08);
    const ceilingMeshes: THREE.Mesh[] = [];
    for (const child of house.group.children[0].children) if (child.userData.ceiling) ceilingMeshes.push(...visibleMeshes(child));
    expect(new THREE.Raycaster(new THREE.Vector3(4.95, 1.55, 0), new THREE.Vector3(0, 1, 0)).intersectObjects(ceilingMeshes, false)).toHaveLength(0);
  });

  it("偏心门框和门楣跟随门洞中心，而不是固定在墙中点", () => {
    const house = createHouseArchitecture({ ...divided, walls: [{ ...divided.walls![0], door: true, doorOffset: 1 }] }, textures), camera = new THREE.PerspectiveCamera();
    camera.position.set(.8, 1.55, .8); house.setView(1, "first-person", camera); house.group.updateMatrixWorld(true);
    const frames: THREE.Object3D[] = [];
    house.group.traverseVisible((object) => { if (object.userData.doorWallId) frames.push(object); });
    expect(frames).toHaveLength(1);
    const center = frames[0].getWorldPosition(new THREE.Vector3());
    expect(center.x).toBe(0); expect(center.z).toBe(-1);
    const visible = visibleMeshes(house.group);
    expect(new THREE.Raycaster(new THREE.Vector3(.8, 1.55, -1), new THREE.Vector3(-1, 0, 0), 0, 1).intersectObjects(visible, false)).toHaveLength(0);
    expect(new THREE.Raycaster(new THREE.Vector3(.8, 2.6, -1), new THREE.Vector3(-1, 0, 0), 0, 1).intersectObjects(visible, false).length).toBeGreaterThan(0);
  });
});
