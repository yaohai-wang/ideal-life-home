import type { InteriorWall, ItemRecord, RoomRecord, StationPlacement, WindowPlacement } from '../storage/db';
import { stationOnWall } from '../room/house-layout';
import { computeRoomRegions, regionAt } from '../room/room-regions';

export interface FurnishedApartmentFurniture {
  key: string;
  catalogId: string;
  x: number;
  y: number;
  rotation: NonNullable<ItemRecord['rotation']>;
  floorLevel: 1;
}

export interface FurnishedApartmentZone {
  id: string;
  name: string;
  kind: 'bedroom' | 'bathroom' | 'kitchen' | 'dining' | 'living' | 'laundry' | 'entrance';
  x: number;
  y: number;
  width: number;
  depth: number;
  /** An accessible point inside the zone, in plan metres (not world coordinates). */
  entry: { x: number; y: number };
}

export type FurnishedApartmentRoom = Pick<RoomRecord,
  'width' | 'height' | 'floors' | 'floorNames' | 'walls' | 'windows' | 'stations' | 'regions' | 'environment'>;

export interface FurnishedApartmentLayout {
  room: FurnishedApartmentRoom;
  furniture: FurnishedApartmentFurniture[];
  zones: FurnishedApartmentZone[];
  spawn: { x: number; y: number };
}

const partition = (id: string, x1: number, y1: number, x2: number, y2: number, doorOffset?: number): InteriorWall => ({
  id: `apartment-${id}`, x1, y1, x2, y2, floorLevel: 1,
  ...(doorOffset === undefined ? {} : { door: true, doorWidth: 1.2, doorOffset }),
});

const windowAt = (id: string, side: WindowPlacement['side'], offset: number, width = 2.4, frosted = false): WindowPlacement => ({
  id: `apartment-${id}`, side, offset, width, height: frosted ? .9 : 1.5,
  sill: frosted ? 1.5 : .9, floorLevel: 1, open: false,
  frameStyle: 'slim', frameMaterial: 'dark', glass: frosted ? 'frosted' : 'clear',
});

/**
 * A furnished, single-storey interpretation of the supplied long apartment plan.
 * The shell remains one complete rectangle; furniture uses the same metre grid,
 * catalogue IDs, wall openings and collision footprints as the editable game.
 * Every call returns fresh data so room edits cannot mutate the initial layout.
 */
export function createFurnishedApartmentLayout(): FurnishedApartmentLayout {
  const walls: InteriorWall[] = [
    partition('kitchen-east', 4.5, 0, 4.5, 6.5),
    partition('guest-bath-east', 7.5, 0, 7.5, 6.5),
    partition('kitchen-door', 0, 6.5, 4.5, 6.5, 1.5),
    partition('guest-bath-door', 4.5, 6.5, 7.5, 6.5, 2),
    partition('north-bedroom-door', 7.5, 6.5, 12, 6.5, 2),
    partition('laundry-north', 8.5, 9, 12, 9),
    partition('laundry-door', 8.5, 9, 8.5, 12.5, 2.5),
    partition('laundry-south', 8.5, 12.5, 12, 12.5),
    partition('south-bath-door', 8.5, 12.5, 8.5, 17.5, 2),
    partition('south-bedroom-door', 0, 17.5, 6, 17.5, 4.5),
    partition('main-bedroom-door', 6, 17.5, 12, 17.5, 1.5),
    partition('bedrooms-divider', 6, 17.5, 6, 24),
  ];
  const zones: FurnishedApartmentZone[] = [
    { id: 'kitchen', name: '厨房', kind: 'kitchen', x: 0, y: 0, width: 4.5, depth: 6.5, entry: { x: 2, y: 5.5 } },
    { id: 'guest-bath', name: '客卫', kind: 'bathroom', x: 4.5, y: 0, width: 3, depth: 6.5, entry: { x: 6.5, y: 5.5 } },
    { id: 'north-bedroom', name: '北侧次卧', kind: 'bedroom', x: 7.5, y: 0, width: 4.5, depth: 6.5, entry: { x: 10.5, y: 4.5 } },
    { id: 'dining', name: '餐厅', kind: 'dining', x: 0, y: 6.5, width: 8.5, depth: 5.5, entry: { x: 5.5, y: 9 } },
    { id: 'living', name: '客厅', kind: 'living', x: 0, y: 12, width: 8.5, depth: 5.5, entry: { x: 5.5, y: 15 } },
    { id: 'entrance', name: '入户玄关', kind: 'entrance', x: 8.5, y: 6.5, width: 3.5, depth: 2.5, entry: { x: 9.5, y: 8 } },
    { id: 'laundry', name: '家政间', kind: 'laundry', x: 8.5, y: 9, width: 3.5, depth: 3.5, entry: { x: 9.5, y: 11.5 } },
    { id: 'south-bath', name: '南侧卫生间', kind: 'bathroom', x: 8.5, y: 12.5, width: 3.5, depth: 5, entry: { x: 9.5, y: 14.5 } },
    { id: 'south-bedroom', name: '南侧次卧', kind: 'bedroom', x: 0, y: 17.5, width: 6, depth: 6.5, entry: { x: 3, y: 19.5 } },
    { id: 'main-bedroom', name: '主卧', kind: 'bedroom', x: 6, y: 17.5, width: 6, depth: 6.5, entry: { x: 9.5, y: 20 } },
  ];
  const furniture: FurnishedApartmentFurniture[] = [];
  const place = (key: string, catalogId: string, x: number, y: number, rotation: FurnishedApartmentFurniture['rotation'] = 0) =>
    furniture.push({ key, catalogId, x, y, rotation, floorLevel: 1 });

  // Kitchen: an L-shaped working counter and a clear path to the dining room.
  place('kitchen-sink', 'cottage-sink', 1, 0);
  place('kitchen-fridge', 'cottage-fridge', 3, 0);
  place('kitchen-stove', 'cottage-stove', 0, 2, 270);
  place('kitchen-worktop', 'cottage-prep-counter', 0, 3, 270);
  place('kitchen-pantry', 'cottage-pantry', 3, 2, 90);

  // Guest bathroom: glass shower, toilet and vanity remain individually reachable.
  place('guest-shower', 'cottage-bath-shower-enclosure', 5, 0);
  place('guest-toilet', 'cottage-bath-toilet', 5, 3, 270);
  place('guest-vanity', 'cottage-bath-vanity-floor', 5, 4, 270);

  place('north-bed', 'cottage-bed-cream', 10, 2, 90);
  place('north-nightstand-a', 'cottage-nightstand', 11, 1);
  place('north-nightstand-b', 'cottage-nightstand-plant', 11, 4);
  place('north-wardrobe', 'cottage-open-wardrobe', 8, 4);
  place('north-desk', 'cottage-writing-desk', 8, 0);
  place('north-chair', 'cottage-chair-slat', 8, 1, 180);

  // Six dining chairs sit in two rows, leaving both ends of the table open.
  place('dining-table', 'cottage-dining-table', 2, 8);
  for (let seat = 0; seat < 3; seat++) {
    place(`dining-chair-north-${seat + 1}`, 'cottage-chair-slat', 2 + seat, 7);
    place(`dining-chair-south-${seat + 1}`, 'cottage-chair-slat', 2 + seat, 10, 180);
  }
  place('dining-sideboard', 'cottage-cabinet', 0, 10, 270);
  place('entrance-shoe-cabinet', 'cottage-cabinet', 10, 7, 180);

  place('living-sofa-west', 'cottage-sofa-cream', 0, 13, 270);
  place('living-sofa-north', 'cottage-sofa-cream', 2, 12);
  place('living-coffee-table', 'cottage-coffee-table', 2, 14);
  place('living-rug', 'cottage-rug-blue', 4, 14);
  place('living-armchair-a', 'cottage-armchair-cream', 2, 16, 180);
  place('living-armchair-b', 'cottage-armchair-cream', 3, 16, 180);
  place('living-tv-console', 'cottage-tv-console', 6, 13, 90);
  place('living-plant', 'cottage-palm', 5, 16);

  place('laundry-storage', 'cottage-bath-tall-cabinet', 9, 10);
  place('laundry-washer', 'cottage-washer-front', 10, 10);
  place('laundry-dryer', 'cottage-dryer', 11, 10);
  place('laundry-basket', 'cottage-laundry-basket', 11, 11);
  place('south-bath-vanity', 'cottage-bath-vanity-floor', 9, 13);
  place('south-bath-toilet', 'cottage-bath-toilet', 11, 13);
  place('south-bath-shower', 'cottage-bath-shower-enclosure', 10, 15, 180);

  place('south-bed', 'cottage-bed-cream', 0, 21, 270);
  place('south-nightstand-a', 'cottage-nightstand', 0, 20);
  place('south-nightstand-b', 'cottage-nightstand-plant', 0, 23);
  place('south-wardrobe', 'cottage-open-wardrobe', 0, 18);
  place('south-desk', 'cottage-computer-desk', 4, 21, 90);
  place('south-chair', 'cottage-office-chair', 3, 22, 270);
  place('south-rug', 'cottage-rug-olive', 2, 19);
  place('south-plant', 'cottage-palm', 4, 23);

  place('main-bed', 'cottage-bed-cream', 10, 21, 90);
  place('main-nightstand-a', 'cottage-nightstand', 11, 20);
  place('main-nightstand-b', 'cottage-nightstand-plant', 11, 23);
  place('main-wardrobe', 'cottage-open-wardrobe', 11, 18, 90);
  place('main-vanity', 'cottage-vanity', 7, 23, 180);
  place('main-rug', 'cottage-rug-blue', 7, 21);
  place('main-plant', 'cottage-palm', 7, 20);

  // Keep the complete game accessible from the furnished home. Common controls
  // hang around the living/dining room, the wallet beside the entrance, and the
  // future-home frame in the main bedroom. Low cabinets leave the mounting band
  // clear; each plaque has a reachable interaction position with line of sight.
  const mount = (id: StationPlacement['id'], side: 'west' | 'east' | 'south', offset: number) =>
    stationOnWall({ width: 12, height: 24 }, { id, x: 0, y: 0, floorLevel: 1, state: 'placed' }, side, offset);
  const stations: StationPlacement[] = [
    mount('vision', 'west', 7.1),
    mount('journal', 'west', 10.5),
    mount('shop', 'west', 16.8),
    mount('archive', 'west', 11.4),
    mount('future', 'south', 6.6),
    mount('gallery', 'west', 12.3),
    mount('wallet', 'east', 8.2),
  ];
  const room: FurnishedApartmentRoom = {
    width: 12, height: 24, floors: 1, floorNames: ['一层'], walls, stations,
    windows: [
      windowAt('kitchen-window', 'north', 2.2, 2.4),
      windowAt('guest-bath-window', 'north', 6, 1.4, true),
      windowAt('north-bedroom-window', 'north', 9.7, 2.8),
      windowAt('dining-window', 'west', 8.8, 2.4),
      windowAt('living-window', 'west', 14.5, 3.2),
      windowAt('laundry-window', 'east', 10.7, 1.4, true),
      windowAt('south-bath-window', 'east', 15.2, 1.4, true),
      windowAt('south-bedroom-window', 'south', 3, 3),
      windowAt('main-bedroom-window', 'south', 9, 3),
    ],
    environment: { season: 'spring', hour: 10.5, timeMode: 'manual' },
  };
  const regionRoom: RoomRecord = { ...room, id: 'furnished-apartment', datasetId: 'furnished-apartment', chapterId: 'furnished-apartment', revision: 0, updatedAt: '' };
  room.regions = computeRoomRegions(regionRoom);
  for (const region of room.regions) region.floorCatalogId = 'floor-stone';
  for (const zone of zones.filter(zone => zone.kind === 'bedroom')) {
    const region = regionAt(room.regions, 1, zone.entry.x, zone.entry.y);
    if (region) region.floorCatalogId = 'floor-oak';
  }
  return { room, furniture, zones, spawn: { x: 9.5, y: 8 } };
}

/**
 * The second requested arrangement keeps the original installation immutable.
 * Existing furniture and window IDs remain stable for an account's targeted
 * update: seven controls share the living/dining west wall, while both shower
 * enclosures stand clear of the projecting window frames and sills.
 */
export function createLivingWallApartmentLayout(): FurnishedApartmentLayout {
  const layout = createFurnishedApartmentLayout();
  const { room, furniture } = layout;
  const mount = (id: StationPlacement['id'], offset: number) =>
    stationOnWall(room, { id, x: 0, y: 0, floorLevel: 1, state: 'placed' }, 'west', offset);
  room.stations = [
    mount('vision', 9.2),
    mount('journal', 10.1),
    mount('shop', 11),
    mount('archive', 11.9),
    mount('future', 12.8),
    mount('gallery', 13.7),
    mount('wallet', 14.6),
  ];

  // Two-metre windows bookend one uninterrupted band of seven wall plaques.
  for (const window of room.windows ?? []) {
    if (window.id === 'apartment-dining-window') Object.assign(window, { offset: 7.7, width: 2 });
    if (window.id === 'apartment-living-window') Object.assign(window, { offset: 16.2, width: 2 });
  }
  // A one-metre inset clears the actual 3D frame/sill, not just the catalogue
  // footprint. The bathroom doors, vanity/toilet positions and laundry stay put.
  for (const item of furniture) {
    if (item.key === 'guest-shower') item.y = 1;
    if (item.key === 'south-bath-shower') item.x = 9;
  }
  return layout;
}
