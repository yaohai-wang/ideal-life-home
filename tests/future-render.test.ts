import { deflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import type OpenAI from 'openai';
import { createAIService, modelRouting } from '../server/ai';
import { assertLayoutValidation, futureImageSize, normalizeFutureLayout, readPng } from '../server/future-render';

function png(width: number, height: number) {
  const chunk = (name: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    let crc = 0xffffffff;
    for (const byte of body) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    const length = Buffer.alloc(4), checksum = Buffer.alloc(4);
    length.writeUInt32BE(data.length); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([length, body, checksum]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.alloc((width * 3 + 1) * height))), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}
const source = png(64, 48), generated = png(2048, 1536);
const sourceUrl = `data:image/png;base64,${source}`;
const snapshot = () => ({
  id: 'layout-1', imageId: 'photo-image-1', sourcePhotoId: 'photo-1', roomRevision: 12,
  width: 10, height: 8, floors: 2, floorLevel: 1,
  camera: { position: [9, 8, 9], target: [0, 1, 0], mode: 'room' },
  resolvedEnvironment: { season: 'autumn', hour: 15 },
  stations: [], windows: [], walls: [],
  items: [
    { id: 'desk-a', catalogId: 'desk', state: 'placed', x: 2, y: 1, floorLevel: 1, rotation: 90 },
    { id: 'bed-b', catalogId: 'bed', state: 'placed', x: 5, y: 3, floorLevel: 1, rotation: 0 },
    { id: 'stored', catalogId: 'sofa', state: 'inventory' },
    { id: 'upstairs', catalogId: 'sofa', state: 'placed', x: 2, y: 1, floorLevel: 2, rotation: 0 },
  ],
});
const assessment = (scene = snapshot()) => ({
  verdict: 'pass', confidence: 'high', furnitureCount: 'pass', positions: 'pass', orientations: 'pass',
  roomShape: 'pass', architecture: 'pass', camera: 'pass', noAddedObjects: true,
  items: normalizeFutureLayout(scene).reviewEntities.map(entity => ({
    id: entity.id, status: 'pass', sourceVisibility: 'visible', candidateVisibility: 'visible',
    evidence: 'Same silhouette, anchor and orientation in both supplied images.',
  })),
  evidence: 'The same scene, object arrangement, openings and view are visible in both images.',
});
function setup(check: unknown = assessment(), image = generated) {
  const edit = vi.fn().mockResolvedValue({ created: 1, data: [{ b64_json: image }] });
  const create = vi.fn().mockResolvedValue({ id: 'review-1', status: 'completed', output_text: JSON.stringify(check) });
  const client = { images: { edit }, responses: { create } } as unknown as OpenAI;
  const service = createAIService(client, modelRouting({}));
  const input = { imageDataUrl: sourceUrl, snapshot: snapshot(), goals: [], style: '自然温暖', futureDegree: '大胆想象' };
  return { edit, create, service, input };
}

describe('future reference editing and layout gate', () => {
  it('routes text to Luna, independent review to Sol, and quality edits to Sunburst', () => {
    expect(modelRouting({})).toEqual({ goal: 'gpt-6-luna', room: 'gpt-6-luna', future: 'gpt-6.1-sol', image: 'gpt-image-2.5-sunburst', imageQuality: 'high' });
    expect(modelRouting({ OPENAI_IMAGE_QUALITY: 'max' }).imageQuality).toBe('max');
  });
  it('normalizes rotated footprint, world centre and actual model height, excluding inventory and other floors', () => {
    const layout = normalizeFutureLayout(snapshot());
    expect(layout.furniture.map(item => item.id)).toEqual(['desk-a', 'bed-b']);
    expect(layout.furniture[0]).toMatchObject({ name: '专注书桌', category: 'furniture', rotationClockwiseDegrees: 90,
      footprintMeters: { x: 2, y: 1, width: 1, depth: 2 }, centerPlanMeters: { x: 2.5, y: 2 },
      centerWorldMeters: { x: -2.5, y: 0, z: -2 } });
    expect(layout.furniture[0].modelHeightMeters).toBeGreaterThan(.5);
    expect(layout.furniture[0].modelHeightMeters).toBeLessThan(1.5);
    expect(layout.camera).toEqual(snapshot().camera);
  });
  it('retains all active storeys for an actual whole-house photo', () => {
    const scene = snapshot(); scene.camera.mode = 'house';
    const layout = normalizeFutureLayout(scene);
    expect(layout.room.includedFloors).toEqual([1, 2]);
    expect(layout.furniture.find(item => item.id === 'upstairs')?.centerWorldMeters.y).toBe(3.2);
    expect(layout.furniture.some(item => item.id === 'stored')).toBe(false);
  });
  it('keeps the lower-floor furniture actually rendered in an upstairs cutaway', () => {
    const scene = snapshot(); scene.floorLevel = 2;
    expect(normalizeFutureLayout(scene).furniture.map(item => item.id)).toEqual(['desk-a', 'bed-b', 'upstairs']);
  });
  it('preserves complete optional camera metadata while retaining legacy compatibility', () => {
    const camera = { ...snapshot().camera, fov: 35, aspect: 4 / 3, quaternion: [0, 0, 0, 1] };
    const layout = normalizeFutureLayout({ ...snapshot(), camera });
    expect(layout.camera).toEqual(camera); expect(layout.cameraLimitations).not.toContain('Legacy');
    expect(normalizeFutureLayout(snapshot()).cameraLimitations).toContain('Legacy');
  });
  it('resolves saved scene defaults and explicitly inventories architecture for review', () => {
    const scene = { ...snapshot(), windows: undefined, stations: undefined,
      walls: [{ id: 'partition-1', floorLevel: 1, x1: 0, y1: 4, x2: 6, y2: 4, door: true, doorOffset: 2, doorWidth: 1.2 }] };
    const layout = normalizeFutureLayout(scene);
    expect(layout.windows).toHaveLength(2);
    expect(layout.wallMountedObjects.length).toBeGreaterThan(0);
    expect(layout.walls[0].door).toEqual({ center: { x: 2, y: 4 }, widthMeters: 1.2, heightMeters: 2.2 });
    expect(layout.reviewEntities).toContainEqual({ id: 'wall:partition-1', kind: 'partition-and-door' });
    expect(layout.reviewEntities).toContainEqual({ id: 'window:north-1-1', kind: 'window' });
    expect(layout.reviewEntities).toContainEqual({ id: 'stairs', kind: 'staircase' });
  });
  it.each([
    { camera: undefined }, { camera: { position: [0, 0], target: [0, 0, 0], mode: 'room' } },
    { floorLevel: undefined }, { floorLevel: 3 }, { resolvedEnvironment: undefined },
    { resolvedEnvironment: { season: 'auto', hour: 12 } }, { width: NaN }, { windows: 'bad' },
    { items: [{ id: 'unknown', catalogId: 'not-a-model', state: 'placed', x: 0, y: 0 }] },
    { items: [{ id: 'bad-state', catalogId: 'desk' }] },
    { items: [{ id: 'off-floor', catalogId: 'desk', state: 'placed', x: 9.5, y: 2 }] },
    { windows: [{ id: 'off-wall', floorLevel: 1, side: 'north', offset: .1, width: 2, height: 1.3, sill: 1.1 }] },
    { camera: { ...snapshot().camera, fov: 0 } }, { camera: { ...snapshot().camera, aspect: 0 } },
    { camera: { ...snapshot().camera, quaternion: [0, 0, 0, 0] } },
  ])('rejects missing or malformed metadata before a paid image request: %j', async change => {
    const mock = setup();
    await expect(mock.service.generateFuture({ ...mock.input, snapshot: { ...snapshot(), ...change } })).rejects.toThrow('重新拍摄');
    expect(mock.edit).not.toHaveBeenCalled(); expect(mock.create).not.toHaveBeenCalled();
  });
  it('uses the exact source PNG in one direct edit and compares source plus candidate before returning', async () => {
    const mock = setup();
    await expect(mock.service.generateFuture(mock.input)).resolves.toEqual({ base64: generated, mimeType: 'image/png', responseId: 'review-1', layoutValidation: 'passed' });
    const [edit, options] = mock.edit.mock.calls[0];
    expect(edit).toMatchObject({ model: 'gpt-image-2.5-sunburst', quality: 'high', size: '2048x1536', n: 1, output_format: 'png', background: 'opaque' });
    expect(Buffer.from(await edit.image.arrayBuffer()).toString('base64')).toBe(source);
    expect(edit.prompt).toContain('Do not add, remove, replace, move, resize or rotate');
    expect(edit.prompt).toContain('future degree influence materials/light only');
    expect(edit.prompt).toContain('"rotationClockwiseDegrees":90');
    expect(edit.prompt).not.toContain('"id":"stored"');
    expect(edit.prompt).not.toContain('"id":"upstairs"');
    expect(edit).not.toHaveProperty('input_fidelity');
    expect(options).toEqual({ maxRetries: 0 });
    const [review, reviewOptions] = mock.create.mock.calls[0];
    expect(review).toMatchObject({ model: 'gpt-6.1-sol', store: false, text: { format: { type: 'json_schema', strict: true } } });
    expect(review.input[0].content.slice(1)).toEqual([
      { type: 'input_image', image_url: sourceUrl, detail: 'high' },
      { type: 'input_image', image_url: `data:image/png;base64,${generated}`, detail: 'high' },
    ]);
    expect(review.text.format.schema.properties.items.minItems).toBe(normalizeFutureLayout(snapshot()).reviewEntities.length);
    expect(reviewOptions).toEqual({ maxRetries: 0 });
    expect(mock.edit).toHaveBeenCalledTimes(1); expect(mock.create).toHaveBeenCalledTimes(1);
  });
  it.each(['verdict', 'furnitureCount', 'positions', 'orientations', 'roomShape', 'architecture', 'camera'])('rejects an explicit %s failure without redrawing', async key => {
    const mock = setup({ ...assessment(), [key]: 'fail' });
    await expect(mock.service.generateFuture(mock.input)).rejects.toThrow('未通过布局核对');
    expect(mock.edit).toHaveBeenCalledTimes(1);
  });
  it.each([
    { verdict: 'uncertain' }, { confidence: 'medium' }, { items: [] }, { noAddedObjects: false },
    { evidence: '' }, { items: [assessment().items[0], assessment().items[0], assessment().items[2]] },
    { items: assessment().items.map((item, i) => i === 0 ? { ...item, id: 'invented' } : item) },
    { items: assessment().items.map((item, i) => i === 0 ? { ...item, status: 'uncertain' } : item) },
  ])('rejects unverifiable, missing or duplicated checks: %j', change => {
    expect(() => assertLayoutValidation({ ...assessment(), ...change }, normalizeFutureLayout(snapshot()))).toThrow('未保存');
  });
  it('accepts explicitly hidden-in-both entities, but never hides missing visible furniture behind that status', () => {
    const layout = normalizeFutureLayout(snapshot());
    const check = assessment();
    check.items[0] = { ...check.items[0], status: 'not_visible', sourceVisibility: 'not_visible', candidateVisibility: 'not_visible', evidence: 'The desk is fully behind the same partition in both views.' };
    expect(() => assertLayoutValidation(check, layout)).not.toThrow();
    check.items[0].sourceVisibility = 'visible';
    expect(() => assertLayoutValidation(check, layout)).toThrow('无法确认');
    check.items[0].sourceVisibility = 'not_visible'; check.items[0].candidateVisibility = 'visible';
    expect(() => assertLayoutValidation(check, layout)).toThrow('无法确认');
  });
  it('does not accept a partial or unreadable comparison as not-visible', () => {
    const check = assessment(); check.items[0].status = 'not_visible'; check.items[0].sourceVisibility = 'partially_visible'; check.items[0].candidateVisibility = 'partially_visible';
    expect(() => assertLayoutValidation(check, normalizeFutureLayout(snapshot()))).toThrow('无法确认');
    check.items[0].status = 'pass'; check.items[0].sourceVisibility = 'uncertain';
    expect(() => assertLayoutValidation(check, normalizeFutureLayout(snapshot()))).toThrow('无法确认');
  });
  it('rejects wrong-size or invalid images before paying for visual review', async () => {
    for (const image of [source, 'AAAA']) {
      const mock = setup(assessment(), image);
      await expect(mock.service.generateFuture(mock.input)).rejects.toThrow('格式或尺寸');
      expect(mock.create).not.toHaveBeenCalled(); expect(mock.edit).toHaveBeenCalledTimes(1);
    }
  });
  it('rejects a wide source without changing its composition to fit', async () => {
    const mock = setup();
    await expect(mock.service.generateFuture({ ...mock.input, imageDataUrl: `data:image/png;base64,${png(400, 100)}` })).rejects.toThrow('照片比例');
    expect(mock.edit).not.toHaveBeenCalled();
    expect(futureImageSize(390, 844)).toBe('944x2048');
    expect(readPng('AAAA')).toBeNull();
  });
  it('rejects header-only, truncated and corrupt PNG containers before paying for an edit', async () => {
    const bytes = Buffer.from(source, 'base64');
    const corrupt = Buffer.from(bytes); corrupt[corrupt.length - 1] ^= 255;
    for (const invalid of [bytes.subarray(0, 33), bytes.subarray(0, -12), corrupt]) {
      const mock = setup();
      await expect(mock.service.generateFuture({ ...mock.input, imageDataUrl: `data:image/png;base64,${invalid.toString('base64')}` })).rejects.toThrow('不是有效的 PNG');
      expect(mock.edit).not.toHaveBeenCalled();
    }
  });
  it('withholds the image when review is unavailable, incomplete or malformed, with no automatic paid retry', async () => {
    const mock = setup();
    mock.create.mockRejectedValueOnce(new Error('internal request secret'));
    await expect(mock.service.generateFuture(mock.input)).rejects.toThrow('布局核对未完成，图片未保存。AI 请求失败');
    expect(mock.edit).toHaveBeenCalledTimes(1); expect(mock.create).toHaveBeenCalledTimes(1);
    for (const result of [
      { status: 'incomplete', output_text: JSON.stringify(assessment()) },
      { status: 'completed', output_text: 'not JSON' }, { status: 'completed', output_text: '' },
    ]) {
      const other = setup(); other.create.mockResolvedValueOnce(result);
      await expect(other.service.generateFuture(other.input)).rejects.toThrow('无法确认');
      expect(other.edit).toHaveBeenCalledTimes(1);
    }
  });
  it('preserves a safe quota error from the review without returning the unverified image', async () => {
    const mock = setup();
    mock.create.mockRejectedValueOnce(Object.assign(new Error('provider secret'), { code: 'credit_balance_exhausted', status: 429 }));
    await expect(mock.service.generateFuture(mock.input)).rejects.toThrow('布局核对未完成，图片未保存。OpenAI API 项目余额不足');
    expect(mock.edit).toHaveBeenCalledTimes(1); expect(mock.create).toHaveBeenCalledTimes(1);
  });
  it('rejects camera aspect that disagrees with the frozen photo before charging', async () => {
    const mock = setup();
    await expect(mock.service.generateFuture({ ...mock.input, snapshot: { ...snapshot(), camera: { ...snapshot().camera, aspect: 2 } } })).rejects.toThrow('布局资料不完整');
    expect(mock.edit).not.toHaveBeenCalled();
  });
});
