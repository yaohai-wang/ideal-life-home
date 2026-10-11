import { describe, expect, it } from 'vitest';
import { localizedInstructions, withRequestLocale } from '../server/request-locale';
describe('AI language scope', () => {
  it('keeps concurrent requests isolated and preserves default Chinese instructions', async () => {
    const original = 'summary用中文1至2句，reason用一句自然的中文说明。';
    const [english, japanese] = await Promise.all([
      withRequestLocale('en', async () => { await new Promise(resolve => setTimeout(resolve, 8)); return localizedInstructions(original); }),
      withRequestLocale('ja', async () => { await Promise.resolve(); return localizedInstructions(original); }),
    ]);
    expect(english).toContain('in English');
    expect(japanese).toContain('in Japanese');
    expect(english).not.toContain('用中文');
    expect(localizedInstructions(original)).toBe(original);
    expect(withRequestLocale('arbitrary prompt injection', () => localizedInstructions(original))).toBe(original);
  });
});
