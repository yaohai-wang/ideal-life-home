import { mkdir, writeFile } from 'node:fs/promises';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { chromium } from '@playwright/test';
import { createStationModels } from '../src/features/home/StationModels';
import { STATION_DEFINITIONS } from '../src/room/house-layout';
import { catalog } from '../src/config/catalog';
import { createFurnitureModel, disposeFurnitureModel } from '../src/features/home/FurnitureModels';

// GLTFExporter only needs Blob.arrayBuffer for these self-contained geometric models.
class BlobReader {
  result: ArrayBuffer | null = null;
  onloadend: (() => void) | null = null;
  readAsArrayBuffer(blob: Blob) { void blob.arrayBuffer().then(data => { this.result = data; this.onloadend?.(); }); }
}
globalThis.FileReader = BlobReader as unknown as typeof FileReader;
const output = new URL('../public/models/', import.meta.url);
const baseUrl = process.env.MODEL_EXPORT_BASE_URL ?? 'http://127.0.0.1:4281';
await mkdir(new URL('previews/', output), { recursive: true });
const objects = catalog.filter(item => item.width > 0);
const scene = new THREE.Scene(); scene.name = 'Cottage furniture collection';
scene.userData = { modelCount: objects.length + STATION_DEFINITIONS.length, units: '1 room grid cell', up: 'Y', front: '+Z', layout: '10 columns; 3.6 units apart; reset each group position to use separately' };
objects.forEach((item, index) => { const model = createFurnitureModel(item.id); model.position.set((index % 10) * 3.6, 0, Math.floor(index / 10) * 3.6); scene.add(model); });
const stations = createStationModels();
STATION_DEFINITIONS.forEach((station, i) => { const model = stations.models.get(station.id)!; const index = objects.length + i; model.position.set((index % 10) * 3.6, 0, Math.floor(index / 10) * 3.6); scene.add(model); });
const binary = await new GLTFExporter().parseAsync(scene, { binary: true, onlyVisible: true, trs: true }) as ArrayBuffer;
await writeFile(new URL('cottage-furniture.glb', output), Buffer.from(binary));
scene.children.forEach(disposeFurnitureModel);

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  await page.route('**/furniture-preview-render', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto(`${baseUrl}/furniture-preview-render`);
  // Keep existing thumbnails untouched when only a few catalogue models changed.
  const previewIds = process.env.MODEL_EXPORT_PREVIEW_IDS
    ? process.env.MODEL_EXPORT_PREVIEW_IDS.split(',').map(id => id.trim()).filter(Boolean)
    : process.env.MODEL_EXPORT_STATIONS_ONLY === '1' ? STATION_DEFINITIONS.map(item => `station-${item.id}`) : undefined;
  const previews = await page.evaluate(async (onlyIds) => {
    const { renderFurniturePreviews } = await import(new URL('/scripts/render-furniture-previews.ts', location.href).href);
    return renderFurniturePreviews(onlyIds);
  }, previewIds);
  await Promise.all(previews.map((preview: { id: string; png: string }) => writeFile(new URL(`previews/${preview.id}.png`, output), Buffer.from(preview.png, 'base64'))));
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>小屋家具模型集</title><style>*{box-sizing:border-box}body{margin:0;background:#f4efdf;color:#5b4831;font-family:system-ui,sans-serif;padding:40px}h1{font-size:28px;margin:0 0 12px}header p{color:#867456;font-size:14px}a{color:#607546}.grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:14px;margin-top:26px}.item{background:#fffaf0;border:1px solid #d2c19c;border-radius:8px;padding:10px;text-align:center}.item img{display:block;width:100%;height:135px;object-fit:contain}.item strong{font-size:12px;font-weight:500}.item small{display:block;font-size:10px;color:#9b8867;margin-top:5px}@media(max-width:700px){body{padding:20px}.grid{grid-template-columns:repeat(2,minmax(0,1fr))}}</style><header><h1>小屋家具模型集</h1><p>${objects.length} 件普通家具 + ${STATION_DEFINITIONS.length} 件功能挂件三维模型 · 木质框架、格纹布艺、黄铜细节与绿植</p><p><a href="cottage-furniture.glb" download="小屋家具模型合集.glb">下载完整 GLB 模型合集</a></p></header><div class="grid">${objects.map(item => `<div class="item" data-catalog-id="${item.id}"><img src="previews/${item.id}.png" alt="${item.name}"><strong>${item.name}</strong><small>${item.collection ?? '基础系列'} · ${item.width} × ${item.height} 格</small></div>`).join('')}</div><h2>墙面功能挂件</h2><p>与房间内同一模型。小幅墙面挂件，中心离地 1.65 米，释放地面空间。</p><div class="grid">${STATION_DEFINITIONS.map(item => `<div class="item" data-station-id="${item.id}"><img src="previews/station-${item.id}.png" alt="${item.label}"><strong>${item.label}</strong><small>${item.width} × ${item.depth} 格</small></div>`).join('')}</div></html>`;
  await writeFile(new URL('index.html', output), html);
  await page.goto(`${baseUrl}/models/index.html`);
  await page.locator('.item img').evaluateAll(images => Promise.all(images.map(image => (image as HTMLImageElement).decode())));
  await mkdir(new URL('../artifacts/', import.meta.url), { recursive: true });
  await page.screenshot({ path: 'artifacts/cottage-furniture-collection.png', fullPage: true });
  console.log(`已导出 ${objects.length + STATION_DEFINITIONS.length} 个模型，${(binary.byteLength / 1024 / 1024).toFixed(2)} MiB；已渲染 ${previews.length} 张预览图。`);
} finally { await browser.close(); }
