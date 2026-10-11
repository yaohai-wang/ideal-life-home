// All doorway and actor anchors share the integrated world's source coordinates.
export const WORLD = { width: 1672, height: 941, src: '/welcome/garden-world-v3.png' };
export const DOORWAY = { left: 1231, top: 442, width: 62, height: 111 };
export const DOOR_CENTER = DOORWAY.left + DOORWAY.width / 2;
export const HERO_START = { x: 1230, y: 844 };
export const GARDEN_PATH = [HERO_START, { x: 1320, y: 778 }, { x: 1296, y: 720 }, { x: 1185, y: 645 }, { x: 1222, y: 594 }, { x: DOOR_CENTER, y: DOORWAY.top + DOORWAY.height + 4 }];
export const HERO_SIZE = { width: 170 * 380 / 510, height: 170 };
export const HERO_SHEET = {
  src: '/welcome/gardener-sprites-v3.png', width: 1254, height: 1254, cellWidth: 627, cellHeight: 627,
  crops: ['150 62 380 510', '82 62 380 510', '170 43 380 510', '92 42 380 510'],
};
export const INTERIOR_SRC = '/welcome/cottage-interior-v3.png';

export type Viewport = { width: number; height: number };
export type ViewBox = { x: number; y: number; width: number; height: number };
export type Aperture = { left: number; top: number; width: number; height: number; radius: number };

export function worldViewBox({ width, height }: Viewport): ViewBox {
  if (width <= 760) {
    const sceneWidth = width <= 380 ? 780 : 820;
    const sceneHeight = sceneWidth * height / width;
    return { x: DOOR_CENTER - sceneWidth / 2, y: WORLD.height - sceneHeight, width: sceneWidth, height: sceneHeight };
  }
  const scale = Math.max(width / WORLD.width, height / WORLD.height);
  const sceneWidth = width / scale;
  const sceneHeight = height / scale;
  return { x: (WORLD.width - sceneWidth) / 2, y: (WORLD.height - sceneHeight) / 2, width: sceneWidth, height: sceneHeight };
}

export function doorwayOnScreen(viewport: Viewport, zoom = 1): Aperture {
  const view = worldViewBox(viewport);
  const scale = viewport.width / view.width;
  const width = DOORWAY.width * scale * zoom;
  const height = DOORWAY.height * scale * zoom;
  const cx = (DOOR_CENTER - view.x) * scale;
  const cy = (DOORWAY.top + DOORWAY.height / 2 - view.y) * scale;
  return { left: cx - width / 2, top: cy - height / 2, width, height, radius: width / 2 };
}

export function portalAperture(viewport: Viewport, amount: number, zoom = 1): Aperture {
  const start = doorwayOnScreen(viewport, zoom);
  const mix = (from: number, to: number) => from + (to - from) * amount;
  return {
    left: mix(start.left, -2), top: mix(start.top, -2),
    width: mix(start.width, viewport.width + 4), height: mix(start.height, viewport.height + 4),
    radius: mix(start.width, viewport.width + 4) / 2 * (1 - amount),
  };
}

export function aperturePath({ left, top, width, height, radius }: Aperture) {
  const right = left + width;
  const bottom = top + height;
  const center = left + width / 2;
  return 'M' + left + ' ' + bottom + 'V' + (top + radius) + 'Q' + left + ' ' + top + ' ' + center + ' ' + top + 'Q' + right + ' ' + top + ' ' + right + ' ' + (top + radius) + 'V' + bottom + 'Z';
}
