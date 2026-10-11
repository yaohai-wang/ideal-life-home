import { useSyncExternalStore } from 'react';
import messages from './messages.json';

export type Locale = 'zh' | 'en' | 'ja';
const STORAGE_KEY = 'life-workshop-language';
const listeners = new Set<() => void>();
const dictionary: Record<string, string[]> = messages;
const tags = { zh: 'zh-CN', en: 'en-US', ja: 'ja-JP' } as const;
function initialLocale(): Locale {
  try {
    const stored = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY);
    if (stored === 'zh' || stored === 'en' || stored === 'ja') return stored;
  } catch { /* The language can still be changed when browser storage is unavailable. */ }
  const language = typeof window === 'undefined' || typeof navigator === 'undefined' ? 'zh' : navigator.language.toLowerCase();
  return language.startsWith('ja') ? 'ja' : language.startsWith('en') ? 'en' : 'zh';
}
let current = initialLocale();
export function getLocale(): Locale { return current; }
export function localeTag(): typeof tags[Locale] { return tags[current]; }
export function setLocale(locale: Locale) {
  if (!['zh', 'en', 'ja'].includes(locale)) return;
  const changed = current !== locale;
  current = locale;
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, locale); } catch { /* Optional persistence. */ }
  if (typeof document !== 'undefined') document.documentElement.lang = tags[locale];
  if (changed) listeners.forEach(listener => listener());
}
export function useLocale(): Locale {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener); }, getLocale, () => 'zh');
}
/** Translate application copy only. User-authored content is deliberately left untouched. */
export function t(source: string, params?: Record<string, string | number | null | undefined>): string {
  const translated = current === 'zh' ? source : dictionary[source]?.[current === 'en' ? 0 : 1] ?? source;
  return params ? translated.replace(/\{(\w+)\}/g, (token, name: string) => Object.hasOwn(params, name) ? String(params[name] ?? '') : token) : translated;
}
const errorAliases: Record<string, string> = {
  'Please sign in.': '请先登录 Google 账户。',
  'Google sign-in is not configured.': 'Google 登录尚未配置。',
  'This request could not be verified.': '登录验证已失效，请重新登录后再试。',
  'Request exceeds the size limit.': '请求超过大小限制。',
  'Invalid JSON.': 'JSON 格式无效。',
  'The server could not complete this request.': '服务器未能完成此次请求。',
};
const translatedSources = new Map<string, string>();
for (const [source, translations] of Object.entries(dictionary)) {
  for (const translated of translations) if (!translatedSources.has(translated)) translatedSources.set(translated, source);
}
/** System errors may have been saved in another language. Never use this for user content. */
export function translateError(message?: string | null): string {
  if (!message) return '';
  const verificationPrefix = '布局核对未完成，图片未保存。';
  const prefix = [verificationPrefix, ...(dictionary[verificationPrefix] ?? [])].find(value => message.startsWith(value));
  if (prefix) {
    const detail = message.slice(prefix.length).trim();
    return t(verificationPrefix) + (detail ? (current === 'en' ? ' ' : '') + translateError(detail) : '');
  }
  return t(errorAliases[message] ?? translatedSources.get(message) ?? message);
}

/** Resolve only explicit built-in choices; preserve custom text verbatim. */
export function canonicalPreset(value: string, sources: readonly string[]): string {
  return sources.find(source => source === value || dictionary[source]?.includes(value)) ?? value;
}
export function translatePreset(value: string, sources: readonly string[]): string {
  const source = canonicalPreset(value, sources);
  return sources.includes(source) ? t(source) : value;
}

/** Lazy labels keep module-level UI catalogues responsive to language changes. */
export function localized<T>(value: T): T {
  if (!value || typeof value !== 'object') return value;
  if (value instanceof Map || value instanceof Set || value instanceof Date) return value;
  const result = (Array.isArray(value) ? [] : {}) as T;
  for (const key of Object.keys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (descriptor.get) { Object.defineProperty(result, key, descriptor); continue; }
    const item = Reflect.get(value, key);
    // These values are stable data IDs used in saved filters and records.
    if (['collection', 'searchKeywords', 'direction', 'style'].includes(key)) {
      Object.defineProperty(result, key, { value: item, enumerable: true, configurable: true, writable: true });
    } else if (typeof item === 'string') {
      Object.defineProperty(result, key, { get: () => t(item), enumerable: true, configurable: true });
    } else {
      Object.defineProperty(result, key, { value: localized(item), enumerable: true, configurable: true, writable: true });
    }
  }
  return result;
}
if (typeof window !== 'undefined') {
  setLocale(current);
  window.addEventListener('storage', event => {
    if (event.key === STORAGE_KEY && (event.newValue === 'zh' || event.newValue === 'en' || event.newValue === 'ja')) setLocale(event.newValue);
  });
}
