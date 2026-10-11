import { GARDEN_PATH } from './scene-layout';

export const WALK_START_AT = 150;
export const DOOR_OPEN_AT = 1450;
export const DOOR_FULL_OPEN_AT = 2000;
export const CROSS_THRESHOLD_AT = 2400;
export const PORTAL_COMPLETE_AT = 3450;
export const INTERIOR_WALK_AT = 3700;
export const INTERIOR_WALK_COMPLETE_AT = 4750;
export const UI_REVEAL_AT = 5000;
export const ROOM_REVEAL_DURATION = 1400;
export const ENTRY_DURATION = UI_REVEAL_AT + ROOM_REVEAL_DURATION;

const progress = (time: number, start: number, end: number) => Math.max(0, Math.min(1, (time - start) / (end - start)));
const ease = (amount: number) => amount * amount * (3 - 2 * amount);
const mix = (from: number, to: number, amount: number) => from + (to - from) * amount;

function gardenPosition(amount: number) {
  const position = amount * (GARDEN_PATH.length - 1);
  const index = Math.min(GARDEN_PATH.length - 2, Math.floor(position));
  const t = position - index;
  const p0 = GARDEN_PATH[Math.max(0, index - 1)];
  const p1 = GARDEN_PATH[index];
  const p2 = GARDEN_PATH[index + 1];
  const p3 = GARDEN_PATH[Math.min(GARDEN_PATH.length - 1, index + 2)];
  const curve = (a: number, b: number, c: number, d: number) => .5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
  return { x: curve(p0.x, p1.x, p2.x, p3.x), y: curve(p0.y, p1.y, p2.y, p3.y) };
}

export function getEntryFrame(elapsed: number) {
  const walk = ease(progress(elapsed, WALK_START_AT, CROSS_THRESHOLD_AT));
  const position = gardenPosition(walk);
  const crossing = ease(progress(elapsed, CROSS_THRESHOLD_AT - 200, CROSS_THRESHOLD_AT + 350));
  const portal = ease(progress(elapsed, CROSS_THRESHOLD_AT, PORTAL_COMPLETE_AT));
  const insideWalk = progress(elapsed, INTERIOR_WALK_AT, INTERIOR_WALK_COMPLETE_AT);
  const indoors = elapsed >= PORTAL_COMPLETE_AT;
  const walking = elapsed > WALK_START_AT && elapsed < CROSS_THRESHOLD_AT + 250;
  return {
    elapsed,
    phase: elapsed < DOOR_OPEN_AT ? 'walking' : elapsed < CROSS_THRESHOLD_AT ? 'opening'
      : elapsed < PORTAL_COMPLETE_AT ? 'threshold' : elapsed < UI_REVEAL_AT ? 'interior'
      : elapsed < ENTRY_DURATION ? 'revealing' : 'complete',
    doorOpen: ease(progress(elapsed, DOOR_OPEN_AT, DOOR_FULL_OPEN_AT)),
    portal,
    portalVisible: elapsed >= CROSS_THRESHOLD_AT,
    exteriorOpacity: 1 - ease(progress(elapsed, CROSS_THRESHOLD_AT + 60, CROSS_THRESHOLD_AT + 330)),
    cameraZoom: 1 + .075 * ease(progress(elapsed, CROSS_THRESHOLD_AT, PORTAL_COMPLETE_AT)),
    chromeOpacity: 1 - ease(progress(elapsed, CROSS_THRESHOLD_AT - 150, CROSS_THRESHOLD_AT + 120)),
    uiReveal: ease(progress(elapsed, UI_REVEAL_AT, ENTRY_DURATION)),
    hero: {
      x: position.x,
      y: position.y - crossing * 20,
      scale: mix(1, .68, walk),
      opacity: 1 - ease(progress(elapsed, CROSS_THRESHOLD_AT + 30, CROSS_THRESHOLD_AT + 220)),
      walking,
      sprite: walking ? 1 + Math.floor(elapsed / 180) % 2 : 0,
      bob: walking ? Math.sin(elapsed / 180 * Math.PI) * 1.5 : 0,
    },
    interior: {
      visible: indoors,
      walk: insideWalk,
      steps: Math.min(2, Math.floor(insideWalk * 2)),
      sprite: insideWalk > 0 && insideWalk < 1 && Math.floor(insideWalk * 4) % 2 ? 3 : 0,
      bob: insideWalk > 0 && insideWalk < 1 ? Math.sin(insideWalk * Math.PI * 4) * 2.5 : 0,
      opacity: ease(progress(elapsed, CROSS_THRESHOLD_AT + 150, CROSS_THRESHOLD_AT + 450)),
      cameraZoom: 1 + .035 * ease(progress(elapsed, PORTAL_COMPLETE_AT, INTERIOR_WALK_COMPLETE_AT)),
    },
  };
}

export type EntryFrame = ReturnType<typeof getEntryFrame>;
