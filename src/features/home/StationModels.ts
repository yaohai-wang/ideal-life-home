import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { spaceMaterial, SPACE_PALETTE } from "./SpaceMaterials";
import { STATION_DEFINITIONS, STATION_HEIGHT, STATION_MOUNT_HEIGHT } from "../../room/house-layout";
import type { StationId as Station } from "../../storage/db";

type Point = [number, number, number];

function box(parent: THREE.Object3D, size: Point, position: Point, color: string, extra: THREE.MeshStandardMaterialParameters = {}) {
  const mesh = new THREE.Mesh(
    new RoundedBoxGeometry(...size, 2, Math.min(.012, Math.min(...size) * .16)),
    spaceMaterial(color, "wood", extra),
  );
  mesh.position.set(...position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

/** A shallow circular detail whose visible face points into the room (+Z). */
function disc(parent: THREE.Object3D, radius: number, position: Point, color = SPACE_PALETTE.brass, depth = .008) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, depth, 16), spaceMaterial(color, "metal"));
  mesh.rotation.x = Math.PI / 2;
  mesh.position.set(...position);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

function ring(parent: THREE.Object3D, radius: number, position: Point, color = SPACE_PALETTE.brass, arc = Math.PI * 2) {
  const mesh = new THREE.Mesh(new THREE.TorusGeometry(radius, .0045, 6, 20, arc), spaceMaterial(color, "metal"));
  mesh.position.set(...position);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

function triangle(parent: THREE.Object3D, width: number, height: number, position: Point, color: string) {
  const shape = new THREE.Shape();
  shape.moveTo(-width / 2, -height / 2);
  shape.lineTo(width / 2, -height / 2);
  shape.lineTo(0, height / 2);
  shape.closePath();
  const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: .007, bevelEnabled: false }), spaceMaterial(color));
  mesh.position.set(...position);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

/** Small wall accessories shared by the live room, inventory previews and export. */
export function createStationModels(textures: { wood?: THREE.Texture; garden?: THREE.Texture } = {}) {
  const stations = new THREE.Group();
  const stationModels = new Map<Station, THREE.Group>();
  const station = (id: Station) => {
    const group = new THREE.Group();
    group.userData.station = id;
    group.userData.stationId = id;
    group.name = `station-${id}`;
    stations.add(group);
    stationModels.set(id, group);
    return group;
  };
  const timber = (parent: THREE.Object3D, size: Point, position: Point, color = SPACE_PALETTE.oak) =>
    box(parent, size, position, color, textures.wood ? { map: textures.wood } : {});
  const frame = (parent: THREE.Object3D, width: number, height: number, x: number, y: number, color: string, wood = SPACE_PALETTE.oak) => {
    timber(parent, [width, height, .045], [x, y, -.025], wood);
    box(parent, [width - .052, height - .052, .012], [x, y, .003], color);
  };
  const lines = (parent: THREE.Object3D, x: number, y: number, width: number, count = 3, z = .031) => {
    for (let i = 0; i < count; i++) box(parent, [width - (i % 2) * .035, .008, .004], [x, y - i * .039, z], "#b4a58f");
  };

  // A little corkboard: four pinned, tactile notes without a floor stand.
  const vision = station("vision");
  frame(vision, .66, .50, 0, 0, "#c7ac7b", SPACE_PALETTE.honey);
  for (let i = 0; i < 4; i++) {
    const note = new THREE.Group();
    note.position.set((i % 2) * .285 - .1425, Math.floor(i / 2) * .205 - .1025, .012);
    note.rotation.z = i % 2 ? .045 : -.055;
    vision.add(note);
    box(note, [.235, .164, .008], [0, 0, 0], ["#f3edd8", "#d4dec3", "#e5c4a6", "#eee1bb"][i]);
    disc(note, .013, [0, .058, .012], i % 2 ? "#b78a52" : "#8b9b76");
    lines(note, 0, .013, .14, 2, .007);
  }

  // A cream notepad hangs from a brass clip; a pencil stays in its side loop.
  const journal = station("journal");
  timber(journal, [.43, .57, .035], [-.024, 0, -.032], "#af9671");
  box(journal, [.365, .466, .016], [-.024, -.018, -.003], "#dbd0b6");
  box(journal, [.348, .448, .009], [-.024, -.008, .011], SPACE_PALETTE.cream);
  box(journal, [.125, .055, .021], [-.024, .226, .024], SPACE_PALETTE.brass, { metalness: .55, roughness: .31 });
  ring(journal, .025, [-.024, .277, -.015]);
  box(journal, [.22, .013, .004], [-.05, .143, .02], "#7b927e");
  lines(journal, -.024, .084, .248, 7, .022);
  box(journal, [.042, .058, .041], [.227, -.032, .003], "#977354");
  box(journal, [.018, .36, .018], [.228, .049, .025], "#c89f57");
  box(journal, [.019, .035, .019], [.228, .226, .025], "#dca99c");
  triangle(journal, .017, .027, [.228, -.144, .018], "#735b45").rotation.z = Math.PI;

  // A shop plaque with a striped canopy and a tiny key rail below it.
  const shop = station("shop");
  frame(shop, .63, .31, 0, .066, "#7f9480", SPACE_PALETTE.honey);
  timber(shop, [.50, .049, .031], [0, -.17, -.026], "#a88c65");
  for (let i = 0; i < 5; i++) box(shop, [.104, .053, .021], [(i - 2) * .104, .178, .022], i % 2 ? "#c99578" : "#ede4ce");
  // A chair emblem makes the furniture shop recognizable without text.
  box(shop, [.116, .082, .013], [0, .071, .025], "#f0e4c8");
  box(shop, [.144, .022, .017], [0, .012, .026], "#f0e4c8");
  for (const x of [-.048, .048]) box(shop, [.014, .058, .014], [x, -.022, .025], "#f0e4c8");
  for (const x of [-.166, 0, .166]) {
    disc(shop, .011, [x, -.166, 0]);
    const hook = ring(shop, .023, [x, -.198, .023], SPACE_PALETTE.brass, Math.PI * 1.6);
    hook.rotation.z = -.3;
  }
  ring(shop, .018, [-.166, -.244, .026]);
  box(shop, [.009, .052, .009], [-.166, -.282, .029], SPACE_PALETTE.brass);
  box(shop, [.023, .009, .009], [-.157, -.297, .029], SPACE_PALETTE.brass);

  // Two slim fabric file pockets keep chapter papers tucked against the wall.
  const archive = station("archive");
  timber(archive, [.55, .56, .027], [0, 0, -.039], "#b6a17d");
  for (let i = 0; i < 2; i++) {
    const y = .08 - i * .235;
    box(archive, [.408, .172, .009], [-.014, y + .076, -.007], i ? "#e2d6ba" : "#eee7d6");
    box(archive, [.112, .029, .009], [i ? .097 : -.123, y + .172, -.007], i ? "#c5ccb7" : "#ddbb93");
    box(archive, [.46, .144, .061], [0, y, .007], i ? "#a9b499" : "#bfaa88", { roughness: .95 });
    box(archive, [.43, .012, .014], [0, y + .065, .041], i ? "#839775" : "#a88f69");
    box(archive, [.137, .053, .008], [0, y -.017, .042], "#eee3cb");
    lines(archive, 0, y -.011, .094, 1, .048);
  }
  for (const x of [-.228, .228]) disc(archive, .012, [x, .23, -.013]);

  // A miniature house portrait, with shallow relief instead of a standing easel.
  const future = station("future");
  frame(future, .61, .51, 0, 0, "#b9ced0", "#ad8b66");
  box(future, [.53, .107, .009], [0, -.166, .014], "#9aac80");
  disc(future, .044, [.177, .134, .018], "#dfc578", .006);
  box(future, [.118, .028, .007], [-.133, .164, .016], "#ede8d6");
  box(future, [.232, .194, .015], [-.046, -.07, .029], "#eee4cd");
  triangle(future, .312, .169, [-.046, .102, .029], "#b38065");
  box(future, [.053, .096, .009], [-.045, -.117, .041], "#998367");
  for (const x of [-.117, .027]) box(future, [.043, .043, .009], [x, -.034, .041], "#92b0ae");
  box(future, [.031, .06, .013], [.092, .145, .025], "#b38065");

  // Three close-set photo frames fill only a hand-sized patch of the wall.
  const gallery = station("gallery");
  const photos: [number, number, number, number, string][] = [
    [-.177, .06, .28, .34, "#b6c5b0"], [.155, .113, .265, .235, "#d8b48e"], [.154, -.153, .262, .238, "#a9bfbd"],
  ];
  for (const [x, y, width, height, color] of photos) {
    frame(gallery, width, height, x, y, "#ede5d3", "#a58b68");
    box(gallery, [width - .083, height - .103, .006], [x, y + .009, .014], color, textures.garden ? { map: textures.garden } : {});
    if (!textures.garden) {
      triangle(gallery, width * .63, height * .40, [x -.016, y -.019, .019], "#869b77");
      disc(gallery, .021, [x + width * .18, y + height * .18, .022], "#ebd5a2", .005);
    }
    box(gallery, [width * .33, .007, .004], [x, y - height * .34, .013], "#b4a58f");
  }

  // A soft coin pouch and a brass key hang from a short wooden mounting rail.
  const wallet = station("wallet");
  timber(wallet, [.57, .07, .035], [0, .239, -.032], SPACE_PALETTE.honey);
  for (const x of [-.238, .238]) disc(wallet, .011, [x, .239, -.009]);
  box(wallet, [.042, .196, .013], [-.09, .132, -.01], "#9d8063");
  box(wallet, [.31, .278, .065], [-.09, -.079, -.004], "#acb095", { roughness: .95 });
  box(wallet, [.322, .07, .073], [-.09, .035, .004], "#8e9c80", { roughness: .95 });
  box(wallet, [.268, .012, .008], [-.09, .054, .047], SPACE_PALETTE.brass);
  disc(wallet, .013, [.033, .036, .049]);
  disc(wallet, .058, [-.15, .101, .016], "#d3b360", .014);
  ring(wallet, .039, [-.15, .101, .026], "#efcf7e");
  disc(wallet, .04, [-.046, .083, .023], "#c6a45a", .014);
  ring(wallet, .025, [.177, .174, .017], SPACE_PALETTE.brass, Math.PI * 1.65);
  ring(wallet, .033, [.177, .099, .029]);
  box(wallet, [.013, .127, .014], [.177, .011, .028], SPACE_PALETTE.brass);
  for (const y of [-.026, -.044]) box(wallet, [.04, .012, .014], [.19, y, .028], SPACE_PALETTE.brass);

  for (const definition of STATION_DEFINITIONS) {
    const model = stationModels.get(definition.id)!;
    const bounds = new THREE.Box3().setFromObject(model);
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    // Keep the mounting plane centered on the footprint. Y belongs to the model:
    // RoomWorld adds only its floor offset, including when making thumbnails.
    const scale = Math.min(1, definition.width / size.x, STATION_HEIGHT / size.y, definition.depth / size.z);
    for (const child of model.children) {
      child.position.sub(center).multiplyScalar(scale);
      child.position.y += STATION_MOUNT_HEIGHT;
      child.scale.multiplyScalar(scale);
    }
    model.userData.anchorHeight = STATION_MOUNT_HEIGHT + size.y * scale / 2 + .12;
    model.userData.wallMounted = true;
  }
  return { group: stations, models: stationModels };
}
