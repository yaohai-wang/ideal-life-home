import { chromium } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('http://127.0.0.1:4173/#/space');
const images = await page.evaluate(async () => {
  const { drawRoom } = await import(new URL('/src/room/draw.ts', location.href).href);
  const room = { id: 'example', datasetId: 'example', chapterId: 'example', width: 12, height: 10, revision: 0, updatedAt: '' };
  const scenes = {
    health: [['sofa', 1, 3], ['rug', 4, 6], ['fern', 9, 6], ['monstera', 10, 7], ['lamp', 1, 7], ['cushion', 5, 3]],
    learning: [['desk', 5, 4], ['bookshelf', 1, 3], ['chair', 5, 6], ['lamp', 8, 3], ['fern', 9, 6], ['painting', 2, 6], ['rug', 7, 7]],
    connection: [['table', 5, 5], ['chair', 4, 6], ['chair', 7, 6], ['sofa', 2, 3], ['fern', 9, 5], ['painting', 1, 6], ['rug', 7, 8]],
  };
  return Object.entries(scenes).map(([name, contents]) => {
    const items = contents.map(([catalogId], index) => ({ id: `${name}-${index}`, catalogId, state: 'placed' }));
    const placements = contents.map(([, x, y], index) => ({ itemId: `${name}-${index}`, state: 'placed', x, y }));
    const wallpaper = name === 'learning' ? 'wall-wood' : 'wall-sky';
    const floor = name === 'connection' ? 'floor-stone' : 'floor-oak';
    items.push({ id: `${name}-wall`, catalogId: wallpaper, state: 'wall' }, { id: `${name}-floor`, catalogId: floor, state: 'floor' });
    placements.push({ itemId: `${name}-wall`, state: 'wall' }, { itemId: `${name}-floor`, state: 'floor' });
    const canvas = document.createElement('canvas');
    drawRoom(canvas, room, items, placements);
    return { name, data: canvas.toDataURL('image/png').split(',')[1] };
  });
});
for (const { name, data } of images) await writeFile(new URL(`../public/examples/${name}-pixel.png`, import.meta.url), Buffer.from(data, 'base64'));
await browser.close();
