import { localized, t } from '../i18n';
import { cottageFurniture, type FurnitureCollection, type FurnitureKind } from './cottage-furniture';
export type ItemCategory = 'furniture' | 'plant' | 'decor' | 'wallpaper' | 'floor';
export interface CatalogItem {
    id: string;
    name: string;
    category: ItemCategory;
    price: number;
    width: number;
    height: number;
    color: string;
    accent: string;
    model?: FurnitureKind;
    collection?: FurnitureCollection;
    variant?: string;
    description?: string;
    searchKeywords?: string[];
}
export const catalog: CatalogItem[] = localized([
    { id: 'sofa', name: '舒展沙发', category: 'furniture', price: 80, width: 2, height: 1, color: '#B6A4D4', accent: '#7B699D' },
    { id: 'desk', name: '专注书桌', category: 'furniture', price: 70, width: 2, height: 1, color: '#B98A62', accent: '#7F533E' },
    { id: 'bed', name: '好眠小床', category: 'furniture', price: 100, width: 2, height: 2, color: '#89B6D1', accent: '#4B819E' },
    { id: 'bookshelf', name: '成长书架', category: 'furniture', price: 65, width: 1, height: 2, color: '#AF7E57', accent: '#74513B' },
    { id: 'chair', name: '靠背木椅', category: 'furniture', price: 35, width: 1, height: 1, color: '#C9986A', accent: '#855639' },
    { id: 'table', name: '圆角餐桌', category: 'furniture', price: 60, width: 2, height: 2, color: '#D0A16E', accent: '#9C704A' },
    { id: 'lamp', name: '夜读落地灯', category: 'furniture', price: 45, width: 1, height: 1, color: '#F3CA75', accent: '#A88C55' },
    { id: 'cabinet', name: '收纳矮柜', category: 'furniture', price: 55, width: 2, height: 1, color: '#90B2AB', accent: '#5D8B80' },
    { id: 'fern', name: '慢长蕨叶', category: 'plant', price: 30, width: 1, height: 1, color: '#6FA57E', accent: '#3B7354' },
    { id: 'cactus', name: '晴天仙人掌', category: 'plant', price: 20, width: 1, height: 1, color: '#72AE73', accent: '#457950' },
    { id: 'monstera', name: '龟背绿植', category: 'plant', price: 40, width: 1, height: 1, color: '#5C9A78', accent: '#366A52' },
    { id: 'flower', name: '窗边花盆', category: 'plant', price: 25, width: 1, height: 1, color: '#E29A98', accent: '#9C626C' },
    { id: 'clock', name: '柔光时钟', category: 'decor', price: 25, width: 1, height: 1, color: '#F1C16E', accent: '#94744A' },
    { id: 'rug', name: '午后地毯', category: 'decor', price: 35, width: 2, height: 1, color: '#E6A17B', accent: '#AC655D' },
    { id: 'painting', name: '远方画框', category: 'decor', price: 40, width: 1, height: 1, color: '#92B7D2', accent: '#4C799A' },
    { id: 'cushion', name: '暖心坐垫', category: 'decor', price: 20, width: 1, height: 1, color: '#D8B1C6', accent: '#9E718E' },
    { id: 'wall-sky', name: '晴空墙纸', category: 'wallpaper', price: 40, width: 0, height: 0, color: '#DFEEF4', accent: '#BDDDE7' },
    { id: 'wall-wood', name: '木纹墙纸', category: 'wallpaper', price: 45, width: 0, height: 0, color: '#E6D6BE', accent: '#C8B091' },
    { id: 'floor-oak', name: '橡木地板', category: 'floor', price: 50, width: 0, height: 0, color: '#D8BB91', accent: '#B7986D' },
    { id: 'floor-stone', name: '浅石地板', category: 'floor', price: 50, width: 0, height: 0, color: '#D9DDDC', accent: '#AEB8B8' },
    ...cottageFurniture,
]);
export const catalogById = new Map(catalog.map((item) => [item.id, item]));
export function matchesCatalogSearch(item: CatalogItem, query: string): boolean {
    const search = query.trim().toLocaleLowerCase();
    return !search || [item.name, item.collection, t(item.collection ?? ""), item.description, ...(item.searchKeywords ?? []).flatMap(keyword => [keyword, t(keyword)])]
        .filter(Boolean).join(' ').toLocaleLowerCase().includes(search);
}
