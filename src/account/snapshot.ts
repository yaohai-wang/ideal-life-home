import Dexie from 'dexie';
import type { LifeDB } from '../storage/db';
export const ACCOUNT_RESTORE_TRANSACTION = Symbol('accountRestoreTransaction');
export interface AccountSnapshot { format: 'ideal-life-account'; version: 1; tables: Record<string, Record<string, unknown>[]> }
export interface AccountDocument { revision: number; snapshot: AccountSnapshot | null; updatedAt: string | null }
const contentTables = (database: LifeDB) => database.tables.filter(table => table.name !== 'accountSync');
async function encodeValue(value: unknown): Promise<unknown> {
  if (value instanceof Blob) {
    const bytes = new Uint8Array(await value.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
    return { __lifeBlob: btoa(binary), type: value.type };
  }
  if (Array.isArray(value)) return Promise.all(value.map(encodeValue));
  if (value && typeof value === 'object') return Object.fromEntries(await Promise.all(Object.entries(value).filter(([, v]) => v !== undefined).map(async ([key, v]) => [key, await encodeValue(v)])));
  return value;
}
function decodeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decodeValue);
  if (value && typeof value === 'object') {
    const row = value as Record<string, unknown>;
    if (typeof row.__lifeBlob === 'string' && typeof row.type === 'string') return new Blob([Uint8Array.from(atob(row.__lifeBlob), c => c.charCodeAt(0))], { type: row.type });
    return Object.fromEntries(Object.entries(row).map(([key, v]) => [key, decodeValue(v)]));
  }
  return value;
}
export async function readAccountSnapshot(database: LifeDB): Promise<AccountSnapshot> {
  const tables = contentTables(database);
  const rows = await database.transaction('r', tables, async () => Object.fromEntries(await Promise.all(tables.map(async table => [table.name, await table.toArray()]))));
  return { format: 'ideal-life-account', version: 1, tables: await encodeValue(rows) as AccountSnapshot['tables'] };
}
function isObject(value: unknown): value is Record<string, unknown> { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }
function validateEncodedValue(value: unknown) {
  if (Array.isArray(value)) { value.forEach(validateEncodedValue); return; }
  if (!isObject(value)) return;
  if ('__lifeBlob' in value) {
    if (typeof value.__lifeBlob !== 'string' || typeof value.type !== 'string' ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value.__lifeBlob) ||
      Object.keys(value).some(key => key !== '__lifeBlob' && key !== 'type')) throw new Error('Invalid snapshot image');
    return;
  }
  Object.values(value).forEach(validateEncodedValue);
}
export function validateAccountSnapshot(snapshot: AccountSnapshot, database: LifeDB) {
  if (!isObject(snapshot) || snapshot.format !== 'ideal-life-account' || snapshot.version !== 1 || !isObject(snapshot.tables)) throw new Error('Invalid account snapshot');
  const names = contentTables(database).map(table => table.name);
  if (Object.keys(snapshot.tables).some(name => !names.includes(name))) throw new Error('Unknown snapshot table');
  for (const name of names) {
    const rows = snapshot.tables[name];
    if (!Array.isArray(rows) || rows.some(row => !isObject(row) || typeof row.id !== 'string' || !row.id) || new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('Invalid snapshot records');
  }
  const datasets = new Set(snapshot.tables.datasets.map(row => row.id));
  const chapters = new Map(snapshot.tables.chapters.map(row => [row.id, row.datasetId]));
  for (const name of names.filter(name => name !== 'meta' && name !== 'datasets')) {
    for (const row of snapshot.tables[name]) {
      if (typeof row.datasetId !== 'string' || !datasets.has(row.datasetId)) throw new Error('Invalid snapshot dataset');
      if (row.chapterId !== undefined && (typeof row.chapterId !== 'string' || chapters.get(row.chapterId) !== row.datasetId)) throw new Error('Invalid snapshot chapter');
    }
  }
  const meta = snapshot.tables.meta.find(row => row.id === 'singleton');
  if (snapshot.tables.meta.length !== 1 || !meta || !datasets.has(meta.activeDatasetId) || !snapshot.tables.chapters.some(row => row.id === meta.currentChapterId && row.datasetId === meta.activeDatasetId) || !snapshot.tables.wallets.some(row => row.id === meta.activeDatasetId && row.datasetId === meta.activeDatasetId) || !snapshot.tables.rooms.some(row => row.chapterId === meta.currentChapterId && row.datasetId === meta.activeDatasetId)) throw new Error('Incomplete account snapshot');
  validateEncodedValue(snapshot.tables);
}
export function validateAccountDocument(document: AccountDocument, database: LifeDB) {
  if (!isObject(document) || !Number.isSafeInteger(document.revision) || document.revision < 0 ||
    (document.updatedAt !== null && (typeof document.updatedAt !== 'string' || !Number.isFinite(Date.parse(document.updatedAt)))) ||
    (document.snapshot === null && document.revision !== 0)) throw new Error('Invalid account response');
  if (document.snapshot !== null) validateAccountSnapshot(document.snapshot, database);
}
export async function restoreAccountSnapshot(database: LifeDB, snapshot: AccountSnapshot, state?: { revision: number; digest: string; updatedAt: string | null }, expectedLocalDigest?: string) {
  validateAccountSnapshot(snapshot, database);
  const decoded = decodeValue(snapshot.tables) as AccountSnapshot['tables'];
  const tables = contentTables(database);
  return database.transaction('rw', [...tables, database.accountSync], async () => {
    if (Dexie.currentTransaction) Reflect.set(Dexie.currentTransaction, ACCOUNT_RESTORE_TRANSACTION, true);
    if (expectedLocalDigest !== undefined) {
      const currentDigest = await database.meta.get('singleton')
        ? await Dexie.waitFor(snapshotDigest(await Dexie.waitFor(readAccountSnapshot(database)))) : '';
      if (currentDigest !== expectedLocalDigest) return false;
    }
    for (const table of tables) { await table.clear(); if (decoded[table.name].length) await table.bulkPut(decoded[table.name]); }
    if (state) await database.accountSync.put({ id: 'state', ...state });
    return true;
  });
}
export async function snapshotDigest(snapshot: AccountSnapshot) {
  const bytes = new TextEncoder().encode(JSON.stringify(snapshot));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(byte => byte.toString(16).padStart(2, '0')).join('');
}
