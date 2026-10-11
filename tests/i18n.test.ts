import { afterEach, describe, expect, it } from 'vitest';
import { getLocale, localeTag, localized, setLocale, t, canonicalPreset, translatePreset } from '../src/i18n';
import messages from '../src/i18n/messages.json';
import { catalogById, matchesCatalogSearch } from '../src/config/catalog';
import { pocketCategories, validPocketEntry } from '../src/domain/pocket-wallet';

afterEach(() => setLocale('zh'));
describe('application localization', () => {
  it('supports all three locales and preserves unknown user-authored content', () => {
    setLocale('en');
    expect(getLocale()).toBe('en');
    expect(localeTag()).toBe('en-US');
    expect(t('今日手记')).toBe('Daily journal');
    expect(t('我今天去了自己最喜欢的咖啡馆')).toBe('我今天去了自己最喜欢的咖啡馆');
    setLocale('ja');
    expect(localeTag()).toBe('ja-JP');
    expect(t('今日手记')).toBe('今日の日記');
    setLocale('zh');
    expect(t('今日手记')).toBe('今日手记');
  });
  it('substitutes values without translating their contents or losing zero', () => {
    setLocale('en');
    expect(t('购买{p0}', { p0: '手作小椅' })).toBe('Buy 手作小椅');
    expect(t('+{p0} 点', { p0: 0 })).toBe('+0 points');
    expect(t('未知{missing}', { p0: 5 })).toBe('未知{missing}');
  });
  it('retains every interpolation in both translated catalogs', () => {
    const placeholders = (text: string) => [...text.matchAll(/\{\w+\}/g)].map(match => match[0]).sort();
    for (const [source, translations] of Object.entries(messages)) {
      expect(translations).toHaveLength(2);
      for (const translation of translations) {
        expect(translation.trim().length, source).toBeGreaterThan(0);
        expect(placeholders(translation), source).toEqual(placeholders(source));
      }
    }
  });
  it('updates module-level labels immediately and keeps them cloneable', () => {
    const labels = localized({ nested: [['wallet', '零钱包']] });
    setLocale('en');
    expect(labels.nested[0][1]).toBe('Wallet');
    expect(structuredClone(labels).nested[0][1]).toBe('Wallet');
    setLocale('ja');
    expect(labels.nested[0][1]).toBe('お財布');
  });
  it('keeps future-home presets selected across locales and preserves custom descriptions', () => {
    const styles = ['自然温暖', '明亮极简', '复古舒适', '未来都市'];
    setLocale('en');
    const savedLabel = t('自然温暖');
    setLocale('ja');
    expect(canonicalPreset(savedLabel, styles)).toBe('自然温暖');
    expect(translatePreset(savedLabel, styles)).toBe(t('自然温暖'));
    expect(translatePreset('我自己描述的风格', styles)).toBe('我自己描述的风格');
  });
  it('updates furniture names without changing collection IDs or existing wallet categories', () => {
    const furniture = catalogById.get('cottage-bath-toilet')!;
    setLocale('zh');
    const originalName = furniture.name;
    setLocale('en');
    expect(furniture.name).not.toBe(originalName);
    expect(matchesCatalogSearch(furniture, 'toilet')).toBe(true);
    expect(furniture.collection).toBe('浴室与洗衣');
    expect(pocketCategories.expense[0]).toBe('餐饮');
    const record = { id: 'entry', datasetId: 'dataset', operationId: 'operation', type: 'expense' as const, amountCents: 1200, currency: 'CNY' as const, category: '餐饮', note: '我的午餐', date: '2026-10-11', createdAt: '2026-10-11T01:00:00Z' };
    expect(validPocketEntry(record)).toBe(true);
    setLocale('ja');
    expect(furniture.name).not.toBe(originalName);
    expect(validPocketEntry(record)).toBe(true);
    expect(record.note).toBe('我的午餐');
    setLocale('zh');
    expect(furniture.name).toBe(originalName);
  });
});
