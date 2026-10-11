import { db, type LifeDB, type PreferenceRecord } from '../storage/db';
import { RuleError } from './actions';

export async function savePreferences(datasetId: string, changes: Partial<Pick<PreferenceRecord, 'quality' | 'reducedMotion' | 'hints' | 'locale' | 'character'>>, database: LifeDB = db) {
  return database.transaction('rw', database.meta, database.preferences, async () => {
    const meta = await database.meta.get('singleton');
    if (!meta || meta.activeDatasetId !== datasetId) throw new RuleError('记录已切换，请重新打开设置。');
    if (changes.quality && !['auto', 'high', 'standard'].includes(changes.quality)) throw new RuleError('画面质量选项无效。');
    if (changes.locale && !['zh', 'en', 'ja'].includes(changes.locale)) throw new RuleError('语言选项无效。');
    if (changes.character && !['male', 'female'].includes(changes.character)) throw new RuleError('人物选项无效。');
    const previous = await database.preferences.get(datasetId);
    const preference: PreferenceRecord = { id: datasetId, datasetId, quality: 'auto', ...previous, ...changes, updatedAt: new Date().toISOString() };
    await database.preferences.put(preference);
    await database.meta.put({ ...meta, revision: meta.revision + 1, updatedAt: preference.updatedAt });
    return preference;
  });
}
