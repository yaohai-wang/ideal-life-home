import { setLocale, t, useLocale, type Locale } from './index';
export function LanguageSwitcher({ onChange }: { onChange?: (locale: Locale) => void }) {
  const locale = useLocale();
  return <label className="language-switcher"><span>{t('语言')}</span><select aria-label={t('语言')} value={locale} onChange={event => { const next = event.target.value as Locale; setLocale(next); onChange?.(next); }}><option value="zh">中文</option><option value="en">English</option><option value="ja">日本語</option></select></label>;
}
