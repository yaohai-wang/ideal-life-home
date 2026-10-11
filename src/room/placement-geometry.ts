import { catalogById } from '../config/catalog';
import type { InteriorWall, ItemRecord } from '../storage/db';
import { doorCenter, type PlanRect } from './house-layout';

export type QuarterTurn = 0 | 90 | 180 | 270;
export const validRotation = (value: number = 0): value is QuarterTurn => [0, 90, 180, 270].includes(value);
export function itemFootprint(item: Pick<ItemRecord, 'catalogId' | 'rotation'>) {
  const definition = catalogById.get(item.catalogId);
  const sideways = (item.rotation ?? 0) % 180 === 90;
  return { width: (sideways ? definition?.height : definition?.width) ?? 0, depth: (sideways ? definition?.width : definition?.height) ?? 0 };
}
export function itemRect(item: Pick<ItemRecord, 'catalogId' | 'rotation' | 'x' | 'y'>): PlanRect {
  return { x: item.x ?? 0, y: item.y ?? 0, ...itemFootprint(item) };
}
export const doorWidth = (wall: InteriorWall) => wall.doorWidth ?? 1;
export function doorClearance(wall: InteriorWall): PlanRect {
  const center = doorCenter(wall), width = doorWidth(wall);
  return wall.x1 === wall.x2 ? { x: center.x - .4, y: center.y - width / 2, width: .8, depth: width }
    : { x: center.x - width / 2, y: center.y - .4, width, depth: .8 };
}
