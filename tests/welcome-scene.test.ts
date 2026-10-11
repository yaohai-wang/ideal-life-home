import { describe, expect, it } from 'vitest';
import { CROSS_THRESHOLD_AT, DOOR_FULL_OPEN_AT, ENTRY_DURATION, getEntryFrame, INTERIOR_WALK_AT, INTERIOR_WALK_COMPLETE_AT, PORTAL_COMPLETE_AT, ROOM_REVEAL_DURATION, UI_REVEAL_AT } from '../src/features/welcome/entry-scene';
import { DOOR_CENTER, HERO_START, portalAperture } from '../src/features/welcome/scene-layout';

describe('庭院入场与门框转场', () => {
  it('人物从室外走向房子，门在人物跨过门框前自动全开', () => {
    expect(getEntryFrame(0).hero).toMatchObject({ ...HERO_START, walking: false, sprite: 0, opacity: 1 });
    expect(getEntryFrame(0).doorOpen).toBe(0);
    expect(getEntryFrame(DOOR_FULL_OPEN_AT).doorOpen).toBe(1);
    const threshold = getEntryFrame(CROSS_THRESHOLD_AT);
    expect(threshold.hero.x).toBe(DOOR_CENTER);
    expect(threshold.hero.y).toBeLessThan(HERO_START.y);
    expect(threshold.hero.scale).toBeLessThan(getEntryFrame(0).hero.scale);
    expect(threshold.doorOpen).toBe(1);
    expect(threshold.portalVisible).toBe(true);
  });

  it('门框先覆盖全屏，人物在玄关走完两步后才出现房间 UI', () => {
    const covered = getEntryFrame(PORTAL_COMPLETE_AT);
    expect(covered.portal).toBe(1);
    expect(covered.exteriorOpacity).toBe(0);
    expect(covered.hero.opacity).toBe(0);
    expect(covered.interior.steps).toBe(0);
    expect(getEntryFrame(INTERIOR_WALK_AT).interior.steps).toBe(0);
    expect(getEntryFrame(INTERIOR_WALK_AT + 600).interior.steps).toBe(1);
    expect(getEntryFrame(INTERIOR_WALK_COMPLETE_AT).interior.steps).toBe(2);
    expect(getEntryFrame(INTERIOR_WALK_COMPLETE_AT).uiReveal).toBe(0);
    expect(getEntryFrame(UI_REVEAL_AT + 200).uiReveal).toBeGreaterThan(0);
    for (let time = 0; time <= ENTRY_DURATION; time += 50) {
      const frame = getEntryFrame(time);
      if (frame.uiReveal > 0) expect(frame.interior.steps).toBe(2);
      if (frame.portalVisible) expect(frame.doorOpen).toBe(1);
    }
  });

  it('门框遮罩在桌面和窄屏都覆盖整个视口，不留下外景边缘', () => {
    for (const [width, height] of [[1440, 900], [1280, 800], [390, 844], [320, 740]]) {
      const aperture = portalAperture({ width, height }, 1, 1.075);
      expect(aperture.left).toBeLessThanOrEqual(0);
      expect(aperture.top).toBeLessThanOrEqual(0);
      expect(aperture.left + aperture.width).toBeGreaterThanOrEqual(width);
      expect(aperture.top + aperture.height).toBeGreaterThanOrEqual(height);
      expect(aperture.radius).toBe(0);
    }
  });

  it('延迟动画帧直接收敛为同一完成状态，镜头推进保持克制', () => {
    const completed = getEntryFrame(ENTRY_DURATION + 60_000);
    expect(completed).toMatchObject({ phase: 'complete', portal: 1, uiReveal: 1, exteriorOpacity: 0, hero: { opacity: 0 }, interior: { steps: 2 } });
    expect(completed.cameraZoom).toBeCloseTo(1.075);
    expect(completed.interior.cameraZoom).toBeCloseTo(1.035);
  });

  it('玄关与实际房间用完整 1.4 秒连续交叉渐显，结尾没有突变', () => {
    expect(ROOM_REVEAL_DURATION).toBe(1400);
    expect(ENTRY_DURATION - UI_REVEAL_AT).toBe(ROOM_REVEAL_DURATION);
    expect(getEntryFrame(UI_REVEAL_AT).uiReveal).toBe(0);
    expect(getEntryFrame(UI_REVEAL_AT + ROOM_REVEAL_DURATION / 2).uiReveal).toBeCloseTo(.5);
    let last = 0;
    for (let time = UI_REVEAL_AT; time <= ENTRY_DURATION; time += 16) {
      const reveal = getEntryFrame(time).uiReveal;
      expect(reveal).toBeGreaterThanOrEqual(last);
      expect(reveal - last).toBeLessThan(.02);
      last = reveal;
    }
    expect(getEntryFrame(ENTRY_DURATION - 16).uiReveal).toBeGreaterThan(.999);
    expect(getEntryFrame(ENTRY_DURATION).uiReveal).toBe(1);
  });
});
