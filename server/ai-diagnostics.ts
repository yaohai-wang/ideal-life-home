import type OpenAI from 'openai';
import type { ModelRouting } from './ai';
import { safeAiFailure } from './ai-errors';

export interface ModelVisibility { id: string; label: string; available: boolean | null }
export interface AiStatus {
  configured: boolean;
  models: ModelRouting;
  textModels: ModelVisibility[];
  imageModels: ModelVisibility[];
  checkedAt?: string;
  error?: string;
}

export function uncheckedAiStatus(configured: boolean, models: ModelRouting): AiStatus {
  const entries = (ids: string[]): ModelVisibility[] => [...new Set(ids)].map(id => ({ id, label: id, available: null }));
  return { configured, models: { ...models }, textModels: entries([models.goal, models.room, models.future]), imageModels: entries([models.image]) };
}

/** Catalog visibility is not a paid inference test. Concurrent reads share one check. */
export function createAiStatusReader(client: Pick<OpenAI, 'models'> | undefined, models: ModelRouting, options: { now?: () => number; cacheMs?: number } = {}) {
  const now = options.now ?? Date.now;
  const cacheMs = options.cacheMs ?? 60_000;
  let cached: AiStatus | undefined;
  let checked = 0;
  let pending: Promise<AiStatus> | undefined;
  return async (): Promise<AiStatus> => {
    if (!client) return uncheckedAiStatus(false, models);
    if (cached && now() - checked < cacheMs) return structuredClone(cached);
    if (!pending) {
      pending = (async () => {
        const result = uncheckedAiStatus(true, models);
        try {
          const page = await client.models.list({ timeout: 10_000, maxRetries: 0 });
          const ids = new Set(page.data.map(model => model.id));
          for (const entry of [...result.textModels, ...result.imageModels]) entry.available = ids.has(entry.id);
        } catch (cause) {
          result.error = safeAiFailure(cause);
        }
        checked = now();
        result.checkedAt = new Date(checked).toISOString();
        cached = result;
        return result;
      })().finally(() => { pending = undefined; });
    }
    return structuredClone(await pending);
  };
}
