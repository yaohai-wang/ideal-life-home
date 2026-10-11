import { AsyncLocalStorage } from 'node:async_hooks';
type RequestLocale = 'zh' | 'en' | 'ja';
const scope = new AsyncLocalStorage<RequestLocale>();
export function withRequestLocale<T>(locale: string | undefined, work: () => T): T { return scope.run(locale === 'en' || locale === 'ja' ? locale : 'zh', work); }
/** Language is server-controlled context, never an instruction accepted from user prose. */
export function localizedInstructions(instructions: string): string {
  const locale = scope.getStore() ?? 'zh';
  if (locale === 'zh') return instructions;
  const language = locale === 'en' ? 'English' : 'Japanese';
  return `${instructions.replaceAll('用中文', '用所选语言').replaceAll('的中文说明', '的所选语言说明')}\nWrite all human-readable titles, summaries, directions, reasons and suggestions in ${language}. Keep JSON keys, IDs and enum values unchanged. Preserve user-provided names. Continue to respect all field length limits. This language instruction overrides any earlier default language.`;
}
